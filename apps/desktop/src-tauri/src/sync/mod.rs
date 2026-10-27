//! 云同步：本地与云端之间的形态转换、同步清单、台账和拉取。
//!
//! | 模块       | 职责                 |
//! |----------|--------------------|
//! | `store`    | 远端存储的抽象面，各同步方式实现它  |
//! | `webdav`   | WebDAV 实现          |
//! | `remote`   | 本地结构与云端结构互转         |
//! | `targets`  | 同步清单：本地枚举、远端反解析     |
//! | `state`    | 同步台账，记录上次同步的 etag  |
//! | `pull`     | 拉取编排               |
//! | `push`     | 推送编排               |
//! | `conflicts` | 覆盖前留下的副本           |
//! | `images`   | 云端项目图片的目录粗活        |
//! | `transfer` | 图片传输任务             |
//!
//! 字段同步范围：
//!
//! 1. 密钥（api_key 等）随配置上云，可撤销。
//! 2. 本机路径（image_dir、model_path、python_*）不上云。
//! 3. WebDAV 凭据不上云。
//!
//! 图片不进推送与拉取的清单，只由云管理按需搬，路径见 [`images`] 与 [`transfer`]。
//!
//! `remote`、`targets`、`state` 不含网络代码，可脱离 Tauri 单测。

pub mod conflicts;
pub mod images;
pub mod pull;
pub mod push;
pub mod remote;
pub mod state;
pub mod store;
pub mod targets;
pub mod transfer;
pub mod webdav;

use crate::models::{AppSettings, SyncProvider};
use crate::persist::load_settings;

pub use pull::PullReport;
pub use store::RemoteStore;
pub use webdav::WebDavClient;

/// 按当前同步方式造客户端。
///
/// 不写 `_ =>` 分支，新增同步方式时编译器会指出漏改的位置。
pub fn client_for(s: &AppSettings) -> Result<Box<dyn RemoteStore>, String> {
    match s.sync_provider {
        SyncProvider::None => Err("未启用云同步".to_string()),
        SyncProvider::WebDav => Ok(Box::new(WebDavClient::new(
            &s.webdav.endpoint,
            &s.webdav.username,
            &s.webdav.password,
            &s.webdav.base_path,
        )?)),
    }
}

/// 把项目在云端的目录从 `old` 改成 `new`。总开关关着或云端没有旧目录就不动。
///
/// 只改本地会留下一个对不上的旧目录，下次拉取还会把旧名的项目拉回来。
pub async fn rename_remote_project(old: &str, new: &str) -> Result<(), String> {
    let s = load_settings();
    if s.sync_provider == SyncProvider::None {
        return Ok(());
    }
    let client = client_for(&s)?;
    let from = targets::remote_project_dir(old);
    if !client.exists(&from).await? {
        return Ok(());
    }
    let to = targets::remote_project_dir(new);
    if client.exists(&to).await? {
        return Err(format!("云端已有「{new}」，先处理那边再改名"));
    }
    client.rename(&from, &to).await
}
