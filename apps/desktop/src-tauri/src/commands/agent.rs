//! Agent 配置与本机会话的 Tauri 命令。
//!
//! 会话只在这台机器上，这里的命令一个都不碰云端。

use crate::models::{AgentConfig, AgentSession, AgentSessionSummary};
use crate::persist;
use crate::sync::autopush;

use super::project::validate_project_id;

/// 会话根目录。每次都重取：`migrate_data_dir` 会在运行时改 `data_dir`。
fn sessions_root() -> std::path::PathBuf {
    persist::get_agent_sessions_dir()
}

/// 读 agent.json。
#[tauri::command]
pub fn load_agent_config() -> AgentConfig {
    persist::load_agent()
}

/// 写 agent.json，然后排一次自动推送。
#[tauri::command]
pub fn save_agent_config(config: AgentConfig) -> Result<(), String> {
    autopush::mark_agent();
    persist::save_agent(&config)
}

/// 列出一个项目的会话摘要，按更新时间倒序。
#[tauri::command]
pub fn list_agent_sessions(project_id: String) -> Result<Vec<AgentSessionSummary>, String> {
    Ok(persist::list_sessions(&sessions_root(), &project_id)?
        .iter()
        .map(AgentSessionSummary::from)
        .collect())
}

/// 新建一个会话。
#[tauri::command]
pub fn create_agent_session(project_id: String, title: String) -> Result<AgentSession, String> {
    let config = persist::load_agent();
    persist::create_session(&sessions_root(), &project_id, &title, config.revert_steps)
}

/// 读一个会话的完整内容。
#[tauri::command]
pub fn load_agent_session(project_id: String, session_id: String) -> Result<AgentSession, String> {
    persist::load_session(&sessions_root(), &project_id, &session_id)
}

/// 写一个会话。回滚点超出上限的会被裁掉，上限读自 agent.json。
#[tauri::command]
pub fn save_agent_session(session: AgentSession) -> Result<(), String> {
    let config = persist::load_agent();
    persist::save_session(&sessions_root(), &session, config.revert_steps)
}

/// 删掉一个会话。
#[tauri::command]
pub fn delete_agent_session(project_id: String, session_id: String) -> Result<(), String> {
    persist::delete_session(&sessions_root(), &project_id, &session_id)
}

/// 撤销一个回滚点，把那一步动过的图写回 `before`。
///
/// 逻辑在 [`persist::revert_snapshot`]，这里只负责取全局路径。
#[tauri::command]
pub fn revert_agent_snapshot(
    project_id: String,
    session_id: String,
    at: String,
) -> Result<AgentSession, String> {
    validate_project_id(&project_id)?;
    let records_dir = persist::project_records_dir(&persist::get_projects_dir(), &project_id);
    let session = persist::revert_snapshot(
        &sessions_root(),
        &records_dir,
        &project_id,
        &session_id,
        &at,
        persist::load_agent().revert_steps,
    )?;
    autopush::mark_project(&project_id);
    Ok(session)
}
