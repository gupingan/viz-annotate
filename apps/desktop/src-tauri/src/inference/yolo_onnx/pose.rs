/// YOLO Pose 后处理：bbox + keypoints。
///
/// 模型输出格式: `[1, 4+1+nk*3, N]` (v8/v11 raw) 或 Post-NMS `[1, N, 7+nk*3]`
/// 其中每个 keypoint 占 3 列: `[x, y, visibility_raw]`
///
/// 流程与 ultralytics `PosePredictor.construct_result` 一致：
/// 1. NMS（复用 detect 的 NMS 逻辑）
/// 2. 提取 keypoints 列
/// 3. 关键点坐标 unletterbox 到原图
/// 4. visibility_raw 保留原始置信度（0~1），由前端映射为 0/1/2
use super::common::{RawOutput, transpose, unletterbox};

/// Pose 检测结果
pub struct PoseDetection {
    pub x1: f32,
    pub y1: f32,
    pub x2: f32,
    pub y2: f32,
    pub confidence: f32,
    pub class_id: usize,
    /// 关键点 `[[x, y, visibility], ...]`，原图像素坐标，visibility 为原始置信度 0~1
    pub keypoints: Vec<[f32; 3]>,
}

/// YOLO Pose 后处理。
pub fn yolo_pose_postprocess(
    output: &RawOutput,
    conf_threshold: f32,
    iou_threshold: f32,
    orig_w: u32,
    orig_h: u32,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
    nk: usize,
) -> Vec<PoseDetection> {
    let shape = &output.shape;
    if shape.len() != 3 {
        return vec![];
    }

    let (dim1, dim2) = (shape[1], shape[2]);
    let (n, features) = if dim2 > dim1 {
        (dim2, dim1)
    } else {
        (dim1, dim2)
    };

    // 特征数 = 4(bbox) + 1(conf) + nk*3(kpts)
    let expected = 4 + 1 + nk * 3;
    if features < expected {
        return vec![];
    }

    let transposed = if dim2 > dim1 {
        transpose(&output.data, dim2, dim1)
    } else {
        output.data.to_vec()
    };

    let orig_wf = orig_w as f32;
    let orig_hf = orig_h as f32;

    // 1. 置信度过滤 + xywh→xyxy + 提取关键点
    let mut dets: Vec<PoseDetection> = (0..n)
        .filter_map(|i| {
            let base = i * features;
            let conf = transposed[base + 4];
            if conf < conf_threshold {
                return None;
            }

            // xywh → xyxy（letterbox 坐标）
            let cx = transposed[base];
            let cy = transposed[base + 1];
            let hw = transposed[base + 2] / 2.0;
            let hh = transposed[base + 3] / 2.0;

            // unletterbox bbox 到原图
            let (ox1, oy1) = unletterbox(cx - hw, cy - hh, scale, pad_x, pad_y, orig_wf, orig_hf);
            let (ox2, oy2) = unletterbox(cx + hw, cy + hh, scale, pad_x, pad_y, orig_wf, orig_hf);

            // 提取关键点并 unletterbox（保留原始 visibility 置信度 0~1）
            let mut keypoints = Vec::with_capacity(nk);
            for k in 0..nk {
                let kx = transposed[base + 5 + k * 3];
                let ky = transposed[base + 5 + k * 3 + 1];
                let vis_raw = transposed[base + 5 + k * 3 + 2];
                let (okx, oky) = unletterbox(kx, ky, scale, pad_x, pad_y, orig_wf, orig_hf);
                keypoints.push([okx, oky, vis_raw]);
            }

            Some(PoseDetection {
                x1: ox1,
                y1: oy1,
                x2: ox2,
                y2: oy2,
                confidence: conf,
                class_id: 0, // pose 模型通常单类
                keypoints,
            })
        })
        .collect();

    // 2. 按置信度降序排序
    dets.sort_by(|a, b| b.confidence.partial_cmp(&a.confidence).unwrap());

    // 3. NMS（class-aware，与 detect 一致）
    let max_det = 300usize;
    let mut active = vec![true; dets.len()];
    let mut keep_indices = Vec::with_capacity(max_det);
    for i in 0..dets.len() {
        if !active[i] {
            continue;
        }
        keep_indices.push(i);
        if keep_indices.len() >= max_det {
            break;
        }
        for j in (i + 1)..dets.len() {
            if active[j]
                && (dets[i].class_id == dets[j].class_id)
                && bbox_iou(&dets[i], &dets[j]) > iou_threshold
            {
                active[j] = false;
            }
        }
    }

    // 按索引提取保留的检测（用 drain 或直接构造，避免 remove 索引偏移）
    keep_indices
        .into_iter()
        .map(|i| {
            let d = &dets[i];
            PoseDetection {
                x1: d.x1,
                y1: d.y1,
                x2: d.x2,
                y2: d.y2,
                confidence: d.confidence,
                class_id: d.class_id,
                keypoints: d.keypoints.clone(),
            }
        })
        .collect()
}

fn bbox_iou(a: &PoseDetection, b: &PoseDetection) -> f32 {
    let x1 = a.x1.max(b.x1);
    let y1 = a.y1.max(b.y1);
    let x2 = a.x2.min(b.x2);
    let y2 = a.y2.min(b.y2);
    let inter = (x2 - x1).max(0.0) * (y2 - y1).max(0.0);
    let area_a = (a.x2 - a.x1) * (a.y2 - a.y1);
    let area_b = (b.x2 - b.x1) * (b.y2 - b.y1);
    inter / (area_a + area_b - inter + 1e-6)
}
