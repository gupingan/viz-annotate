//! CSV 导出。points 与 keypoints 以 JSON 嵌在单个单元格里，消费方按 JSON 解析这两列。
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use super::helpers;
use crate::models::{AppError, KeypointInstance};

/// CSV 字段转义：包含逗号/引号/换行时用双引号包裹
fn csv_escape_field(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// 导出项目为 CSV 格式。
///
/// 输出结构：
/// ```text
/// <导出包>/
///   ├── annotations.csv
///   └── images/
/// ```
///
/// 列: image_filename, image_width, image_height, annotation_id, annotation_type,
///     label_name, label_id, points (JSON)
pub fn run(project_id: &str, output_zip: &str) -> Result<String, AppError> {
    let (cfg, records) = helpers::load_project_data(project_id)?;

    let export_dir = std::env::temp_dir()
        .join("viz-annotate-export")
        .join(format!("{}_csv", project_id));
    let images_dir = export_dir.join("images");
    fs::create_dir_all(&images_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let label_id_to_name: HashMap<String, &str> = cfg
        .labels
        .iter()
        .map(|l| (l.id.clone(), l.name.as_str()))
        .collect();

    let mut csv = String::new();
    csv.push_str("image_filename,image_width,image_height,annotation_id,annotation_type,label_name,label_id,points,keypoints\n");

    for record in &records {
        for ann in &record.annotations {
            let label_name = label_id_to_name.get(&ann.label_id).unwrap_or(&"");
            let points_json = serde_json::to_string(&ann.points).unwrap_or_default();
            // 未放置的槽位写成 0,0,0 —— 与 COCO/YOLO 同口径，导出结构不变
            let kpts_json = ann
                .keypoints
                .as_ref()
                .filter(|k| !k.is_empty())
                .map(|k| {
                    let flat: Vec<KeypointInstance> = k
                        .iter()
                        .map(|kp| {
                            kp.clone().unwrap_or(KeypointInstance {
                                x: 0.0,
                                y: 0.0,
                                visibility: 0,
                            })
                        })
                        .collect();
                    serde_json::to_string(&flat).unwrap_or_default()
                })
                .unwrap_or_default();

            csv.push_str(&format!(
                "{},{},{},{},{},{},{},{},{}\n",
                csv_escape_field(&record.image_filename),
                record.image_width,
                record.image_height,
                csv_escape_field(&ann.id),
                csv_escape_field(&ann.annotation_type),
                csv_escape_field(label_name),
                csv_escape_field(&ann.label_id),
                csv_escape_field(&points_json),
                csv_escape_field(&kpts_json),
            ));
        }
    }

    fs::write(export_dir.join("annotations.csv"), &csv).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    helpers::copy_images(&records, &cfg.image_dir, &images_dir)?;

    // 打包 zip
    let zip_path = PathBuf::from(output_zip);
    let zip_file = fs::File::create(&zip_path).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let mut zip = zip::ZipWriter::new(zip_file);
    let options =
        zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    helpers::write_zip_from_dir(&mut zip, &export_dir, &export_dir, options)?;
    zip.finish().map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let _ = fs::remove_dir_all(&export_dir);
    Ok(zip_path.to_string_lossy().to_string())
}
