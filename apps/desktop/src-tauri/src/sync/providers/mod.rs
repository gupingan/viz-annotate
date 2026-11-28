//! 各同步方式的传输实现。
//!
//! 新增一种同步方式：在这里加一个实现 [`RemoteStore`] 的文件，
//! [`client_for`] 加一个分支，然后在设置页补一个连接表单。
//! 推拉编排（`project` / `settings` / `images` / `transfer`）一行不用改。

pub mod webdav;

use crate::models::{AppError, AppSettings, SyncProvider};
use crate::sync::store::RemoteStore;

use self::webdav::WebDavClient;

/// 按当前同步方式造客户端，配置取该方式自己那一份。
///
/// 不写 `_ =>` 分支，新增同步方式时编译器会指出漏改的位置。
pub fn client_for(s: &AppSettings) -> Result<Box<dyn RemoteStore>, AppError> {
    let provider = s.sync_provider;
    match provider {
        SyncProvider::None => Err(AppError::new("sync.notEnabled")),
        // 坚果云就是 WebDAV，传输上没有区别，各存一份连接配置
        SyncProvider::WebDav => Ok(Box::new(WebDavClient::new(
            &s.providers.webdav,
            provider.as_str(),
        )?)),
        SyncProvider::Nutstore => Ok(Box::new(WebDavClient::new(
            &s.providers.nutstore,
            provider.as_str(),
        )?)),
    }
}
