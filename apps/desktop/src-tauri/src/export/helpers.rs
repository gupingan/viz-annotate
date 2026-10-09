/// 导出模块共享的 IO 辅助函数。

use std::fs;
use std::path::{Path, PathBuf};

use crate::helpers::get_projects_dir;
use crate::models::{AnnotationRecord, ProjectConfig};

/// 从磁盘加载项目配置和标注记录
pub fn load_project_data(
    app: &tauri::AppHandle,
    project_name: &str,
) -> Result<(ProjectConfig, Vec<AnnotationRecord>), String> {
    let projects_dir = get_projects_dir(app);
    let project_dir = projects_dir.join(project_name);

    let cfg: ProjectConfig = serde_json::from_str(
        &fs::read_to_string(project_dir.join("cfg.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;

    // 从 records/ 目录逐文件读取（新格式）
    let records_dir = project_dir.join("records");
    let mut records = Vec::new();
    if records_dir.exists() {
        for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().map_or(false, |ext| ext == "json") {
                if let Ok(content) = fs::read_to_string(&path) {
                    if let Ok(record) = serde_json::from_str::<AnnotationRecord>(&content) {
                        records.push(record);
                    }
                }
            }
        }
    }

    Ok((cfg, records))
}

/// 将目录下所有文件添加到 zip 包
pub fn write_zip_from_dir(
    zip: &mut zip::ZipWriter<fs::File>,
    base: &Path,
    dir: &Path,
    options: zip::write::FileOptions,
) -> Result<(), String> {
    for entry in walkdir::WalkDir::new(dir) {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            let name = path.strip_prefix(base).map_err(|e| e.to_string())?;
            let name_str = name.to_string_lossy().replace('\\', "/");
            zip.start_file(name_str, options)
                .map_err(|e| e.to_string())?;
            let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, zip).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// 将所有记录对应的图片复制到目标目录
pub fn copy_images(
    records: &[AnnotationRecord],
    image_dir: &str,
    dest_dir: &Path,
) -> Result<(), String> {
    for record in records {
        let src = PathBuf::from(image_dir).join(&record.image_filename);
        if src.exists() {
            let _ = fs::copy(&src, dest_dir.join(&record.image_filename));
        }
    }
    Ok(())
}
