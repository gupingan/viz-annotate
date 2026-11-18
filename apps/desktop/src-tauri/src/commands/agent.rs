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
    let projects_dir = persist::get_projects_dir();
    let records_dir = persist::project_records_dir(&projects_dir, &project_id);
    let session = persist::revert_snapshot(
        &sessions_root(),
        &records_dir,
        &persist::project_cfg_path(&projects_dir, &project_id),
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
        prompt.push_str(
            "\n回答「有没有标注」「有几个」「这条是什么」这类问题之前，一定要先调 annotation_read，\
             不要凭图上看到的猜——图上看不见的标注照样存在。\
             动手之前也要先读一次，改人工标过的标注尤其要读。",
        );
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

/// 一轮之后前端要接着跑的工具。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingToolCall {
    pub id: String,
    pub name: String,
    pub input: serde_json::Value,
    /// 要哪条权限。`None` 是只读，不用问人
    pub permission: Option<String>,
    /// 这条是不是免确认。只读永远为真
    pub auto: bool,
}

/// 一轮模型回答的结果：会话，加上还没跑的工具。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTurn {
    pub session: AgentSession,
    /// 空数组表示这一轮说完了
    pub tool_calls: Vec<PendingToolCall>,
}

/// 前端跑完一件工具报回来的结果。
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolOutcome {
    pub tool_use_id: String,
    pub ok: bool,
    pub output: String,
}

/// 还没跑的工具调用：`output` 还是空的那些。
fn pending_calls(
    session: &AgentSession,
    permissions: &crate::models::AgentPermissions,
) -> Vec<PendingToolCall> {
    session
        .messages
        .iter()
        .filter_map(|m| {
            let tool = m.tool.as_ref()?;
            if !tool.output.is_empty() {
                return None;
            }
            let permission = crate::llm::tools::permission_of(&tool.name);
            Some(PendingToolCall {
                id: tool.id.clone(),
                name: tool.name.clone(),
                input: tool.input.clone(),
                permission: permission.map(|p| p.key().to_string()),
                // 免确认是人的配置说了算，这里只照着说
                auto: permission.map_or(true, |p| p.allowed_by(permissions)),
            })
        })
        .collect()
}

/// 会话里提到过的图都读一遍。每轮都要重发，base64 每轮现做。
fn read_images(
    project: &ProjectConfig,
    session: &AgentSession,
) -> Result<std::collections::HashMap<String, crate::llm::transcript::ImagePayload>, String> {
    let mut out = std::collections::HashMap::new();
    for message in &session.messages {
        for name in &message.images {
            if out.contains_key(name) {
                continue;
            }
            let path = std::path::Path::new(&project.image_dir).join(name);
            let payload = crate::llm::transcript::read_image(&path)?;
            out.insert(name.clone(), payload);
        }
    }
    Ok(out)
}

/// 跑一轮模型：组包、发流、把回答写回会话，返回前端要接着跑的工具。
async fn run_turn(
    app: &tauri::AppHandle,
    cancel: &std::sync::Arc<std::sync::atomic::AtomicBool>,
    model: &crate::models::AgentModel,
    project: &ProjectConfig,
    session: &mut AgentSession,
    permissions: &crate::models::AgentPermissions,
    revert_steps: u32,
) -> Result<AgentTurn, String> {
    let payloads = read_images(project, session)?;
    let tools = crate::llm::tools::specs();
    let request = crate::llm::ChatRequest {
        model: model.model.clone(),
        base_url: model.base_url.clone(),
        api_key: model.api_key.clone(),
        max_tokens: model.max_tokens,
        thinking: model.thinking,
        system: system_prompt(project, &tools),
        turns: crate::llm::transcript::to_turns(session, &payloads),
        tools,
    };

    let pusher = app.clone();
    let started = std::time::Instant::now();
    let reply = crate::llm::send(&model.provider, &request, 120, cancel, move |delta| {
        let _ = tauri::Emitter::emit(&pusher, crate::commands::agent::AGENT_DELTA_EVENT, delta);
    })
    .await?;

    // 被打断时到手的那部分照样留着，只是别为一片空白记一条
    if !reply.text.is_empty() || !reply.tool_calls.is_empty() {
        crate::llm::transcript::push_reply(session, &reply, started.elapsed().as_secs_f32());
        persist::save_session(&sessions_root(), session, revert_steps)?;
    }
    Ok(AgentTurn {
        tool_calls: pending_calls(session, permissions),
        session: session.clone(),
    })
}

/// 发一轮消息给模型。
///
/// 用户那条先落盘，网络挂了也不丢。回答里的工具**不代跑**：改动要走前端的命令层
/// 才能进撤销栈、才能刷新画布，跑完再由 [`agent_apply_tools`] 把结果带回来。
#[tauri::command]
pub async fn agent_send_message(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, AgentRuntime>,
    project_id: String,
    session_id: String,
    text: String,
    images: Vec<String>,
) -> Result<AgentTurn, String> {
    validate_project_id(&project_id)?;
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| "[agent] 还没有选模型".to_string())?
        .clone();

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

    let cancel = std::sync::Arc::clone(&runtime.cancel);
    cancel.store(false, std::sync::atomic::Ordering::Relaxed);
    run_turn(
        &app,
        &cancel,
        &model,
        &project,
        &mut session,
        &config.permissions,
        config.revert_steps,
    )
    .await
}

/// 让模型给这句话起个短标题。只用来命名，不进会话、不给用户看。
///
/// 起不了就返回空串，不该因为命名失败影响对话。
#[tauri::command]
pub async fn agent_suggest_title(text: String) -> Result<String, String> {
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| "[agent] 还没有选模型".to_string())?;
    let request = crate::llm::ChatRequest {
        model: model.model.clone(),
        base_url: model.base_url.clone(),
        api_key: model.api_key.clone(),
        // 思考型模型会先想一段，64 全被它吃掉，正文一个字都出不来
        max_tokens: 512,
        thinking: false,
        // 指令要和内容待在同一条消息里。只写在 system 上会被当成耳边风，
        // 模型转头就按标注助手回答起用户的问题来
        system: "你只做一件事：给一句话起标题。永远不要回答那句话里的问题。".into(),
        turns: vec![crate::llm::wire::Turn {
            role: crate::llm::wire::Role::User,
            blocks: vec![crate::llm::wire::Block::Text(format!(
                "给下面这句话起一个不超过 20 字的短标题，作为一份标注会话的名字。
                 只输出标题本身：不要解释、不要引号、不要句号结尾、不要回答句子本身。
\                 不要出现「会话」「标题」「项目」这类词，要像个简短的名字，比如「补 person 框」。

---
{text}"
            ))],
        }],
        tools: Vec::new(),
    };
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    match crate::llm::send(&model.provider, &request, 30, &cancel, |_| {}).await {
        Ok(reply) => Ok(reply
            .text
            .trim()
            .trim_matches(['"', '「', '」'])
            .to_string()),
        // 冒到网页控制台：网页那边看不见 Rust 的 stderr
        Err(e) => Err(format!("[agent] 起标题没成功：{e}")),
    }
}

/// 把一批工具结果回填进会话，再跑下一轮。
///
/// 一次提交一轮里的全部结果：两条方言都要求 tool_result 紧跟在 tool_use 之后，
/// 拆开发会拼不出合法的请求。
#[tauri::command]
pub async fn agent_apply_tools(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, AgentRuntime>,
    project_id: String,
    session_id: String,
    outcomes: Vec<ToolOutcome>,
) -> Result<AgentTurn, String> {
    validate_project_id(&project_id)?;
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| "[agent] 还没有选模型".to_string())?
        .clone();

    let projects_dir = persist::get_projects_dir();
    let project =
        persist::read_project_config(&persist::project_cfg_path(&projects_dir, &project_id))?;

    let root = sessions_root();
    let mut session = persist::load_session(&root, &project_id, &session_id)?;
    for outcome in &outcomes {
        if !crate::llm::transcript::record_tool_result(
            &mut session,
            &outcome.tool_use_id,
            outcome.ok,
            outcome.output.clone(),
        ) {
            return Err(format!("[agent] 找不到工具调用：{}", outcome.tool_use_id));
        }
    }
    persist::save_session(&root, &mut session, config.revert_steps)?;

    let cancel = std::sync::Arc::clone(&runtime.cancel);
    cancel.store(false, std::sync::atomic::Ordering::Relaxed);
    run_turn(
        &app,
        &cancel,
        &model,
        &project,
        &mut session,
        &config.permissions,
        config.revert_steps,
    )
    .await
}
