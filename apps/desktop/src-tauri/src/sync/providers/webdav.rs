//! WebDAV 传输层。只搬字节、只做协议，不做同步编排。
//!
//! PROPFIND 响应的命名空间前缀各家不同（`d:` / `D:` / 无前缀），
//! 一律按 local-name 匹配，不写死前缀。
//!
//! 实现 [`RemoteStore`]。href 与相对路径的换算只在这一层做。

use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use futures_util::Stream;
use futures_util::future::BoxFuture;
use futures_util::stream::StreamExt;
use quick_xml::events::Event;
use quick_xml::reader::Reader;
use reqwest::Method;

use crate::models::{AppError, WebDavSettings};
use crate::sync::store::{
    ERR_MISSING, GetSink, PutOutcome, PutProgress, RemoteEntry, RemoteStore, TransferOutcome,
};

const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop><D:resourcetype/><D:getetag/><D:getcontentlength/><D:getlastmodified/></D:prop>
</D:propfind>"#;

/// 请求体分段的大小。段太小则进度回调刷屏，太大则取消要等很久
const PUT_CHUNK: usize = 256 * 1024;

/// PROPFIND 响应里的原始条目，`href` 是服务器绝对路径。
#[derive(Debug, Clone, PartialEq)]
struct PropfindEntry {
    href: String,
    is_dir: bool,
    etag: Option<String>,
    content_length: Option<u64>,
    modified: Option<u64>,
}

pub struct WebDavClient {
    base: reqwest::Url,
    auth: Option<(String, String)>,
    /// 连接身份，同步台账按它分家
    identity: String,
    /// 这台连接属于哪个同步方式
    provider: String,
    /// 一次能扛几个并发请求
    concurrency: usize,
    /// 被限流后自动推送暂停多少分钟
    pause_minutes: u32,
    /// 控制面：PROPFIND、GET 小文件、DELETE、MKCOL。带总超时，挂死的请求会自己失败
    http: reqwest::Client,
    /// 字节传输面：图片可能上百 MB，总超时会把它整个掐掉。
    /// 挂死的连接由读超时兜住，每次读之间重置
    bulk: reqwest::Client,
}

impl WebDavClient {
    pub fn new(cfg: &WebDavSettings, provider: &str) -> Result<Self, AppError> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| AppError::detail("sync.clientFailed", e))?;
        let bulk = reqwest::Client::builder()
            .read_timeout(Duration::from_secs(60))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| AppError::detail("sync.clientFailed", e))?;
        let base = join_base(&cfg.endpoint, &cfg.base_path)?;
        let auth = if cfg.username.is_empty() {
            None
        } else {
            Some((cfg.username.clone(), cfg.password.clone()))
        };
        Ok(Self {
            base,
            auth,
            identity: cfg.identity(),
            provider: provider.to_string(),
            concurrency: cfg.concurrency.max(1),
            pause_minutes: cfg.pause_minutes,
            http,
            bulk,
        })
    }

    /// 服务端说停就记下来，编排层据此少发请求。
    fn note_rate_limit(&self) {
        crate::sync::runtime::pause(
            &crate::persist::get_settings_dir(),
            &self.identity,
            self.pause_minutes,
        );
    }

    /// 把非 2xx 响应翻译成用户可见的错误。只在失败路径调用，会消费 resp。
    async fn error_from(&self, resp: reqwest::Response, target: &str, method: &str) -> AppError {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        match status {
            401 => AppError::new("sync.authFailed"),
            404 => AppError::with(ERR_MISSING, serde_json::json!({ "target": target })),
            // 不带地址：调用方已经报了是哪个文件，带上就每条都不一样，没法归并
            405 => AppError::with("sync.methodRejected", serde_json::json!({ "method": method })),
            // WebDAV 的 409 是「上级目录不在」，不是两端改了同一份东西
            409 => AppError::with("sync.parentMissing", serde_json::json!({ "target": target })),
            429 | 503 => {
                self.note_rate_limit();
                let detail = error_detail(&body);
                if detail.is_empty() {
                    AppError::new("sync.rateLimited")
                } else {
                    AppError::with("sync.rateLimitedDetail", serde_json::json!({ "detail": detail }))
                }
            }
            s => {
                let detail = error_detail(&body);
                // 有些服务器只回状态码不回 body
                if detail.is_empty() {
                    AppError::with("sync.serverStatus", serde_json::json!({ "status": s }))
                } else {
                    AppError::with(
                        "sync.serverStatusDetail",
                        serde_json::json!({ "status": s, "detail": detail }),
                    )
                }
            }
        }
    }

    /// 把相对路径解析成完整 URL。`path` 来自 `SyncTarget.remote`。
    fn url_for(&self, path: &str) -> Result<reqwest::Url, AppError> {
        let rel = path.trim_start_matches('/');
        if rel.is_empty() {
            Ok(self.base.clone())
        } else {
            self.base.join(rel).map_err(|e| AppError::detail("sync.urlInvalid", e))
        }
    }

    /// PROPFIND Depth:1，返回原始条目（href 是服务器绝对路径）。
    async fn propfind(&self, path: &str) -> Result<Vec<PropfindEntry>, AppError> {
        let url = self.url_for(path)?;
        // 报错给出解析后的绝对地址。path 是相对路径，根目录传的是空串
        let target = url.to_string();

        let mut req = self
            .http
            .request(
                Method::from_bytes(b"PROPFIND").expect("PROPFIND 是合法方法"),
                url,
            )
            .header("Depth", "1")
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(PROPFIND_BODY.to_string());

        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        if !resp.status().is_success() {
            return Err(self.error_from(resp, &target, "PROPFIND").await);
        }

        let body = resp
            .text()
            .await
            .map_err(|e| AppError::detail("sync.readFailed", e))?;
        parse_propfind(&body)
    }

    /// `path` 在不在。
    ///
    /// 与 `list` 同一份 PROPFIND：有的服务对 Depth 0 回 207、对 Depth 1 回 404，
    /// 两个判据不一致的话，会先说「有」、接着列不出来。
    /// 404 与 409 算不在，其余错误照报，认证失败不该被当成「没有」。
    async fn probe(&self, path: &str) -> Result<bool, AppError> {
        let url = self.url_for(path)?;
        let target = url.to_string();

        let mut req = self
            .http
            .request(
                Method::from_bytes(b"PROPFIND").expect("PROPFIND 是合法方法"),
                url,
            )
            .header("Depth", "1")
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(PROPFIND_BODY.to_string());
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        match resp.status().as_u16() {
            // 409 是上级目录不在，读这条路时它一样是空的
            404 | 409 => Ok(false),
            s if (200..300).contains(&s) => Ok(true),
            _ => Err(self.error_from(resp, &target, "PROPFIND").await),
        }
    }

    /// GET 一个远端文件，返回 (内容, 版本令牌)。服务器未给令牌时为 `None`。
    async fn fetch(&self, path: &str) -> Result<(String, Option<String>), AppError> {
        let url = self.url_for(path)?;
        let target = url.to_string();

        let mut req = self.http.get(url);
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        if !resp.status().is_success() {
            return Err(self.error_from(resp, &target, "GET").await);
        }

        let etag = resp
            .headers()
            .get(reqwest::header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        let body = resp
            .text()
            .await
            .map_err(|e| AppError::detail("sync.readFailed", e))?;
        Ok((body, etag))
    }

    /// 把 PROPFIND 返回的 href 还原成 `SyncTarget.remote` 的写法。
    ///
    /// href 是服务器绝对路径且可能被 percent 编码，两层都要还原，
    /// 否则带空格或中文的文件名对不上。
    fn rel_of(&self, href: &str) -> Option<String> {
        let path = href.split(['?', '#']).next().unwrap_or(href);
        let path = percent_decode(path);
        let base = percent_decode(self.base.path());
        let rel = path.strip_prefix(base.as_str())?.trim_end_matches('/');
        if rel.is_empty() {
            None
        } else {
            Some(rel.to_string())
        }
    }

    /// PUT 一个文件。
    ///
    /// 409 是上级目录不在：建出来再写一次，别把「谁忘了建目录」变成事故。
    async fn store(
        &self,
        path: &str,
        body: &str,
        expected: Option<&str>,
    ) -> Result<PutOutcome, AppError> {
        let mut can_create_parent = true;
        loop {
            let url = self.url_for(path)?;
            let target = url.to_string();

            let mut req = self.http.put(url).body(body.to_string());
            if let Some((u, p)) = &self.auth {
                req = req.basic_auth(u, Some(p));
            }
            // etag 原样回传。WebDAV 的值带引号，再包一层就对不上了
            if let Some(etag) = expected {
                req = req.header("If-Match", etag);
            }

            let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
            match resp.status().as_u16() {
                412 => return Ok(PutOutcome::Conflict),
                409 if can_create_parent => {
                    can_create_parent = false;
                    let dir = path.rsplit_once('/').map_or("", |(d, _)| d);
                    let _ = self.ensure_collection(dir).await;
                }
                s if (200..300).contains(&s) => {
                    return Ok(PutOutcome::Written {
                        etag: etag_of(&resp),
                    });
                }
                _ => return Err(self.error_from(resp, &target, "PUT").await),
            }
        }
    }

    /// PUT 一个二进制文件，逐段发出并回报进度。
    ///
    /// 走 `bulk` 那个 client：总超时会把大文件整个掐掉。
    async fn store_bytes(
        &self,
        path: &str,
        body: &[u8],
        progress: PutProgress,
    ) -> Result<TransferOutcome<PutOutcome>, AppError> {
        let url = self.url_for(path)?;
        let target = url.to_string();

        // 中止是流里的中断错误，reqwest 只会把它揉进请求失败。
        // 记下回调说要停这件事，才分得出「被中止」和「真的出错」
        let aborted = Arc::new(AtomicBool::new(false));
        let flag = aborted.clone();
        let watched: PutProgress = Arc::new(move |done, total| {
            let keep = progress(done, total);
            if !keep {
                flag.store(true, Ordering::Relaxed);
            }
            keep
        });

        let mut req = self
            .bulk
            .put(url)
            .body(reqwest::Body::wrap_stream(ChunkStream::new(
                Arc::new(body.to_vec()),
                watched,
            )));
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = match req.send().await {
            Ok(r) => r,
            Err(_) if aborted.load(Ordering::Relaxed) => return Ok(TransferOutcome::Aborted),
            Err(e) => {
                return Err(AppError::with(
                    "sync.requestFailed",
                    serde_json::json!({ "detail": e.to_string() }),
                ))
            }
        };
        if !resp.status().is_success() {
            return Err(self.error_from(resp, &target, "PUT").await);
        }
        Ok(TransferOutcome::Done(PutOutcome::Written {
            etag: etag_of(&resp),
        }))
    }

    /// GET 一个文件并逐段交给 `sink`，返回版本令牌。
    ///
    /// 整文件进内存再落盘会让大图多占一份内存，这里边收边写。
    async fn fetch_into(
        &self,
        path: &str,
        sink: GetSink<'_>,
    ) -> Result<TransferOutcome<Option<String>>, AppError> {
        let url = self.url_for(path)?;
        let target = url.to_string();

        let mut req = self.bulk.get(url);
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        if !resp.status().is_success() {
            return Err(self.error_from(resp, &target, "GET").await);
        }
        let etag = etag_of(&resp);

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| {
                AppError::with(
                    "sync.downloadInterrupted",
                    serde_json::json!({ "detail": e.to_string() }),
                )
            })?;
            if !sink(&chunk) {
                return Ok(TransferOutcome::Aborted);
            }
        }
        Ok(TransferOutcome::Done(etag))
    }

    /// MKCOL 建一层集合。405 表示已存在或这个地址不许建。
    async fn mkcol(&self, dir: &str) -> Result<(), AppError> {
        let url = self.url_for(&format!("{}/", dir.trim_end_matches('/')))?;
        let target = url.to_string();

        let mut req = self
            .http
            .request(Method::from_bytes(b"MKCOL").expect("MKCOL 是合法方法"), url);
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        if resp.status().is_success() || resp.status().as_u16() == 405 {
            return Ok(());
        }
        Err(self.error_from(resp, &target, "MKCOL").await)
    }

    /// 确保集合存在，缺的上级一起建。
    ///
    /// 从 base 一层层往下走，每一层都可能从来没建过。建不出来不报错：
    /// 有的服务不认 MKCOL，得靠写入时自动补上级，那条路照样走得通。
    async fn ensure_collection(&self, dir: &str) -> Result<(), AppError> {
        let rel = dir.trim_matches('/');
        let mut level = String::new();
        let _ = self.mkcol(&level).await;
        for seg in rel.split('/').filter(|s| !s.is_empty()) {
            if !level.is_empty() {
                level.push('/');
            }
            level.push_str(seg);
            let _ = self.mkcol(&level).await;
        }
        Ok(())
    }

    /// DELETE 删掉一个对象：集合连同其中的全部内容，文件只删它自己。
    ///
    /// RFC 4918 里对集合的 DELETE 是递归的，一条就够。
    async fn remove(&self, path: &str) -> Result<(), AppError> {
        let url = self.url_for(path)?;
        let target = url.to_string();

        let mut req = self.http.delete(url);
        if let Some((u, p)) = &self.auth {
            req = req.basic_auth(u, Some(p));
        }

        let resp = req.send().await.map_err(|e| {
            AppError::with("sync.requestFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        // 已经不在了也算删成功。409 是上级目录不在，那它更不在
        if matches!(resp.status().as_u16(), 404 | 409) {
            return Ok(());
        }
        if !resp.status().is_success() {
            return Err(self.error_from(resp, &target, "DELETE").await);
        }
        Ok(())
    }
}

/// 把内存里的字节切成段喂给请求体，每段发出前回报一次进度。
///
/// 一次性把整个 body 交给 reqwest 就没有任何进度可报，
/// 分段之外顺带承担中止：回调返回 false 时以中断错误掐掉这次请求。
struct ChunkStream {
    data: Arc<Vec<u8>>,
    offset: usize,
    progress: PutProgress,
}

impl ChunkStream {
    fn new(data: Arc<Vec<u8>>, progress: PutProgress) -> Self {
        Self {
            data,
            offset: 0,
            progress,
        }
    }
}

impl Stream for ChunkStream {
    type Item = Result<Vec<u8>, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = &mut *self;
        if this.offset >= this.data.len() {
            return Poll::Ready(None);
        }
        let end = (this.offset + PUT_CHUNK).min(this.data.len());
        let chunk = this.data[this.offset..end].to_vec();
        this.offset = end;
        if !(this.progress)(this.offset as u64, this.data.len() as u64) {
            // 只给 kind，不给文案：真的被中止时 put_bytes 认 aborted 标志，
            // 这个错误只在竞态下冒出去，那时它是 detail 里的数据，不是给用户写的话
            return Poll::Ready(Some(Err(std::io::Error::from(std::io::ErrorKind::Interrupted))));
        }
        Poll::Ready(Some(Ok(chunk)))
    }
}

impl RemoteStore for WebDavClient {
    fn identity(&self) -> String {
        self.identity.clone()
    }

    fn provider(&self) -> String {
        self.provider.clone()
    }

    fn concurrency(&self) -> usize {
        self.concurrency
    }

    fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>> {
        Box::pin(async move {
            let entries = self.propfind(dir).await?;
            Ok(entries
                .into_iter()
                // 目录自身换不出相对路径，也不算子项，这里滤掉
                .filter_map(|e| {
                    let path = self.rel_of(&e.href)?;
                    Some(RemoteEntry {
                        path,
                        is_dir: e.is_dir,
                        etag: e.etag,
                        content_length: e.content_length,
                        modified: e.modified,
                    })
                })
                .collect())
        })
    }

    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
        Box::pin(async move { self.fetch(path).await })
    }

    fn get_into<'a>(
        &'a self,
        path: &'a str,
        sink: GetSink<'a>,
    ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>> {
        Box::pin(async move { self.fetch_into(path, sink).await })
    }

    fn put<'a>(
        &'a self,
        path: &'a str,
        body: &'a str,
        expected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
        Box::pin(async move { self.store(path, body, expected).await })
    }

    fn put_bytes<'a>(
        &'a self,
        path: &'a str,
        body: &'a [u8],
        progress: PutProgress,
    ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
        Box::pin(async move { self.store_bytes(path, body, progress).await })
    }

    fn ensure_dir<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
        Box::pin(async move { self.ensure_collection(dir).await })
    }

    fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
        Box::pin(async move { self.probe(path).await })
    }

    fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
        Box::pin(async move { self.remove(path).await })
    }
}

/// 把 endpoint 与 base_path 合成远端根。
///
/// `Url::join` 按引用解析而非拼路径：`join("/viz-annotate/")` 会吃掉
/// `https://host/dav/` 的整段路径，`join("https://evil/x/")` 直接换掉 host。
/// base_path 先归一成相对段，join 之后再校验结果仍在 endpoint 之下。
fn join_base(endpoint: &str, base_path: &str) -> Result<reqwest::Url, AppError> {
    let mut u = reqwest::Url::parse(endpoint).map_err(|e| {
        AppError::with("sync.serverUrlInvalid", serde_json::json!({ "detail": e.to_string() }))
    })?;
    // 保证以 / 结尾，Url::join 才是相对拼接而不是把最后一段当文件吃掉
    if !u.path().ends_with('/') {
        u.set_path(&format!("{}/", u.path()));
    }
    let root = u.clone();

    // 反斜杠归一成 /：Windows 下 \ 易混入，而 WHATWG 会把它当 /，
    // `\foo` 于是成为绝对路径，绕过 trim_matches('/') 吃掉 endpoint 前缀
    let rel = base_path.trim().replace('\\', "/");
    let rel = rel.trim_matches('/');
    if !rel.is_empty() {
        // Url::join 不修改 self，返回新 Url
        u = u.join(rel).map_err(|e| AppError::detail("sync.urlInvalid", e))?;
    }

    // 结果必须仍在 endpoint 之下：绝对 URL 换 host、`..` 逃出前缀都会破坏它
    if u.scheme() != root.scheme()
        || u.host_str() != root.host_str()
        || !u.path().starts_with(root.path())
    {
        return Err(AppError::new("sync.basePathInvalid"));
    }

    // join 之后再补一次尾斜杠：后续 url_for 才是相对拼接
    if !u.path().ends_with('/') {
        u.set_path(&format!("{}/", u.path()));
    }
    Ok(u)
}

/// 从错误体里抠出一句人话，抠不出来就退回原文。
///
/// 各家都往 `<d:message>` 或自家命名空间的 `<s:message>` 里写原因，
/// 原样甩出来是几百字的 XML，看不出问题在哪。
fn error_detail(body: &str) -> String {
    for tag in ["message", "exception"] {
        if let Some(text) = field_text(body, tag) {
            return truncate(&text, 300).to_string();
        }
    }
    truncate(body, 300).to_string()
}

/// 取第一个 `<…tag>` 里的文本。命名空间前缀各家不同，只认 local-name。
fn field_text(body: &str, tag: &str) -> Option<String> {
    let lower = body.to_ascii_lowercase();
    let needle = format!("{tag}>");
    let mut from = 0;
    while let Some(rel) = lower[from..].find(&needle) {
        let at = from + rel;
        let open_end = at + needle.len();
        let start = lower[..at].rfind('<')?;
        // 闭标签写作 `</…tag>`，要跳过
        if !lower[start..at].contains('/') {
            if let Some(len) = lower[open_end..].find('<') {
                let text = body[open_end..open_end + len].trim();
                if !text.is_empty() {
                    return Some(text.to_string());
                }
            }
        }
        from = open_end;
    }
    None
}

fn truncate(s: &str, max: usize) -> &str {
    if s.len() <= max { s } else { &s[..max] }
}

/// 正在收集的文本字段
#[derive(Clone, Copy)]
enum Field {
    Href,
    Etag,
    Length,
    Modified,
}

/// 把 PROPFIND 的日期解析成秒级时间戳。
///
/// RFC 4918 只说给 HTTP-date，实际见过 RFC 2822 与 ISO 8601 两种写法。
/// 解析不出来就留空，列表少一列时间不影响同步。
fn parse_http_date(s: &str) -> Option<u64> {
    let s = s.trim();
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(s) {
        return Some(dt.timestamp().max(0) as u64);
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp().max(0) as u64);
    }
    let naive = s.strip_suffix(" GMT").unwrap_or(s);
    chrono::NaiveDateTime::parse_from_str(naive, "%a, %d %b %Y %H:%M:%S")
        .ok()
        .map(|dt| dt.and_utc().timestamp().max(0) as u64)
}

fn parse_propfind(xml: &str) -> Result<Vec<PropfindEntry>, AppError> {
    let mut reader = Reader::from_str(xml);
    // 去掉标签之间的换行空白，否则会被当成 Text 事件
    reader.config_mut().trim_text(true);

    let mut out = Vec::new();
    let mut cur: Option<PropfindEntry> = None;
    let mut field: Option<Field> = None;

    loop {
        match reader.read_event() {
            // 开标签：进入某个字段
            Ok(Event::Start(t)) => match t.local_name().as_ref() {
                b"response" => {
                    cur = Some(PropfindEntry {
                        href: String::new(),
                        is_dir: false,
                        etag: None,
                        content_length: None,
                        modified: None,
                    })
                }
                b"collection" => {
                    if let Some(e) = cur.as_mut() {
                        e.is_dir = true
                    }
                }
                b"href" => field = Some(Field::Href),
                b"getetag" => field = Some(Field::Etag),
                b"getcontentlength" => field = Some(Field::Length),
                b"getlastmodified" => field = Some(Field::Modified),
                _ => {}
            },

            // 自闭合标签：<D:collection/> 走这里，不是 Start
            Ok(Event::Empty(t)) => {
                if t.local_name().as_ref() == b"collection" {
                    if let Some(e) = cur.as_mut() {
                        e.is_dir = true;
                    }
                }
            }

            // 文本：按当前所在的字段填进 cur
            Ok(Event::Text(t)) => {
                let (Some(f), Some(e)) = (field, cur.as_mut()) else {
                    continue;
                };
                let s = t
                    .unescape()
                    .map_err(|err| {
                        AppError::with(
                            "sync.propfindDecodeFailed",
                            serde_json::json!({ "detail": err.to_string() }),
                        )
                    })?
                    .into_owned();
                match f {
                    Field::Href => e.href = s,
                    Field::Etag => e.etag = Some(s),
                    Field::Length => e.content_length = s.parse().ok(),
                    Field::Modified => e.modified = parse_http_date(&s),
                }
            }

            // 闭标签：出字段或出 response
            Ok(Event::End(t)) => match t.local_name().as_ref() {
                b"response" => {
                    if let Some(e) = cur.take() {
                        if !e.href.is_empty() {
                            out.push(e);
                        }
                    }
                }
                b"href" | b"getetag" | b"getcontentlength" | b"getlastmodified" => field = None,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(AppError::with(
                    "sync.propfindParseFailed",
                    serde_json::json!({ "detail": e.to_string() }),
                ))
            }
            _ => {}
        }
    }
    Ok(out)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// percent-decode。按字节处理，`+` 不转空格（路径中它是字面量）。
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(hi), Some(lo)) = (hex_val(b[i + 1]), hex_val(b[i + 2])) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// 取响应里的版本令牌。PROPFIND 的 `getetag` 与 PUT 的 `ETag` 都原样存，不剥引号。
fn etag_of(resp: &reqwest::Response) -> Option<String> {
    resp.headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(p: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="utf-8"?>
<{p}multistatus {ns}>
  <{p}response>
    <{p}href>/dav/demo/</{p}href>
    <{p}propstat><{p}prop>
      <{p}resourcetype><{p}collection/></{p}resourcetype>
    </{p}prop></{p}propstat>
  </{p}response>
  <{p}response>
    <{p}href>/dav/demo/cfg.json</{p}href>
    <{p}propstat><{p}prop>
      <{p}resourcetype/>
      <{p}getetag>"abc"</{p}getetag>
      <{p}getcontentlength>42</{p}getcontentlength>
      <{p}getlastmodified>Thu, 01 Jan 1970 00:00:10 GMT</{p}getlastmodified>
    </{p}prop></{p}propstat>
  </{p}response>
</{p}multistatus>"#,
            p = if p.is_empty() {
                String::new()
            } else {
                format!("{p}:")
            },
            ns = if p.is_empty() {
                String::new()
            } else {
                format!("xmlns:{p}=\"DAV:\"")
            },
        )
    }

    #[test]
    fn parses_regardless_of_namespace_prefix() {
        for prefix in ["D", "d", ""] {
            let entries = parse_propfind(&sample(prefix))
                .unwrap_or_else(|e| panic!("前缀 {prefix:?} 解析失败: {e}"));

            assert_eq!(entries.len(), 2, "前缀 {prefix:?}");
            assert_eq!(entries[0].href, "/dav/demo/", "前缀 {prefix:?}");
            assert!(
                entries[0].is_dir,
                "前缀 {prefix:?}: <collection/> 必须被识别成目录"
            );
            assert!(!entries[1].is_dir, "前缀 {prefix:?}");
            assert_eq!(
                entries[1].etag.as_deref(),
                Some("\"abc\""),
                "前缀 {prefix:?}"
            );
            assert_eq!(entries[1].content_length, Some(42), "前缀 {prefix:?}");
            assert_eq!(entries[1].modified, Some(10), "前缀 {prefix:?}");
        }
    }

    #[test]
    fn rejects_malformed_xml() {
        assert!(parse_propfind("<not-closed").is_err());
    }

    /// 三种写法解析到同一个时刻：HTTP-date、RFC 2822 的数字时区、ISO 8601
    #[test]
    fn parse_http_date_accepts_the_writing_seen_in_the_wild() {
        for s in [
            "Thu, 01 Jan 1970 00:00:10 GMT",
            "Thu, 01 Jan 1970 00:00:10 +0000",
            "1970-01-01T00:00:10Z",
        ] {
            assert_eq!(parse_http_date(s), Some(10), "{s}");
        }
        assert_eq!(parse_http_date("not a date"), None);
    }

    /// rel_of 相对 base 而非项目目录。
    ///
    /// 曾拿它的结果与 `RECORDS_DIR` 比较，实际返回「项目/records」，
    /// 使 records 那一层 PROPFIND 从未发出。
    #[test]
    fn rel_of_is_relative_to_base_not_to_project() {
        let c = WebDavClient::new(
            &WebDavSettings {
                endpoint: "http://127.0.0.1:5244/dav".to_string(),
                base_path: "/viz-annotate/".to_string(),
                ..WebDavSettings::default()
            },
            "webdav",
        )
        .unwrap();
        assert_eq!(
            c.rel_of("/dav/viz-annotate/demo-webdav/records/")
                .as_deref(),
            Some("demo-webdav/records")
        );
        assert_eq!(
            c.rel_of("/dav/viz-annotate/demo-webdav/records/a.jpg.json")
                .as_deref(),
            Some("demo-webdav/records/a.jpg.json")
        );
        // base 自身返回 None，调用方据此跳过
        assert_eq!(c.rel_of("/dav/viz-annotate/"), None);
        // 编码过的名字要还原
        assert_eq!(
            c.rel_of("/dav/viz-annotate/demo/a%20b.png.json").as_deref(),
            Some("demo/a b.png.json")
        );
    }

    #[test]
    fn join_base_keeps_endpoint_subpath() {
        // Url::join 会吃掉 endpoint 的路径前缀
        let u = join_base("https://host/dav", "/viz-annotate/").unwrap();
        assert_eq!(u.as_str(), "https://host/dav/viz-annotate/");
    }

    #[test]
    fn join_base_accepts_every_slash_style() {
        // 斜杠写全、写半、多写几个都解析到同一目录
        for bp in [
            "viz-annotate",
            "/viz-annotate",
            "viz-annotate/",
            "/viz-annotate/",
            "///viz-annotate///",
        ] {
            let u = join_base("https://host/dav", bp).unwrap();
            assert_eq!(u.as_str(), "https://host/dav/viz-annotate/", "{bp:?}");
        }
    }

    #[test]
    fn join_base_blank_means_root() {
        for bp in ["", "/", "///"] {
            let u = join_base("https://host/dav/", bp).unwrap();
            assert_eq!(u.as_str(), "https://host/dav/", "{bp:?}");
        }
    }

    #[test]
    fn join_base_normalizes_backslashes() {
        // Windows 下的反斜杠不能吃掉 endpoint 的路径前缀
        let u = join_base("https://host/dav/", "\\viz-annotate\\").unwrap();
        assert_eq!(u.as_str(), "https://host/dav/viz-annotate/");
    }

    #[test]
    fn join_base_rejects_inputs_that_rewrite_the_base() {
        // 绝对 URL 换 host、`..` 逃出前缀、scheme 换协议，都必须报错
        for bp in [
            "https://evil.example/x/",
            "../other/",
            "viz/../..",
            "foo:bar/",
        ] {
            assert!(
                join_base("https://host/dav/", bp).is_err(),
                "{bp:?} 必须被拒"
            );
        }
    }

    #[test]
    fn join_base_allows_internal_dot_segments() {
        // 目录内的 . 与 .. 归一后仍在 endpoint 之下，属正常写法
        let u = join_base("https://host/dav/", "viz/../viz-annotate/").unwrap();
        assert_eq!(u.as_str(), "https://host/dav/viz-annotate/");
    }

    #[test]
    fn join_base_survives_missing_trailing_slash() {
        let u = join_base("https://host/dav/", "viz-annotate").unwrap();
        assert_eq!(u.as_str(), "https://host/dav/viz-annotate/");
    }

    /// 坚果云把原因写在自家命名空间的 s:message 里，别把整段 XML 展示给用户
    #[test]
    fn error_detail_reads_the_message_out_of_the_xml() {
        let body = r#"<?xml version="1.0" encoding="UTF-8" standalone="no"?><d:error xmlns:d="DAV:" xmlns:s="http://ns.jianguoyun.com"><s:exception>AncestorsNotFound</s:exception><s:message>The ancestors of this location does not found</s:message></d:error>"#;
        assert_eq!(
            error_detail(body),
            "The ancestors of this location does not found"
        );
    }

    /// 只有 exception 时用它，什么都抠不出来就退回原文
    #[test]
    fn error_detail_falls_back_to_the_exception_then_the_raw_body() {
        let only_exception =
            r#"<d:error xmlns:d="DAV:"><d:exception>BlockedTemporarily</d:exception></d:error>"#;
        assert_eq!(error_detail(only_exception), "BlockedTemporarily");

        assert_eq!(error_detail("plain text"), "plain text");
        assert_eq!(error_detail(""), "");
    }

    /// 闭标签里也有 `tag>`，不能当成开标签把内容算错
    #[test]
    fn field_text_skips_closing_tags() {
        assert_eq!(field_text("</s:message>", "message"), None);
        assert_eq!(field_text("<a>1</a><b>x</b>", "b").as_deref(), Some("x"));
    }
}
