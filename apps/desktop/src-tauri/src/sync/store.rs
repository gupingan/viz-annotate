//! 远端存储的抽象面。
//!
//! 拉取编排只依赖这一层，具体同步方式各自实现。WebDAV 的 href、PROPFIND 这些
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

/// 远端存储的读取面。
///
/// 用 `BoxFuture` 而不是 `async fn`，是为了支持 `dyn RemoteStore`：
/// IPC 层要按 provider 分发，具体类型只在 `match sync_provider` 时出现。
/// 超trait 要求 `Send + Sync`，Tauri 命令的 future 必须能跨线程。
pub trait RemoteStore: Send + Sync {
    /// 列 `dir` 的直接子项，一层。`dir` 是相对路径，空串表示根。
    ///
    /// 不含目录自身。
    fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>>;

    /// 读一个文件，返回 (内容, 版本令牌)。
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(String, Option<String>), String>>;
}
