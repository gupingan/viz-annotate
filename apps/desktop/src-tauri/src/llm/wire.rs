//! 方言无关的消息形状。
//!
//! 会话记录里的一条条消息在这里被摊成「角色 + 内容块」，再由 [`crate::llm::dialect`]
//! 各自映射到线上格式。两条方言在块这一层是对齐的，分歧只在消息怎么排。

/// 线上的一个内容块。
#[derive(Debug, Clone)]
pub enum Block {
    Text(String),
    /// 图片已经编好 base64，`media_type` 形如 `image/jpeg`
    Image {
        media_type: String,
        data_base64: String,
    },
    /// 模型要调一个工具
    ToolUse {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    /// 工具跑完回给模型的结果
    ToolResult {
        tool_use_id: String,
        ok: bool,
        content: String,
    },
}

/// 线上的一轮。
///
/// 连着的同角色轮次由方言自己并成一条消息：Anthropic 一轮 assistant 里可以有
/// 好几个 tool_use，OpenAI 则要求每个工具结果单独成条。
#[derive(Debug, Clone)]
pub struct Turn {
    pub role: Role,
    pub blocks: Vec<Block>,
}

/// 谁在说。工具结果也归在 user 名下，Anthropic 就是这么排的。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
}

/// 一件工具的声明。
#[derive(Debug, Clone)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// 入参的 JSON Schema
    pub input_schema: serde_json::Value,
}

/// 模型要调的一件工具。
#[derive(Debug, Clone)]
pub struct ToolCall {
    /// 回填 tool_result 时要对上它
    pub id: String,
    pub name: String,
    pub input: serde_json::Value,
}

/// 一次调用的入参。
pub struct ChatRequest {
    pub model: String,
    /// 服务根地址，已经去掉结尾的 `/` 与 `/v1`
    pub base_url: String,
    pub api_key: String,
    /// 单次回复的输出 token 上限。不是上下文长度，深度思考的产出也算在这个额度里
    pub max_tokens: u32,
    /// 要不要把上面这个上限发出去。不发就由端点自己定
    pub send_max_tokens: bool,
    /// 要不要深度思考。只有 anthropic 方言有请求参数可带
    pub thinking: bool,
    /// 推理力度，空串交给端点默认。只有 openai 方言有这个请求字段
    pub effort: String,
    pub system: String,
    pub turns: Vec<Turn>,
    pub tools: Vec<ToolSpec>,
}

/// 流里到手的一段增量。
///
/// 思考与正文分开发：界面要把思考铺出来给人看，正文才进回答。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delta {
    Text(String),
    Thinking(String),
}

/// 模型的一次回答。
///
/// 中断时照样返回，只是 `cancelled` 为真，到手的那部分文字还在 `text` 里。
#[derive(Debug, Default)]
pub struct ChatReply {
    /// 回答里的文字，几段文字块拼在一起
    pub text: String,
    /// 正文之前想的那段，没有就空串
    pub thinking: String,
    /// 这一轮要跑的工具
    pub tool_calls: Vec<ToolCall>,
    /// 是不是被中断的
    pub cancelled: bool,
    /// 结束原因。`max_tokens` 说明被输出上限截断，正文可能一个字都没出
    pub stop_reason: Option<String>,
    /// 端点报回来的这一轮实际输出 token 数。不报就是 None
    pub output_tokens: Option<u32>,
}
