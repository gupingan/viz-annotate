//! 用户可见的一句话。
//!
//! 后端只产稳定的文案码与插值参数，文案在前端 i18n 里。换语言不必通知后端，
//! 也不必在 Rust 与 i18n 两处各维护一份文案。
//!
//! 没走 i18n 的老错误串仍然可用：它们经 [`From<String>`] 变成 `code: "raw"`，
//! 带着原文进 `fallback`。前端找不到对应文案时显示 `fallback`，所以迁移是渐进的，
//! 中间状态不会把用户看到的字丢掉。

use serde::Serialize;

/// 一件用户可见的错误。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    /// 稳定标识，如 `export.fileExists`。前端拿它当 i18n 的键
    pub code: String,
    /// 插值参数。前端按文案里的 `{name}` 填
    pub params: serde_json::Value,
    /// 未经 i18n 的回退文案。只有 `code: "raw"` 时才非空
    pub fallback: String,
}

/// 同形的非错误文案，给同步报告里「已推送到云端」这类提示用。
pub type AppMessage = AppError;

/// 同步报告里的一条失败：哪个文件，为什么。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportError {
    /// 远端或本地的相对路径
    pub path: String,
    pub error: AppError,
}

/// 没有 i18n 文案的老错误串用这个码
pub const ERR_RAW: &str = "raw";

impl AppError {
    /// 只有错误码
    pub fn new(code: impl Into<String>) -> Self {
        Self { code: code.into(), params: serde_json::Value::Null, fallback: String::new() }
    }

    /// 带插值参数
    pub fn with(code: impl Into<String>, params: serde_json::Value) -> Self {
        Self { code: code.into(), params, fallback: String::new() }
    }

    /// 只带 `{detail}` 一个参数的错误，接住底层那句原因
    pub fn detail(code: impl Into<String>, detail: impl std::fmt::Display) -> Self {
        Self::with(code, serde_json::json!({ "detail": detail.to_string() }))
    }

    /// 是不是服务端在限流。
    ///
    /// 限流类错误的码一律以 `sync.rateLimited` 开头，比在错误串里找固定字样可靠：
    /// 文案换了语言，码不会换。
    pub fn is_rate_limited(&self) -> bool {
        self.code.starts_with("sync.rateLimited")
    }
}

impl Default for AppError {
    /// 空文案，给带 `message` 的结构体派生 `Default` 用
    fn default() -> Self {
        Self::new(String::new())
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.code == ERR_RAW {
            return write!(f, "{}", self.fallback);
        }
        write!(f, "{} {}", self.code, self.params)
    }
}

impl From<String> for AppError {
    fn from(s: String) -> Self {
        Self { code: ERR_RAW.to_string(), params: serde_json::Value::Null, fallback: s }
    }
}

impl From<&str> for AppError {
    fn from(s: &str) -> Self {
        Self::from(s.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 错误码是前端的 i18n 键，序列化出来的字段名不能变
    #[test]
    fn serialises_to_code_and_params() {
        let e = AppError::with("export.fileExists", serde_json::json!({"path": "a.zip"}));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["code"], "export.fileExists");
        assert_eq!(v["params"]["path"], "a.zip");
        assert_eq!(v["fallback"], "");
    }

    /// 没走 i18n 的老错误串要原样带过去，迁移中间态不能把字丢了
    #[test]
    fn raw_string_keeps_its_text() {
        let e: AppError = "这里已经有文件了".to_string().into();
        assert_eq!(e.code, ERR_RAW);
        assert_eq!(e.fallback, "这里已经有文件了");
        assert_eq!(e.to_string(), "这里已经有文件了");
    }

    /// Display 给日志看，不能只打一个码
    #[test]
    fn display_shows_code_and_params() {
        let e = AppError::with("export.fileExists", serde_json::json!({"path": "a.zip"}));
        assert!(e.to_string().contains("export.fileExists"));
        assert!(e.to_string().contains("a.zip"));
    }

    /// 限流判定看码不看文案，换语言后自动暂停不能失效
    #[test]
    fn rate_limit_is_recognised_by_code() {
        assert!(AppError::new("sync.rateLimited").is_rate_limited());
        assert!(AppError::new("sync.rateLimitedDetail").is_rate_limited());
        assert!(!AppError::new("sync.requestFailed").is_rate_limited());
        assert!(!AppError::from("限流：请求过于频繁").is_rate_limited());
    }
}
