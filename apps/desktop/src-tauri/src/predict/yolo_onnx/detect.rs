/// YOLO 目标检测后处理。
///
/// 支持 Post-NMS、YOLOv5 raw、YOLOv8/v11 raw 三种 tensor 格式，
/// 自动识别布局并执行置信度过滤 + class-aware NMS。

use super::common::{nms, transpose, Detection, RawOutput};

/// YOLO 输出 tensor 后处理：置信度过滤 + NMS。
///
/// 支持三种输出格式：
/// - Post-NMS: [1, max_det, 5|6] — 模型内置 NMS（x1,y1,x2,y2,conf[,class_id]）
/// - Post-NMS+mask: [1, max_det, 6+nm] — 分割模型内置 NMS（+mask_coeffs，忽略）
/// - YOLOv5:   [1, N, 5+nc] — raw 输出，带 objectness score
/// - YOLOv8/v11: [1, 4+nc, N] — raw 输出，无 objectness score
pub fn yolo_postprocess(
    output: &RawOutput,
    conf_threshold: f32,
    iou_threshold: f32,
) -> Vec<Detection> {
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

    // Post-NMS 格式：特征维度 5 或 6（或 6+nm 对应 seg 模型）
    // 判断依据：features ≤ 6 或者 features 在合理的小范围内（Post-NMS）
    // Raw v8 tensor 的 features = 4+nc（通常 ≥ 80），不会和 Post-NMS 混淆
    let is_post_nms =
        features <= 6 || (features > 6 && features <= 45 && n <= 1000 && dim2 <= dim1);
    // ↑ features ∈ [7, 45] 且 n 较大且 shape=[1, features, n] 不转置 → Post-NMS+mask
    // 实际上更可靠的判断：Post-NMS 的 n 通常为 300，features 小；raw 的 features 大

    if is_post_nms {
        let class_id_offset = if features >= 6 { 5 } else { 4 };
        let detections: Vec<Detection> = (0..n)
            .filter_map(|i| {
                let base = i * features;
                let conf = output.data[base + 4];
                if conf < conf_threshold {
                    return None;
                }
                Some(Detection {
                    x1: output.data[base],
                    y1: output.data[base + 1],
                    x2: output.data[base + 2],
                    y2: output.data[base + 3],
                    confidence: conf,
                    class_id: if features >= 6 {
                        output.data[base + class_id_offset] as usize
                    } else {
                        0
                    },
                    mask_coeffs: vec![],
                })
            })
            .collect();
        return nms(detections, iou_threshold);
    }

    // Raw tensor 格式，需转置
    let transposed = if dim2 > dim1 {
        transpose(&output.data, dim2, dim1)
    } else {
        output.data.to_vec()
    };

    let nc = features.saturating_sub(4);
    let is_v8 = nc > 0 && features != 5 + nc;

    let detections: Vec<Detection> = (0..n)
        .filter_map(|i| {
            let base = i * features;
            if is_v8 {
                // v8: [cx, cy, w, h, cls_0..cls_N]，无 obj_conf
                let (cls_id, &max_cls) = transposed[base + 4..base + features]
                    .iter()
                    .enumerate()
                    .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())?;
                if max_cls < conf_threshold {
                    return None;
                }
                let (cx, cy, hw, hh) = (
                    transposed[base],
                    transposed[base + 1],
                    transposed[base + 2],
                    transposed[base + 3],
                );
                Some(Detection {
                    x1: cx - hw / 2.0,
                    y1: cy - hh / 2.0,
                    x2: cx + hw / 2.0,
                    y2: cy + hh / 2.0,
                    confidence: max_cls,
                    class_id: cls_id,
                    mask_coeffs: vec![],
                })
            } else {
                // v5: [cx, cy, w, h, obj_conf, cls_0..cls_N]
                let obj_conf = transposed[base + 4];
                if obj_conf < conf_threshold {
                    return None;
                }
                let num_cls = features.saturating_sub(5).max(1);
                let (cls_id, &max_cls) = transposed[base + 5..base + 5 + num_cls]
                    .iter()
                    .enumerate()
                    .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())?;
                let conf = obj_conf * max_cls;
                if conf < conf_threshold {
                    return None;
                }
                let (cx, cy, hw, hh) = (
                    transposed[base],
                    transposed[base + 1],
                    transposed[base + 2],
                    transposed[base + 3],
                );
                Some(Detection {
                    x1: cx - hw / 2.0,
                    y1: cy - hh / 2.0,
                    x2: cx + hw / 2.0,
                    y2: cy + hh / 2.0,
                    confidence: conf,
                    class_id: cls_id,
                    mask_coeffs: vec![],
                })
            }
        })
        .collect();

    nms(detections, iou_threshold)
}
