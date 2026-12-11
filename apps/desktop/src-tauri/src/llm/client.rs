//! 发请求、收流。
//!
//! 裸 HTTP：Rust 侧没有官方 SDK，走 reqwest。不发 temperature 这类采样参数，
//! 新一些的 Claude 模型收到会 400。
//!
//! 走流式：文字一段段送出去，人不用盯着一个静止的框等。`cancel` 一置位就停，
//! 已经到手的文字照样返回。

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::Value;

use crate::llm::dialect;
use crate::llm::wire::{ChatReply, ChatRequest, Delta, ToolCall};
use crate::models::AppError;

/// 发一个 GET，状态码与响应原文交出去。列模型用它
pub async fn get(wire: &dialect::Wire) -> Result<(u16, String), AppError> {
    raw(reqwest::Method::GET, wire).await
}

/// 发一个 JSON POST，状态码与响应原文交出去。
///
/// 400 也是这一步要读的答案：探输出上限时，拒词里写着接口自己的上限
pub async fn post(wire: &dialect::Wire) -> Result<(u16, String), AppError> {
    raw(reqwest::Method::POST, wire).await
}

async fn raw(method: reqwest::Method, wire: &dialect::Wire) -> Result<(u16, String), AppError> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| AppError::detail("agent.requestFailed", e))?;
    let mut request = client.request(method, &wire.url);
    for (key, value) in &wire.headers {
        request = request.header(key.as_str(), value.as_str());
    }
    if !wire.body.is_null() {
        request = request.json(&wire.body);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| AppError::detail("agent.endpointUnreachable", e))?;
    let status = resp.status().as_u16();
    let text = resp
        .text()
        .await
        .map_err(|e| AppError::detail("agent.readFailed", e))?;
    Ok((status, text))
}

/// 调一次模型。
///
/// `on_delta` 在每段思考或文字到手时被调用；`cancel` 置位就收摊。
/// `timeout_secs` 是等响应头的上限，也是流里相邻两个数据块的上限；
/// 数据一直在到就不算超时，慢但活着的长回答不会被总截止线误杀。
pub async fn send(
    dialect: &str,
    req: &ChatRequest,
    timeout_secs: u64,
    cancel: &AtomicBool,
    mut on_delta: impl FnMut(Delta) + Send,
) -> Result<ChatReply, AppError> {
    let mut wire = dialect::build(dialect, req)?;
    // 开了流，响应就不再是那份完整的 JSON
    wire.body["stream"] = Value::Bool(true);
    // 空数组有的端点直接拒，没工具就不带这个键
    if req.tools.is_empty() {
        wire.body.as_object_mut().map(|o| o.remove("tools"));
    }

    // 不设总截止线：读体靠 read_timeout 逐块判，数据一直在到就不算超时，
    // 慢但活着的长回答不会被总限时误杀
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(timeout_secs.max(1)))
        .build()
        .map_err(|e| AppError::detail("agent.requestFailed", e))?;

    let mut request = client.post(&wire.url);
    for (key, value) in &wire.headers {
        request = request.header(key.as_str(), value.as_str());
    }
    let resp = request
        .json(&wire.body)
        .send()
        .await
        .map_err(|e| read_err(&e, timeout_secs))?;
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.map_err(|e| AppError::detail("agent.readFailed", e))?;
        return Err(AppError::with(
            "agent.apiError",
            serde_json::json!({ "status": status.as_u16(), "body": server_message(&text) }),
        ));
    }

    // 有的代理不认 stream，照样给一份完整 JSON。按 content-type 分岔，别把这种响应当成空回答静默丢弃
    let is_json = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.contains("json"))
        .unwrap_or(false);
    if is_json {
        let text = resp.text().await.map_err(|e| AppError::detail("agent.readFailed", e))?;
        let body: Value = serde_json::from_str(&text).map_err(|e| {
            AppError::with(
                "agent.badResponse",
                serde_json::json!({ "detail": e.to_string(), "body": text }),
            )
        })?;
        return dialect::parse(dialect, &body);
    }

    let mut acc = Accumulator::new(dialect);
    let mut buffer = String::new();
    let mut stream = resp.bytes_stream();
    loop {
        if cancel.load(Ordering::Relaxed) {
            acc.reply.cancelled = true;
            break;
        }
        let chunk = match stream.next().await {
            None => break,
            Some(chunk) => chunk.map_err(|e| read_err(&e, timeout_secs))?,
        };
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        // SSE 一行一条，行末可能是 \r\n
        while let Some(end) = buffer.find('\n') {
            let line = buffer[..end].trim_end_matches('\r').to_string();
            buffer.drain(..=end);
            if let Some(delta) = acc.feed(&line) {
                on_delta(delta);
            }
        }
    }
    // 流里的报错也是回答。吞掉它这一轮就成了一次成功的空回答，界面上只剩安静
    if let Some(message) = acc.error.take() {
        return Err(AppError::with(
            "agent.streamError",
            serde_json::json!({ "body": message }),
        ));
    }
    Ok(acc.finish())
}

/// 读失败分两种：整段静默到超时按空闲报，其余按流断报。
/// 超时不写成「请求失败」，人看到「没新数据」才知道是端点慢而不是没连上
fn read_err(e: &reqwest::Error, secs: u64) -> AppError {
    if e.is_timeout() {
        AppError::with("agent.streamIdle", serde_json::json!({ "secs": secs }))
    } else {
        AppError::detail("agent.streamBroken", e)
    }
}

/// 从流里的错误对象取人看得懂的那句。两家的形状不同，都拿不到就贴原样。
fn error_text(value: &Value) -> String {
    value["error"]["message"]
        .as_str()
        .or_else(|| value["error"].as_str())
        .or_else(|| value["message"].as_str())
        .map(|text| text.chars().take(400).collect())
        .unwrap_or_else(|| value.to_string().chars().take(400).collect())
}

/// 服务端的报错信息。错误体形状各家不同，都拿不到就贴原样。
/// 探接口的那几步也要读它
pub(crate) fn server_message(text: &str) -> String {
    match serde_json::from_str::<Value>(text) {
        Ok(value) => error_text(&value),
        Err(_) => text.chars().take(400).collect(),
    }
}

/// 一条 SSE 行进来，攒出一次回答。
///
/// 两家的事件形状不同，这里各认各的；都不认的行直接丢掉，不因此作废整次回答。
struct Accumulator {
    dialect: String,
    reply: ChatReply,
    /// 流里带出来的报错。有它这次调用就按失败算，不能变成空回答
    error: Option<String>,
    /// openai 的 tool_calls 按 index 分片，arguments 是一段段到的
    tool_parts: Vec<ToolPart>,
}

#[derive(Default)]
struct ToolPart {
    id: String,
    name: String,
    arguments: String,
}

impl Accumulator {
    fn new(dialect: &str) -> Self {
        Self {
            dialect: dialect.to_string(),
            reply: ChatReply::default(),
            error: None,
            tool_parts: Vec::new(),
        }
    }

    /// 喂一行。这一行带出新内容就返回它
    fn feed(&mut self, line: &str) -> Option<Delta> {
        let payload = line.strip_prefix("data:")?.trim();
        if payload.is_empty() || payload == "[DONE]" {
            return None;
        }
        let value: Value = serde_json::from_str(payload).ok()?;
        if self.dialect == crate::models::DIALECT_ANTHROPIC {
            self.feed_anthropic(&value)
        } else {
            self.feed_openai(&value)
        }
    }

    fn feed_anthropic(&mut self, value: &Value) -> Option<Delta> {
        match value["type"].as_str()? {
            "content_block_delta" => {
                let delta = &value["delta"];
                match delta["type"].as_str()? {
                    "thinking_delta" => {
                        let text = delta["thinking"].as_str()?;
                        self.reply.thinking.push_str(text);
                        return Some(Delta::Thinking(text.to_string()));
                    }
                    "text_delta" => {
                        let text = delta["text"].as_str()?;
                        self.reply.text.push_str(text);
                        return Some(Delta::Text(text.to_string()));
                    }
                    "input_json_delta" => {
                        let index = value["index"].as_u64().unwrap_or(0) as usize;
                        let part = self.tool_parts.get_mut(index)?;
                        part.arguments.push_str(delta["partial_json"].as_str()?);
                    }
                    _ => {}
                }
            }
            "content_block_start" => {
                let block = &value["content_block"];
                if block["type"] == "tool_use" {
                    let index = value["index"].as_u64().unwrap_or(0) as usize;
                    while self.tool_parts.len() <= index {
                        self.tool_parts.push(ToolPart::default());
                    }
                    let part = &mut self.tool_parts[index];
                    part.id = block["id"].as_str().unwrap_or_default().to_string();
                    part.name = block["name"].as_str().unwrap_or_default().to_string();
                }
            }
            // 结束原因在这条里。被 max_tokens 截断时正文可能一个字都没出，得靠它说明
            "message_delta" => {
                if let Some(reason) = value["delta"]["stop_reason"].as_str() {
                    self.reply.stop_reason = Some(reason.to_string());
                }
                if let Some(tokens) = value["usage"]["output_tokens"].as_u64() {
                    self.reply.output_tokens = Some(tokens as u32);
                }
            }
            // 代理把报错也走流发回来，形状与正常事件同级
            "error" => {
                self.error = Some(error_text(value));
            }
            _ => {}
        }
        None
    }

    fn feed_openai(&mut self, value: &Value) -> Option<Delta> {
        if value.get("choices").is_none() && value.get("error").is_some() {
            self.error = Some(error_text(value));
            return None;
        }
        if let Some(reason) = value["choices"][0]["finish_reason"].as_str() {
            self.reply.stop_reason = Some(reason.to_string());
        }
        if let Some(tokens) = value["usage"]["completion_tokens"].as_u64() {
            self.reply.output_tokens = Some(tokens as u32);
        }
        let delta = &value["choices"][0]["delta"];
        // DeepSeek R1 这类自己会想，答案前带一段 reasoning_content
        let mut thinking = None;
        if let Some(text) = delta["reasoning_content"].as_str() {
            if !text.is_empty() {
                self.reply.thinking.push_str(text);
                thinking = Some(Delta::Thinking(text.to_string()));
            }
        }
        if let Some(text) = delta["content"].as_str() {
            if !text.is_empty() {
                self.reply.text.push_str(text);
                return Some(Delta::Text(text.to_string()));
            }
        }
        if thinking.is_some() {
            return thinking;
        }
        for call in delta["tool_calls"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let index = call["index"].as_u64().unwrap_or(0) as usize;
            while self.tool_parts.len() <= index {
                self.tool_parts.push(ToolPart::default());
            }
            let part = &mut self.tool_parts[index];
            if let Some(id) = call["id"].as_str() {
                part.id = id.to_string();
            }
            if let Some(name) = call["function"]["name"].as_str() {
                part.name = name.to_string();
            }
            if let Some(args) = call["function"]["arguments"].as_str() {
                part.arguments.push_str(args);
            }
        }
        None
    }

    fn finish(mut self) -> ChatReply {
        self.reply.tool_calls = self
            .tool_parts
            .into_iter()
            .filter(|p| !p.name.is_empty())
            .map(|p| ToolCall {
                id: p.id,
                name: p.name,
                // 空入参是「这个工具不要参数」，不是解析失败；解析失败才是半截 JSON
                input: if p.arguments.is_empty() {
                    Value::Object(Default::default())
                } else {
                    serde_json::from_str(&p.arguments).unwrap_or(Value::Null)
                },
            })
            .collect();
        self.reply
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc(dialect: &str) -> Accumulator {
        Accumulator::new(dialect)
    }

    /// anthropic 的文字是 text_delta，工具入参是一段段 JSON 拼起来的
    #[test]
    fn accumulates_anthropic_text_and_tool_input() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        for line in [
            r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"annotation_add"}}"#,
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"a\":"}}"#,
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"1}"}}"#,
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"好"}}"#,
            r#"data: [DONE]"#,
        ] {
            a.feed(line);
        }
        let reply = a.finish();
        assert_eq!(reply.text, "好");
        assert_eq!(reply.tool_calls.len(), 1);
        assert_eq!(reply.tool_calls[0].id, "t1");
        assert_eq!(reply.tool_calls[0].input["a"], 1);
    }

    /// openai 的文字与工具分片各自到，最后统一拼回
    #[test]
    fn accumulates_openai_text_and_tool_calls() {
        let mut a = acc(crate::models::DIALECT_OPENAI);
        let mut got = Vec::new();
        for line in [
            r#"data: {"choices":[{"delta":{"content":"你"}}]}"#,
            r#"data: {"choices":[{"delta":{"content":"好"}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"t1","function":{"name":"n","arguments":"{\"x\":"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"2}"}}]}}]}"#,
            r#"data: [DONE]"#,
        ] {
            if let Some(d) = a.feed(line) {
                got.push(d);
            }
        }
        let reply = a.finish();
        assert_eq!(got, vec![Delta::Text("你".into()), Delta::Text("好".into())]);
        assert_eq!(reply.text, "你好");
        assert_eq!(reply.tool_calls.len(), 1);
        assert_eq!(reply.tool_calls[0].input["x"], 2);
    }

    /// 不认的行丢掉，不作废整次回答
    #[test]
    fn ignores_lines_it_does_not_know() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        assert_eq!(a.feed("event: ping"), None);
        assert_eq!(a.feed("data: {not json"), None);
        assert_eq!(a.feed(r#"data: {"type":"message_stop"}"#), None);
    }

    /// 两家的错误体都要能取出人看得懂的那句
    #[test]
    fn reads_the_server_message_out_of_either_shape() {
        assert_eq!(
            server_message(r#"{"error":{"message":"max_tokens too large"}}"#),
            "max_tokens too large"
        );
        assert_eq!(
            server_message(r#"{"type":"error","error":{"message":"invalid x-api-key"}}"#),
            "invalid x-api-key"
        );
        assert_eq!(server_message("boom"), "boom");
    }

    /// 思考与正文分开送，结束原因与实际用量单独收
    #[test]
    fn streams_thinking_and_text_apart_and_keeps_the_stop_reason() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        assert_eq!(
            a.feed(r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"想一想"}}"#),
            Some(Delta::Thinking("想一想".into()))
        );
        assert_eq!(
            a.feed(r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"答案"}}"#),
            Some(Delta::Text("答案".into()))
        );
        assert_eq!(
            a.feed(r#"data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":4096}}"#),
            None
        );
        assert_eq!(a.reply.stop_reason.as_deref(), Some("max_tokens"));
        assert_eq!(a.reply.output_tokens, Some(4096));
    }

    /// 流里的报错要留下来，不能让它变成一次成功的空回答
    #[test]
    fn keeps_an_anthropic_error_event_out_of_the_stream() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        a.feed(r#"data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#);
        assert_eq!(a.error.as_deref(), Some("Overloaded"));
    }

    #[test]
    fn keeps_an_openai_error_chunk_out_of_the_stream() {
        let mut a = acc(crate::models::DIALECT_OPENAI);
        a.feed(r#"data: {"error":{"message":"context length exceeded"}}"#);
        assert_eq!(a.error.as_deref(), Some("context length exceeded"));
    }

    /// 取不到人话就贴原样，别留下一句空报错
    #[test]
    fn falls_back_to_the_raw_error_object() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        a.feed(r#"data: {"type":"error","error":{"type":"rate_limit"}}"#);
        assert!(a.error.as_deref().unwrap().contains("rate_limit"));
    }

    /// 空入参是工具不要参数，拼不出来的才是半截 JSON
    #[test]
    fn an_empty_argument_stream_is_an_empty_object_not_null() {
        let mut a = acc(crate::models::DIALECT_ANTHROPIC);
        a.feed(r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"annotation_add"}}"#);
        assert_eq!(a.finish().tool_calls[0].input, serde_json::json!({}));

        let mut b = acc(crate::models::DIALECT_ANTHROPIC);
        b.feed(r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"annotation_add"}}"#);
        b.feed(r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"image\":"}}"#);
        assert!(b.finish().tool_calls[0].input.is_null());
    }

    /// openai 的用量在最后一块里，跟结束原因一起到
    #[test]
    fn reads_the_openai_completion_tokens() {
        let mut a = acc(crate::models::DIALECT_OPENAI);
        a.feed(r#"data: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}],"usage":{"completion_tokens":8192}}"#);
        assert_eq!(a.reply.stop_reason.as_deref(), Some("length"));
        assert_eq!(a.reply.output_tokens, Some(8192));
    }
}
