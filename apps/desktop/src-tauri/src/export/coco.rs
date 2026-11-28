/// COCO JSON 格式导出逻辑。
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::Serialize;

use super::geometry;
use super::helpers;
use crate::models::AppError;

#[derive(Serialize)]
struct CocoDataset {
    info: CocoInfo,
    images: Vec<CocoImage>,
    annotations: Vec<CocoAnnotation>,
    categories: Vec<CocoCategory>,
}

#[derive(Serialize)]
struct CocoInfo {
    description: String,
    version: String,
    year: String,
    date_created: String,
}

#[derive(Serialize)]
struct CocoImage {
    id: u32,
    file_name: String,
    width: u32,
    height: u32,
}

#[derive(Serialize)]
struct CocoAnnotation {
    id: u32,
    image_id: u32,
    category_id: u32,
    /// [x_top_left, y_top_left, width, height] in absolute pixels
    bbox: [f64; 4],
    area: f64,
    /// Polygon segmentation: [[x1,y1,x2,y2,...]]
    segmentation: Vec<Vec<f64>>,
    iscrowd: u8,
    /// Keypoints [x1,y1,v1,x2,y2,v2,...]，仅 pose 标注，无关键点时为空
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    keypoints: Vec<f64>,
    /// 关键点数量，仅 pose 标注
    #[serde(default, skip_serializing_if = "is_zero")]
    num_keypoints: u32,
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

#[derive(Serialize)]
struct CocoCategory {
    id: u32,
    name: String,
    supercategory: String,
    /// Pose 关键点名称，仅 pose 任务
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    keypoint_names: Vec<String>,
    /// Pose 骨架连接，仅 pose 任务
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    skeleton: Vec<[usize; 2]>,
}

/// 导出项目为 COCO JSON 格式。
///
/// 输出结构：
/// ```text
/// <导出包>/
///   ├── annotations.json
///   └── images/
/// ```
pub fn run(project_id: &str, output_zip: &str) -> Result<String, AppError> {
    let (cfg, records) = helpers::load_project_data(project_id)?;
    let stem = cfg.name.clone();

    let export_dir = std::env::temp_dir()
        .join("viz-annotate-export")
        .join(format!("{}_coco", project_id));
    let images_dir = export_dir.join("images");
    fs::create_dir_all(&images_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    // label_id → 1-based category id
    let label_id_to_cat_id: HashMap<String, u32> = cfg
        .labels
        .iter()
        .enumerate()
        .map(|(i, l)| (l.id.clone(), (i + 1) as u32))
        .collect();

    let categories: Vec<CocoCategory> = cfg
        .labels
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let keypoint_names = l
                .keypoint_defs
                .as_ref()
                .map(|defs| defs.iter().map(|d| d.name.clone()).collect())
                .unwrap_or_default();
            let skeleton = l.skeleton.clone().unwrap_or_default();
            CocoCategory {
                id: (i + 1) as u32,
                name: l.name.clone(),
                supercategory: "object".to_string(),
                keypoint_names,
                skeleton,
            }
        })
        .collect();

    let mut images = Vec::new();
    let mut annotations = Vec::new();
    let mut ann_id: u32 = 1;

    for (idx, record) in records.iter().enumerate() {
        let img_id = (idx + 1) as u32;

        images.push(CocoImage {
            id: img_id,
            file_name: record.image_filename.clone(),
            width: record.image_width,
            height: record.image_height,
        });

        let w_img = record.image_width as f64;
        let h_img = record.image_height as f64;
        if w_img <= 0.0 || h_img <= 0.0 {
            continue;
        }

        for ann in &record.annotations {
            let cat_id = match label_id_to_cat_id.get(&ann.label_id) {
                Some(&id) => id,
                None => continue,
            };

            if ann.points.is_empty() {
                continue;
            }

            let (bx, by, bw, bh) = geometry::compute_ann_bbox(&ann.points);
            if bw < 1.0 && bh < 1.0 {
                // Points: export as small bbox, clamped to image bounds
                let r = 2.0;
                let cx = ann.points[0].x.max(0.0).min(w_img);
                let cy = ann.points[0].y.max(0.0).min(h_img);
                let (pbx, pby, pbw, pbh) =
                    geometry::clamp_bbox(cx - r, cy - r, r * 2.0, r * 2.0, w_img, h_img);
                annotations.push(CocoAnnotation {
                    id: ann_id,
                    image_id: img_id,
                    category_id: cat_id,
                    bbox: [pbx, pby, pbw, pbh],
                    area: pbw * pbh,
                    segmentation: vec![],
                    iscrowd: 0,
                    keypoints: vec![],
                    num_keypoints: 0,
                });
                ann_id += 1;
                continue;
            }

            let segmentation: Vec<Vec<f64>> = match ann.annotation_type.as_str() {
                "rectangle" => {
                    if ann.points.len() >= 2 {
                        let x1 = ann.points[0].x.min(ann.points[1].x).max(0.0).min(w_img);
                        let y1 = ann.points[0].y.min(ann.points[1].y).max(0.0).min(h_img);
                        let x2 = ann.points[0].x.max(ann.points[1].x).max(0.0).min(w_img);
                        let y2 = ann.points[0].y.max(ann.points[1].y).max(0.0).min(h_img);
                        vec![vec![x1, y1, x2, y1, x2, y2, x1, y2]]
                    } else {
                        vec![]
                    }
                }
                "polygon" | "obb" => {
                    if ann.points.len() >= 3 {
                        // 不 clamp — COCO segmentation 支持越界坐标
                        let seg: Vec<f64> =
                            ann.points.iter().flat_map(|p| vec![p.x, p.y]).collect();
                        vec![seg]
                    } else {
                        vec![]
                    }
                }
                _ => vec![],
            };

            let (bx, by, bw, bh) = geometry::clamp_bbox(bx, by, bw, bh, w_img, h_img);

            let area = if matches!(ann.annotation_type.as_str(), "polygon" | "obb")
                && ann.points.len() >= 3
            {
                geometry::polygon_area(&ann.points)
            } else {
                bw * bh
            };

            // Pose 关键点：COCO 格式 [x1,y1,v1,x2,y2,v2,...]
            // 未放置的槽位按 COCO 惯例写 0,0,0（不是省略 —— 省略会让后面的坐标顶到别人的位置上）
            let (keypoints_flat, num_keypoints) = if ann.annotation_type == "pose" {
                if let Some(ref kps) = ann.keypoints {
                    let flat: Vec<f64> = kps
                        .iter()
                        .flat_map(|kp| match kp {
                            Some(k) => vec![k.x, k.y, k.visibility as f64],
                            None => vec![0.0, 0.0, 0.0],
                        })
                        .collect();
                    (flat, kps.iter().filter(|k| k.is_some()).count() as u32)
                } else {
                    (vec![], 0)
                }
            } else {
                (vec![], 0)
            };

            annotations.push(CocoAnnotation {
                id: ann_id,
                image_id: img_id,
                category_id: cat_id,
                bbox: [bx, by, bw, bh],
                area,
                segmentation,
                iscrowd: 0,
                keypoints: keypoints_flat,
                num_keypoints,
            });

            ann_id += 1;
        }
    }

    let now = chrono::Utc::now();
    let dataset = CocoDataset {
        info: CocoInfo {
            description: format!("{} - Exported by viz-annotate", stem),
            version: "1.0".to_string(),
            year: now.format("%Y").to_string(),
            date_created: now.format("%Y-%m-%d %H:%M:%S").to_string(),
        },
        images,
        annotations,
        categories,
    };

    let json = serde_json::to_string_pretty(&dataset).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    fs::write(export_dir.join("annotations.json"), json).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    helpers::copy_images(&records, &cfg.image_dir, &images_dir)?;

    // Create zip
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
