use serde::Serialize;
use std::fs;

use crate::models::{AnnotationRecord, AppError, ProjectConfig};
use crate::persist::{
    CFG_FILE, get_projects_dir, load_settings, migrate_projects_to_ids, new_project_id,
    project_cfg_path, project_dir, project_records_dir, read_project_config, read_record,
    record_filename, write_project_config, write_record,
};

/// 项目 ID 即目录名：拒绝空串、路径分隔符和上跳
pub(crate) fn validate_project_id(id: &str) -> Result<&str, AppError> {
    let is_all_dots = !id.is_empty() && id.chars().all(|c| c == '.');
    if id.trim().is_empty() || id.contains(['/', '\\']) || is_all_dots {
        return Err(AppError::new("project.idInvalid"));
    }
    Ok(id)
}

/// 项目显示名：允许重名，但要能当文件名用，导出包按它命名。
pub(crate) fn validate_project_name(name: &str) -> Result<&str, AppError> {
    let is_all_dots = !name.is_empty() && name.chars().all(|c| c == '.');
    if name.trim().is_empty()
        || name.contains(['/', '\\'])
        || is_all_dots
        || name.ends_with(['.', ' '])
        || name.contains([':', '*', '?', '"', '<', '>', '|'])
    {
        return Err(AppError::new("project.nameInvalid"));
    }
    Ok(name)
}

/// 列出所有项目（读取每个项目目录下的 cfg.json）
///
/// 顺手把还没按 ID 建目录的项目迁过来：老布局的项目在这里补 ID、改目录名。
#[tauri::command]
pub fn list_projects() -> Result<Vec<ProjectConfig>, AppError> {
    let projects_dir = get_projects_dir();
    migrate_projects_to_ids(&projects_dir)?;
    if !projects_dir.exists() {
        return Ok(vec![]);
    }
    scan_projects(&projects_dir)
}

/// 扫描 projects/ 下的项目，跳过非目录和没有 cfg.json 的空壳。
fn scan_projects(projects_dir: &std::path::Path) -> Result<Vec<ProjectConfig>, AppError> {
    let mut projects = vec![];
    for entry in fs::read_dir(projects_dir).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })? {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        let cfg_path = dir.join(CFG_FILE);
        // 没有 cfg.json 就不是项目目录，跳过而不是报一次读取失败
        if !cfg_path.exists() {
            eprintln!("[projects] skip {dir_name}: 没有 {CFG_FILE}");
            continue;
        }
        match read_project_config(&cfg_path) {
            // 目录名就是 ID。对不上就不是这个项目的家，列进来会与正主撞身份
            Ok(cfg) if cfg.id == dir_name => projects.push(cfg),
            Ok(cfg) => eprintln!("[projects] skip {dir_name}: cfg 里的 id 是 {}", cfg.id),
            Err(e) => eprintln!("[projects] skip {}: {e}", cfg_path.display()),
        }
    }
    Ok(projects)
}

/// 创建新项目。ID 在这里生成，名字只是标签，可以与别人重名。
#[tauri::command]
pub fn create_project(mut config: ProjectConfig) -> Result<ProjectConfig, AppError> {
    validate_project_name(&config.name)?;
    let projects_dir = get_projects_dir();
    config.id = new_project_id();
    fs::create_dir_all(project_records_dir(&projects_dir, &config.id)).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_project_config(&project_cfg_path(&projects_dir, &config.id), &config)?;
    crate::sync::autopush::mark_project(&config.id);
    Ok(config)
}

/// 删除项目（递归删除项目目录）
#[tauri::command]
pub async fn delete_project(project_id: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let project_dir = project_dir(&get_projects_dir(), &project_id);
    if project_dir.exists() {
        fs::remove_dir_all(&project_dir).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    Ok(())
}

/// 获取指定项目的配置
#[tauri::command]
pub fn get_project_config(project_id: String) -> Result<ProjectConfig, AppError> {
    validate_project_id(&project_id)?;
    let cfg_path = project_cfg_path(&get_projects_dir(), &project_id);
    read_project_config(&cfg_path)
}

/// 项目数据目录，即放 cfg.json 与 records/ 的那一层。图片目录是另一回事，看 `imageDir`。
#[tauri::command]
pub fn get_project_data_dir(project_id: String) -> Result<String, AppError> {
    validate_project_id(&project_id)?;
    Ok(project_dir(&get_projects_dir(), &project_id)
        .to_string_lossy()
        .into_owned())
}

/// 保存项目配置到 cfg.json。改名只改这一份，目录与云端都不动。
#[tauri::command]
pub fn save_project_config(project_id: String, mut config: ProjectConfig) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    validate_project_name(&config.name)?;
    // 身份只认这里的 id，调用方不许顺手换一个
    config.id = project_id.clone();
    crate::sync::autopush::mark_project(&project_id);
    write_project_config(&project_cfg_path(&get_projects_dir(), &project_id), &config)
}

/// 更新项目的 last_used_at 时间戳
#[tauri::command]
pub fn touch_project(project_id: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let cfg_path = project_cfg_path(&get_projects_dir(), &project_id);
    let mut config = read_project_config(&cfg_path)?;
    config.last_used_at = Some(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string());
    write_project_config(&cfg_path, &config)
}

/// 获取项目的标注记录列表（从 records/ 目录逐文件读取）
#[tauri::command]
pub fn get_project_records(project_id: String) -> Result<Vec<AnnotationRecord>, AppError> {
    validate_project_id(&project_id)?;
    let records_dir = project_records_dir(&get_projects_dir(), &project_id);
    if !records_dir.exists() {
        return Ok(vec![]);
    }
    let mut records = Vec::new();
    for entry in fs::read_dir(&records_dir).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })? {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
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
pub fn save_current_record(project_id: String, record: AnnotationRecord) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let records_dir = project_records_dir(&get_projects_dir(), &project_id);
    fs::create_dir_all(&records_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let file_path = records_dir.join(record_filename(&record.image_filename));
    crate::sync::autopush::mark_project(&project_id);
    write_record(&file_path, record)
}

/// 删掉一张图的标注记录，并在同步台账里留墓碑，拉取不会把它复活。
///
/// 连同这条记录的冲突副本一起删：正主没了，副本留着也无处可回。
/// 墓碑是「真删」与「误删」的分界：没有它，资源管理器里手滑删掉的文件
/// 也会被当成真删，再也拿不回来。
#[tauri::command]
pub fn delete_project_record(project_id: String, image_filename: String) -> Result<(), AppError> {
    validate_project_id(&project_id)?;
    let projects_dir = get_projects_dir();
    let project_dir = projects_dir.join(&project_id);
    let file_name = record_filename(&image_filename);
    let path = project_records_dir(&projects_dir, &project_id).join(&file_name);
    if path.exists() {
        fs::remove_file(&path).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    crate::sync::project::conflicts::remove_copies_of(&path)?;
    let remote_id = load_settings().provider_config().identity();
    crate::sync::project::state::mark_deleted(
        &project_dir,
        &image_filename,
        &crate::sync::project::targets::remote_record_path(&project_id, &file_name),
        &remote_id,
    )
}

/// 标签变更操作的返回结果
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelMutationResult {
    /// 更新后的项目配置
    pub config: ProjectConfig,
    /// 受影响的标注数量
    pub affected_annotations: usize,
}

/// 重命名标签并更新颜色
#[tauri::command]
pub fn rename_label(
    project_id: String,
    label_id: String,
    new_name: String,
    new_color: String,
) -> Result<ProjectConfig, AppError> {
    validate_project_id(&project_id)?;

    let cfg_path = project_cfg_path(&get_projects_dir(), &project_id);
    let mut config = read_project_config(&cfg_path)?;

    let label = config
        .labels
        .iter_mut()
        .find(|l| l.id == label_id)
        .ok_or_else(|| {
            AppError::with("project.labelNotFound", serde_json::json!({ "id": label_id }))
        })?;
    label.name = new_name;
    label.color = new_color;

    write_project_config(&cfg_path, &config)?;
    crate::sync::autopush::mark_project(&project_id);
    Ok(config)
}

/// 删除标签。可选同时删除该标签下的所有标注。
#[tauri::command]
pub fn delete_label(
    project_id: String,
    label_id: String,
    delete_annotations: bool,
) -> Result<LabelMutationResult, AppError> {
    validate_project_id(&project_id)?;

    let projects_dir = get_projects_dir();
    let cfg_path = project_cfg_path(&projects_dir, &project_id);
    let mut config = read_project_config(&cfg_path)?;

    let before = config.labels.len();
    config.labels.retain(|l| l.id != label_id);
    if config.labels.len() == before {
        return Err(AppError::with(
            "project.labelNotFound",
            serde_json::json!({ "id": label_id }),
        ));
    }

    let mut affected = 0;
    if delete_annotations {
        let records_dir = project_records_dir(&projects_dir, &project_id);
        if records_dir.exists() {
            for entry in fs::read_dir(&records_dir).map_err(|e| {
                AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
            })? {
                let entry = entry.map_err(|e| {
                    AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
                })?;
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

    write_project_config(&cfg_path, &config)?;
    crate::sync::autopush::mark_project(&project_id);

    Ok(LabelMutationResult {
        config,
        affected_annotations: affected,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CURRENT_PROJECT_CONFIG_VERSION, Task};

    fn sample_cfg(id: &str, name: &str) -> ProjectConfig {
        ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            id: id.into(),
            name: name.into(),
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

    fn scratch(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-scan-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 有名字没 cfg.json 的空壳不是项目：漏网目录会盖住正主，扫描必须跳过
    #[test]
    fn a_shell_directory_without_cfg_is_skipped() {
        let dir = scratch("shell");
        let good = dir.join("8f3c1a24");
        fs::create_dir_all(&good).unwrap();
        write_project_config(&good.join(CFG_FILE), &sample_cfg("8f3c1a24", "demo")).unwrap();

        // 项目名同名的空壳，里面只有别的流程留下的散件
        let shell = dir.join("demo");
        fs::create_dir_all(&shell).unwrap();
        fs::write(shell.join("predict.json"), "{}").unwrap();

        let projects = scan_projects(&dir).unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].id, "8f3c1a24");
    }

    /// projects/ 里的散文件同样不是项目
    #[test]
    fn a_loose_file_is_skipped() {
        let dir = scratch("file");
        fs::write(dir.join("demo"), b"not a project").unwrap();

        let projects = scan_projects(&dir).unwrap();
        assert!(projects.is_empty());
    }

    /// 目录名是地址，cfg 里的 id 才是身份，两者对不上就不列
    #[test]
    fn a_mismatched_id_is_skipped() {
        let dir = scratch("mismatch");
        let wrong = dir.join("demo");
        fs::create_dir_all(&wrong).unwrap();
        write_project_config(&wrong.join(CFG_FILE), &sample_cfg("other-id", "demo")).unwrap();

        let projects = scan_projects(&dir).unwrap();
        assert!(projects.is_empty());
    }
}
