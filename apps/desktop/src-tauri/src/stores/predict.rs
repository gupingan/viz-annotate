use std::fs;
use std::path::{Path, PathBuf};

use crate::models::PredictConfig;
use crate::versioned::adopt;

pub const PREDICT_CONFIG_FILE: &str = "predict.json";

/// 项目 predict 配置文件路径
pub fn project_predict_path(projects_dir: &Path, name: &str) -> PathBuf {
    projects_dir.join(name).join(PREDICT_CONFIG_FILE)
}

/// 把 predict.json 原始文本解析成客户端 schema
pub fn parse_predict_config(content: &str) -> Result<PredictConfig, String> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("[predict] invalid JSON: {e}"))?;
    adopt::<PredictConfig>(raw)
}

/// 路径已知时用该函数
pub fn read_predict_config(path: &Path) -> Result<PredictConfig, String> {
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    parse_predict_config(&content)
}
