//! 远端存储的抽象面。
//!
//! 同步编排只依赖这一层，具体同步方式各自实现。WebDAV 的 href、PROPFIND 这些
//! 协议细节关在 `webdav` 适配器里，不外泄到编排层。

use std::sync::Arc;

use futures_util::future::BoxFuture;
use crate::models::AppError;

/// 远端的一个条目。
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteEntry {
    /// 相对 base 的远端路径，恒用 `/` 分隔
    pub path: String,
    pub is_dir: bool,
    /// 版本令牌，供 If-Match 之类的条件写入使用
    pub etag: Option<String>,
    pub content_length: Option<u64>,
    /// 最后修改时间，秒级时间戳。服务器没给就为空
    pub modified: Option<u64>,
}

/// 上传过程回调：每发出一段回报 `(已发出字节, 文件总字节)`，返回 `false` 中止。
///
/// 用 `Arc` 而不是引用：请求体的流要求 `'static`，借来的闭包带不进去。
pub type PutProgress = Arc<dyn Fn(u64, u64) -> bool + Send + Sync>;

/// 下载过程回调：每收到一段调用一次，返回 `false` 中止。
pub type GetSink<'a> = &'a (dyn Fn(&[u8]) -> bool + Send + Sync);

/// 字节传输走到哪一步。
#[derive(Debug, Clone, PartialEq)]
pub enum TransferOutcome<T> {
    /// 传完了
    Done(T),
    /// 回调要求中止，`T` 没有意义
    Aborted,
}

/// 远端存储。
///
/// `async fn` 不是 dyn-safe，这里只能用 `BoxFuture`。超trait 要 `Send + Sync`：
/// Tauri 命令的 future 要跨线程。
pub trait RemoteStore: Send + Sync {
    /// 这台连接的身份标识。
    ///
    /// 同步台账按它分家，换一台服务器就是另一本账。
    fn identity(&self) -> String;

    /// 这台连接属于哪个同步方式，取它在 settings.json 里的 id。
    ///
    /// 冲突副本的文件名带它，一份份摆在一起才分得出是谁留下的。
    fn provider(&self) -> String;

    /// 这台连接一次能扛几个并发请求，至少 1。
    fn concurrency(&self) -> usize;

    /// 列 `dir` 的直接子项，一层。`dir` 是相对路径，空串表示根。
    ///
    /// 不含目录自身。
    fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>>;

    /// 读一个文件，返回 (内容, 版本令牌)。
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(String, Option<String>), AppError>>;

    /// 把文件的字节逐段交给 `sink`，返回版本令牌。
    ///
    /// 不整体进内存：图片可能上百 MB。
    fn get_into<'a>(
        &'a self,
        path: &'a str,
        sink: GetSink<'a>,
    ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>>;

    /// 写一个文件。
    ///
    /// `expected` 是条件写入的版本令牌，`None` 为无条件写。
    /// 版本令牌对不上时返回 [`PutOutcome::Conflict`]，不算失败。
    fn put<'a>(
        &'a self,
        path: &'a str,
        body: &'a str,
        expected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<PutOutcome, AppError>>;

    /// 写一个二进制文件，`progress` 逐段回报已发出的字节。
    fn put_bytes<'a>(
        &'a self,
        path: &'a str,
        body: &'a [u8],
        progress: PutProgress,
    ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>>;

    /// 确保 `dir` 这个集合存在，缺的上级一起建。空串即 base 本身。
    fn ensure_dir<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), AppError>>;

    /// `path` 这个对象在不在。
    fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>>;

    /// 删掉 `path` 这个对象：是集合就连同其中的全部内容，是文件就只删它。
    /// 目标不存在视为成功。
    fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), AppError>>;
}

/// 写入结果。
#[derive(Debug, Clone, PartialEq)]
pub enum PutOutcome {
    /// 已写入。新版本令牌，服务器没给就为空
    Written { etag: Option<String> },
    /// 版本令牌对不上，未写入
    Conflict,
}

/// 远端没有这个对象时抛的那个码，各同步方式都用它报「不存在」。
pub const ERR_MISSING: &str = "sync.remotePathMissing";

/// 这个错误是不是「远端没有它」。
pub fn is_missing(e: &AppError) -> bool {
    e.code == ERR_MISSING
}

/// 读一个远端文件，远端没有它就是 `None`，其余错误照抛。
///
/// 不要拿 `client.get(..).await.ok()` 顶它：认证失败、断网这些也长得像「没有」，
/// 会把别人改过的那份当空的覆盖掉。
pub async fn get_optional(
    client: &dyn RemoteStore,
    path: &str,
) -> Result<Option<(String, Option<String>)>, AppError> {
    match client.get(path).await {
        Ok(v) => Ok(Some(v)),
        Err(e) if is_missing(&e) => Ok(None),
        Err(e) => Err(e),
    }
}
