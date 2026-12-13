//! Agent 配置与本机会话的 Tauri 命令。
//!
//! 会话只在这台机器上，这里的命令一个都不碰云端。

use crate::models::{
    AgentConfig,
    AgentModel,
    AgentSession,
    AgentSessionSummary,
    AppError,
    Locale,
    ProbedModel,
    ProjectConfig,
    SessionAuditEntry,
    SessionMessage,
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
pub fn save_agent_config(config: AgentConfig) -> Result<(), AppError> {
    autopush::mark_agent();
    persist::save_agent(&config)
}

/// 列出一个项目的会话摘要，按更新时间倒序。
#[tauri::command]
pub fn list_agent_sessions(project_id: String) -> Result<Vec<AgentSessionSummary>, AppError> {
    persist::list_sessions(&sessions_root(), &project_id)
}

/// 新建一个会话。
#[tauri::command]
pub fn create_agent_session(project_id: String, title: String) -> Result<AgentSession, AppError> {
    let config = persist::load_agent();
    persist::create_session(&sessions_root(), &project_id, &title, config.revert_steps)
}

/// 读一个会话的完整内容。
#[tauri::command]
pub fn load_agent_session(project_id: String, session_id: String) -> Result<AgentSession, AppError> {
    persist::load_session(&sessions_root(), &project_id, &session_id)
}

/// 写一个会话的元信息、消息与回滚点。回滚点超出上限的会被裁掉，上限读自 agent.json。
///
/// 审计日志不从这里写：它只增不减，由各条会动到数据的命令自己追加。
#[tauri::command]
pub fn save_agent_session(mut session: AgentSession) -> Result<(), AppError> {
    let config = persist::load_agent();
    persist::save_session(&sessions_root(), &mut session, config.revert_steps)
}

/// 删掉一个会话。
#[tauri::command]
pub fn delete_agent_session(project_id: String, session_id: String) -> Result<(), AppError> {
    persist::delete_session(&sessions_root(), &project_id, &session_id)
}

/// 列出全部工具的声明与所需权限，给「工具」页签看。
#[tauri::command]
pub fn agent_list_tools() -> Vec<crate::llm::tools::ToolInfo> {
    crate::llm::tools::infos()
}

/// 追加审计记录。
///
/// 前端自己记的那些（权限判定）只能走这儿：[`persist::save_session`] 写的是元信息、
/// 消息与回滚点三份里的两份，审计是只增不减的流水，从整份保存里带不出去。
#[tauri::command]
pub fn agent_append_audit(
    project_id: String,
    session_id: String,
    entries: Vec<SessionAuditEntry>,
) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let root = sessions_root();
    for entry in &entries {
        persist::append_audit(&root, &project_id, &session_id, entry)?;
    }
    Ok(())
}

/// 撤销一个回滚点，把那一步动过的图写回 `before`。
///
/// 逻辑在 [`persist::revert_snapshot`]，这里只负责取全局路径。
#[tauri::command]
pub fn revert_agent_snapshot(
    project_id: String,
    session_id: String,
    at: String,
) -> Result<AgentSession, AppError> {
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

/// 回答语言跟着界面语言走。工具说明与提示词主体仍是中文，只有回给人看的句子换语言，
/// 否则英文界面下日志里全是中文。
fn reply_language_rule() -> &'static str {
    match persist::load_settings().locale {
        Locale::ZhCn => "回话用简体中文。\n",
        Locale::En => "Reply in English. Tool results you quote stay in their original wording.\n",
    }
}

/// 起会话名的两句指令：(system, 用户消息里的要求)。
///
/// 标题会显示在会话列表里，所以长度口径按语言分开给：中文按字，英文按词。
fn title_prompt() -> (&'static str, &'static str) {
    match persist::load_settings().locale {
        Locale::ZhCn => (
            "你只做一件事：给一句话起标题。永远不要回答那句话里的问题。",
            "给下面这句话起一个不超过 20 字的短标题，作为一份标注会话的名字。\n\
             只输出标题本身：不要解释、不要引号、不要句号结尾、不要回答句子本身。\n\
             不要出现「会话」「标题」「项目」这类词，要像个简短的名字，比如「补 person 框」。",
        ),
        Locale::En => (
            "You do one thing: give a sentence a title. Never answer the question it asks.",
            "Title the sentence below in at most 6 words, as a name for an annotation session.\n\
             Output the title only: no explanation, no quotes, no trailing period, and do not \
             answer the sentence itself.\n\
             Avoid words like \"session\", \"title\" or \"project\"; make it a terse name such as \
             \"Add person boxes\".",
        ),
    }
}

/// 系统提示词：项目身份、任务、标签表，加上有工具时的工具说明。
fn system_prompt(project: &ProjectConfig, tools: &[crate::llm::ToolSpec]) -> String {
    let mut prompt = format!(
        "你是图片标注助手，在标注工作区里帮人增删改标注。\n\
         项目：{}（id：{}）。任务：{}。\n\
         坐标一律用原图像素，左上角是原点，x 向右、y 向下。\n\
         改动要克制：只动用户要求的地方，不要连带重排别的标注。\n\
         {}\n\
         {}",
        project.name,
        project.id,
        task_name(&project.task),
        reply_language_rule(),
        label_table(&project.labels),
    );
    if !tools.is_empty() {
        prompt.push_str("\n\n你可以调用下面这些工具来改动标注：");
        for tool in tools {
            prompt.push_str(&format!("\n- {}：{}", tool.name, tool.description));
        }
        prompt.push_str(
            "\n回答「有没有标注」「有几个」「这条是什么」这类问题之前，一定要先调 annotation_read，\
             不要凭图上看到的猜，图上看不见的标注照样存在。\
             动手之前也要先读一次，改人工标过的标注尤其要读。\
             一次带了好几张图时，动标注的工具都要写明 image 是哪一张的文件名。\n\
             写文件名之前先调 image_list 查准，照它返回的那条逐字符抄。\
             用户口述的写法往往和盘上对不上：「a_b.jpg」和「a.b.jpg」是两张图，\
             按自己猜的那条动手会改错对象。\n\
             要问「哪些图还没标」「哪几张有 person」这类跨图的事，调一次 \
             image_list 带 with_status，别逐张读过来。\
             分割类工具一次只认一个概念短语，person and bus 只会匹配到其中一个，\
             两类都要就分开各调一次。\
             改坏了就调 revert_changes 撤回上一步，别自己反着做一遍。\
             标完了要打包就说一声，调 export_data 导出，包落在项目的 exports/ 下。\n\
             annotation_read 里的 selected 是当前图上选中的标注。\
             选中只活在当前图，切到别的图就没了，所以它只在 image 与 current_image \
             是同一张时才算数。用户说「选中的这条」「我框的这个」指的就是它们。\n\
             加标签的关键点定义时每个点都要给 x 与 y，照实物形状摆出来。\
             坐标 0~1 归一化，左上角是 (0,0)、x 向右、y 向下。\
             人的头在上脚在下、四肢张开，鞋就是鞋帮在后鞋尖在前。\
             摆成一圈看不出来骨架长什么样，那等于白建。",
        );
    }
    prompt
}

/// 标签表按「工具入参要填什么」排：id 就是 label_id 的值，关键点顺序即标注顺序。
fn label_table(labels: &[crate::models::LabelDef]) -> String {
    if labels.is_empty() {
        return "标签表：还没有。要加标注先调 label_add，把返回的 id 当 label_id 用。".to_string();
    }
    let mut out = String::from("标签表（label_id 就填「」里那串）：");
    for label in labels {
        out.push_str(&format!(
            "\n- 「{}」{} {}",
            label.id, label.name, label.color
        ));
        if let Some(defs) = label.keypoint_defs.as_ref().filter(|d| !d.is_empty()) {
            let names: Vec<&str> = defs.iter().map(|d| d.name.as_str()).collect();
            out.push_str(&format!(
                "\n  keypoints 按此顺序落：{}，没放的槽位填 null",
                names.join("、")
            ));
            let placed: Vec<String> = defs
                .iter()
                .filter_map(|d| match (d.x, d.y) {
                    (Some(x), Some(y)) => Some(format!("{}({:.2},{:.2})", d.name, x, y)),
                    _ => None,
                })
                .collect();
            if placed.is_empty() {
                out.push_str("\n  这个标签的关键点还没摆位置，预览看不出骨架形状");
            } else {
                out.push_str(&format!("\n  预览摆位（x,y 都是 0~1，左上原点）：{}", placed.join(" ")));
            }
        }
        if let Some(skeleton) = label.skeleton.as_ref().filter(|s| !s.is_empty()) {
            let pairs: Vec<String> = skeleton.iter().map(|[a, b]| format!("{a}-{b}")).collect();
            out.push_str(&format!(
                "\n  骨架连线（下标对着上面的关键点）：{}",
                pairs.join("、")
            ));
        }
    }
    out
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

/// 思考内容的流式事件。思考常常比正文长得多，不铺出来人只会看到一个不动的转圈
pub const AGENT_THINKING_EVENT: &str = "agent:thinking";

/// 打断那轮里没跑的工具，回填给模型的这句。与前端工具的结果同一种形态：纯文本。
///
/// 这句会随会话落盘，切语言也不会重写旧记录，所以与前端工具回话一样固定英文。
const INTERRUPTED_TOOL_OUTPUT: &str = "This step was interrupted and did not run.";
const CUT_TOOL_OUTPUT: &str =
    "This step did not run: the model was cut off part way through its arguments.";

/// 输出上限停在哪儿说清楚。端点报了实际用量就用实际数，没报只能拿配置顶上
fn truncation_error(model: &AgentModel, output_tokens: Option<u32>) -> AppError {
    // 这个参数没交上去，表单里那个数与这次停在哪儿无关，不能拿来说事
    if !model.send_max_tokens {
        return AppError::new("agent.truncatedNoCap");
    }
    let params = serde_json::json!({
        "tokens": output_tokens.unwrap_or(model.max_tokens),
        "max": model.max_tokens,
    });
    // 停在配置值以内的是端点自己的上限先到了，调大配置没有用
    if output_tokens.is_some_and(|tokens| tokens < model.max_tokens) {
        AppError::with("agent.truncatedAtModelLimit", params)
    } else {
        AppError::with("agent.truncated", params)
    }
}

/// 半截 JSON 的工具调用判失败。`input` 是 Null 只可能是入参没拼完
fn fail_cut_tools(session: &mut AgentSession, output: &str) {
    for message in session.messages.iter_mut() {
        if let Some(tool) = message.tool.as_mut() {
            if tool.output.is_empty() && tool.input.is_null() {
                tool.ok = false;
                tool.output = output.to_string();
            }
        }
    }
}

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
///
/// 读不到的跳过：`image_delete` 删掉的图还在历史消息里挂着，
/// 为一张图报错会让整段对话停在那里。
fn read_images(
    project: &ProjectConfig,
    session: &AgentSession,
) -> std::collections::HashMap<String, crate::llm::transcript::ImagePayload> {
    let mut out = std::collections::HashMap::new();
    for message in &session.messages {
        for name in &message.images {
            if out.contains_key(name) {
                continue;
            }
            let path = std::path::Path::new(&project.image_dir).join(name);
            if let Ok(payload) = crate::llm::transcript::read_image(&path) {
                out.insert(name.clone(), payload);
            }
        }
    }
    out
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
) -> Result<AgentTurn, AppError> {
    let payloads = read_images(project, session);
    let tools = crate::llm::tools::specs();
    let request = crate::llm::ChatRequest {
        model: model.model.clone(),
        base_url: model.base_url.clone(),
        api_key: model.api_key.clone(),
        max_tokens: model.max_tokens,
        send_max_tokens: model.send_max_tokens,
        thinking: model.thinking,
        effort: model.effort.clone(),
        system: system_prompt(project, &tools),
        turns: crate::llm::transcript::to_turns(session, &payloads),
        tools,
    };

    let pusher = app.clone();
    let started = std::time::Instant::now();
    // 流出来的文字另留一份。失败时已经到手的部分要落盘，
    // 否则这一轮在界面上和历史上都什么都不剩
    let streamed = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let sink = std::sync::Arc::clone(&streamed);
    let reply = crate::llm::send(&model.dialect, &request, 120, cancel, move |delta| {
        match &delta {
            crate::llm::wire::Delta::Text(text) => {
                sink.lock()
                    .expect("streamed text lock poisoned")
                    .push_str(text);
                let _ =
                    tauri::Emitter::emit(&pusher, crate::commands::agent::AGENT_DELTA_EVENT, text.clone());
            }
            crate::llm::wire::Delta::Thinking(text) => {
                let _ = tauri::Emitter::emit(
                    &pusher,
                    crate::commands::agent::AGENT_THINKING_EVENT,
                    text.clone(),
                );
            }
        }
    })
    .await;

    let reply = match reply {
        Ok(reply) => reply,
        Err(e) => {
            let partial = streamed.lock().expect("streamed text lock poisoned").clone();
            if !partial.is_empty() {
                crate::llm::transcript::push_reply(
                    session,
                    &crate::llm::wire::ChatReply {
                        text: partial,
                        ..Default::default()
                    },
                    started.elapsed().as_secs_f32(),
                );
                persist::save_session(&sessions_root(), session, revert_steps)?;
            }
            return Err(e);
        }
    };

    // 什么都没产出的这一轮不能静默收场：界面上只剩一个不动的转圈，人只会以为卡死了
    if !reply.cancelled && reply.text.is_empty() && reply.tool_calls.is_empty() {
        // 只想不答也是这一轮的产物，先留痕再报错
        if !reply.thinking.is_empty() {
            crate::llm::transcript::push_reply(session, &reply, started.elapsed().as_secs_f32());
            persist::save_session(&sessions_root(), session, revert_steps)?;
        }
        return Err(if reply.stop_reason.as_deref() == Some("max_tokens") {
            truncation_error(model, reply.output_tokens)
        } else {
            AppError::new("agent.emptyReply")
        });
    }

    // 被打断时到手的那部分照样留着，只是别为一片空白记一条
    if !reply.text.is_empty() || !reply.tool_calls.is_empty() || !reply.thinking.is_empty() {
        crate::llm::transcript::push_reply(session, &reply, started.elapsed().as_secs_f32());
        // 打断那轮的工具入参可能是半截 JSON，交回前端只是一次无效往返。
        // 就地判失败：两条方言都要求 tool_use 后面紧跟 tool_result，留空会让下一轮拼不出合法请求
        if reply.cancelled {
            crate::llm::transcript::fail_unrun_tools(session, INTERRUPTED_TOOL_OUTPUT);
        }
        // 输出上限截在工具入参中间时，这一轮同样没跑完：跑一半的调用就地判失败，
        // 剩下的照样交给前端，别把一次截断说成工具自己的参数错
        if reply.stop_reason.as_deref() == Some("max_tokens") {
            fail_cut_tools(session, CUT_TOOL_OUTPUT);
        }
        persist::save_session(&sessions_root(), session, revert_steps)?;
    }
    Ok(AgentTurn {
        tool_calls: if reply.cancelled {
            Vec::new()
        } else {
            pending_calls(session, permissions)
        },
        session: session.clone(),
    })
}

/// 发一轮消息给模型。
///
/// 用户那条先落盘，网络挂了也不丢。回答里的工具不代跑：改动要走前端的命令层
/// 才能进撤销栈、才能刷新画布，跑完再由 [`agent_apply_tools`] 把结果带回来。
#[tauri::command]
pub async fn agent_send_message(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, AgentRuntime>,
    project_id: String,
    session_id: String,
    text: String,
    images: Vec<String>,
) -> Result<AgentTurn, AppError> {
    validate_project_id(&project_id)?;
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| AppError::new("agent.noModelSelected"))?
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

/// 让模型给这句话起个短标题。只作显示名，不进会话、不给用户看。
///
/// 起不了就返回空串，不该因为命名失败影响对话。
#[tauri::command]
pub async fn agent_suggest_title(
    runtime: tauri::State<'_, AgentRuntime>,
    text: String,
) -> Result<String, AppError> {
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| AppError::new("agent.noModelSelected"))?;
    let (title_system, title_instruction) = title_prompt();
    let request = crate::llm::ChatRequest {
        model: model.model.clone(),
        base_url: model.base_url.clone(),
        api_key: model.api_key.clone(),
        // 思考型模型会先想一段，64 全被它吃掉，正文一个字都出不来
        max_tokens: 512,
        send_max_tokens: true,
        thinking: false,
        // 起名只要一句话，不该为它多花推理 token
        effort: String::new(),
        // 指令要和内容待在同一条消息里。只写在 system 上会被当成耳边风，
        // 模型转头就按标注助手回答起用户的问题来
        system: title_system.into(),
        turns: vec![crate::llm::wire::Turn {
            role: crate::llm::wire::Role::User,
            blocks: vec![crate::llm::wire::Block::Text(format!(
                "{title_instruction}\n\n---\n{text}"
            ))],
        }],
        tools: Vec::new(),
    };
    // 与对话共用一个中断位：停止键按下去，起名那次也一起收摊。
    // 不在这里复位，复位由下一轮对话开头做，否则会把刚按下的停止冲掉
    let cancel = std::sync::Arc::clone(&runtime.cancel);
    match crate::llm::send(&model.dialect, &request, 30, &cancel, |_| {}).await {
        Ok(reply) => Ok(reply
            .text
            .trim()
            .trim_matches(['"', '「', '」'])
            .to_string()),
        // 冒到网页控制台：网页那边看不见 Rust 的 stderr
        Err(e) => Err(AppError::detail("agent.titleFailed", e)),
    }
}

/// 问接口要模型清单。选模型 ID 走这一步，取输出上限也先问它。
///
/// 用界面上还没保存的那几项去问：改完先探后存，探的是改后的那套地址与密钥。
#[tauri::command]
pub async fn agent_probe_models(
    dialect: String,
    base_url: String,
    api_key: String,
) -> Result<Vec<ProbedModel>, AppError> {
    let wires = crate::llm::dialect::model_list(&dialect, &base_url, &api_key)?;
    for (at, wire) in wires.iter().enumerate() {
        let (status, body) = crate::llm::client::get(wire).await?;
        match status {
            200..=299 => {
                let value: serde_json::Value =
                    serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
                return Ok(crate::llm::dialect::parse_models(&value));
            }
            // 几处都问过了才说这个接口没开清单，别拿一条 404 当结论
            404 | 405 if at + 1 < wires.len() => continue,
            404 | 405 => return Err(AppError::new("agent.modelsUnsupported")),
            _ => return Err(probe_error(status, &body)),
        }
    }
    Err(AppError::new("agent.modelsUnsupported"))
}

/// 接口拒了这次探测。状态码与它自己那句话一起说
fn probe_error(status: u16, body: &str) -> AppError {
    let message = crate::llm::client::server_message(body);
    let detail: String = message.chars().take(160).collect();
    AppError::with(
        "agent.probeFailed",
        serde_json::json!({ "detail": format!("{status} {detail}") }),
    )
}

/// 拿一个不可能的输出上限问接口一句：连通性与它自己的上限一起问出来。
///
/// 交不交那个参数跟配置走：交，就靠超限值读出上限；不交，就发一条裸请求验连通，
/// 这时读不到上限。鉴权排在参数校验前面，拿到任何回答都说明地址与密钥是通的
#[tauri::command]
pub async fn agent_probe_chat(
    dialect: String,
    base_url: String,
    api_key: String,
    model: String,
    send_max_tokens: bool,
) -> Result<Option<u32>, AppError> {
    // 不可能的上限：发出去要么被拒并报出真实上限，要么被照自己的上限截
    const PROBE_MAX_TOKENS: u32 = 4_000_000;
    let request = crate::llm::ChatRequest {
        model,
        base_url,
        api_key,
        max_tokens: PROBE_MAX_TOKENS,
        // 不交时这个值只在包里被剔掉，填多大都一样
        send_max_tokens,
        thinking: false,
        effort: String::new(),
        system: String::new(),
        turns: vec![crate::llm::wire::Turn {
            role: crate::llm::wire::Role::User,
            blocks: vec![crate::llm::wire::Block::Text("。".into())],
        }],
        tools: Vec::new(),
    };
    let wire = crate::llm::dialect::build(&dialect, &request)?;
    let (status, body) = crate::llm::client::post(&wire).await?;
    if (200..300).contains(&status) {
        // 接口没拦这个上限：它按自己的上限往下截，拒词里没得读
        return Ok(None);
    }
    let message = crate::llm::client::server_message(&body);
    match crate::llm::dialect::output_limit_from_error(&message, PROBE_MAX_TOKENS) {
        Some(limit) if send_max_tokens => Ok(Some(limit)),
        _ => Err(probe_error(status, &body)),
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
) -> Result<AgentTurn, AppError> {
    validate_project_id(&project_id)?;
    let config = persist::load_agent();
    let model = config
        .models
        .iter()
        .find(|m| m.id == config.active_model)
        .ok_or_else(|| AppError::new("agent.noModelSelected"))?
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
            return Err(AppError::with(
                "agent.toolCallMissing",
                serde_json::json!({ "id": outcome.tool_use_id }),
            ));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{KeypointDef, LabelDef, SessionMessage, SessionToolCall};

    /// 空标签表要说清楚怎么加，模型不能自己编一个 label_id
    #[test]
    fn an_empty_label_table_points_at_label_add() {
        let text = label_table(&[]);
        assert!(text.contains("label_add"), "{text}");
    }

    /// label_id 要原样进提示词，工具里填的就是这一串
    #[test]
    fn the_table_carries_each_label_id_verbatim() {
        let labels = vec![LabelDef {
            id: "abc-123".into(),
            name: "person".into(),
            color: "#ef4444".into(),
            keypoint_defs: None,
            skeleton: None,
        }];

        let text = label_table(&labels);
        assert!(text.contains("abc-123"), "{text}");
        assert!(text.contains("person"), "{text}");
    }

    /// 关键点顺序就是标注顺序，骨架按下标连线，两样都要写进提示词
    #[test]
    fn keypoint_order_and_skeleton_are_both_listed() {
        let keypoint = |name: &str| KeypointDef {
            name: name.into(),
            color: "#ffffff".into(),
            x: None,
            y: None,
        };
        let labels = vec![LabelDef {
            id: "l1".into(),
            name: "pose".into(),
            color: "#000000".into(),
            keypoint_defs: Some(vec![keypoint("nose"), keypoint("tail")]),
            skeleton: Some(vec![[0, 1]]),
        }];

        let text = label_table(&labels);
        let nose = text.find("nose").expect("关键点名要进提示词");
        let tail = text.find("tail").expect("关键点名要进提示词");
        assert!(nose < tail, "顺序要跟定义一致：{text}");
        assert!(text.contains("0-1"), "骨架按下标连线：{text}");
    }

    /// 停在配置值以内是端点自己的上限先到了，报错不能让人去调大配置
    #[test]
    fn a_cut_below_the_configured_budget_blames_the_endpoint_limit() {
        let model = AgentModel {
            max_tokens: 131072,
            ..AgentModel::default()
        };
        let e = truncation_error(&model, Some(4096));
        assert_eq!(e.code, "agent.truncatedAtModelLimit");
        assert_eq!(e.params["tokens"], 4096);
        assert_eq!(e.params["max"], 131072);
    }

    /// 没报用量只能拿配置顶上，这条的出路是调大输出上限
    #[test]
    fn a_cut_at_the_configured_budget_points_at_the_setting() {
        let model = AgentModel {
            max_tokens: 8192,
            ..AgentModel::default()
        };
        assert_eq!(truncation_error(&model, Some(8192)).code, "agent.truncated");
        assert_eq!(truncation_error(&model, None).code, "agent.truncated");
    }

    /// 这个参数没交上去，表单里那个数与这次停在哪儿无关
    #[test]
    fn a_cut_when_the_cap_was_never_sent_blames_nothing() {
        let model = AgentModel {
            send_max_tokens: false,
            ..AgentModel::default()
        };
        assert_eq!(truncation_error(&model, Some(2048)).code, "agent.truncatedNoCap");
    }

    /// 半截 JSON 交回前端只会跑出一条缺参数的错，就地判失败；完好的调用不受影响
    #[test]
    fn a_half_written_tool_call_is_failed_in_place() {
        let tool = |input: serde_json::Value| SessionToolCall {
            id: "t".into(),
            name: "annotation_add".into(),
            input,
            ..SessionToolCall::default()
        };
        let mut session = AgentSession {
            messages: vec![
                SessionMessage {
                    role: "assistant".into(),
                    tool: Some(tool(serde_json::Value::Null)),
                    ..SessionMessage::default()
                },
                SessionMessage {
                    role: "assistant".into(),
                    tool: Some(tool(serde_json::json!({"image": "a.png"}))),
                    ..SessionMessage::default()
                },
            ],
            ..AgentSession::default()
        };

        fail_cut_tools(&mut session, "cut");

        let outputs: Vec<&str> = session
            .messages
            .iter()
            .map(|m| m.tool.as_ref().unwrap().output.as_str())
            .collect();
        assert_eq!(outputs, vec!["cut", ""]);
    }
}
