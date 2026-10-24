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
    let mut config = parse_project_config(&content)?;
    config.name = project_name_of(cfg_path);
    Ok(config)
}

/// cfg.json 的上一级目录名。
///
/// 项目名只认目录：文件里那个字段不落盘，读出来也一律以这里为准。
fn project_name_of(cfg_path: &Path) -> String {
    cfg_path
        .parent()
        .and_then(|d| d.file_name())
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 写 cfg.json，版本号在这里盖章。
///
/// 项目名不落盘：它由目录给，写进文件就会与目录各说各话。
/// 摘在写这一侧而不是做成 `skip_serializing`，是因为 `ProjectConfig` 还要过 IPC，
/// 那条路上的名字必须照常带出去。
pub fn write_project_config(cfg_path: &Path, config: &ProjectConfig) -> Result<(), String> {
    let mut raw = serde_json::to_value(config).map_err(|e| e.to_string())?;
    if let Some(obj) = raw.as_object_mut() {
        obj.remove("name");
        obj.insert(
            "version".to_string(),
            serde_json::json!(CURRENT_PROJECT_CONFIG_VERSION),
        );
    }
    let content = serde_json::to_string_pretty(&raw).map_err(|e| e.to_string())?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Task;

    fn sample_cfg() -> ProjectConfig {
        ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            name: "whatever".into(),
            task: Task::Detect,
            labels: vec![],
            image_dir: r"D:\pics".into(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync: true,
            sync_predict: false,
        }
    }

    /// 项目名只认目录：不落盘，读出来也以目录为准
    #[test]
    fn project_name_comes_from_the_directory() {
        let dir = std::env::temp_dir().join(format!("viz-cfg-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let project = dir.join("demo");
        fs::create_dir_all(&project).unwrap();
        let cfg_path = project.join(CFG_FILE);

        write_project_config(&cfg_path, &sample_cfg()).unwrap();
        let text = fs::read_to_string(&cfg_path).unwrap();
        assert!(!text.contains("\"name\""), "名字不该落盘: {text}");

        // 老文件里留着的名字一律不采信
        let stale = text.replacen('{', "{\n  \"name\": \"stale\",", 1);
        fs::write(&cfg_path, stale).unwrap();
        let cfg = read_project_config(&cfg_path).unwrap();
        assert_eq!(cfg.name, "demo");

        // 名字只是不在文件里，结构体照常带着：它还要过 IPC 到前端
        assert_eq!(
            serde_json::to_value(&cfg).unwrap().get("name"),
            Some(&serde_json::json!("demo")),
            "返回给前端的那份必须有名字"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
