//! 项目目录下的 cfg.json 与 records/ 的读写。

use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{
    AnnotationRecord, CURRENT_PROJECT_CONFIG_VERSION, CURRENT_RECORD_VERSION, ProjectConfig,
};
use crate::versioned::adopt;

use super::write_atomic;

pub const CFG_FILE: &str = "cfg.json";
pub const RECORDS_DIR: &str = "records";

pub fn project_cfg_path(projects_dir: &Path, name: &str) -> PathBuf {
    projects_dir.join(name).join(CFG_FILE)
}

pub fn project_records_dir(projects_dir: &Path, name: &str) -> PathBuf {
    projects_dir.join(name).join(RECORDS_DIR)
}

/// 把 cfg.json 的文本解析成 `ProjectConfig`，走 `adopt` 补默认值和迁移。
pub fn parse_project_config(content: &str) -> Result<ProjectConfig, String> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("[cfg] invalid JSON: {e}"))?;
    adopt::<ProjectConfig>(raw)
}

/// 从路径读 cfg.json。已有文本时用 [`parse_project_config`]。
pub fn read_project_config(cfg_path: &Path) -> Result<ProjectConfig, String> {
    let content = fs::read_to_string(cfg_path).map_err(|e| e.to_string())?;
    parse_project_config(&content)
}

/// 写 cfg.json，版本号在这里盖章。
pub fn write_project_config(cfg_path: &Path, mut config: ProjectConfig) -> Result<(), String> {
    config.version = CURRENT_PROJECT_CONFIG_VERSION;
    let content = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    write_atomic(cfg_path, &content)
}

/// 图片文件名 → 记录文件名。
///
/// 直接拼 `.json`，因此是单射的：能从记录文件名精确还原出图片文件名，
/// 同步层据此判断一个 `.json` 是否属于本项目。
pub fn record_filename(image_filename: &str) -> String {
    format!("{image_filename}.json")
}

/// 把一条 records/*.json 的文本解析成 `AnnotationRecord`，走 `adopt`。
pub fn parse_record(content: &str) -> Result<AnnotationRecord, String> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("[record] invalid JSON: {e}"))?;
    adopt::<AnnotationRecord>(raw)
}

/// 从路径读一条记录。已有文本时用 [`parse_record`]。
pub fn read_record(path: &Path) -> Result<AnnotationRecord, String> {
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    parse_record(&content)
}

/// 写一条记录，版本号在这里盖章。
pub fn write_record(path: &Path, mut record: AnnotationRecord) -> Result<(), String> {
    record.version = CURRENT_RECORD_VERSION;
    let content = serde_json::to_string_pretty(&record).map_err(|e| e.to_string())?;
    write_atomic(path, &content)
}
