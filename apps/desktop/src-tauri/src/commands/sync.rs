//! 云同步的 IPC 边界。
//!
//! auto push 在限流暂停期间不发任何请求，改动攒在会话里等恢复，见 `sync::autopush`。

use std::collections::HashMap;

use tauri::AppHandle;

use crate::models::{AgentConfig, AppError, AppMessage, AppSettings};
use crate::persist::{
    PREDICT_CONFIG_FILE, get_projects_dir, get_settings_dir, load_agent, load_settings,
    project_cfg_path, read_project_config,
};
use crate::sync::agent::{self, AgentConflict, AgentSyncReport};
use crate::sync::autopush;
use crate::sync::images::{self, CloudImageList};
use crate::sync::project::conflicts::{self, ConflictItem};
use crate::sync::project::deletes;
use crate::sync::project::targets::{is_predict_sync_enabled, is_sync_enabled, remote_project_dir};
use crate::sync::project::{
    PullReport, PushReport, RemoteProject, auto_push_project, list_remote_projects, pull_project,
    push_project,
};
use crate::sync::project_sync_lock;
use crate::sync::providers::client_for;
use crate::sync::runtime;
use crate::sync::settings::{self, SettingsConflict, SettingsSyncReport};
use crate::sync::transfer::{self, DuplicatePolicy, JobSummary};

use super::project::validate_project_id;

/// 扫本地图盘是阻塞 IO，丢到阻塞线程池。async worker 一旦被占住，后续 IPC 都排不上队。
async fn scan_local(image_dir: String) -> Result<images::LocalScan, AppError> {
    tauri::async_runtime::spawn_blocking(move || images::scan_local(&image_dir))
        .await
        .map_err(|e| AppError::detail("app.internalError", e))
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
pub async fn sync_test_connection() -> Result<ConnectionTest, AppError> {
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

/// 列出云端已有的项目：ID 与显示名。
#[tauri::command]
pub async fn sync_list_remote_projects() -> Result<Vec<RemoteProject>, AppError> {
    let s = load_settings();
    let client = client_for(&s)?;
    list_remote_projects(client.as_ref()).await
}

/// 把一个项目的远端内容拉回本地。
///
/// 调用方需确保该项目未打开，否则未落盘的编辑会被覆盖。
#[tauri::command]
pub async fn sync_pull_project(project_id: String) -> Result<PullReport, AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    let predict = is_predict_sync_enabled(&projects_dir, &project_id);
    let lock = project_sync_lock(&project_id);
    let _guard = lock.lock().await;
    pull_project(client.as_ref(), &projects_dir, &project_id, predict).await
}

/// 把一个项目的本地内容推到云端。
#[tauri::command]
pub async fn sync_push_project(project_id: String) -> Result<PushReport, AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    let predict = is_predict_sync_enabled(&projects_dir, &project_id);
    let lock = project_sync_lock(&project_id);
    let _guard = lock.lock().await;
    push_project(client.as_ref(), &projects_dir, &project_id, predict).await
}

/// 自动推送一个项目：只写本地改过、云端没被动过的那些。
///
/// 云端被别的设备改过时一个字节都不写，只报进 `remote_changed`，
/// 那是提示用户先拉取的信号。
#[tauri::command]
pub async fn sync_auto_push_project(project_id: String) -> Result<PushReport, AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    if autopush::paused_until().is_some() {
        return Ok(PushReport::default());
    }
    let client = client_for(&s)?;
    let projects_dir = get_projects_dir();
    let predict = is_predict_sync_enabled(&projects_dir, &project_id);
    let lock = project_sync_lock(&project_id);
    let _guard = lock.lock().await;
    auto_push_project(client.as_ref(), &projects_dir, &project_id, predict).await
}

/// 删掉云端的项目目录，连同其中全部内容。不可撤销。
///
/// 不看 `cloud_sync`：能调到这里说明调用方已经确认过，开关只是日常同步的闸。
#[tauri::command]
pub async fn sync_delete_remote_project(project_id: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    client.remove(&remote_project_dir(&project_id)).await
}

/// 云端有没有 predict.json。项目设置据此决定出不出删除按钮。
#[tauri::command]
pub async fn sync_remote_has_predict(project_id: String) -> Result<bool, AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    let want = format!("{}/{PREDICT_CONFIG_FILE}", remote_project_dir(&project_id));
    let found = client
        .list(&remote_project_dir(&project_id))
        .await
        .map(|entries| entries.iter().any(|e| !e.is_dir && e.path == want))
        .unwrap_or(false);
    Ok(found)
}

/// 删掉云端的 predict.json。目标不存在视为成功。
#[tauri::command]
pub async fn sync_delete_remote_predict(project_id: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    client
        .remove(&format!(
            "{}/{PREDICT_CONFIG_FILE}",
            remote_project_dir(&project_id)
        ))
        .await
}

/// 列出项目里的冲突副本，按产生时间倒序。
#[tauri::command]
pub async fn sync_list_project_conflicts(
    project_id: String,
) -> Result<Vec<ConflictItem>, AppError> {
    validate_project_id(&project_id)?;
    conflicts::list_conflicts(&get_projects_dir().join(&project_id))
}

/// 把一个冲突副本写回原文件，成功后删除副本。
#[tauri::command]
pub async fn sync_restore_project_conflict(
    project_id: String,
    relative_path: String,
) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    conflicts::restore(&get_projects_dir().join(&project_id), &relative_path)
}

/// 删掉一个冲突副本。
#[tauri::command]
pub async fn sync_delete_project_conflict(
    project_id: String,
    relative_path: String,
) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    conflicts::delete(&get_projects_dir().join(&project_id), &relative_path)
}

/// 删掉项目里的全部冲突副本，返回删除条数。
#[tauri::command]
pub async fn sync_clear_project_conflicts(project_id: String) -> Result<usize, AppError> {
    validate_project_id(&project_id)?;
    conflicts::clear(&get_projects_dir().join(&project_id))
}

/// 本机删掉、云端还留着的标注备份，按名字排序。只读本地台账，不联网。
#[tauri::command]
pub async fn sync_list_deleted_records(project_id: String) -> Result<Vec<String>, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let s = load_settings();
    let project_dir = get_projects_dir().join(&project_id);
    deletes::deleted_remotes(&project_dir, &s.provider_config().identity())
}

/// 清掉云端上属于已删标注的备份，返回删了哪些远端路径。
#[tauri::command]
pub async fn sync_cleanup_deleted_records(project_id: String) -> Result<Vec<String>, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let s = load_settings();
    let client = client_for(&s)?;
    deletes::cleanup_deleted(client.as_ref(), &get_projects_dir().join(&project_id)).await
}

/// 云管理的准入。图片备份是云同步的一部分，闸没开就不该碰。
fn require_cloud_sync(project_id: &str) -> Result<(), AppError> {
    if is_sync_enabled(&get_projects_dir(), project_id) {
        Ok(())
    } else {
        Err(AppError::with(
            "sync.projectCloudSyncOff",
            serde_json::json!({ "projectId": project_id }),
        ))
    }
}

/// 云管理弹窗一次要的现状：云端图片、本地缺失、图片目录状态。
#[tauri::command]
pub async fn sync_list_cloud_images(project_id: String) -> Result<CloudImageList, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let config = read_project_config(&project_cfg_path(&get_projects_dir(), &project_id))?;
    let local = scan_local(config.image_dir).await?;
    let client = client_for(&load_settings())?;
    images::list_images(client.as_ref(), &project_id, &local).await
}

/// 传输前对账，本地侧：这批名字里盘上已有的各是多大。
///
/// 只读盘，一次网络请求都不发。
#[tauri::command]
pub async fn sync_local_presence(
    project_id: String,
    names: Vec<String>,
) -> Result<HashMap<String, u64>, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let config = read_project_config(&project_cfg_path(&get_projects_dir(), &project_id))?;
    let local = scan_local(config.image_dir).await?;
    Ok(images::local_presence(&local, &names))
}

/// 传输前对账，云端侧：这批名字里远端已有的是哪些。
#[tauri::command]
pub async fn sync_remote_presence(
    project_id: String,
    names: Vec<String>,
) -> Result<Vec<String>, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let client = client_for(&load_settings())?;
    images::remote_presence(client.as_ref(), &project_id, &names).await
}

/// 改一个云端图片的名字。只改云端，本地那份与标注记录不动。
#[tauri::command]
pub async fn sync_rename_cloud_image(project_id: String, from: String, to: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    images::validate_image_name(&to)?;
    if from == to {
        return Ok(());
    }
    let client = client_for(&load_settings())?;
    images::rename_image(client.as_ref(), &project_id, &from, &to).await
}

/// 删掉若干云端图片，返回条数。本地那份不动。
#[tauri::command]
pub async fn sync_delete_cloud_images(project_id: String, names: Vec<String>) -> Result<usize, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    for name in &names {
        images::validate_image_name(name)?;
    }
    let client = client_for(&load_settings())?;
    images::remove_images(client.as_ref(), &project_id, &names).await
}

/// 清空云端图片，返回清掉的条数。本地那份不动。
#[tauri::command]
pub async fn sync_clear_cloud_images(project_id: String) -> Result<usize, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    let client = client_for(&load_settings())?;
    images::clear_images(client.as_ref(), &project_id).await
}

/// 开一个上传任务，立刻返回任务号。进度与结果走事件。
#[tauri::command]
pub async fn sync_start_upload(
    app: AppHandle,
    project_id: String,
    sources: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    transfer::start_upload(app, &project_id, sources, policy).await
}

/// 开一个下载任务，立刻返回任务号。进度与结果走事件。
#[tauri::command]
pub async fn sync_start_download(
    app: AppHandle,
    project_id: String,
    names: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, AppError> {
    validate_project_id(&project_id)?;
    require_cloud_sync(&project_id)?;
    transfer::start_download(app, &project_id, names, policy).await
}

/// 让一个任务停下。跑着的那条传完当前这段就收手。
#[tauri::command]
pub async fn sync_cancel_transfer(job_id: String) -> Result<bool, AppError> {
    Ok(transfer::cancel(&job_id))
}

/// 一个项目的在跑任务。弹窗重开时拿它把进度条补回原样。
#[tauri::command]
pub async fn sync_transfer_jobs(project_id: String) -> Result<Vec<JobSummary>, AppError> {
    validate_project_id(&project_id)?;
    Ok(transfer::jobs_of(&project_id))
}

/// settings.json 同步的闸门：同步方式归 `client_for` 管，这里只看本机开关。
fn require_settings_sync(s: &AppSettings) -> Result<(), AppError> {
    if s.sync_settings {
        Ok(())
    } else {
        Err(AppError::new("sync.settingsSyncOff"))
    }
}

/// 把本机设置推送到云端，覆盖前留底。
#[tauri::command]
pub async fn sync_push_settings() -> Result<SettingsSyncReport, AppError> {
    let s = load_settings();
    require_settings_sync(&s)?;
    let client = client_for(&s)?;
    settings::push_settings(client.as_ref(), &get_settings_dir(), &s).await
}

/// 自动推送本机设置：云端被别的设备改过就一个字节不写。
#[tauri::command]
pub async fn sync_auto_push_settings() -> Result<SettingsSyncReport, AppError> {
    let s = load_settings();
    require_settings_sync(&s)?;
    if autopush::paused_until().is_some() {
        return Ok(SettingsSyncReport {
            message: AppMessage::new("sync.autoPushPaused"),
            ..Default::default()
        });
    }
    let client = client_for(&s)?;
    settings::auto_push_settings(client.as_ref(), &get_settings_dir(), &s).await
}

/// 限流暂停的状态。没在暂停时这个命令返回 `null`。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitState {
    /// 恢复时刻，RFC3339
    pub until: String,
}

#[tauri::command]
pub fn sync_rate_limit_state() -> Option<RateLimitState> {
    let s = load_settings();
    runtime::pause_until(&get_settings_dir(), &s.provider_config().identity()).map(|until| {
        RateLimitState {
            until: until.to_rfc3339(),
        }
    })
}

/// 解除限流暂停并把攒下的改动补推，返回送走了几项。
///
/// 恢复是用户自己点的，撞上仍在生效的限流会再被记一次暂停。
#[tauri::command]
pub async fn sync_rate_limit_resume() -> Result<usize, AppError> {
    let s = load_settings();
    runtime::resume(&get_settings_dir(), &s.provider_config().identity());
    Ok(autopush::flush().await)
}

/// 把攒下的改动送出去，返回送走了几项。
#[tauri::command]
pub async fn sync_flush_pending() -> Result<usize, AppError> {
    Ok(autopush::flush().await)
}

/// 把云端设置拉回本机，机器相关字段保持本机那份。
#[tauri::command]
pub async fn sync_pull_settings() -> Result<SettingsSyncReport, AppError> {
    let s = load_settings();
    require_settings_sync(&s)?;
    let client = client_for(&s)?;
    settings::pull_settings(client.as_ref(), &get_settings_dir(), &s).await
}

/// 删掉云端的 settings.json。本机那份与副本不动，目标不存在视为成功。
///
/// 不看 `syncSettings`：这一步就是关掉同步之后来收拾残局的，只用 `client_for`
/// 确认连得上远端。
#[tauri::command]
pub async fn sync_delete_remote_settings() -> Result<(), AppError> {
    let s = load_settings();
    let client = client_for(&s)?;
    settings::delete_remote_settings(client.as_ref(), &get_settings_dir()).await
}

/// settings.json 的冲突副本，按产生时间倒序。
#[tauri::command]
pub async fn sync_list_settings_conflicts() -> Result<Vec<SettingsConflict>, AppError> {
    settings::list_conflicts(&get_settings_dir())
}

/// 把副本写回 settings.json，成功后删除副本。
#[tauri::command]
pub async fn sync_restore_settings_conflict(name: String) -> Result<(), AppError> {
    settings::restore_conflict(&get_settings_dir(), &name, &load_settings())
}

/// 删掉一个设置副本。
#[tauri::command]
pub async fn sync_delete_settings_conflict(name: String) -> Result<(), AppError> {
    settings::delete_conflict(&get_settings_dir(), &name)
}

/// 删掉全部设置副本，返回删除条数。
#[tauri::command]
pub async fn sync_clear_settings_conflicts() -> Result<usize, AppError> {
    settings::clear_conflicts(&get_settings_dir())
}

/// 本机没开 Agent 配置同步时，推送与拉取都拒绝。
fn require_agent_sync(c: &AgentConfig) -> Result<(), AppError> {
    if c.sync_agent {
        Ok(())
    } else {
        Err(AppError::new("sync.agentSyncOff"))
    }
}

/// 把本机 Agent 配置推送到云端，覆盖前留底。
#[tauri::command]
pub async fn sync_push_agent() -> Result<AgentSyncReport, AppError> {
    let c = load_agent();
    require_agent_sync(&c)?;
    let s = load_settings();
    let client = client_for(&s)?;
    agent::push_agent(client.as_ref(), &get_settings_dir(), &c).await
}

/// 把云端 Agent 配置拉回本机，两个同步开关保持本机那份。
#[tauri::command]
pub async fn sync_pull_agent() -> Result<AgentSyncReport, AppError> {
    let c = load_agent();
    require_agent_sync(&c)?;
    let s = load_settings();
    let client = client_for(&s)?;
    agent::pull_agent(client.as_ref(), &get_settings_dir(), &c).await
}

/// 删掉云端的 agent.json。本机那份与副本不动。
///
/// 不看 `syncAgent`：这一步就是关掉同步之后来收拾残局的。
#[tauri::command]
pub async fn sync_delete_remote_agent() -> Result<(), AppError> {
    let s = load_settings();
    let client = client_for(&s)?;
    agent::delete_remote_agent(client.as_ref(), &get_settings_dir()).await
}

/// 自动推送本机 Agent 配置。两个开关没开就一个请求都不发。
#[tauri::command]
pub async fn sync_auto_push_agent() -> Result<AgentSyncReport, AppError> {
    let c = load_agent();
    if !c.sync_agent || !c.auto_push_agent {
        return Ok(AgentSyncReport::default());
    }
    let s = load_settings();
    if autopush::paused_until().is_some() {
        return Ok(AgentSyncReport {
            message: AppMessage::new("sync.autoPushPaused"),
            ..Default::default()
        });
    }
    let client = client_for(&s)?;
    agent::auto_push_agent(client.as_ref(), &get_settings_dir(), &c).await
}

/// agent.json 的冲突副本，按产生时间倒序。
#[tauri::command]
pub async fn sync_list_agent_conflicts() -> Result<Vec<AgentConflict>, AppError> {
    agent::list_conflicts(&get_settings_dir())
}

/// 把副本写回 agent.json，成功后删除副本。
#[tauri::command]
pub async fn sync_restore_agent_conflict(name: String) -> Result<(), AppError> {
    agent::restore_conflict(&get_settings_dir(), &name, &load_agent())
}

/// 删掉一个 Agent 配置副本。
#[tauri::command]
pub async fn sync_delete_agent_conflict(name: String) -> Result<(), AppError> {
    agent::delete_conflict(&get_settings_dir(), &name)
}

/// 删掉全部 Agent 配置副本，返回删除条数。
#[tauri::command]
pub async fn sync_clear_agent_conflicts() -> Result<usize, AppError> {
    agent::clear_conflicts(&get_settings_dir())
}
