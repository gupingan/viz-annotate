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
use crate::llm::wire::{ChatReply, ChatRequest, ToolCall};

/// 服务端的报错。状态码与响应体都留着，报错时要能看见对方说了什么
#[derive(Debug)]
pub struct HttpError {
    pub status: u16,
    pub message: String,
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[llm] HTTP {}：{}", self.status, self.message)
    }
}

/// 调一次模型。
///
/// `on_text` 在每段文字到手时被调用；`cancel` 置位就收摊。
/// `timeout_secs` 只管这一趟网络往返，工具跑多久不算在内。
pub async fn send(
    provider: &str,
    req: &ChatRequest,
    timeout_secs: u64,
    cancel: &AtomicBool,
    mut on_text: impl FnMut(&str) + Send,
) -> Result<ChatReply, String> {
    let mut wire = dialect::build(provider, req)?;
    // 开了流，响应就不再是那份完整的 JSON
    wire.body["stream"] = Value::Bool(true);
    // 空数组有的端点直接拒，没工具就不带这个键
    if req.tools.is_empty() {
        wire.body.as_object_mut().map(|o| o.remove("tools"));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let mut request = client.post(&wire.url);
    for (key, value) in &wire.headers {
        request = request.header(key.as_str(), value.as_str());
    }
    let resp = request
        .json(&wire.body)
        .send()
        .await
        .map_err(|e| format!("[llm] 请求没发出去：{e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.map_err(|e| e.to_string())?;
        return Err(HttpError {
            status: status.as_u16(),
            message: server_message(&text),
        }
        .to_string());
    }

    // 有的代理不认 stream，照样给一份完整 JSON。认 content-type 分岔，别当空回答吞掉
    let is_json = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.contains("json"))
        .unwrap_or(false);
    if is_json {
        let text = resp.text().await.map_err(|e| e.to_string())?;
        let body: Value =
            serde_json::from_str(&text).map_err(|e| format!("[llm] 响应不是 JSON：{e}"))?;
        return dialect::parse(provider, &body);
    }

    let mut acc = Accumulator::new(provider);
    let mut buffer = String::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            acc.reply.cancelled = true;
            break;
        }
        let chunk = chunk.map_err(|e| format!("[llm] 流断了：{e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        // SSE 一行一条，行末可能是 \r\n
        while let Some(end) = buffer.find('\n') {
            let line = buffer[..end].trim_end_matches('\r').to_string();
            buffer.drain(..=end);
            if let Some(delta) = acc.feed(&line) {
                on_text(&delta);
            }
        }
    }
    Ok(acc.finish())
}

/// 服务端的报错信息。两家的错误体形状不同，各认各的，都拿不到就贴原样。
fn server_message(text: &str) -> String {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return text.chars().take(400).collect();
    };
    value["error"]["message"]
        .as_str()
        .or_else(|| value["error"].as_str())
        .unwrap_or(text)
        .chars()
        .take(400)
        .collect()
}

/// 一条 SSE 行进来，攒出一次回答。
///
/// 两家的事件形状不同，这里各认各的；都不认的行直接丢掉，不因此作废整次回答。
struct Accumulator {
    provider: String,
    reply: ChatReply,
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
    fn new(provider: &str) -> Self {
        Self {
            provider: provider.to_string(),
            reply: ChatReply::default(),
            tool_parts: Vec::new(),
        }
    }

    /// 喂一行。这一行带出新文字就返回它
    fn feed(&mut self, line: &str) -> Option<String> {
        let payload = line.strip_prefix("data:")?.trim();
        if payload.is_empty() || payload == "[DONE]" {
            return None;
        }
        let value: Value = serde_json::from_str(payload).ok()?;
        if self.provider == crate::models::PROVIDER_ANTHROPIC {
            self.feed_anthropic(&value)
        } else {
            self.feed_openai(&value)
        }
    }

    fn feed_anthropic(&mut self, value: &Value) -> Option<String> {
        match value["type"].as_str()? {
            "content_block_delta" => {
                let delta = &value["delta"];
                match delta["type"].as_str()? {
                    "thinking_delta" => {
                        self.reply.thinking.push_str(delta["thinking"].as_str()?);
                    }
                    "text_delta" => {
                        let text = delta["text"].as_str()?;
                        self.reply.text.push_str(text);
                        return Some(text.to_string());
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
            _ => {}
        }
        None
    }

    fn feed_openai(&mut self, value: &Value) -> Option<String> {
        let delta = &value["choices"][0]["delta"];
        // DeepSeek R1 这类自己会想，答案前带一段 reasoning_content
        if let Some(text) = delta["reasoning_content"].as_str() {
            self.reply.thinking.push_str(text);
        }
        if let Some(text) = delta["content"].as_str() {
            if !text.is_empty() {
                self.reply.text.push_str(text);
                return Some(text.to_string());
            }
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
                input: serde_json::from_str(&p.arguments).unwrap_or(Value::Null),
            })
            .collect();
        self.reply
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc(provider: &str) -> Accumulator {
        Accumulator::new(provider)
    }

    /// anthropic 的文字是 text_delta，工具入参是一段段 JSON 拼起来的
    #[test]
    fn accumulates_anthropic_text_and_tool_input() {
        let mut a = acc(crate::models::PROVIDER_ANTHROPIC);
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

    /// openai 的文字与工具分片各自到，最后一并拼回
    #[test]
    fn accumulates_openai_text_and_tool_calls() {
        let mut a = acc(crate::models::PROVIDER_OPENAI);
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
        assert_eq!(got, vec!["你", "好"]);
        assert_eq!(reply.text, "你好");
        assert_eq!(reply.tool_calls.len(), 1);
        assert_eq!(reply.tool_calls[0].input["x"], 2);
    }

    /// 不认的行丢掉，不作废整次回答
    #[test]
    fn ignores_lines_it_does_not_know() {
        let mut a = acc(crate::models::PROVIDER_ANTHROPIC);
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
}
