/// YOLO OBB（旋转目标检测）后处理与几何工具。
///
/// 支持 Post-NMS（[1,N,7]）和 raw tensor（[1,features,N]）两种格式，
/// 自动检测角度是否已解码（YOLOv8/v11 已含 sigmoid vs YOLO26 raw logit）。
/// NMS 使用多边形交集面积（Sutherland-Hodgman + Shoelace）计算旋转 IoU。

use super::common::{sigmoid, transpose, unletterbox, RawOutput};

// ===================== 数据结构 =====================

/// OBB 模型输出的单个检测结果（4 角点）
pub struct ObbDetection {
    /// 4 角点坐标 [(x1,y1), (x2,y2), (x3,y3), (x4,y4)]，原图坐标
    pub corners: [(f32, f32); 4],
    /// 轴对齐外接矩形 [x_min, y_min, x_max, y_max]，原图坐标
    pub bbox: [f32; 4],
    pub confidence: f32,
    pub class_id: usize,
}

// ===================== 后处理 =====================

/// YOLOv8-obb 后处理：ONNX 输出 → 4 角点。
///
/// ONNX 输出格式: `[1, features, N]`（raw tensor）或 `[1, N, 7]`（Post-NMS）
///
/// **Raw tensor 布局**（对应 ultralytics `OBB._inference` 输出）:
/// `[cx, cy, w, h, cls_prob_0..cls_prob_{nc-1}, angle]`
/// - `cx, cy, w, h`：已解码的 letterbox 坐标（DFL + dist2rbox 输出）
/// - `cls_prob`：已 sigmoid 的类别概率 [0, 1]
/// - `angle`：自动检测——已解码弧度 [-pi/4, 3pi/4]（YOLOv8/v11）或 raw logit（YOLO26）
///
/// **Post-NMS 布局**: `[cx, cy, w, h, angle, conf, class_id]`（已处理）
pub fn yolo_obb_postprocess(
    output: &RawOutput,
    conf_threshold: f32,
    iou_threshold: f32,
    orig_w: u32,
    orig_h: u32,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
) -> Vec<ObbDetection> {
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

    // Post-NMS 格式: features == 7 → [cx, cy, w, h, angle, conf, class_id]
    if features == 7 {
        let orig_wf = orig_w as f32;
        let orig_hf = orig_h as f32;
        let dets: Vec<ObbDetection> = (0..n)
            .filter_map(|i| {
                let base = i * features;
                let conf = output.data[base + 4];
                if conf < conf_threshold {
                    return None;
                }
                let (cx, cy, w, h, angle) = (
                    output.data[base],
                    output.data[base + 1],
                    output.data[base + 2],
                    output.data[base + 3],
                    output.data[base + 4],
                );
                let class_id = output.data[base + 5] as usize;
                let corners =
                    obb_to_corners(cx, cy, w, h, angle, scale, pad_x, pad_y, orig_wf, orig_hf);
                let bbox = corners_to_aabb(&corners);
                Some(ObbDetection {
                    corners,
                    bbox,
                    confidence: conf,
                    class_id,
                })
            })
            .collect();
        return obb_nms(dets, iou_threshold);
    }

    // Raw tensor: [1, 4+nc+1, N]
    // 布局: [cx, cy, w, h, cls_prob_0..cls_prob_{nc-1}, angle]
    // - cls_prob: 已 sigmoid 的概率 [0,1]，直接用作置信度
    // - angle: 可能是已解码的弧度 [-pi/4, 3pi/4]，也可能是 raw logit
    //   自动检测：|angle_max| < pi → 已解码，直接用；否则 → (sigmoid-0.25)*pi
    let nc = features.saturating_sub(5);
    if nc == 0 {
        return vec![];
    }

    let transposed = if dim2 > dim1 {
        transpose(&output.data, dim2, dim1)
    } else {
        output.data.to_vec()
    };

    // 自动检测角度是否已解码：取样前 50 个 anchor 的 angle 值
    let angle_idx = features - 1;
    let max_abs_angle: f32 = (0..n.min(50))
        .map(|i| transposed[i * features + angle_idx].abs())
        .fold(0.0f32, f32::max);
    let angle_decoded = max_abs_angle < std::f32::consts::PI;
    // angle_decoded=true: ONNX 输出已是弧度（YOLOv8/v11 export 已含 sigmoid）
    // angle_decoded=false: ONNX 输出是 raw logit（YOLO26 export 未含 sigmoid）

    let orig_wf = orig_w as f32;
    let orig_hf = orig_h as f32;

    let dets: Vec<ObbDetection> = (0..n)
        .filter_map(|i| {
            let base = i * features;

            // cx, cy, w, h：已解码的 letterbox 坐标
            let (cx, cy, w, h) = (
                transposed[base],
                transposed[base + 1],
                transposed[base + 2],
                transposed[base + 3],
            );

            // class probabilities (indices 4..4+nc)：已 sigmoid，直接用
            let (cls_id, &max_cls_prob) = transposed[base + 4..base + 4 + nc]
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap())
                .unwrap_or((0, &0.0));

            if max_cls_prob < conf_threshold {
                return None;
            }

            // angle 处理：根据检测结果决定是否需要变换
            let raw_angle = transposed[base + angle_idx];
            let angle = if angle_decoded {
                raw_angle // 已是弧度 [-pi/4, 3pi/4]
            } else {
                (sigmoid(raw_angle) - 0.25) * std::f32::consts::PI // logit → 弧度
            };

            let corners =
                obb_to_corners(cx, cy, w, h, angle, scale, pad_x, pad_y, orig_wf, orig_hf);
            let bbox = corners_to_aabb(&corners);
            Some(ObbDetection {
                corners,
                bbox,
                confidence: max_cls_prob,
                class_id: cls_id,
            })
        })
        .collect();

    obb_nms(dets, iou_threshold)
}

// ===================== 几何工具 =====================

/// 将 (cx, cy, w, h, angle) 从 letterbox 坐标转为原图 4 角点。
///
/// angle 为弧度，表示旋转角度（绕中心逆时针）。
/// 角点顺序: 左上→右上→右下→左下（顺时针）。
fn obb_to_corners(
    cx: f32,
    cy: f32,
    w: f32,
    h: f32,
    angle: f32,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
    orig_w: f32,
    orig_h: f32,
) -> [(f32, f32); 4] {
    let cos = angle.cos();
    let sin = angle.sin();
    let hw = w / 2.0;
    let hh = h / 2.0;
    // 4 角点相对中心的偏移（旋转后）
    let corners_local = [
        (-hw, -hh), // 左上
        (hw, -hh),  // 右上
        (hw, hh),   // 右下
        (-hw, hh),  // 左下
    ];
    let mut corners = [(0.0f32, 0.0f32); 4];
    for (i, &(dx, dy)) in corners_local.iter().enumerate() {
        let rx = dx * cos - dy * sin + cx;
        let ry = dx * sin + dy * cos + cy;
        // unletterbox → 原图坐标
        let (ox, oy) = unletterbox(rx, ry, scale, pad_x, pad_y, orig_w, orig_h);
        corners[i] = (ox, oy);
    }
    corners
}

/// 从 4 角点计算轴对齐外接矩形 [x_min, y_min, x_max, y_max]
fn corners_to_aabb(corners: &[(f32, f32); 4]) -> [f32; 4] {
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for &(x, y) in corners {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    [min_x, min_y, max_x, max_y]
}

/// OBB 的 NMS（基于旋转 IoU，class-agnostic）
fn obb_nms(mut dets: Vec<ObbDetection>, iou_threshold: f32) -> Vec<ObbDetection> {
    dets.sort_by(|a, b| b.confidence.partial_cmp(&a.confidence).unwrap());
    let max_det = 300usize;
    let mut keep = Vec::with_capacity(max_det);
    let mut active = vec![true; dets.len()];
    for i in 0..dets.len() {
        if !active[i] {
            continue;
        }
        keep.push(ObbDetection {
            corners: dets[i].corners,
            bbox: dets[i].bbox,
            confidence: dets[i].confidence,
            class_id: dets[i].class_id,
        });
        if keep.len() >= max_det {
            break;
        }
        for j in (i + 1)..dets.len() {
            if active[j] && obb_iou(&dets[i].corners, &dets[j].corners) > iou_threshold {
                active[j] = false;
            }
        }
    }
    keep
}

/// 两个旋转矩形的 IoU（基于多边形交集面积）
fn obb_iou(a: &[(f32, f32); 4], b: &[(f32, f32); 4]) -> f32 {
    let inter = polygon_intersection_area(a, b);
    let area_a = polygon_area_obb(a);
    let area_b = polygon_area_obb(b);
    inter / (area_a + area_b - inter + 1e-6)
}

/// 4 角点多边形面积（Shoelace 公式）
pub(super) fn polygon_area_obb(pts: &[(f32, f32); 4]) -> f32 {
    let mut area = 0.0f32;
    for i in 0..4 {
        let j = (i + 1) % 4;
        area += pts[i].0 * pts[j].1 - pts[j].0 * pts[i].1;
    }
    area.abs() / 2.0
}

/// 两个凸多边形的交集面积（Sutherland-Hodgman 裁剪算法）
fn polygon_intersection_area(subject: &[(f32, f32); 4], clip: &[(f32, f32); 4]) -> f32 {
    let mut poly: Vec<(f32, f32)> = subject.to_vec();

    for i in 0..4 {
        if poly.is_empty() {
            return 0.0;
        }
        let j = (i + 1) % 4;
        let edge_start = clip[i];
        let edge_end = clip[j];

        let input = poly;
        poly = Vec::new();

        for k in 0..input.len() {
            let curr = input[k];
            let prev = input[(k + input.len() - 1) % input.len()];

            let curr_inside = is_inside(curr, edge_start, edge_end);
            let prev_inside = is_inside(prev, edge_start, edge_end);

            if curr_inside {
                if !prev_inside {
                    if let Some(intersection) =
                        line_intersection(prev, curr, edge_start, edge_end)
                    {
                        poly.push(intersection);
                    }
                }
                poly.push(curr);
            } else if prev_inside {
                if let Some(intersection) =
                    line_intersection(prev, curr, edge_start, edge_end)
                {
                    poly.push(intersection);
                }
            }
        }
    }

    // 计算裁剪后多边形面积
    if poly.len() < 3 {
        return 0.0;
    }
    let mut area = 0.0f32;
    for i in 0..poly.len() {
        let j = (i + 1) % poly.len();
        area += poly[i].0 * poly[j].1 - poly[j].0 * poly[i].1;
    }
    area.abs() / 2.0
}

/// 点是否在有向边的内侧（顺时针多边形，左侧为内）
fn is_inside(p: (f32, f32), edge_start: (f32, f32), edge_end: (f32, f32)) -> bool {
    let cross = (edge_end.0 - edge_start.0) * (p.1 - edge_start.1)
        - (edge_end.1 - edge_start.1) * (p.0 - edge_start.0);
    cross >= 0.0
}

/// 计算两条线段的交点
fn line_intersection(
    p1: (f32, f32),
    p2: (f32, f32),
    p3: (f32, f32),
    p4: (f32, f32),
) -> Option<(f32, f32)> {
    let d1x = p2.0 - p1.0;
    let d1y = p2.1 - p1.1;
    let d2x = p4.0 - p3.0;
    let d2y = p4.1 - p3.1;
    let denom = d1x * d2y - d1y * d2x;
    if denom.abs() < 1e-10 {
        return None;
    }
    let t = ((p3.0 - p1.0) * d2y - (p3.1 - p1.1) * d2x) / denom;
    Some((p1.0 + t * d1x, p1.1 + t * d1y))
}
