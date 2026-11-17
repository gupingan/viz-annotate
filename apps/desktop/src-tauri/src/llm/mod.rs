//! 调模型的那条线。
//!
//! 只有两条方言：`anthropic` 走 Messages，`openai` 走 Chat Completions。
//! 自部署端点（Ollama、vLLM、各种代理）一律走 `openai`，靠请求地址指过去，
//! 不另开第三种方言，也不把 Claude 接到兼容层上。
//!
//! 这里只管组包、发请求、解响应。工具怎么跑、什么时候问人，在 `commands::agent`
//! 那一层。

pub mod client;
pub mod dialect;
pub mod tools;
pub mod transcript;
pub mod wire;

pub use client::send;
pub use wire::{ChatRequest, ToolSpec};
