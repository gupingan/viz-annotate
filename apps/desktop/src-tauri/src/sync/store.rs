//! 远端存储的抽象面。
//!
//! 同步编排只依赖这一层，具体同步方式各自实现。WebDAV 的 href、PROPFIND 这些
//! 协议细节关在 `webdav` 适配器里，不外泄到编排层。

use futures_util::future::BoxFuture;

/// 远端的一个条目。
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteEntry {
    /// 相对 base 的远端路径，恒用 `/` 分隔
    pub path: String,
    pub is_dir: bool,
    /// 版本令牌，供 If-Match 之类的条件写入使用
    pub etag: Option<String>,
    pub content_length: Option<u64>,
}

/// 远端存储。
///
/// `async fn` 不是 dyn-safe，这里只能用 `BoxFuture`。超trait 要 `Send + Sync`：
/// Tauri 命令的 future 要跨线程。
pub trait RemoteStore: Send + Sync {
    /// 列 `dir` 的直接子项，一层。`dir` 是相对路径，空串表示根。
    ///
    /// 不含目录自身。
    fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>>;

    /// 读一个文件，返回 (内容, 版本令牌)。
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(String, Option<String>), String>>;

    /// 写一个文件。
    ///
    /// `expected` 是条件写入的版本令牌，`None` 为无条件写。
    /// 版本令牌对不上时返回 [`PutOutcome::Conflict`]，不算失败。
    fn put<'a>(
        &'a self,
        path: &'a str,
        body: &'a str,
        expected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<PutOutcome, String>>;

    /// 确保 `dir` 这个集合存在，缺的上级一起建。空串即 base 本身。
    fn ensure_dir<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), String>>;

    /// `path` 这个对象在不在。
    fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, String>>;

    /// 删掉 `path` 这个对象：是集合就连同其中的全部内容，是文件就只删它。
    /// 目标不存在视为成功。
    fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), String>>;
}

/// 写入结果。
#[derive(Debug, Clone, PartialEq)]
pub enum PutOutcome {
    /// 已写入。新版本令牌，服务器没给就为空
    Written { etag: Option<String> },
    /// 版本令牌对不上，未写入
    Conflict,
}
