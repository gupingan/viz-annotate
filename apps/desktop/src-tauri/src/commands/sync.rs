//! 云同步的 IPC 边界。

use crate::models::{AppSettings, SyncProvider};
use crate::persist::{get_projects_dir, load_settings};
use crate::sync::PullReport;
use crate::sync::RemoteStore;
use crate::sync::pull::{list_remote_projects, pull_project};
use crate::sync::webdav::WebDavClient;

/// 按当前同步方式造客户端。
///
/// 不写 `_ =>` 分支，新增同步方式时编译器会指出漏改的位置。
fn client_for(s: &AppSettings) -> Result<Box<dyn RemoteStore>, String> {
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

/// 测试连接，返回远端根目录下各条目的路径。
#[tauri::command]
pub async fn sync_test_connection() -> Result<Vec<String>, String> {
    let s = load_settings();
    let client = client_for(&s)?;
    let entries = client.list("").await?;
    Ok(entries.into_iter().map(|e| e.path).collect())
}

/// 列出云端已有的项目名。
#[tauri::command]
pub async fn sync_list_remote_projects() -> Result<Vec<String>, String> {
    let s = load_settings();
    let client = client_for(&s)?;
    list_remote_projects(client.as_ref()).await
}

/// 把一个项目的远端内容拉回本地。
///
/// 调用方需确保该项目未打开，否则未落盘的编辑会被覆盖。
#[tauri::command]
pub async fn sync_pull_project(project: String) -> Result<PullReport, String> {
    let s = load_settings();
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    // include_predict 暂时写死 true，待项目级开关接入
    pull_project(client.as_ref(), &projects_dir, &project, true).await
}
