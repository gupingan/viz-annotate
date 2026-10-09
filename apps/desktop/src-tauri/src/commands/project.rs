use std::fs;
use std::path::Path;

use crate::helpers::get_projects_dir;
use crate::models::{AnnotationRecord, ProjectConfig};
use serde::Serialize;

/// 列出所有项目（读取每个项目目录下的 cfg.json）
#[tauri::command]
pub fn list_projects(app: tauri::AppHandle) -> Result<Vec<ProjectConfig>, String> {
    let projects_dir = get_projects_dir(&app);
    if !projects_dir.exists() {
        return Ok(vec![]);
    }
    let mut projects = vec![];
    for entry in fs::read_dir(&projects_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let cfg_path = entry.path().join("cfg.json");
        if cfg_path.exists() {
            let content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
            if let Ok(cfg) = serde_json::from_str::<ProjectConfig>(&content) {
                projects.push(cfg);
            }
        }
    }
    Ok(projects)
}

/// 创建新项目（创建目录 + 写入 cfg.json + 初始化 records/ 目录）
#[tauri::command]
pub fn create_project(app: tauri::AppHandle, config: ProjectConfig) -> Result<(), String> {
    let projects_dir = get_projects_dir(&app);
    let project_dir = projects_dir.join(&config.name);
    fs::create_dir_all(project_dir.join("records")).map_err(|e| e.to_string())?;
    let cfg_path = project_dir.join("cfg.json");
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 删除项目（递归删除项目目录）
#[tauri::command]
pub async fn delete_project(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let projects_dir = get_projects_dir(&app);
    let project_dir = projects_dir.join(&name);
    if project_dir.exists() {
        fs::remove_dir_all(&project_dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 获取指定项目的配置
#[tauri::command]
pub fn get_project_config(app: tauri::AppHandle, name: String) -> Result<ProjectConfig, String> {
    let projects_dir = get_projects_dir(&app);
    let cfg_path = projects_dir.join(&name).join("cfg.json");
    let content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    serde_json::from_str(&content).map_err(|e| e.to_string())
}

/// 保存项目配置到 cfg.json
#[tauri::command]
pub fn save_project_config(
    app: tauri::AppHandle,
    name: String,
    config: ProjectConfig,
) -> Result<(), String> {
    let projects_dir = get_projects_dir(&app);
    let cfg_path = projects_dir.join(&name).join("cfg.json");
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 重命名项目（更新 cfg.json 中的 name 字段 + 重命名目录）
#[tauri::command]
pub fn rename_project(
    app: tauri::AppHandle,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    if new_name.trim().is_empty() {
        return Err("Project name cannot be empty".to_string());
    }
    let projects_dir = get_projects_dir(&app);
    let old_dir = projects_dir.join(&old_name);
    let new_dir = projects_dir.join(&new_name);
    if !old_dir.exists() {
        return Err(format!("Project '{}' not found", old_name));
    }
    if new_dir.exists() && old_name != new_name {
        return Err(format!("Project '{}' already exists", new_name));
    }
    // Update cfg.json name field before moving
    let cfg_path = old_dir.join("cfg.json");
    let content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    let mut config: ProjectConfig =
        serde_json::from_str(&content).map_err(|e| e.to_string())?;
    config.name = new_name.clone();
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    // Rename directory
    fs::rename(&old_dir, &new_dir).map_err(|e| e.to_string())?;
    Ok(())
}

/// 更新项目的 last_used_at 时间戳
#[tauri::command]
pub fn touch_project(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let projects_dir = get_projects_dir(&app);
    let cfg_path = projects_dir.join(&name).join("cfg.json");
    let content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    let mut config: ProjectConfig =
        serde_json::from_str(&content).map_err(|e| e.to_string())?;
    config.last_used_at = Some(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string());
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 图片文件名 → 记录文件名（替换 . 为 _ 避免扩展名歧义）
fn record_filename(image_filename: &str) -> String {
    let stem = Path::new(image_filename)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    format!("{}.json", stem.replace('.', "_"))
}

/// 获取项目的标注记录列表（从 records/ 目录逐文件读取）
#[tauri::command]
pub fn get_project_records(
    app: tauri::AppHandle,
    name: String,
) -> Result<Vec<AnnotationRecord>, String> {
    let projects_dir = get_projects_dir(&app);
    let records_dir = projects_dir.join(&name).join("records");
    if !records_dir.exists() {
        return Ok(vec![]);
    }
    let mut records = Vec::new();
    for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().map_or(false, |ext| ext == "json") {
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            if let Ok(record) = serde_json::from_str::<AnnotationRecord>(&content) {
                records.push(record);
            }
        }
    }
    Ok(records)
}

/// 保存单张图片的标注记录到 records/{image_stem}.json
#[tauri::command]
pub fn save_current_record(
    app: tauri::AppHandle,
    project_name: String,
    record: AnnotationRecord,
) -> Result<(), String> {
    let projects_dir = get_projects_dir(&app);
    let records_dir = projects_dir.join(&project_name).join("records");
    fs::create_dir_all(&records_dir).map_err(|e| e.to_string())?;
    let file_path = records_dir.join(record_filename(&record.image_filename));
    let json = serde_json::to_string_pretty(&record).map_err(|e| e.to_string())?;
    fs::write(&file_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 标签变更操作的返回结果
#[derive(Serialize)]
pub struct LabelMutationResult {
    /// 更新后的项目配置
    pub config: ProjectConfig,
    /// 受影响的标注数量
    pub affected_annotations: usize,
}

/// 重命名标签并更新颜色
#[tauri::command]
pub fn rename_label(
    app: tauri::AppHandle,
    project_name: String,
    label_id: String,
    new_name: String,
    new_color: String,
) -> Result<ProjectConfig, String> {
    let projects_dir = get_projects_dir(&app);
    let project_dir = projects_dir.join(&project_name);

    let cfg_path = project_dir.join("cfg.json");
    let cfg_content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    let mut config: ProjectConfig =
        serde_json::from_str(&cfg_content).map_err(|e| e.to_string())?;

    let label = config
        .labels
        .iter_mut()
        .find(|l| l.id == label_id)
        .ok_or_else(|| format!("Label '{}' not found", label_id))?;
    label.name = new_name;
    label.color = new_color;

    let cfg_json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, cfg_json).map_err(|e| e.to_string())?;

    Ok(config)
}

/// 删除标签。可选同时删除该标签下的所有标注。
///
/// # Arguments
/// * `delete_annotations` - 是否同时删除关联标注
///
/// # Returns
/// 返回更新后的项目配置和受影响的标注数量
#[tauri::command]
pub fn delete_label(
    app: tauri::AppHandle,
    project_name: String,
    label_id: String,
    delete_annotations: bool,
) -> Result<LabelMutationResult, String> {
    let projects_dir = get_projects_dir(&app);
    let project_dir = projects_dir.join(&project_name);

    let cfg_path = project_dir.join("cfg.json");
    let cfg_content = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    let mut config: ProjectConfig =
        serde_json::from_str(&cfg_content).map_err(|e| e.to_string())?;

    let before = config.labels.len();
    config.labels.retain(|l| l.id != label_id);
    if config.labels.len() == before {
        return Err(format!("Label '{}' not found", label_id));
    }

    let mut affected = 0;
    if delete_annotations {
        let records_dir = project_dir.join("records");
        if records_dir.exists() {
            for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let path = entry.path();
                if !path.extension().map_or(false, |ext| ext == "json") {
                    continue;
                }
                let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
                let mut record: AnnotationRecord =
                    serde_json::from_str(&content).map_err(|e| e.to_string())?;
                let before = record.annotations.len();
                record.annotations.retain(|a| a.label_id != label_id);
                affected += record.annotations.len().abs_diff(before);
                if record.annotations.len() != before {
                    let json =
                        serde_json::to_string_pretty(&record).map_err(|e| e.to_string())?;
                    fs::write(&path, json).map_err(|e| e.to_string())?;
                }
            }
        }
    }

    let cfg_json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, cfg_json).map_err(|e| e.to_string())?;

    Ok(LabelMutationResult {
        config,
        affected_annotations: affected,
    })
}
