//! 项目目录下的 predict.json 的读写。

use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{AppError, CURRENT_PREDICT_CONFIG_VERSION, PredictConfig};
use crate::versioned::adopt;

use super::write_atomic;

pub const PREDICT_CONFIG_FILE: &str = "predict.json";

pub fn project_predict_path(projects_dir: &Path, id: &str) -> PathBuf {
    projects_dir.join(id).join(PREDICT_CONFIG_FILE)
}

/// 把 predict.json 的文本解析成 `PredictConfig`，走 `adopt` 补默认值和迁移。
pub fn parse_predict_config(content: &str) -> Result<PredictConfig, AppError> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": "predict.json", "detail": e.to_string() }),
            )
        })?;
    adopt::<PredictConfig>(raw)
}

/// 从路径读 predict.json。已有文本时用 [`parse_predict_config`]。
pub fn read_predict_config(path: &Path) -> Result<PredictConfig, AppError> {
    let content = fs::read_to_string(path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    parse_predict_config(&content)
}

/// 写 predict.json，版本号在这里盖章。
pub fn write_predict_config(path: &Path, mut config: PredictConfig) -> Result<(), AppError> {
    config.version = CURRENT_PREDICT_CONFIG_VERSION;
    let content = serde_json::to_string_pretty(&config).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(path, &content)
}
