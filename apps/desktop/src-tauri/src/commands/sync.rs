//! 云同步的 IPC 边界。

use crate::models::{AppSettings, SyncProvider};
use crate::persist::{PREDICT_CONFIG_FILE, get_projects_dir, load_settings};
use crate::sync::PullReport;
use crate::sync::RemoteStore;
use crate::sync::conflicts::{self, ConflictItem};
use crate::sync::pull::{list_remote_projects, pull_project};
use crate::sync::push::{PushReport, push_project};
use crate::sync::targets::{is_predict_sync_enabled, remote_project_dir};
use crate::sync::webdav::WebDavClient;

use super::project::validate_project_name;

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

/// 测试连接的结果。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTest {
    /// 远端根目录下现有的条目路径
    pub entries: Vec<String>,
    /// 配置的远端根目录还不存在，推送时会尝试建
    pub root_missing: bool,
}

/// 测试连接，返回远端根目录下各条目的路径。
#[tauri::command]
pub async fn sync_test_connection() -> Result<ConnectionTest, String> {
    let s = load_settings();
    let client = client_for(&s)?;
    if !client.exists("").await? {
        // 根目录不在不等于连不上：认证失败是 401，会先报出来
        return Ok(ConnectionTest {
            entries: vec![],
            root_missing: true,
        });
    }
    let entries = client.list("").await?;
    Ok(ConnectionTest {
        entries: entries.into_iter().map(|e| e.path).collect(),
        root_missing: false,
    })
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
    validate_project_name(&project)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    let predict = is_predict_sync_enabled(&projects_dir, &project);
    pull_project(client.as_ref(), &projects_dir, &project, predict).await
}

/// 把一个项目的本地内容推到云端。
#[tauri::command]
pub async fn sync_push_project(project: String) -> Result<PushReport, String> {
    validate_project_name(&project)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    let predict = is_predict_sync_enabled(&projects_dir, &project);
    push_project(client.as_ref(), &projects_dir, &project, predict).await
}

/// 删掉云端的项目目录，连同其中全部内容。不可撤销。
///
/// 不看 `cloud_sync`：能调到这里说明调用方已经确认过，开关只是日常同步的闸。
#[tauri::command]
pub async fn sync_delete_remote_project(project: String) -> Result<(), String> {
    validate_project_name(&project)?;
    let s = load_settings();
    let client = client_for(&s)?;
    client.remove(&remote_project_dir(&project)).await
}

/// 云端有没有 predict.json。项目设置据此决定出不出删除按钮。
#[tauri::command]
pub async fn sync_remote_has_predict(project: String) -> Result<bool, String> {
    validate_project_name(&project)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let want = format!("{}/{PREDICT_CONFIG_FILE}", remote_project_dir(&project));
    let found = client
        .list(&remote_project_dir(&project))
        .await
        .map(|entries| entries.iter().any(|e| !e.is_dir && e.path == want))
        .unwrap_or(false);
    Ok(found)
}

/// 删掉云端的 predict.json。目标不存在视为成功。
#[tauri::command]
pub async fn sync_delete_remote_predict(project: String) -> Result<(), String> {
    validate_project_name(&project)?;
    let s = load_settings();
    let client = client_for(&s)?;
    client
        .remove(&format!(
            "{}/{PREDICT_CONFIG_FILE}",
            remote_project_dir(&project)
        ))
        .await
}

/// 列出项目里的冲突副本，按产生时间倒序。
#[tauri::command]
pub async fn sync_list_conflicts(project: String) -> Result<Vec<ConflictItem>, String> {
    validate_project_name(&project)?;
    conflicts::list_conflicts(&get_projects_dir().join(&project))
}

/// 把一个冲突副本写回正主文件，成功后删除副本。
#[tauri::command]
pub async fn sync_restore_conflict(project: String, relative_path: String) -> Result<(), String> {
    validate_project_name(&project)?;
    conflicts::restore(&get_projects_dir().join(&project), &relative_path)
}

/// 删掉一个冲突副本。
#[tauri::command]
pub async fn sync_delete_conflict(project: String, relative_path: String) -> Result<(), String> {
    validate_project_name(&project)?;
    conflicts::delete(&get_projects_dir().join(&project), &relative_path)
}

/// 删掉项目里的全部冲突副本，返回删除条数。
#[tauri::command]
pub async fn sync_clear_conflicts(project: String) -> Result<usize, String> {
    validate_project_name(&project)?;
    conflicts::clear(&get_projects_dir().join(&project))
}
