use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{AnnotationRecord, CURRENT_RECORD_VERSION, ProjectConfig};
use crate::versioned::adopt;

pub const CFG_FILE: &str = "cfg.json";
pub const RECORDS_DIR: &str = "records";

/// 项目 cfg 文件路径
pub fn project_cfg_path(projects_dir: &Path, name: &str) -> PathBuf {
    projects_dir.join(name).join(CFG_FILE)
}

/// 项目中的 records 目录
pub fn project_records_dir(projects_dir: &Path, name: &str) -> PathBuf {
    projects_dir.join(name).join(RECORDS_DIR)
}

/// 把 cfg.json 原始文本解析成本客户端 schema
pub fn parse_project_config(content: &str) -> Result<ProjectConfig, String> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("[cfg] invalid JSON: {e}"))?; // 不要 expect
    adopt::<ProjectConfig>(raw)
}

/// 路径已知时用这个（列表、get、rename、touch 共用）
pub fn read_project_config(cfg_path: &Path) -> Result<ProjectConfig, String> {
    let content = fs::read_to_string(cfg_path).map_err(|e| e.to_string())?;
    parse_project_config(&content)
}

/// 图片文件名 → 记录文件名 单射映射
pub fn record_filename(image_filename: &str) -> String {
    format!("{image_filename}.json")
}

/// 把一条 records/*.json 解析成本客户端 schema
pub fn parse_record(content: &str) -> Result<AnnotationRecord, String> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("[record] invalid JSON: {e}"))?;
    adopt::<AnnotationRecord>(raw)
}

/// 路径已知时用这个
pub fn read_record(path: &Path) -> Result<AnnotationRecord, String> {
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    parse_record(&content)
}

/// 写一条记录
pub fn write_record(path: &Path, mut record: AnnotationRecord) -> Result<(), String> {
    record.version = CURRENT_RECORD_VERSION;
    let json = serde_json::to_string_pretty(&record).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}
