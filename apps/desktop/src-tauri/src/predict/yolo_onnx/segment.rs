/// YOLO 分割后处理。
///
/// 支持 Post-NMS+mask（[1,max_det,6+nm]）和 raw tensor 两种格式，
/// 自动检测 mask/class 特征排序，生成多边形轮廓。
/// mask 处理流程与 ultralytics 一致：crop → bilinear upsample → threshold → contour trace。

use super::common::{
    bilinear_resize_f32, douglas_peucker, iou, transpose, unletterbox, Detection, RawOutput,
};

// ===================== 数据结构 =====================

/// 分割模型输出的单个检测结果
pub struct SegDetection {
    pub x1: f32,
    pub y1: f32,
    pub x2: f32,
    pub y2: f32,
    pub confidence: f32,
    pub class_id: usize,
    /// 转换到原图坐标的多边形顶点 [(x, y), ...]
    pub polygon: Vec<(f32, f32)>,
}

// ===================== 后处理 =====================

/// YOLOv8-seg 后处理：检测 + mask 系数 → 多边形。
///
/// 支持两种输出格式：
/// - Post-NMS: `[1, max_det, 6+nm]` — 模型内置 NMS（x1,y1,x2,y2,conf,class_id,mask_coeffs）
/// - Raw tensor: `[1, 4+nm+nc, N]` — 未经过 NMS（cx,cy,w,h,mask_coeffs,class_scores）
pub fn yolo_seg_postprocess(
    det_output: &RawOutput,
    proto_output: &RawOutput,
    conf_threshold: f32,
    iou_threshold: f32,
    orig_w: u32,
    orig_h: u32,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
    input_size: u32,
    seg_simplify: f32,
) -> Vec<SegDetection> {
    let shape = &det_output.shape;
    if shape.len() != 3 {
        return vec![];
    }

    let proto_shape = &proto_output.shape;
    if proto_shape.len() != 4 {
        return vec![];
    }
    let nm = proto_shape[1]; // [1, nm, mask_h, mask_w]
    let mask_h = proto_shape[2];
    let mask_w = proto_shape[3];
    let proto_data = &proto_output.data;

    let (dim1, dim2) = (shape[1], shape[2]);
    let (n, features) = if dim2 > dim1 {
        (dim2, dim1)
    } else {
        (dim1, dim2)
    };

    if features < 6 {
        return vec![];
    }

    // ---- Post-NMS + mask 格式: features == 6 + nm ----
    // layout: [x1, y1, x2, y2, conf, class_id, mask_0..mask_{nm-1}]
    // 注意：模型输出的 bbox 是 letterbox 坐标，需 unletterbox 到原图坐标
    let detections = if features == 6 + nm {
        let orig_wf = orig_w as f32;
        let orig_hf = orig_h as f32;
        (0..n)
            .filter_map(|i| {
                let base = i * features;
                let conf = det_output.data[base + 4];
                if conf < conf_threshold {
                    return None;
                }
                let (lx1, ly1) = unletterbox(
                    det_output.data[base],
                    det_output.data[base + 1],
                    scale,
                    pad_x,
                    pad_y,
                    orig_wf,
                    orig_hf,
                );
                let (lx2, ly2) = unletterbox(
                    det_output.data[base + 2],
                    det_output.data[base + 3],
                    scale,
                    pad_x,
                    pad_y,
                    orig_wf,
                    orig_hf,
                );
                Some(Detection {
                    x1: lx1,
                    y1: ly1,
                    x2: lx2,
                    y2: ly2,
                    confidence: conf,
                    class_id: det_output.data[base + 5] as usize,
                    mask_coeffs: det_output.data[base + 6..base + 6 + nm].to_vec(),
                })
            })
            .collect::<Vec<_>>() // Post-NMS: 不需要额外 NMS
    }
    // ---- Raw tensor 格式 ----
    // 特征布局可能是：
    //   A: [bbox(4), mask(nm), class(nc)]  — mask 在前
    //   B: [bbox(4), class(nc), mask(nm)]  — class 在前（v8-seg 默认）
    // 通过比较两段的最大值自动判断：mask 系数值远小于 class logits
    else if features >= 4 + nm + 1 {
        let nc = features - 4 - nm;
        let transposed = if dim2 > dim1 {
            transpose(&det_output.data, dim2, dim1)
        } else {
            det_output.data.to_vec()
        };
        let orig_wf = orig_w as f32;
        let orig_hf = orig_h as f32;

        // 自动检测布局：
        // mask 系数有负值（范围 [-2, 2]），class score 无负值（sigmoid 输出 [0,1]）
        // 如果 [4..4+nm) 有负值 → mask 在前 [bbox, mask, class]
        // 否则 → class 在前 [bbox, class, mask]（v8-seg 默认）
        let (mask_start, cls_start) = {
            let has_negative = (0..n).step_by(50).any(|i| {
                let base = i * features;
                transposed[base + 4..base + 4 + nm]
                    .iter()
                    .any(|&v| v < -0.01)
            });
            if has_negative {
                (4, 4 + nm) // mask 在前
            } else {
                (4 + nc, 4) // class 在前
            }
        };

        let mut dets: Vec<Detection> = (0..n)
            .filter_map(|i| {
                let base = i * features;
                let (cls_id, &max_cls) = transposed[base + cls_start..base + cls_start + nc]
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
                let (ox1, oy1) = unletterbox(
                    cx - hw / 2.0,
                    cy - hh / 2.0,
                    scale,
                    pad_x,
                    pad_y,
                    orig_wf,
                    orig_hf,
                );
                let (ox2, oy2) = unletterbox(
                    cx + hw / 2.0,
                    cy + hh / 2.0,
                    scale,
                    pad_x,
                    pad_y,
                    orig_wf,
                    orig_hf,
                );
                Some(Detection {
                    x1: ox1,
                    y1: oy1,
                    x2: ox2,
                    y2: oy2,
                    confidence: max_cls,
                    class_id: cls_id,
                    mask_coeffs: transposed[base + mask_start..base + mask_start + nm].to_vec(),
                })
            })
            .collect();

        // NMS（class-aware, max_det=300 — 与 ultralytics agnostic=False 一致）
        dets.sort_by(|a, b| b.confidence.partial_cmp(&a.confidence).unwrap());
        let max_det = 300usize;
        let mut keep = Vec::with_capacity(max_det);
        let mut active = vec![true; dets.len()];
        for i in 0..dets.len() {
            if !active[i] {
                continue;
            }
            keep.push(dets[i].clone());
            if keep.len() >= max_det {
                break;
            }
            for j in (i + 1)..dets.len() {
                if active[j]
                    && (dets[i].class_id == dets[j].class_id)
                    && iou(&dets[i], &dets[j]) > iou_threshold
                {
                    active[j] = false;
                }
            }
        }
        keep
    } else {
        return vec![];
    };

    // 对每个检测计算 mask → polygon
    detections
        .into_iter()
        .filter_map(|det| {
            compute_seg_polygon(
                &det,
                proto_data,
                nm,
                mask_h,
                mask_w,
                scale,
                pad_x,
                pad_y,
                input_size,
                seg_simplify,
            )
        })
        .collect()
}

// ===================== Mask → Polygon =====================

/// 从单个检测 + 原型 mask 计算分割多边形
///
/// 流程与 ultralytics 一致：
/// 1. 矩阵乘法生成 raw logit mask（160×160）
/// 2. crop_mask：在 160×160 空间裁剪到 bbox 区域
/// 3. 双线性上采样到 input_size（640×640）
/// 4. 二值化：logit > 0（等价于 sigmoid > 0.5）
/// 5. 坐标映射到原图空间
/// 6. 轮廓追踪提取多边形
fn compute_seg_polygon(
    det: &Detection,
    proto_data: &[f32],
    nm: usize,
    mask_h: usize,
    mask_w: usize,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
    input_size: u32,
    seg_simplify: f32,
) -> Option<SegDetection> {
    if det.mask_coeffs.is_empty() {
        return None;
    }
    let input_size_f = input_size as f32;

    // ---- 1. 矩阵乘法：coeffs × protos → raw logit mask (mask_h × mask_w) ----
    // 与 ultralytics 一致：(N, 32) @ (32, mask_h*mask_w) → (N, mask_h, mask_w)
    // 此处单个检测，所以是 dot product per pixel
    let mask_size = mask_h * mask_w;
    let mut raw_logits = vec![0.0f32; mask_size];
    for m in 0..mask_size {
        let mut val = 0.0f32;
        for k in 0..nm {
            val += det.mask_coeffs[k] * proto_data[k * mask_size + m];
        }
        raw_logits[m] = val; // 保持 raw logit，不应用 sigmoid
    }

    // ---- 2. crop_mask：在 mask 空间裁剪到 bbox 区域 ----
    // ultralytics: bboxes scaled by (mask_w/input_size, mask_h/input_size)
    // det.bbox 在原图空间 → 先映射回 letterbox 空间 → 再缩放到 mask 空间
    let ratio_w = mask_w as f32 / input_size_f;
    let ratio_h = mask_h as f32 / input_size_f;
    let m_x1 = ((det.x1 * scale + pad_x) * ratio_w).max(0.0) as usize;
    let m_y1 = ((det.y1 * scale + pad_y) * ratio_h).max(0.0) as usize;
    let m_x2 = ((det.x2 * scale + pad_x) * ratio_w).min(mask_w as f32 - 1.0) as usize;
    let m_y2 = ((det.y2 * scale + pad_y) * ratio_h).min(mask_h as f32 - 1.0) as usize;

    let crop_w = m_x2.saturating_sub(m_x1) + 1;
    let crop_h = m_y2.saturating_sub(m_y1) + 1;
    if crop_w < 2 || crop_h < 2 {
        return None;
    }

    // 裁剪后的 logit mask
    let mut cropped = vec![0.0f32; crop_w * crop_h];
    for row in 0..crop_h {
        for col in 0..crop_w {
            cropped[row * crop_w + col] = raw_logits[(m_y1 + row) * mask_w + m_x1 + col];
        }
    }

    // ---- 3. 双线性上采样到 input_size × input_size ----
    // 与 ultralytics 一致：F.interpolate(..., (input_size, input_size), mode="bilinear")
    // 需要先将裁剪区域映射到 640×640 坐标系，再整体上采样
    // 简化做法：直接将 cropped mask 双线性插值到对应 bbox 在 640×640 中的尺寸
    let lb_x1 = (det.x1 * scale + pad_x).max(0.0);
    let lb_y1 = (det.y1 * scale + pad_y).max(0.0);
    let lb_x2 = (det.x2 * scale + pad_x).min(input_size_f);
    let lb_y2 = (det.y2 * scale + pad_y).min(input_size_f);
    let up_w = ((lb_x2 - lb_x1).max(1.0)) as usize;
    let up_h = ((lb_y2 - lb_y1).max(1.0)) as usize;
    let upsampled = bilinear_resize_f32(&cropped, crop_w, crop_h, up_w, up_h);

    // ---- 4. 二值化：logit > 0（等价于 sigmoid > 0.5）----
    // ---- 5. 坐标映射到原图空间 + 6. 轮廓追踪 ----
    // 在 upsampled mask 中追踪轮廓，同时将坐标映射到原图
    let mask_binary: Vec<bool> = upsampled.iter().map(|&v| v > 0.0).collect();

    // 轮际追踪：Moore 邻域算法，与 cv2.findContours(RETR_EXTERNAL) 行为一致
    let contour = super::common::trace_contour(&mask_binary, up_w, up_h);
    if contour.len() < 3 {
        return None;
    }

    // 坐标映射：mask(640) → letterbox → 原图
    // pt 在 upsampled 坐标系中，加上 lb_x1/lb_y1 得到 letterbox 坐标，再 unletterbox
    let mut pts: Vec<(f32, f32)> = contour
        .iter()
        .map(|&(mx, my)| {
            // mx,my 在 upsampled 坐标系 [0, up_w) × [0, up_h)
            // 加上偏移得到 letterbox 坐标
            let lb_x = lb_x1 + mx as f32;
            let lb_y = lb_y1 + my as f32;
            // unletterbox 到原图坐标
            let ox = (lb_x - pad_x) / scale;
            let oy = (lb_y - pad_y) / scale;
            (ox.max(0.0), oy.max(0.0))
        })
        .collect();

    // 简化
    if seg_simplify < 0.99 {
        let epsilon = 50.0 * (1.0 - seg_simplify).powi(2);
        pts = douglas_peucker(&pts, epsilon);
    }

    if pts.len() < 3 {
        return None;
    }

    Some(SegDetection {
        x1: det.x1,
        y1: det.y1,
        x2: det.x2,
        y2: det.y2,
        confidence: det.confidence,
        class_id: det.class_id,
        polygon: pts,
    })
}
