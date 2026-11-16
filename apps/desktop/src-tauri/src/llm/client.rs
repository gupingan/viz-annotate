//! 发一次请求。
//!
//! 裸 HTTP：Rust 侧没有官方 SDK，走 reqwest。不发 temperature 这类采样参数，
//! 新一些的 Claude 模型收到会直接 400。

use std::time::Duration;

use serde_json::Value;

use crate::llm::dialect;
use crate::llm::wire::{ChatReply, ChatRequest};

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

/// 调一次模型。`timeout_secs` 只管这一趟网络往返，工具跑多久不算在内。
pub async fn send(
    provider: &str,
    req: &ChatRequest,
    timeout_secs: u64,
) -> Result<ChatReply, String> {
    let wire = dialect::build(provider, req)?;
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
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(HttpError {
            status: status.as_u16(),
            message: server_message(&text),
        }
        .to_string());
    }
    let body: Value =
        serde_json::from_str(&text).map_err(|e| format!("[llm] 响应不是 JSON：{e}"))?;
    dialect::parse(provider, &body)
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

#[cfg(test)]
mod tests {
    use super::*;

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
