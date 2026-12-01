//! Pascal VOC 导出。point 写成以它为中心的 4 像素框；Annotations/stem.xml 按名配对，同名 stem 直接拒绝导出。
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::geometry;
use super::helpers;
use crate::models::AppError;

/// XML 特殊字符转义
fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// 导出项目为 Pascal VOC XML 格式。
///
/// 输出结构：
/// ```text
/// <导出包>/
///   ├── Annotations/  (per-image XML)
///   └── JPEGImages/   (image files)
/// ```
///
/// 每个标注导出为 bndbox (xmin, ymin, xmax, ymax)。
/// polygon 导出其 AABB 包围盒。
pub fn run(project_id: &str, output_zip: &str) -> Result<String, AppError> {
    let (cfg, records) = helpers::load_project_data(project_id)?;
    helpers::ensure_unique_stems(&records, "Pascal VOC", "xml")?;

    let export_dir = std::env::temp_dir()
        .join("viz-annotate-export")
        .join(format!("{}_voc", project_id));
    let ann_dir = export_dir.join("Annotations");
    let img_dir = export_dir.join("JPEGImages");
    fs::create_dir_all(&ann_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    fs::create_dir_all(&img_dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let label_id_to_name: HashMap<String, &str> = cfg
        .labels
        .iter()
        .map(|l| (l.id.clone(), l.name.as_str()))
        .collect();

    for record in &records {
        let stem = Path::new(&record.image_filename)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy();

        let mut xml = String::with_capacity(1024);
        xml.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        xml.push_str("<annotation>\n");
        xml.push_str(&format!("  <folder>{}</folder>\n", xml_escape(&stem)));
        xml.push_str(&format!(
            "  <filename>{}</filename>\n",
            xml_escape(&record.image_filename)
        ));
        xml.push_str("  <source>\n");
        xml.push_str("    <database>viz-annotate</database>\n");
        xml.push_str("  </source>\n");
        xml.push_str("  <size>\n");
        xml.push_str(&format!("    <width>{}</width>\n", record.image_width));
        xml.push_str(&format!("    <height>{}</height>\n", record.image_height));
        xml.push_str("    <depth>3</depth>\n");
        xml.push_str("  </size>\n");
        xml.push_str("  <segmented>0</segmented>\n");

        for ann in &record.annotations {
            let name = match label_id_to_name.get(&ann.label_id) {
                Some(&n) => n,
                None => continue,
            };

            if ann.points.is_empty() {
                continue;
            }

            let (bx, by, bw, bh) = geometry::compute_ann_bbox(&ann.points);
            let w_img = record.image_width as f64;
            let h_img = record.image_height as f64;

            if bw < 1.0 && bh < 1.0 {
                // point 标注写成小 bbox
                let r = 2.0;
                let cx = ann.points[0].x.max(0.0).min(w_img);
                let cy = ann.points[0].y.max(0.0).min(h_img);
                let (pbx, pby, pbw, pbh) =
                    geometry::clamp_bbox(cx - r, cy - r, r * 2.0, r * 2.0, w_img, h_img);
                xml.push_str("  <object>\n");
                xml.push_str(&format!("    <name>{}</name>\n", xml_escape(name)));
                xml.push_str("    <pose>Unspecified</pose>\n");
                xml.push_str("    <truncated>0</truncated>\n");
                xml.push_str("    <difficult>0</difficult>\n");
                xml.push_str("    <bndbox>\n");
                xml.push_str(&format!("      <xmin>{:.0}</xmin>\n", pbx));
                xml.push_str(&format!("      <ymin>{:.0}</ymin>\n", pby));
                xml.push_str(&format!("      <xmax>{:.0}</xmax>\n", pbx + pbw));
                xml.push_str(&format!("      <ymax>{:.0}</ymax>\n", pby + pbh));
                xml.push_str("    </bndbox>\n");
                xml.push_str("  </object>\n");
                continue;
            }

            let (bx, by, bw, bh) = geometry::clamp_bbox(bx, by, bw, bh, w_img, h_img);

            xml.push_str("  <object>\n");
            xml.push_str(&format!("    <name>{}</name>\n", xml_escape(name)));
            xml.push_str("    <pose>Unspecified</pose>\n");
            xml.push_str("    <truncated>0</truncated>\n");
            xml.push_str("    <difficult>0</difficult>\n");
            xml.push_str("    <bndbox>\n");
            xml.push_str(&format!("      <xmin>{:.0}</xmin>\n", bx));
            xml.push_str(&format!("      <ymin>{:.0}</ymin>\n", by));
            xml.push_str(&format!("      <xmax>{:.0}</xmax>\n", bx + bw));
            xml.push_str(&format!("      <ymax>{:.0}</ymax>\n", by + bh));
            xml.push_str("    </bndbox>\n");
            xml.push_str("  </object>\n");
        }

        xml.push_str("</annotation>\n");

        let xml_path = ann_dir.join(format!("{}.xml", stem));
        fs::write(&xml_path, xml).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;

        let src_img = PathBuf::from(&cfg.image_dir).join(&record.image_filename);
        if src_img.exists() {
            let _ = fs::copy(&src_img, img_dir.join(&record.image_filename));
        }
    }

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
