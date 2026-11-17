//! Agent 配置与本机会话的 Tauri 命令。
//!
//! 会话只在这台机器上，这里的命令一个都不碰云端。

use crate::models::{
    AgentConfig, AgentSession, AgentSessionSummary, ProjectConfig, SessionMessage,
};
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
    persist::list_sessions(&sessions_root(), &project_id)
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

/// 写一个会话的元信息、消息与回滚点。回滚点超出上限的会被裁掉，上限读自 agent.json。
///
/// 审计日志不从这里写：它只增不减，由各条会动到数据的命令自己追加。
#[tauri::command]
pub fn save_agent_session(mut session: AgentSession) -> Result<(), String> {
    let config = persist::load_agent();
    persist::save_session(&sessions_root(), &mut session, config.revert_steps)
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

/// 系统提示词：项目身份、任务、标签，加上有工具时的工具说明。
fn system_prompt(project: &ProjectConfig, tools: &[crate::llm::ToolSpec]) -> String {
    let labels: Vec<String> = project.labels.iter().map(|l| l.name.clone()).collect();
    let mut prompt = format!(
        "你是图片标注助手，在标注工作区里帮人增删改标注。\n\
         项目：{}。任务：{}。标签：{}。\n\
         坐标一律用原图像素，左上角是原点，x 向右、y 向下。\n\
         改动要克制：只动用户要求的地方，不要顺手重排别的标注。",
        project.name,
        task_name(&project.task),
        if labels.is_empty() {
            "（还没有）".to_string()
        } else {
            labels.join("、")
        },
    );
    if !tools.is_empty() {
        prompt.push_str("\n\n你可以调用下面这些工具来改动标注：");
        for tool in tools {
            prompt.push_str(&format!("\n- {}：{}", tool.name, tool.description));
        }
        prompt.push_str("\n动手之前先读一遍这张图当前的标注，改人工标过的标注尤其要先读。");
    }
    prompt
}

fn task_name(task: &crate::models::Task) -> &'static str {
    match task {
        crate::models::Task::Detect => "目标检测",
        crate::models::Task::Segment => "实例分割",
        crate::models::Task::Pose => "姿态估计",
        crate::models::Task::Obb => "旋转目标检测",
        crate::models::Task::Other => "自由标注",
    }
}

/// 一次模型调用的现场。
///
/// 一次只有一个调用在跑，所以只留一个中断位。
pub struct AgentRuntime {
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl Default for AgentRuntime {
    fn default() -> Self {
        Self {
            cancel: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }
}

/// 流式推给前端的那条事件。文字一段一条
pub const AGENT_DELTA_EVENT: &str = "agent:delta";

/// 打断正在跑的那次调用。没人在跑时什么都不做。
#[tauri::command]
pub fn agent_interrupt(runtime: tauri::State<'_, AgentRuntime>) {
    runtime
        .cancel
        .store(true, std::sync::atomic::Ordering::Relaxed);
}

/// 发一轮消息给模型，把回答写进会话。
///
/// 只跑一趟网络往返，不代跑工具：改动要走前端的命令层才能进撤销栈、才能刷新画布，
/// 跑完再把结果带回来。用户那条先落盘，网络挂了也不丢。文字边到边推给前端。
#[tauri::command]
pub async fn agent_send_message(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, AgentRuntime>,
    project_id: String,
    session_id: String,
    text: String,
    images: Vec<String>,
) -> Result<AgentSession, String> {
    validate_project_id(&project_id)?;
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| "[agent] 还没有选模型".to_string())?;

    let projects_dir = persist::get_projects_dir();
    let project =
        persist::read_project_config(&persist::project_cfg_path(&projects_dir, &project_id))?;

    let root = sessions_root();
    let mut session = persist::load_session(&root, &project_id, &session_id)?;
    session.messages.push(SessionMessage {
        role: "user".into(),
        text,
        images: images.clone(),
        at: chrono::Utc::now().to_rfc3339(),
        ..SessionMessage::default()
    });
    persist::save_session(&root, &mut session, config.revert_steps)?;

    // 图片按名字读好。少一张都报错：静默少带一张，模型会照着残缺的图下结论
    let mut payloads = std::collections::HashMap::new();
    let mut missing = Vec::new();
    for name in &images {
        let path = std::path::Path::new(&project.image_dir).join(name);
        match crate::llm::transcript::read_image(&path) {
            Ok(payload) => {
                payloads.insert(name.clone(), payload);
            }
            Err(e) => missing.push(e),
        }
    }
    if !missing.is_empty() {
        return Err(format!("[agent] 有图读不出来：{}", missing.join("；")));
    }

    let tools = Vec::new();
    let request = crate::llm::ChatRequest {
        model: model.model.clone(),
        base_url: model.base_url.clone(),
        api_key: model.api_key.clone(),
        max_tokens: model.max_tokens,
        thinking: model.thinking,
        system: system_prompt(&project, &tools),
        turns: crate::llm::transcript::to_turns(&session, &payloads),
        tools,
    };

    // 把 Arc 摘出来再 await，不把 State 拖过 await 点
    let cancel = std::sync::Arc::clone(&runtime.cancel);
    cancel.store(false, std::sync::atomic::Ordering::Relaxed);
    let pusher = app.clone();
    let started = std::time::Instant::now();
    let reply = crate::llm::send(&model.provider, &request, 120, &cancel, move |delta| {
        let _ = tauri::Emitter::emit(&pusher, AGENT_DELTA_EVENT, delta);
    })
    .await?;

    // 被打断时到手的那部分照样留着，只是别为一片空白记一条
    if !reply.text.is_empty() || !reply.tool_calls.is_empty() {
        crate::llm::transcript::push_reply(&mut session, &reply, started.elapsed().as_secs_f32());
        persist::save_session(&root, &mut session, config.revert_steps)?;
    }
    Ok(session)
}
