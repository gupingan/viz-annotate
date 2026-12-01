//! 导出共享 IO：读 cfg 与记录、打包 zip、拷贝被引用的图片、拦同名 stem。
use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{AnnotationRecord, AppError, ProjectConfig};
use crate::persist::{
    get_projects_dir, project_cfg_path, project_records_dir, read_project_config, read_record,
};

/// 从磁盘加载项目配置和标注记录
pub fn load_project_data(
    project_id: &str,
) -> Result<(ProjectConfig, Vec<AnnotationRecord>), AppError> {
    let projects_dir = get_projects_dir();

    let cfg_path = project_cfg_path(&projects_dir, &project_id);
    let cfg = read_project_config(&cfg_path)?;

    // 从 records/ 目录逐文件读取
    let mut records = Vec::new();
    let records_dir = project_records_dir(&projects_dir, project_id);
    if records_dir.exists() {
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
    }

    Ok((cfg, records))
}

/// 将目录下所有文件添加到 zip 包
pub fn write_zip_from_dir(
    zip: &mut zip::ZipWriter<fs::File>,
    base: &Path,
    dir: &Path,
    options: zip::write::FileOptions,
) -> Result<(), AppError> {
    for entry in walkdir::WalkDir::new(dir) {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let path = entry.path();
        if path.is_file() {
            let name = path
                .strip_prefix(base)
                .map_err(|e| AppError::detail("app.internalError", e))?;
            let name_str = name.to_string_lossy().replace('\\', "/");
            zip.start_file(name_str, options).map_err(|e| {
                AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
            })?;
            let mut f = fs::File::open(path).map_err(|e| {
                AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
            })?;
            std::io::copy(&mut f, zip).map_err(|e| {
                AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
            })?;
        }
    }
    Ok(())
}

/// 将所有记录对应的图片复制到目标目录
pub fn copy_images(
    records: &[AnnotationRecord],
    image_dir: &str,
    dest_dir: &Path,
) -> Result<(), AppError> {
    for record in records {
        let src = PathBuf::from(image_dir).join(&record.image_filename);
        if src.exists() {
            let _ = fs::copy(&src, dest_dir.join(&record.image_filename));
        }
    }
    Ok(())
}

/// 导出前检查 stem 冲突。
///
/// VOC 的 .xml 和 YOLO 的 .txt 都按 `<stem>` 与图片配对，同 stem 的两张图在这些格式里
/// 无法共存，后写的会静默覆盖先写的。CSV / JSON / COCO 是单文件输出，`image_filename`
/// 只作字段值，不受影响。
pub fn ensure_unique_stems(
    records: &[AnnotationRecord],
    format_name: &str,
    ext: &str,
) -> Result<(), AppError> {
    use std::collections::HashMap;

    const MAX_SHOWN: usize = 5;

    let mut first_by_stem: HashMap<String, &str> = HashMap::new();
    let mut clashes: Vec<String> = Vec::new();
    for r in records {
        let stem = Path::new(&r.image_filename)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        match first_by_stem.get(&stem) {
            Some(first) => clashes.push(format!("  {stem}.{ext} ← {first} / {}", r.image_filename)),
            None => {
                first_by_stem.insert(stem, &r.image_filename);
            }
        }
    }
    if clashes.is_empty() {
        return Ok(());
    }

    let total = clashes.len();
    clashes.truncate(MAX_SHOWN);
    if total > MAX_SHOWN {
        return Err(AppError::with(
            "export.nameCollisionTruncated",
            serde_json::json!({
                "format": format_name,
                "lines": clashes.join("\n"),
                "count": total - MAX_SHOWN
            }),
        ));
    }
    Err(AppError::with(
        "export.nameCollision",
        serde_json::json!({ "format": format_name, "lines": clashes.join("\n") }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(image_filename: &str) -> AnnotationRecord {
        AnnotationRecord {
            version: 1,
            image_filename: image_filename.to_string(),
            image_width: 100,
            image_height: 100,
            annotations: vec![],
        }
    }

    #[test]
    fn same_stem_different_ext_collides() {
        let err =
            ensure_unique_stems(&[rec("a.jpg"), rec("a.png")], "Pascal VOC", "xml")
                .unwrap_err()
                .to_string();
        assert!(err.contains("a.xml"), "应点名冲突输出文件: {err}");
        assert!(
            err.contains("a.jpg") && err.contains("a.png"),
            "应列出两张图: {err}"
        );
    }

    #[test]
    fn different_stems_pass() {
        assert!(ensure_unique_stems(&[rec("a.jpg"), rec("a_b.jpg")], "YOLO", "txt").is_ok());
    }

    #[test]
    fn extensionless_name_collides_with_stemmed_one() {
        assert!(ensure_unique_stems(&[rec("a.jpg"), rec("a")], "YOLO", "txt").is_err());
    }

    #[test]
    fn empty_filenames_collide() {
        // file_stem("") 为 None → 全部落到空 stem，导出会变成 .xml / .txt 这种隐藏文件
        assert!(ensure_unique_stems(&[rec(""), rec("")], "YOLO", "txt").is_err());
    }

    #[test]
    fn no_records_and_single_record_pass() {
        assert!(ensure_unique_stems(&[], "YOLO", "txt").is_ok());
        assert!(ensure_unique_stems(&[rec("a.jpg")], "YOLO", "txt").is_ok());
    }

    #[test]
    fn long_clash_list_is_truncated() {
        // 7 张同 stem → 6 处冲突，超过 MAX_SHOWN=5
        let records: Vec<_> = [
            "a.jpg", "a.png", "a.gif", "a.bmp", "a.webp", "a.tiff", "a.ico",
        ]
        .iter()
        .map(|n| rec(n))
        .collect();
        let err = ensure_unique_stems(&records, "Pascal VOC", "xml").unwrap_err();
        assert_eq!(
            err.code, "export.nameCollisionTruncated",
            "超长列表应截断: {err}"
        );
        assert_eq!(err.params["count"], 1, "截断数应是超出的那部分: {err}");
    }
}
