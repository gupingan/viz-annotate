//! 云同步的 IPC 边界。

use std::collections::HashMap;

use tauri::AppHandle;

use crate::persist::{
    PREDICT_CONFIG_FILE, get_projects_dir, load_settings, project_cfg_path, read_project_config,
};
use crate::sync::PullReport;
use crate::sync::client_for;
use crate::sync::conflicts::{self, ConflictItem};
use crate::sync::images::{self, CloudImageList};
use crate::sync::pull::{list_remote_projects, pull_project};
use crate::sync::push::{PushReport, push_project};
use crate::sync::targets::{is_predict_sync_enabled, is_sync_enabled, remote_project_dir};
use crate::sync::transfer::{self, DuplicatePolicy, JobSummary};

use super::project::validate_project_name;

/// 扫本地图盘是阻塞 IO，丢到阻塞线程池。async worker 一旦被占住，后续 IPC 都排不上队。
async fn scan_local(image_dir: String) -> Result<images::LocalScan, String> {
    tauri::async_runtime::spawn_blocking(move || images::scan_local(&image_dir))
        .await
        .map_err(|e| e.to_string())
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

/// 云管理的准入。图片备份是云同步的一部分，闸没开就不该碰。
fn require_cloud_sync(project: &str) -> Result<(), String> {
    if is_sync_enabled(&get_projects_dir(), project) {
        Ok(())
    } else {
        Err(format!("项目「{project}」未开启云同步"))
    }
}

/// 云管理弹窗一次要的现状：云端图片、本地缺失、图片目录状态。
#[tauri::command]
pub async fn sync_cloud_images(project: String) -> Result<CloudImageList, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    let config = read_project_config(&project_cfg_path(&get_projects_dir(), &project))?;
    let local = scan_local(config.image_dir).await?;
    let client = client_for(&load_settings())?;
    images::list_images(client.as_ref(), &project, &local).await
}

/// 传输前对账，本地侧：这批名字里盘上已有的各是多大。
///
/// 只读盘，一次网络请求都不发。
#[tauri::command]
pub async fn sync_local_presence(
    project: String,
    names: Vec<String>,
) -> Result<HashMap<String, u64>, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    let config = read_project_config(&project_cfg_path(&get_projects_dir(), &project))?;
    let local = scan_local(config.image_dir).await?;
    Ok(images::local_presence(&local, &names))
}

/// 传输前对账，云端侧：这批名字里远端已有的是哪些。
#[tauri::command]
pub async fn sync_remote_presence(
    project: String,
    names: Vec<String>,
) -> Result<Vec<String>, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    let client = client_for(&load_settings())?;
    images::remote_presence(client.as_ref(), &project, &names).await
}

/// 改一个云端图片的名字。只改云端，本地那份与标注记录不动。
#[tauri::command]
pub async fn sync_rename_cloud_image(project: String, from: String, to: String) -> Result<(), String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    images::validate_image_name(&to)?;
    if from == to {
        return Ok(());
    }
    let client = client_for(&load_settings())?;
    images::rename_image(client.as_ref(), &project, &from, &to).await
}

/// 删掉若干云端图片，返回条数。本地那份不动。
#[tauri::command]
pub async fn sync_delete_cloud_images(project: String, names: Vec<String>) -> Result<usize, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    for name in &names {
        images::validate_image_name(name)?;
    }
    let client = client_for(&load_settings())?;
    images::remove_images(client.as_ref(), &project, &names).await
}

/// 清空云端图片，返回清掉的条数。本地那份不动。
#[tauri::command]
pub async fn sync_clear_cloud_images(project: String) -> Result<usize, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    let client = client_for(&load_settings())?;
    images::clear_images(client.as_ref(), &project).await
}

/// 开一个上传任务，立刻返回任务号。进度与结果走事件。
#[tauri::command]
pub async fn sync_start_upload(
    app: AppHandle,
    project: String,
    sources: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    transfer::start_upload(app, &project, sources, policy).await
}

/// 开一个下载任务，立刻返回任务号。进度与结果走事件。
#[tauri::command]
pub async fn sync_start_download(
    app: AppHandle,
    project: String,
    names: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, String> {
    validate_project_name(&project)?;
    require_cloud_sync(&project)?;
    transfer::start_download(app, &project, names, policy).await
}

/// 让一个任务停下。跑着的那条传完当前这段就收手。
#[tauri::command]
pub async fn sync_cancel_transfer(job_id: String) -> Result<bool, String> {
    Ok(transfer::cancel(&job_id))
}

/// 一个项目的在跑任务。弹窗重开时拿它把进度条补回原样。
#[tauri::command]
pub async fn sync_transfer_jobs(project: String) -> Result<Vec<JobSummary>, String> {
    validate_project_name(&project)?;
    Ok(transfer::jobs_of(&project))
}
