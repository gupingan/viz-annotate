//! 结构化 JSON 导出。标签名在导出时从 cfg 解析，之后改名不影响已导出的文件。
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::Serialize;

use super::helpers;
use crate::models::{AppError, Point};

#[derive(Serialize)]
struct JsonExportImage {
    image_filename: String,
    image_width: u32,
    image_height: u32,
    annotations: Vec<JsonExportAnnotation>,
}

#[derive(Serialize)]
struct JsonExportAnnotation {
    id: String,
    annotation_type: String,
    label_name: String,
    label_id: String,
    locked: bool,
    points: Vec<Point>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    keypoints: Option<Vec<KeypointExport>>,
}

#[derive(Serialize)]
struct KeypointExport {
    x: f64,
    y: f64,
    visibility: u8,
}

/// 导出项目为 JSON 格式（结构化，含完整点坐标）。
///
/// 输出结构：
/// ```text
/// <导出包>/
///   ├── annotations.json
///   └── images/
/// ```
pub fn run(project_id: &str, output_zip: &str) -> Result<String, AppError> {
    let (cfg, records) = helpers::load_project_data(project_id)?;

    let export_dir = std::env::temp_dir()
        .join("viz-annotate-export")
        .join(format!("{}_json", project_id));
    let images_dir = export_dir.join("images");
    fs::create_dir_all(&images_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let label_id_to_name: HashMap<String, &str> = cfg
        .labels
        .iter()
        .map(|l| (l.id.clone(), l.name.as_str()))
        .collect();

    let images: Vec<JsonExportImage> = records
        .iter()
        .map(|record| JsonExportImage {
            image_filename: record.image_filename.clone(),
            image_width: record.image_width,
            image_height: record.image_height,
            annotations: record
                .annotations
                .iter()
                .map(|ann| {
                    // 未放置的槽位写成 0,0,0 —— 与 COCO/YOLO 同口径，导出结构不变
                    let keypoints = ann.keypoints.as_ref().map(|kps| {
                        kps.iter()
                            .map(|kp| match kp {
                                Some(k) => KeypointExport {
                                    x: k.x,
                                    y: k.y,
                                    visibility: k.visibility,
                                },
                                None => KeypointExport {
                                    x: 0.0,
                                    y: 0.0,
                                    visibility: 0,
                                },
                            })
                            .collect()
                    });
                    JsonExportAnnotation {
                        id: ann.id.clone(),
                        annotation_type: ann.annotation_type.clone(),
                        label_name: label_id_to_name
                            .get(&ann.label_id)
                            .unwrap_or(&"")
                            .to_string(),
                        label_id: ann.label_id.clone(),
                        locked: ann.locked,
                        points: ann.points.clone(),
                        keypoints,
                    }
                })
                .collect(),
        })
        .collect();

    let json = serde_json::to_string_pretty(&images).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    fs::write(export_dir.join("annotations.json"), json).map_err(|e| {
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
