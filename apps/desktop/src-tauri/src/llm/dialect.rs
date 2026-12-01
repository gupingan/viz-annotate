//! 两条方言的组包与解包。
//!
//! [`PROVIDER_ANTHROPIC`] 走 Messages，[`PROVIDER_OPENAI`] 走 Chat Completions。
//! 分歧只在消息怎么排：Anthropic 把工具调用塞进 assistant 的内容里、工具结果塞进
//! user 的内容里；OpenAI 给工具调用一个 `tool_calls` 数组、工具结果各自一条
//! `role: "tool"`。块这一层是共同的。

use serde_json::{Value, json};

use crate::llm::wire::{Block, ChatReply, ChatRequest, Role, ToolCall, Turn};
use crate::models::{AppError, PROVIDER_ANTHROPIC, PROVIDER_OPENAI};

/// Anthropic 的接口版本号。固定值，跟着 Messages 的契约走
pub const ANTHROPIC_VERSION: &str = "2023-06-01";

/// 官方端点。`base_url` 留空时用它们
fn default_base(provider: &str) -> &'static str {
    match provider {
        PROVIDER_ANTHROPIC => "https://api.anthropic.com",
        _ => "https://api.openai.com",
    }
}

/// 服务根地址：补齐空缺、去掉结尾的 `/` 与 `/v1`。
///
/// 用户填进来的地址两种习惯都有，含不含 `/v1` 都要能落到这里，
/// 免得拼出 `/v1/v1/messages` 这种。
pub fn normalize_base(base_url: &str, provider: &str) -> String {
    let raw = if base_url.trim().is_empty() {
        default_base(provider)
    } else {
        base_url.trim()
    };
    raw.trim_end_matches('/')
        .trim_end_matches("/v1")
        .trim_end_matches('/')
        .to_string()
}

/// 一次调用的 HTTP 部分：方法、地址、请求头、请求体。
pub struct Wire {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Value,
}

/// 把方言无关的请求组装成线上格式。
pub fn build(provider: &str, req: &ChatRequest) -> Result<Wire, AppError> {
    let base = normalize_base(&req.base_url, provider);
    match provider {
        PROVIDER_ANTHROPIC => Ok(Wire {
            url: format!("{base}/v1/messages"),
            headers: vec![
                ("x-api-key".into(), req.api_key.clone()),
                ("anthropic-version".into(), ANTHROPIC_VERSION.into()),
                ("content-type".into(), "application/json".into()),
            ],
            body: {
                let mut body = json!({
                    "model": req.model,
                    "max_tokens": req.max_tokens,
                    "system": req.system,
                    "messages": anthropic_messages(&req.turns),
                "tools": req.tools.iter().map(|t| json!({
                    "name": t.name,
                    "description": t.description,
                    "input_schema": t.input_schema,
                })).collect::<Vec<_>>(),
                });
                // 只有 anthropic 有这个参数可带；给不支持的模型带上会被拒
                if req.thinking {
                    body["thinking"] = json!({"type": "adaptive"});
                }
                body
            },
        }),
        PROVIDER_OPENAI => {
            let mut body = json!({
                "model": req.model,
                "max_tokens": req.max_tokens,
                "messages": std::iter::once(json!({"role":"system","content":req.system}))
                    .chain(openai_messages(&req.turns))
                    .collect::<Vec<_>>(),
                "tools": req.tools.iter().map(|t| json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.input_schema,
                    },
                })).collect::<Vec<_>>(),
            });
            // 空串是不表态：让端点用它自己的默认，别把一个字段塞成无效值
            if !req.effort.is_empty() {
                body["reasoning_effort"] = Value::String(req.effort.clone());
            }
            Ok(Wire {
                url: format!("{base}/chat/completions"),
                headers: vec![
                    ("authorization".into(), format!("Bearer {}", req.api_key)),
                    ("content-type".into(), "application/json".into()),
                ],
                body,
            })
        }
        other => Err(AppError::with(
            "agent.unknownDialect",
            serde_json::json!({ "name": other }),
        )),
    }
}

/// 解响应体。解不出来就报错，不猜。
pub fn parse(provider: &str, body: &Value) -> Result<ChatReply, AppError> {
    match provider {
        PROVIDER_ANTHROPIC => parse_anthropic(body),
        PROVIDER_OPENAI => parse_openai(body),
        other => Err(AppError::with(
            "agent.unknownDialect",
            serde_json::json!({ "name": other }),
        )),
    }
}

// ======================== anthropic: Messages ========================

fn anthropic_block(block: &Block) -> Value {
    match block {
        Block::Text(text) => json!({"type": "text", "text": text}),
        Block::Image {
            media_type,
            data_base64,
        } => json!({
            "type": "image",
            "source": {"type": "base64", "media_type": media_type, "data": data_base64},
        }),
        Block::ToolUse { id, name, input } => {
            json!({"type": "tool_use", "id": id, "name": name, "input": input})
        }
        Block::ToolResult {
            tool_use_id,
            ok,
            content,
        } => json!({
            "type": "tool_result",
            "tool_use_id": tool_use_id,
            "content": content,
            "is_error": !ok,
        }),
    }
}

/// 连着的同角色轮次并成一条消息。
fn anthropic_messages(turns: &[Turn]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for turn in turns {
        let role = match turn.role {
            Role::User => "user",
            Role::Assistant => "assistant",
        };
        let blocks: Vec<Value> = turn.blocks.iter().map(anthropic_block).collect();
        match out.last_mut() {
            Some(last) if last["role"] == role => {
                last["content"]
                    .as_array_mut()
                    .expect("content 由本模块自己写，一定是数组")
                    .extend(blocks);
            }
            _ => out.push(json!({"role": role, "content": blocks})),
        }
    }
    out
}

fn parse_anthropic(body: &Value) -> Result<ChatReply, AppError> {
    let mut reply = ChatReply::default();
    let Some(blocks) = body["content"].as_array() else {
        return Err(AppError::with(
            "agent.noContent",
            serde_json::json!({ "body": body.to_string() }),
        ));
    };
    for block in blocks {
        match block["type"].as_str() {
            Some("text") => reply
                .text
                .push_str(block["text"].as_str().unwrap_or_default()),
            Some("thinking") => reply
                .thinking
                .push_str(block["thinking"].as_str().unwrap_or_default()),
            Some("tool_use") => reply.tool_calls.push(ToolCall {
                id: block["id"].as_str().unwrap_or_default().to_string(),
                name: block["name"].as_str().unwrap_or_default().to_string(),
                input: block["input"].clone(),
            }),
            // thinking 之类不认的块跳过，不因此作废整次回答
            _ => {}
        }
    }
    Ok(reply)
}

// ======================== openai: Chat Completions ========================

fn openai_messages(turns: &[Turn]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for turn in turns {
        match turn.role {
            Role::Assistant => {
                let mut text = String::new();
                let mut tool_calls = Vec::new();
                for block in &turn.blocks {
                    match block {
                        Block::Text(t) => {
                            if !text.is_empty() {
                                text.push('\n');
                            }
                            text.push_str(t);
                        }
                        Block::ToolUse { id, name, input } => tool_calls.push(json!({
                            "id": id,
                            "type": "function",
                            "function": {"name": name, "arguments": input.to_string()},
                        })),
                        _ => {}
                    }
                }
                let mut msg = json!({"role": "assistant"});
                msg["content"] = if text.is_empty() {
                    Value::Null
                } else {
                    Value::String(text)
                };
                if !tool_calls.is_empty() {
                    msg["tool_calls"] = Value::Array(tool_calls);
                }
                out.push(msg);
            }
            Role::User => {
                let mut content = Vec::new();
                for block in &turn.blocks {
                    match block {
                        Block::Text(t) => content.push(json!({"type": "text", "text": t})),
                        Block::Image {
                            media_type,
                            data_base64,
                        } => content.push(json!({
                            "type": "image_url",
                            "image_url": {"url": format!("data:{media_type};base64,{data_base64}")},
                        })),
                        // 工具结果各自一条，紧跟在带 tool_calls 的 assistant 之后
                        Block::ToolResult {
                            tool_use_id,
                            ok,
                            content,
                        } => out.push(json!({
                            "role": "tool",
                            "tool_call_id": tool_use_id,
                            "content": if *ok { content.clone() } else { format!("error: {content}") },
                        })),
                        // 工具调用只该出现在 assistant 那边，混进来的不发出去
                        Block::ToolUse { .. } => {}
                    }
                }
                // 只有一段文字时给字符串，有些实现不认数组
                if content.len() == 1 && content[0]["type"] == "text" {
                    out.push(json!({"role": "user", "content": content[0]["text"].clone()}));
                } else if !content.is_empty() {
                    out.push(json!({"role": "user", "content": content}));
                }
            }
        }
    }
    out
}

fn parse_openai(body: &Value) -> Result<ChatReply, AppError> {
    let msg = &body["choices"][0]["message"];
    if msg.is_null() {
        return Err(AppError::with(
            "agent.noChoices",
            serde_json::json!({ "body": body.to_string() }),
        ));
    }
    let mut reply = ChatReply::default();
    if let Some(text) = msg["content"].as_str() {
        reply.text.push_str(text);
    }
    // DeepSeek R1 这类自己会想，答案前带一段 reasoning_content
    if let Some(text) = msg["reasoning_content"].as_str() {
        reply.thinking.push_str(text);
    }
    for tc in msg["tool_calls"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        let args = tc["function"]["arguments"].as_str().unwrap_or("{}");
        reply.tool_calls.push(ToolCall {
            id: tc["id"].as_str().unwrap_or_default().to_string(),
            name: tc["function"]["name"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
            input: serde_json::from_str(args).unwrap_or(Value::Null),
        });
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm::wire::ToolSpec;

    fn request(turns: Vec<Turn>) -> ChatRequest {
        ChatRequest {
            model: "m".into(),
            base_url: "".into(),
            api_key: "k".into(),
            max_tokens: 512,
            thinking: false,
            effort: String::new(),
            system: "你是标注助手".into(),
            turns,
            tools: vec![ToolSpec {
                name: "annotation_add".into(),
                description: "新增标注".into(),
                input_schema: json!({"type": "object"}),
            }],
        }
    }

    /// 用户填的地址两种习惯都要认，不能拼出 /v1/v1
    #[test]
    fn normalizes_the_base_url() {
        assert_eq!(
            normalize_base("", PROVIDER_OPENAI),
            "https://api.openai.com"
        );
        assert_eq!(
            normalize_base("http://x:11434/v1", PROVIDER_OPENAI),
            "http://x:11434"
        );
        assert_eq!(
            normalize_base("http://x:11434/", PROVIDER_OPENAI),
            "http://x:11434"
        );
        assert_eq!(
            normalize_base("https://api.anthropic.com/v1", PROVIDER_ANTHROPIC),
            "https://api.anthropic.com"
        );
    }

    /// anthropic 把连续同角色并成一条，工具结果回到 user 那边
    #[test]
    fn anthropic_merges_adjacent_turns_of_one_role() {
        let wire = build(
            PROVIDER_ANTHROPIC,
            &request(vec![
                Turn {
                    role: Role::User,
                    blocks: vec![Block::Text("看这张图".into())],
                },
                Turn {
                    role: Role::Assistant,
                    blocks: vec![Block::ToolUse {
                        id: "t1".into(),
                        name: "annotation_add".into(),
                        input: json!({"label": "bus"}),
                    }],
                },
                Turn {
                    role: Role::Assistant,
                    blocks: vec![Block::Text("加好了".into())],
                },
            ]),
        )
        .unwrap();

        assert_eq!(wire.url, "https://api.anthropic.com/v1/messages");
        let msgs = wire.body["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 2, "两条 assistant 要并成一条");
        assert_eq!(msgs[1]["content"].as_array().unwrap().len(), 2);
        assert_eq!(wire.body["tools"][0]["input_schema"]["type"], "object");
    }

    /// openai 给工具结果单独一条 role: tool，内容里只留文字与图片
    #[test]
    fn openai_sends_each_tool_result_as_its_own_message() {
        let wire = build(
            PROVIDER_OPENAI,
            &request(vec![
                Turn {
                    role: Role::User,
                    blocks: vec![Block::Text("看图".into())],
                },
                Turn {
                    role: Role::Assistant,
                    blocks: vec![Block::ToolUse {
                        id: "t1".into(),
                        name: "annotation_add".into(),
                        input: json!({}),
                    }],
                },
                Turn {
                    role: Role::User,
                    blocks: vec![Block::ToolResult {
                        tool_use_id: "t1".into(),
                        ok: false,
                        content: "没权限".into(),
                    }],
                },
            ]),
        )
        .unwrap();

        assert_eq!(wire.url, "https://api.openai.com/chat/completions");
        let msgs = wire.body["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 4, "system + user + assistant + tool");
        assert_eq!(msgs[3]["role"], "tool");
        assert_eq!(msgs[3]["tool_call_id"], "t1");
        assert_eq!(msgs[3]["content"], "error: 没权限");
        assert_eq!(wire.body["tools"][0]["function"]["name"], "annotation_add");
    }

    /// 推理力度只有 openai 有字段：给了才发，空着就别占位
    #[test]
    fn only_openai_carries_the_reasoning_effort() {
        let mut req = request(vec![Turn {
            role: Role::User,
            blocks: vec![Block::Text("看".into())],
        }]);
        req.effort = "high".into();

        let wire = build(PROVIDER_OPENAI, &req).unwrap();
        assert_eq!(wire.body["reasoning_effort"], "high");

        let anthropic = build(PROVIDER_ANTHROPIC, &req).unwrap();
        assert!(
            anthropic.body.get("reasoning_effort").is_none(),
            "anthropic 没这个参数，带上只会被拒"
        );

        req.effort = String::new();
        let quiet = build(PROVIDER_OPENAI, &req).unwrap();
        assert!(
            quiet.body.get("reasoning_effort").is_none(),
            "空值表示不表态，交给端点默认"
        );
    }

    /// 两条方言都要能把自己那份响应解回同一个形状
    #[test]
    fn both_dialects_parse_back_to_one_shape() {
        let a = parse(
            PROVIDER_ANTHROPIC,
            &json!({"content": [
                {"type": "text", "text": "好"},
                {"type": "tool_use", "id": "t1", "name": "n", "input": {"x": 1}},
            ]}),
        )
        .unwrap();
        assert_eq!(a.text, "好");
        assert_eq!(a.tool_calls.len(), 1);
        assert_eq!(a.tool_calls[0].input["x"], 1);

        let b = parse(
            PROVIDER_OPENAI,
            &json!({"choices": [{"message": {
                "content": "好",
                "tool_calls": [{"id": "t1", "function": {"name": "n", "arguments": "{\"x\":1}"}}],
            }}]}),
        )
        .unwrap();
        assert_eq!(b.text, "好");
        assert_eq!(b.tool_calls.len(), 1);
        assert_eq!(b.tool_calls[0].input["x"], 1);
    }
}
