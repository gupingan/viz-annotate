/// YOLO 格式导出逻辑。
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::geometry;
use crate::models::AppError;

/// 导出项目为 YOLO 格式。
///
/// 生成目录结构：
/// ```text
/// <导出包>/
///   ├── classes.txt
///   ├── images/{train,val,test}/
///   └── labels/{train,val,test}/
/// ```
pub fn run(project_id: &str, output_zip: &str, train_ratio: f64) -> Result<String, AppError> {
    let (cfg, records) = super::helpers::load_project_data(project_id)?;
    let stem = cfg.name.clone();
    super::helpers::ensure_unique_stems(&records, "YOLO", "txt")?;

    // Create export directory structure
    let export_dir = std::env::temp_dir()
        .join("viz-annotate-export")
        .join(format!("{}_yolo", project_id));
    let dirs = [
        export_dir.join("images").join("train"),
        export_dir.join("images").join("val"),
        export_dir.join("images").join("test"),
        export_dir.join("labels").join("train"),
        export_dir.join("labels").join("val"),
        export_dir.join("labels").join("test"),
    ];
    for d in &dirs {
        fs::create_dir_all(d).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }

    // Build label index (by ID)
    let label_id_to_index: HashMap<String, usize> = cfg
        .labels
        .iter()
        .enumerate()
        .map(|(i, l)| (l.id.clone(), i))
        .collect();

    // Write classes.txt
    let classes_content = cfg
        .labels
        .iter()
        .map(|l| l.name.clone())
        .collect::<Vec<_>>()
        .join("\n");
    fs::write(export_dir.join("classes.txt"), classes_content).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    // Write data.yaml (YOLO dataset config)
    let mut yaml = String::new();
    yaml.push_str(&format!("path: {}\n", stem));
    yaml.push_str("train: images/train\n");
    yaml.push_str("val: images/val\n");
    yaml.push_str("\nnames:\n");
    for (i, l) in cfg.labels.iter().enumerate() {
        yaml.push_str(&format!("  {}: {}\n", i, l.name));
    }
    // Pose-specific: kpt_shape and skeleton (from first label with keypoint_defs)
    if let Some(label_with_kpts) = cfg
        .labels
        .iter()
        .find(|l| l.keypoint_defs.as_ref().map_or(false, |k| !k.is_empty()))
    {
        if let Some(ref kpt_defs) = label_with_kpts.keypoint_defs {
            yaml.push_str(&format!("\nkpt_shape: [{}, 3]\n", kpt_defs.len()));
            if let Some(ref skel) = label_with_kpts.skeleton {
                if !skel.is_empty() {
                    let skel_str = skel
                        .iter()
                        .map(|pair| format!("[{}, {}]", pair[0], pair[1]))
                        .collect::<Vec<_>>()
                        .join(", ");
                    yaml.push_str(&format!("skeleton: [{}]\n", skel_str));
                }
            }
        }
    }
    fs::write(export_dir.join("data.yaml"), yaml).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let train_count = (records.len() as f64 * train_ratio).round() as usize;

    for (i, record) in records.iter().enumerate() {
        let (img_dest, lbl_dest) = if i < train_count {
            (&dirs[0], &dirs[3]) // images/train, labels/train
        } else {
            (&dirs[1], &dirs[4]) // images/val, labels/val
        };

        // Copy image
        let src_img = PathBuf::from(&cfg.image_dir).join(&record.image_filename);
        if src_img.exists() {
            let _ = fs::copy(&src_img, img_dest.join(&record.image_filename));
        }

        // Generate YOLO label file
        let label_filename = Path::new(&record.image_filename)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string()
            + ".txt";

        let mut yolo_lines = vec![];
        let w_img = record.image_width as f64;
        let h_img = record.image_height as f64;
        if w_img <= 0.0 || h_img <= 0.0 {
            continue;
        }
        for ann in &record.annotations {
            if let Some(&class_id) = label_id_to_index.get(&ann.label_id) {
                match ann.annotation_type.as_str() {
                    "rectangle" => {
                        if ann.points.len() >= 2 {
                            let x1 = ann.points[0].x.min(ann.points[1].x);
                            let y1 = ann.points[0].y.min(ann.points[1].y);
                            let x2 = ann.points[0].x.max(ann.points[1].x);
                            let y2 = ann.points[0].y.max(ann.points[1].y);
                            let (bx, by, bw, bh) =
                                geometry::clamp_bbox(x1, y1, x2 - x1, y2 - y1, w_img, h_img);
                            let cx = (bx + bw / 2.0) / w_img;
                            let cy = (by + bh / 2.0) / h_img;
                            let w = bw / w_img;
                            let h = bh / h_img;
                            yolo_lines.push(format!(
                                "{} {:.6} {:.6} {:.6} {:.6}",
                                class_id, cx, cy, w, h
                            ));
                        }
                    }
                    "polygon" | "obb" => {
                        if !ann.points.is_empty() {
                            let mut parts = vec![class_id.to_string()];
                            for p in &ann.points {
                                // 不 clamp — YOLO seg/obb 格式允许越界坐标
                                parts.push(format!("{:.6}", p.x / w_img));
                                parts.push(format!("{:.6}", p.y / h_img));
                            }
                            yolo_lines.push(parts.join(" "));
                        }
                    }
                    "pose" => {
                        // YOLO Pose 格式: <cls> <cx> <cy> <w> <h> <px1> <py1> <v1> ...
                        if ann.points.len() >= 2 {
                            let x1 = ann.points[0].x.min(ann.points[1].x);
                            let y1 = ann.points[0].y.min(ann.points[1].y);
                            let x2 = ann.points[0].x.max(ann.points[1].x);
                            let y2 = ann.points[0].y.max(ann.points[1].y);
                            let (bx, by, bw, bh) =
                                geometry::clamp_bbox(x1, y1, x2 - x1, y2 - y1, w_img, h_img);
                            let cx = (bx + bw / 2.0) / w_img;
                            let cy = (by + bh / 2.0) / h_img;
                            let w = bw / w_img;
                            let h = bh / h_img;
                            let mut parts = vec![format!(
                                "{} {:.6} {:.6} {:.6} {:.6}",
                                class_id, cx, cy, w, h
                            )];
                            if let Some(ref kps) = ann.keypoints {
                                for kp in kps {
                                    // keypoints 存储的是像素坐标，需要归一化。
                                    // 未放置的槽位写 0 0 0（省略会让后面的坐标顶到别人的位置上）
                                    let (x, y, v) = match kp {
                                        Some(k) => (k.x / w_img, k.y / h_img, k.visibility),
                                        None => (0.0, 0.0, 0),
                                    };
                                    parts.push(format!("{:.6} {:.6} {}", x, y, v));
                                }
                            }
                            yolo_lines.push(parts.join(" "));
                        }
                    }
                    _ => {} // Point and Line not standard YOLO
                }
            }
        }

        fs::write(lbl_dest.join(&label_filename), yolo_lines.join("\n")).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }

    // Create zip
    let zip_path = PathBuf::from(output_zip);
    let zip_file = fs::File::create(&zip_path).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let mut zip = zip::ZipWriter::new(zip_file);
    let options =
        zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    super::helpers::write_zip_from_dir(&mut zip, &export_dir, &export_dir, options)?;
    zip.finish().map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    // Clean up temp directory
    let _ = fs::remove_dir_all(&export_dir);

    Ok(zip_path.to_string_lossy().to_string())
}
