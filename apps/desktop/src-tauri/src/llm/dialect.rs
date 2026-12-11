//! 两条方言的组包与解包。
//!
//! [`DIALECT_ANTHROPIC`] 走 Messages，[`DIALECT_OPENAI`] 走 Chat Completions。
//! 分歧只在消息怎么排：Anthropic 把工具调用塞进 assistant 的内容里、工具结果塞进
//! user 的内容里；OpenAI 给工具调用一个 `tool_calls` 数组、工具结果各自一条
//! `role: "tool"`。块这一层是共同的。

use serde_json::{Value, json};

use crate::llm::wire::{Block, ChatReply, ChatRequest, Role, ToolCall, Turn};
use crate::models::{AppError, ProbedModel, DIALECT_ANTHROPIC, DIALECT_OPENAI};

/// Anthropic 的接口版本号。固定值，跟着 Messages 的契约走
pub const ANTHROPIC_VERSION: &str = "2023-06-01";

/// 官方端点。`base_url` 留空时用它们
fn default_base(dialect: &str) -> &'static str {
    match dialect {
        DIALECT_ANTHROPIC => "https://api.anthropic.com",
        _ => "https://api.openai.com",
    }
}

/// 服务根地址：补齐空缺、去掉结尾的 `/` 与 `/v1`。
///
/// 用户填进来的地址两种习惯都有，含不含 `/v1` 都要能落到这里，
/// 否则会拼出 `/v1/v1/messages` 这种。
pub fn normalize_base(base_url: &str, dialect: &str) -> String {
    let raw = if base_url.trim().is_empty() {
        default_base(dialect)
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

/// 鉴权头。发消息与列模型共用这一份，两条方言各认各的
pub fn auth_headers(dialect: &str, api_key: &str) -> Result<Vec<(String, String)>, AppError> {
    match dialect {
        DIALECT_ANTHROPIC => Ok(vec![
            ("x-api-key".into(), api_key.to_string()),
            ("anthropic-version".into(), ANTHROPIC_VERSION.into()),
        ]),
        DIALECT_OPENAI => Ok(vec![("authorization".into(), format!("Bearer {api_key}"))]),
        other => Err(AppError::with(
            "agent.unknownDialect",
            serde_json::json!({ "name": other }),
        )),
    }
}

/// 列模型的请求，按可能性排。body 用不上，留 Null。
///
/// 规范路径是 `/v1/models`，两条方言同一条。有的网关把两种方言挂在不同前缀下：
/// 对话在 `/anthropic/v1/messages`，清单在网关自己的根上，所以第一处不通就试第二处
pub fn model_list(dialect: &str, base_url: &str, api_key: &str) -> Result<Vec<Wire>, AppError> {
    let base = normalize_base(base_url, dialect);
    let headers = auth_headers(dialect, api_key)?;
    let mut urls = vec![format!("{base}/v1/models")];
    let at_root = format!("{}/v1/models", gateway_root(&base));
    if at_root != urls[0] {
        urls.push(at_root);
    }
    Ok(urls
        .into_iter()
        .map(|url| Wire {
            url,
            headers: headers.clone(),
            body: Value::Null,
        })
        .collect())
}

/// 网关自己的根：`https://x/anthropic` → `https://x`
fn gateway_root(base: &str) -> String {
    let (scheme, rest) = base.split_once("://").unwrap_or(("", base));
    let host = rest.split('/').next().unwrap_or(rest);
    if scheme.is_empty() {
        host.to_string()
    } else {
        format!("{scheme}://{host}")
    }
}

/// 厂商给单次输出上限用的字段名，按常见程度排。认出一个数字就停
const OUTPUT_LIMIT_KEYS: [&str; 5] = [
    "max_output_tokens",
    "max_completion_tokens",
    "max_tokens",
    "max_new_tokens",
    "top_provider.max_completion_tokens",
];

/// 按 `a.b.c` 一层层取字段
fn dig<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(value, |at, key| at.get(key))
}

/// 报错里说上限的几种说法。bool 是数字在这句话之后还是之前
const LIMIT_PHRASES: [(&str, bool); 7] = [
    ("out of supported range", true),
    ("maximum of", true),
    ("at most", true),
    ("equal to", true),
    ("<=", true),
    ("the maximum allowed", false),
    ("which is the maximum", false),
];

/// 从接口的拒词里认它自己的输出上限。
///
/// 各家写法不一，按说法逐条认，认不出就返回 None。`sent` 是我们发出去的
/// 不可能值，报错里被拒的那个数是它，不是上限
pub fn output_limit_from_error(message: &str, sent: u32) -> Option<u32> {
    let lower = message.to_ascii_lowercase();
    if !["max_tokens", "max_completion_tokens", "max_output_tokens"]
        .iter()
        .any(|key| lower.contains(key))
    {
        return None;
    }
    LIMIT_PHRASES
        .iter()
        .filter_map(|(phrase, number_follows)| {
            let at = lower.find(phrase)?;
            let around = if *number_follows {
                &message[at + phrase.len()..]
            } else {
                &message[..at]
            };
            numbers(around)
                .into_iter()
                .filter(|candidate| in_limit_band(*candidate, sent))
                .max()
        })
        .max()
}

/// 上限的合理区间：比发出去的不可能值小，也小到不会把日期之类的数字认进来
fn in_limit_band(candidate: u32, sent: u32) -> bool {
    candidate > 0 && candidate < sent && candidate < 10_000_000
}

/// 抽出一串数字。`131,072` 这种带分隔符的算一个
fn numbers(text: &str) -> Vec<u32> {
    let mut out = Vec::new();
    let mut current = String::new();
    for c in text.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_digit() || (c == ',' && !current.is_empty()) {
            current.push(c);
        } else if !current.is_empty() {
            let digits: String = current.chars().filter(|c| c.is_ascii_digit()).collect();
            if let Ok(number) = digits.parse::<u32>() {
                out.push(number);
            }
            current.clear();
        }
    }
    out
}

/// 认模型清单。`data` 是两条方言的规范字段，`models` 是一部分网关的写法
pub fn parse_models(value: &Value) -> Vec<ProbedModel> {
    let rows = value["data"]
        .as_array()
        .or_else(|| value["models"].as_array());
    rows.map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|row| {
            let id = row["id"].as_str().or_else(|| row["name"].as_str())?;
            Some(ProbedModel {
                id: id.to_string(),
                // 上下文长度是另一个量，不往输出上限里填
                max_output_tokens: OUTPUT_LIMIT_KEYS.iter().find_map(|key| {
                    let tokens = dig(row, key)?.as_u64()?;
                    u32::try_from(tokens).ok()
                }),
            })
        })
        .collect()
}

/// 把方言无关的请求组装成线上格式。
pub fn build(dialect: &str, req: &ChatRequest) -> Result<Wire, AppError> {
    let base = normalize_base(&req.base_url, dialect);
    match dialect {
        DIALECT_ANTHROPIC => Ok(Wire {
            url: format!("{base}/v1/messages"),
            headers: {
                let mut headers = auth_headers(DIALECT_ANTHROPIC, &req.api_key)?;
                headers.push(("content-type".into(), "application/json".into()));
                headers
            },
            body: {
                let mut body = json!({
                    "model": req.model,
                    "max_tokens": req.max_tokens,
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
                prune(&mut body, req);
                body
            },
        }),
        DIALECT_OPENAI => {
            let mut messages = Vec::new();
            if !req.system.is_empty() {
                messages.push(json!({"role": "system", "content": req.system}));
            }
            messages.extend(openai_messages(&req.turns));
            let mut body = json!({
                "model": req.model,
                "max_tokens": req.max_tokens,
                "messages": messages,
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
            prune(&mut body, req);
            Ok(Wire {
                url: format!("{base}/v1/chat/completions"),
                headers: {
                    let mut headers = auth_headers(DIALECT_OPENAI, &req.api_key)?;
                    headers.push(("content-type".into(), "application/json".into()));
                    headers
                },
                body,
            })
        }
        other => Err(AppError::with(
            "agent.unknownDialect",
            serde_json::json!({ "name": other }),
        )),
    }
}

/// 用不上的键有的端点直接拒：空的不带，说好不交的也不带
fn prune(body: &mut Value, req: &ChatRequest) {
    let Some(object) = body.as_object_mut() else {
        return;
    };
    if req.system.is_empty() {
        object.remove("system");
    }
    if req.tools.is_empty() {
        object.remove("tools");
    }
    if !req.send_max_tokens {
        object.remove("max_tokens");
    }
}

/// 解响应体。解不出来就报错，不猜。
pub fn parse(dialect: &str, body: &Value) -> Result<ChatReply, AppError> {
    match dialect {
        DIALECT_ANTHROPIC => parse_anthropic(body),
        DIALECT_OPENAI => parse_openai(body),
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
            send_max_tokens: true,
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
            normalize_base("", DIALECT_OPENAI),
            "https://api.openai.com"
        );
        assert_eq!(
            normalize_base("http://x:11434/v1", DIALECT_OPENAI),
            "http://x:11434"
        );
        assert_eq!(
            normalize_base("http://x:11434/", DIALECT_OPENAI),
            "http://x:11434"
        );
        assert_eq!(
            normalize_base("https://api.anthropic.com/v1", DIALECT_ANTHROPIC),
            "https://api.anthropic.com"
        );
    }

    /// 列模型两条方言同一条路径，鉴权头各带各的
    #[test]
    fn builds_the_model_list_request() {
        let anthropic = model_list(DIALECT_ANTHROPIC, "https://x/v1", "k").unwrap();
        assert_eq!(anthropic.len(), 1);
        assert_eq!(anthropic[0].url, "https://x/v1/models");
        assert!(anthropic[0]
            .headers
            .iter()
            .any(|(key, value)| key == "x-api-key" && value == "k"));

        let openai = model_list(DIALECT_OPENAI, "https://x/v1", "k").unwrap();
        assert_eq!(openai[0].url, "https://x/v1/models");
        assert!(openai[0]
            .headers
            .iter()
            .any(|(key, value)| key == "authorization" && value == "Bearer k"));
    }

    /// 方言挂在前缀下时，清单在网关自己的根上，两个地方都问
    #[test]
    fn lists_the_gateway_root_when_the_dialect_sits_under_a_prefix() {
        let wires = model_list(DIALECT_ANTHROPIC, "https://x/anthropic", "k").unwrap();
        let urls: Vec<&str> = wires.iter().map(|wire| wire.url.as_str()).collect();
        assert_eq!(
            urls,
            vec!["https://x/anthropic/v1/models", "https://x/v1/models"]
        );
    }

    /// 说好不交的参数一个字都不带，两条方言都是
    #[test]
    fn drops_max_tokens_when_the_config_says_not_to_send_it() {
        let mut req = request(vec![Turn {
            role: Role::User,
            blocks: vec![Block::Text("标一下".into())],
        }]);
        req.send_max_tokens = false;
        for dialect in [DIALECT_ANTHROPIC, DIALECT_OPENAI] {
            let wire = build(dialect, &req).unwrap();
            assert!(wire.body.get("max_tokens").is_none(), "{dialect} 还带着这个键");
        }
    }

    /// 输出上限各家给的字段名不一样，按表认；上下文长度不往里填
    #[test]
    fn reads_the_model_list() {
        let list = parse_models(&json!({
            "data": [
                {"id": "m1", "max_output_tokens": 64000},
                {"id": "m2", "max_completion_tokens": 4096, "context_length": 200000},
                {"id": "m3", "top_provider": {"max_completion_tokens": 8192}},
                {"id": "m4", "context_length": 32768}
            ]
        }));
        let limits: Vec<Option<u32>> = list.iter().map(|m| m.max_output_tokens).collect();
        assert_eq!(limits, vec![Some(64000), Some(4096), Some(8192), None]);
    }

    /// 一部分网关把清单放在 `models` 里，ID 叫 `name`
    #[test]
    fn reads_the_gateway_model_list_shape() {
        let list = parse_models(&json!({"models": [{"name": "m1"}]}));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "m1");
    }

    /// 各家把上限写在拒词里的说法不一样，按表认
    #[test]
    fn reads_the_output_limit_out_of_the_rejection() {
        let sent = 4_000_000;
        assert_eq!(
            output_limit_from_error("'max_tokens' 4000000 is out of supported range (0, 131072]", sent),
            Some(131072)
        );
        assert_eq!(
            output_limit_from_error(
                "max_tokens: 4000000 > 131072, which is the maximum allowed for this model",
                sent
            ),
            Some(131072)
        );
        assert_eq!(
            output_limit_from_error(
                "max_tokens too large, this model supports at most 131072 output tokens",
                sent
            ),
            Some(131072)
        );
        assert_eq!(
            output_limit_from_error("max_tokens must be less than or equal to 32,000", sent),
            Some(32000)
        );
    }

    /// 拒词里没说上限就返回 None，宁可没有也别猜一个
    #[test]
    fn keeps_quiet_when_the_rejection_says_nothing() {
        let sent = 4_000_000;
        assert_eq!(
            output_limit_from_error("model gpt-4o does not support max_tokens", sent),
            None
        );
        assert_eq!(output_limit_from_error("Invalid API Key", sent), None);
    }

    /// anthropic 把连续同角色并成一条，工具结果回到 user 那边
    #[test]
    fn anthropic_merges_adjacent_turns_of_one_role() {
        let wire = build(
            DIALECT_ANTHROPIC,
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
            DIALECT_OPENAI,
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

        assert_eq!(wire.url, "https://api.openai.com/v1/chat/completions");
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

        let wire = build(DIALECT_OPENAI, &req).unwrap();
        assert_eq!(wire.body["reasoning_effort"], "high");

        let anthropic = build(DIALECT_ANTHROPIC, &req).unwrap();
        assert!(
            anthropic.body.get("reasoning_effort").is_none(),
            "anthropic 没这个参数，带上只会被拒"
        );

        req.effort = String::new();
        let quiet = build(DIALECT_OPENAI, &req).unwrap();
        assert!(
            quiet.body.get("reasoning_effort").is_none(),
            "空值表示不表态，交给端点默认"
        );
    }

    /// 两条方言都要能把自己那份响应解回同一个形状
    #[test]
    fn both_dialects_parse_back_to_one_shape() {
        let a = parse(
            DIALECT_ANTHROPIC,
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
            DIALECT_OPENAI,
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
