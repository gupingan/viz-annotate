use serde::Serialize;
use std::fs;

use crate::models::{AnnotationRecord, CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig};
use crate::stores::{
    CFG_FILE, get_projects_dir, project_cfg_path, project_records_dir, read_project_config,
    read_record, record_filename, write_record,
};

/// 项目名即目录名：拒绝空串、路径分隔符和上跳
fn validate_project_name(name: &str) -> Result<&str, String> {
    let is_all_dots = !name.is_empty() && name.chars().all(|c| c == '.');
    if name.trim().is_empty()
        || name.contains(['/', '\\'])
        || is_all_dots
        || name.ends_with(['.', ' '])
    {
        return Err("Project name is invalid".to_string());
    }
    Ok(name)
}

/// 列出所有项目（读取每个项目目录下的 cfg.json）
#[tauri::command]
pub fn list_projects() -> Result<Vec<ProjectConfig>, String> {
    let projects_dir = get_projects_dir();
    if !projects_dir.exists() {
        return Ok(vec![]);
    }
    let mut projects = vec![];
    for entry in fs::read_dir(&projects_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let cfg_path = entry.path().join(CFG_FILE);
        match read_project_config(&cfg_path) {
            Ok(cfg) => projects.push(cfg),
            Err(e) => eprintln!("[projects] skip {}: {e}", cfg_path.display()),
        }
    }
    Ok(projects)
}

/// 创建新项目
#[tauri::command]
pub fn create_project(mut config: ProjectConfig) -> Result<(), String> {
    validate_project_name(&config.name)?;
    config.version = CURRENT_PROJECT_CONFIG_VERSION;
    // 构建项目目录
    let projects_dir = get_projects_dir();
    let project_dir = projects_dir.join(&config.name);
    if project_dir.exists() {
        return Err(format!("Project {} already exists", &config.name));
    }
    let records_dir = project_records_dir(&projects_dir, &config.name);
    fs::create_dir_all(records_dir).map_err(|e| e.to_string())?;
    let cfg_path = project_cfg_path(&projects_dir, &config.name);
    // 序列化项目配置并写入
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 删除项目（递归删除项目目录）
#[tauri::command]
pub async fn delete_project(name: String) -> Result<(), String> {
    validate_project_name(&name)?;
    let projects_dir = get_projects_dir();
    let project_dir = projects_dir.join(&name);
    if project_dir.exists() {
        fs::remove_dir_all(&project_dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 获取指定项目的配置
#[tauri::command]
pub fn get_project_config(name: String) -> Result<ProjectConfig, String> {
    validate_project_name(&name)?;
    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &name);
    read_project_config(&cfg_path)
}

/// 保存项目配置到 cfg.json
#[tauri::command]
pub fn save_project_config(name: String, mut config: ProjectConfig) -> Result<(), String> {
    validate_project_name(&name)?;
    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &name);
    config.version = CURRENT_PROJECT_CONFIG_VERSION;
    config.name = name;
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 重命名项目（更新 cfg.json 中的 name 字段 + 重命名目录）
#[tauri::command]
pub fn rename_project(old_name: String, new_name: String) -> Result<(), String> {
    // 验证项目名、旧路径、新路径存在性
    validate_project_name(&old_name)?;
    validate_project_name(&new_name)?;

    let projects_dir = get_projects_dir();
    let old_dir = projects_dir.join(&old_name);
    if !old_dir.exists() {
        return Err(format!("Project '{}' not found", old_name));
    }
    let new_dir = projects_dir.join(&new_name);
    if new_dir.exists() && !old_name.eq_ignore_ascii_case(&new_name) {
        return Err(format!("Project '{}' already exists", new_name));
    }
    // 将旧路径文件中的项目名更新+版本号盖章
    let old_cfg_path = project_cfg_path(&projects_dir, &old_name);
    let mut config = read_project_config(&old_cfg_path)?;
    config.version = CURRENT_PROJECT_CONFIG_VERSION;
    config.name = new_name;
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;

    // 重命名项目目录并写入路径
    fs::rename(&old_dir, &new_dir).map_err(|e| e.to_string())?;
    let cfg_path = project_cfg_path(&projects_dir, &config.name);
    if let Err(e) = fs::write(&cfg_path, json) {
        let _ = fs::rename(&new_dir, &old_dir); // 回滚
        return Err(e.to_string());
    }
    Ok(())
}

/// 更新项目的 last_used_at 时间戳
#[tauri::command]
pub fn touch_project(name: String) -> Result<(), String> {
    validate_project_name(&name)?;
    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &name);
    let mut config = read_project_config(&cfg_path)?;
    config.last_used_at = Some(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string());
    config.version = CURRENT_PROJECT_CONFIG_VERSION;
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 获取项目的标注记录列表（从 records/ 目录逐文件读取）
#[tauri::command]
pub fn get_project_records(name: String) -> Result<Vec<AnnotationRecord>, String> {
    validate_project_name(&name)?;
    let projects_dir = get_projects_dir();
    let records_dir = project_records_dir(&projects_dir, &name);
    if !records_dir.exists() {
        return Ok(vec![]);
    }
    let mut records = Vec::new();
    for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().map_or(false, |ext| ext == "json") {
            match read_record(&path) {
                Ok(record) => records.push(record),
                Err(e) => eprintln!("[records] skip {}: {e}", path.display()),
            }
        }
    }
    Ok(records)
}

/// 保存单张图片的标注记录到 records/{image_stem}.json
#[tauri::command]
pub fn save_current_record(project_name: String, record: AnnotationRecord) -> Result<(), String> {
    validate_project_name(&project_name)?;
    let projects_dir = get_projects_dir();
    let records_dir = project_records_dir(&projects_dir, &project_name);
    fs::create_dir_all(&records_dir).map_err(|e| e.to_string())?;
    let file_path = records_dir.join(record_filename(&record.image_filename));
    write_record(&file_path, record)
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
    project_name: String,
    label_id: String,
    new_name: String,
    new_color: String,
) -> Result<ProjectConfig, String> {
    validate_project_name(&project_name)?;

    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &project_name);
    let mut config = read_project_config(&cfg_path)?;
    config.version = CURRENT_PROJECT_CONFIG_VERSION;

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
    project_name: String,
    label_id: String,
    delete_annotations: bool,
) -> Result<LabelMutationResult, String> {
    validate_project_name(&project_name)?;

    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &project_name);
    let mut config = read_project_config(&cfg_path)?;
    config.version = CURRENT_PROJECT_CONFIG_VERSION;

    let before = config.labels.len();
    config.labels.retain(|l| l.id != label_id);
    if config.labels.len() == before {
        return Err(format!("Label '{}' not found", label_id));
    }

    let mut affected = 0;
    if delete_annotations {
        let records_dir = project_records_dir(&projects_dir, &project_name);
        if records_dir.exists() {
            for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let path = entry.path();
                if !path.extension().map_or(false, |ext| ext == "json") {
                    continue;
                }
                let mut record = match read_record(&path) {
                    Ok(r) => r,
                    Err(e) => {
                        eprintln!("[records] skip {}: {e}", path.display());
                        continue;
                    }
                };
                let before = record.annotations.len();
                record.annotations.retain(|a| a.label_id != label_id);
                affected += record.annotations.len().abs_diff(before);
                if record.annotations.len() != before {
                    write_record(&path, record)?;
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
