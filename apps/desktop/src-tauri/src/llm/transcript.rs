//! 会话记录与线上消息的互转。
//!
//! 会话记录是给人看的：一条消息一件事。线上要的是另一种排法，连着的同角色要并起来、
//! 工具调用与它的结果要挂在同一个 assistant 轮次的前后。这层只换形状，不读不写盘。

use std::collections::HashMap;

use base64::Engine;

use crate::llm::wire::{Block, ChatReply, Role, Turn};
use crate::models::{AgentSession, AppError, SessionMessage, SessionToolCall};

/// 一张图编好之后的样子
pub struct ImagePayload {
    pub media_type: String,
    pub data_base64: String,
}

/// 读一张图，媒体类型按扩展名定。
pub fn read_image(path: &std::path::Path) -> Result<ImagePayload, AppError> {
    let bytes = std::fs::read(path).map_err(|e| {
        AppError::with(
            "agent.imageReadFailed",
            serde_json::json!({ "path": path.display().to_string(), "detail": e.to_string() }),
        )
    })?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let media_type = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        other => {
            return Err(AppError::with(
                "agent.imageTypeUnsupported",
                serde_json::json!({ "name": other }),
            ))
        }
    };
    Ok(ImagePayload {
        media_type: media_type.to_string(),
        data_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

/// 把会话摊成线上消息。`images` 按文件名给好，读盘不在这一层做。
///
/// `thinking` 不上线：跨轮次 Anthropic 不要求它，回传还得带签名，缺了反而报错。
pub fn to_turns(session: &AgentSession, images: &HashMap<String, ImagePayload>) -> Vec<Turn> {
    let mut out = Vec::new();
    for message in &session.messages {
        let role = if message.role == "assistant" {
            Role::Assistant
        } else {
            Role::User
        };
        let mut blocks = Vec::new();
        if !message.text.is_empty() {
            blocks.push(Block::Text(message.text.clone()));
        }
        for name in &message.images {
            match images.get(name) {
                // 文件名跟图一起说。图本身不带名字，一次带好几张时模型分不出哪张是哪张，
                // 工具里的 image 参数也就填不对
                Some(payload) => {
                    blocks.push(Block::Text(format!("图片 {name}")));
                    blocks.push(Block::Image {
                        media_type: payload.media_type.clone(),
                        data_base64: payload.data_base64.clone(),
                    });
                }
                // 会话里提过的图可能已经被删掉。不写一句，模型会当它还在那儿看
                None => blocks.push(Block::Text(format!("图片 {name}（这张已经读不到了）"))),
            }
        }
        if let Some(tool) = &message.tool {
            blocks.push(Block::ToolUse {
                id: tool.id.clone(),
                name: tool.name.clone(),
                input: tool.input.clone(),
            });
        }
        if blocks.is_empty() {
            continue;
        }
        out.push(Turn { role, blocks });

        // 跑过的工具要补一条结果，两条方言都要求它紧跟在调用之后
        if let Some(tool) = &message.tool {
            if !tool.output.is_empty() {
                out.push(Turn {
                    role: Role::User,
                    blocks: vec![Block::ToolResult {
                        tool_use_id: tool.id.clone(),
                        ok: tool.ok,
                        content: tool.output.clone(),
                    }],
                });
            }
        }
    }
    out
}

/// 把一次回答写进会话：一段话一条，一件工具调用一条。
///
/// 工具调用先记下来，`output` 留空表示还没跑。思考只挂在这一轮的第一条上；
/// 一轮只有思考也得留条记录，整条丢掉界面上就什么都不剩。
pub fn push_reply(session: &mut AgentSession, reply: &ChatReply, thinking_seconds: f32) {
    let at = chrono::Utc::now().to_rfc3339();
    let mut thinking = reply.thinking.clone();
    if !reply.text.is_empty() {
        session.messages.push(SessionMessage {
            role: "assistant".into(),
            text: reply.text.clone(),
            thinking: std::mem::take(&mut thinking),
            thinking_seconds,
            at: at.clone(),
            ..SessionMessage::default()
        });
    }
    for call in &reply.tool_calls {
        session.messages.push(SessionMessage {
            role: "assistant".into(),
            at: at.clone(),
            thinking: std::mem::take(&mut thinking),
            tool: Some(SessionToolCall {
                id: call.id.clone(),
                name: call.name.clone(),
                input: call.input.clone(),
                ..SessionToolCall::default()
            }),
            ..SessionMessage::default()
        });
    }
    if !thinking.is_empty() {
        session.messages.push(SessionMessage {
            role: "assistant".into(),
            thinking,
            thinking_seconds,
            at,
            ..SessionMessage::default()
        });
    }
}

/// 把一次工具执行的结果写回那条工具调用。
///
/// 找不到那条就报错：悄悄丢掉会让模型一直等一个永远不会来的结果。
pub fn record_tool_result(
    session: &mut AgentSession,
    tool_use_id: &str,
    ok: bool,
    output: String,
) -> bool {
    for message in session.messages.iter_mut() {
        if let Some(tool) = message.tool.as_mut() {
            if tool.id == tool_use_id {
                tool.ok = ok;
                tool.output = output;
                return true;
            }
        }
    }
    false
}

/// 打断那一轮：还没跑的工具就地判失败。
///
/// 入参可能是半截 JSON，交回前端只是一次无效往返；而留空更糟：
/// 两条方言都要求 tool_use 后面紧跟 tool_result，下一轮会拼不出合法请求。
pub fn fail_unrun_tools(session: &mut AgentSession, output: &str) {
    for message in session.messages.iter_mut() {
        if let Some(tool) = message.tool.as_mut() {
            if tool.output.is_empty() {
                tool.ok = false;
                tool.output = output.to_string();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SessionSnapshot;

    fn session_with(messages: Vec<SessionMessage>) -> AgentSession {
        AgentSession {
            id: "s".into(),
            project_id: "p".into(),
            messages,
            snapshots: vec![SessionSnapshot::default()],
            ..AgentSession::default()
        }
    }

    /// 工具调用与它的结果在记录里是一条，在线上是两条
    #[test]
    fn a_tool_message_becomes_a_use_and_a_result() {
        let session = session_with(vec![SessionMessage {
            role: "assistant".into(),
            tool: Some(SessionToolCall {
                id: "t1".into(),
                name: "annotation_add".into(),
                input: serde_json::json!({"x": 1}),
                ok: true,
                output: "加了 1 个".into(),
            }),
            ..SessionMessage::default()
        }]);

        let turns = to_turns(&session, &HashMap::new());
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0].role, Role::Assistant);
        assert!(matches!(turns[0].blocks[0], Block::ToolUse { .. }));
        assert_eq!(turns[1].role, Role::User);
        assert!(matches!(
            turns[1].blocks[0],
            Block::ToolResult { ok: true, .. }
        ));
    }

    /// 还没跑的工具不带结果，否则模型会以为已经有答案了
    #[test]
    fn an_unrun_tool_carries_no_result() {
        let session = session_with(vec![SessionMessage {
            role: "assistant".into(),
            tool: Some(SessionToolCall {
                id: "t1".into(),
                name: "annotation_add".into(),
                ..SessionToolCall::default()
            }),
            ..SessionMessage::default()
        }]);

        let turns = to_turns(&session, &HashMap::new());
        assert_eq!(turns.len(), 1);
    }

    /// 每张图前面都要带一行文件名。图本身不带名字，多图时模型分不出哪张是哪张
    #[test]
    fn each_image_is_labelled_with_its_filename() {
        let mut images = HashMap::new();
        images.insert(
            "a.jpg".to_string(),
            ImagePayload {
                media_type: "image/jpeg".into(),
                data_base64: "AAA".into(),
            },
        );
        let session = session_with(vec![SessionMessage {
            role: "user".into(),
            images: vec!["a.jpg".into()],
            ..SessionMessage::default()
        }]);

        let turns = to_turns(&session, &images);
        assert_eq!(turns.len(), 1, "只带图的消息也要成轮");
        assert!(
            matches!(&turns[0].blocks[0], Block::Text(t) if t.contains("a.jpg")),
            "文件名要说在图前面"
        );
        assert!(matches!(turns[0].blocks[1], Block::Image { .. }));
    }

    /// 回答里的工具调用各占一条消息，output 留空等前端去跑
    #[test]
    fn push_reply_records_text_and_tool_calls_apart() {
        let mut session = AgentSession::default();
        push_reply(
            &mut session,
            &ChatReply {
                text: "我来加一个".into(),
                tool_calls: vec![crate::llm::wire::ToolCall {
                    id: "t1".into(),
                    name: "annotation_add".into(),
                    input: serde_json::json!({}),
                }],
                cancelled: false,
                ..Default::default()
            },
            0.0,
        );

        assert_eq!(session.messages.len(), 2);
        assert!(session.messages[0].tool.is_none());
        let tool = session.messages[1].tool.as_ref().unwrap();
        assert_eq!(tool.id, "t1");
        assert!(tool.output.is_empty());
    }

    /// 只想不答的这一轮也要留下痕迹，整条丢掉界面上就什么都不剩
    #[test]
    fn a_thinking_only_reply_still_leaves_a_message() {
        let mut session = AgentSession::default();
        push_reply(
            &mut session,
            &ChatReply {
                thinking: "先看看图".into(),
                ..Default::default()
            },
            3.5,
        );

        assert_eq!(session.messages.len(), 1);
        assert!(session.messages[0].text.is_empty());
        assert_eq!(session.messages[0].thinking, "先看看图");
        assert_eq!(session.messages[0].thinking_seconds, 3.5);
    }

    /// 思考只挂在这一轮的第一条上，后面几条不再带
    #[test]
    fn thinking_attaches_only_to_the_first_message_of_the_reply() {
        let mut session = AgentSession::default();
        push_reply(
            &mut session,
            &ChatReply {
                thinking: "先想想".into(),
                tool_calls: vec![
                    crate::llm::wire::ToolCall {
                        id: "t1".into(),
                        name: "n".into(),
                        input: serde_json::json!({}),
                    },
                    crate::llm::wire::ToolCall {
                        id: "t2".into(),
                        name: "n".into(),
                        input: serde_json::json!({}),
                    },
                ],
                ..Default::default()
            },
            0.0,
        );

        assert_eq!(session.messages.len(), 2);
        assert_eq!(session.messages[0].thinking, "先想想");
        assert!(session.messages[1].thinking.is_empty());
    }
    /// 打断那轮：没跑的工具补上失败结果，跑过的原样不动
    #[test]
    fn interrupting_fails_only_the_unrun_tools() {
        let mut session = AgentSession::default();
        push_reply(
            &mut session,
            &ChatReply {
                text: String::new(),
                tool_calls: vec![
                    crate::llm::wire::ToolCall {
                        id: "done".into(),
                        name: "annotation_read".into(),
                        input: serde_json::json!({}),
                    },
                    crate::llm::wire::ToolCall {
                        id: "half".into(),
                        name: "annotation_add".into(),
                        // 打断时入参拼不全，落下来就是 Null
                        input: serde_json::Value::Null,
                    },
                ],
                cancelled: true,
                ..Default::default()
            },
            0.0,
        );
        record_tool_result(&mut session, "done", true, "读到了".into());

        fail_unrun_tools(&mut session, "被打断了");

        let turns = to_turns(&session, &HashMap::new());
        // 两条调用各自均有一条结果，下一轮才拼得出合法请求
        assert_eq!(turns.len(), 4);
        let done = session.messages[0].tool.as_ref().unwrap();
        assert!(done.ok);
        assert_eq!(done.output, "读到了");
        let half = session.messages[1].tool.as_ref().unwrap();
        assert!(!half.ok);
        assert_eq!(half.output, "被打断了");
    }

    /// 结果要按 id 写回那条调用，找不到时报错
    #[test]
    fn record_tool_result_fills_the_matching_call() {
        let mut session = AgentSession::default();
        push_reply(
            &mut session,
            &ChatReply {
                text: String::new(),
                tool_calls: vec![crate::llm::wire::ToolCall {
                    id: "t1".into(),
                    name: "n".into(),
                    input: serde_json::json!({}),
                }],
                cancelled: false,
                ..Default::default()
            },
            0.0,
        );

        assert!(record_tool_result(
            &mut session,
            "t1",
            false,
            "没权限".into()
        ));
        assert!(!record_tool_result(&mut session, "t2", true, "x".into()));
        let tool = session.messages[0].tool.as_ref().unwrap();
        assert!(!tool.ok);
        assert_eq!(tool.output, "没权限");
    }
}
