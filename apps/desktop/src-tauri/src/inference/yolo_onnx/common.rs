/// 公共数据结构与工具函数。
///
/// 提供 letterbox 预处理、NMS、IoU、插值、轮廓追踪、Douglas-Peucker 简化等基础能力，
/// 供 detect / obb / segment 后处理模块共用。
use image::DynamicImage;
use crate::models::AppError;

// ===================== 数据结构 =====================

/// 单个检测框（后处理内部用）
#[derive(Clone)]
pub(crate) struct Detection {
    pub x1: f32,
    pub y1: f32,
    pub x2: f32,
    pub y2: f32,
    pub confidence: f32,
    pub class_id: usize,
    /// 分割模型的 mask 系数（长度为 nm，检测模型为空）
    pub mask_coeffs: Vec<f32>,
}

/// 推理输出的原始 tensor 信息
pub(crate) struct RawOutput {
    pub shape: Vec<usize>,
    pub data: Vec<f32>,
}

// ===================== Letterbox 预处理 =====================

/// Letterbox resize：保持宽高比缩放到 target_size，灰边填充。
///
/// 返回 (CHW f32 归一化像素, 原图宽, 原图高, 缩放比, pad_x, pad_y)。
pub fn letterbox(
    img: &DynamicImage,
    target_size: u32,
) -> Result<(Vec<f32>, u32, u32, f32, f32, f32), AppError> {
    let (orig_w, orig_h) = (img.width(), img.height());
    let scale = (target_size as f32 / orig_w as f32).min(target_size as f32 / orig_h as f32);
    // 与 ultralytics 一致：round(orig * gain)（Python round 四舍五入）
    let new_w = (orig_w as f32 * scale).round() as u32;
    let new_h = (orig_h as f32 * scale).round() as u32;
    let pad_x = ((target_size - new_w) as f32 / 2.0).floor();
    let pad_y = ((target_size - new_h) as f32 / 2.0).floor();

    let resized = img.resize_exact(new_w, new_h, image::imageops::FilterType::Triangle);
    let rgb = resized.to_rgb8();

    let mut canvas =
        image::RgbImage::from_pixel(target_size, target_size, image::Rgb([114, 114, 114]));
    image::imageops::overlay(&mut canvas, &rgb, pad_x as i64, pad_y as i64);

    // HWC u8 → CHW f32 [0, 1]
    let pixels = canvas.into_raw();
    let (c, h, w) = (3, target_size as usize, target_size as usize);
    let mut input = Vec::with_capacity(pixels.len());
    for ch in 0..c {
        for row in 0..h {
            for col in 0..w {
                input.push(pixels[row * w * c + col * c + ch] as f32 / 255.0);
            }
        }
    }

    Ok((input, orig_w, orig_h, scale, pad_x, pad_y))
}

/// Letterbox 坐标反变换：从缩放后的坐标映射回原图坐标。
///
/// 纯数学变换，不做 clamp。
/// OBB 角点天然可能超出图像边界，detect 调用方需自行 clamp。
pub fn unletterbox(
    x: f32,
    y: f32,
    scale: f32,
    pad_x: f32,
    pad_y: f32,
    _max_w: f32,
    _max_h: f32,
) -> (f32, f32) {
    ((x - pad_x) / scale, (y - pad_y) / scale)
}

// ===================== 数学工具 =====================

/// sigmoid 激活函数
pub(super) fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// 转置矩阵 [1, C, N] → [N, C]（列主序 → 行主序）
pub(super) fn transpose(data: &[f32], n: usize, c: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; n * c];
    for i in 0..n {
        for j in 0..c {
            out[i * c + j] = data[j * n + i];
        }
    }
    out
}

// ===================== NMS =====================

/// 非极大值抑制（class-aware）：按置信度降序，IoU 超阈值的重叠框被抑制。
///
/// 与 ultralytics agnostic=False 一致：不同类别的检测不互相抑制，限制最大输出 300。
pub(super) fn nms(mut dets: Vec<Detection>, iou_threshold: f32) -> Vec<Detection> {
    dets.sort_by(|a, b| b.confidence.partial_cmp(&a.confidence).unwrap());
    let max_det = 300usize; // ultralytics 默认值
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
            // class-aware NMS：不同类别的检测不互相抑制（与 ultralytics agnostic=False 一致）
            if active[j]
                && (dets[i].class_id == dets[j].class_id)
                && iou(&dets[i], &dets[j]) > iou_threshold
            {
                active[j] = false;
            }
        }
    }
    keep
}

pub(super) fn iou(a: &Detection, b: &Detection) -> f32 {
    let x1 = a.x1.max(b.x1);
    let y1 = a.y1.max(b.y1);
    let x2 = a.x2.min(b.x2);
    let y2 = a.y2.min(b.y2);
    let inter = (x2 - x1).max(0.0) * (y2 - y1).max(0.0);
    let area_a = (a.x2 - a.x1) * (a.y2 - a.y1);
    let area_b = (b.x2 - b.x1) * (b.y2 - b.y1);
    inter / (area_a + area_b - inter + 1e-6)
}

// ===================== 插值缩放 =====================

/// 安全索引：越界返回 0.0（zero-padding，与 PyTorch F.interpolate 行为一致）
#[inline]
fn safe_get(data: &[f32], w: usize, h: usize, x: isize, y: isize) -> f32 {
    if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
        data[y as usize * w + x as usize]
    } else {
        0.0
    }
}

/// 双线性插值缩放 f32 mask（与 ultralytics F.interpolate mode="bilinear" 一致）
pub(super) fn bilinear_resize_f32(
    src: &[f32],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
) -> Vec<f32> {
    if dst_w == 0 || dst_h == 0 || src_w == 0 || src_h == 0 {
        return vec![];
    }
    let mut dst = vec![0.0f32; dst_w * dst_h];
    for y in 0..dst_h {
        // 映射到源坐标（像素中心对齐，与 PyTorch align_corners=False 一致）
        let src_y = (y as f32 + 0.5) * src_h as f32 / dst_h as f32 - 0.5;
        let y0 = src_y.floor() as isize;
        let y1 = y0 + 1;
        let fy = src_y - y0 as f32;
        for x in 0..dst_w {
            let src_x = (x as f32 + 0.5) * src_w as f32 / dst_w as f32 - 0.5;
            let x0 = src_x.floor() as isize;
            let x1 = x0 + 1;
            let fx = src_x - x0 as f32;

            // 安全索引：越界返回 0.0（zero-padding，与 PyTorch 一致）
            let v00 = safe_get(src, src_w, src_h, x0, y0);
            let v10 = safe_get(src, src_w, src_h, x1, y0);
            let v01 = safe_get(src, src_w, src_h, x0, y1);
            let v11 = safe_get(src, src_w, src_h, x1, y1);

            dst[y * dst_w + x] = v00 * (1.0 - fx) * (1.0 - fy)
                + v10 * fx * (1.0 - fy)
                + v01 * (1.0 - fx) * fy
                + v11 * fx * fy;
        }
    }
    dst
}

// ===================== 轮廓追踪 =====================

/// Moore 邻域偏移常量：右→右下→下→左下→左→左上→上→右上
const MOORE_NEIGHBORS: [(isize, isize); 8] = [
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (-1, -1),
    (0, -1),
    (1, -1),
];

/// Moore 邻域轮廓追踪算法。
///
/// 与 cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE) 行为一致：
/// - 从左上角扫描找到第一个前景像素（起点）
/// - 沿边界逆时针追踪（图像坐标系 y 向下，视觉为顺时针）
/// - 返回边界点序列
pub(super) fn trace_contour(mask: &[bool], w: usize, h: usize) -> Vec<(f32, f32)> {
    if w == 0 || h == 0 {
        return vec![];
    }

    // 找到第一个前景像素（从上到下，从左到右）
    let start = match mask.iter().position(|&v| v) {
        Some(idx) => idx,
        None => return vec![],
    };
    let sx = (start % w) as isize;
    let sy = (start / w) as isize;

    let mut contour = Vec::new();
    let mut cx = sx;
    let mut cy = sy;
    // 起始回溯方向：从上方来，所以从"左"开始搜索（Moore 约定）
    let mut back_track = 4usize; // MOORE_NEIGHBORS[4] = (-1, 0) = 左
    let max_iters = w * h * 8; // 安全上限

    for _ in 0..max_iters {
        contour.push((cx as f32, cy as f32));

        // 从回溯位置的下一个邻居开始搜索
        let mut found = false;
        for step in 1..=8 {
            let ni = (back_track + step) % 8;
            let (dx, dy) = MOORE_NEIGHBORS[ni];
            let nx = cx + dx;
            let ny = cy + dy;
            if nx >= 0 && ny >= 0 && nx < w as isize && ny < h as isize {
                if mask[ny as usize * w + nx as usize] {
                    // 找到下一个边界像素
                    // 回溯方向：当前搜索方向的前一个（从该像素角度看，来源方向）
                    back_track = (ni + 4) % 8; // 对面方向
                    cx = nx;
                    cy = ny;
                    found = true;
                    break;
                }
            }
        }

        if !found {
            break; // 孤立像素
        }

        // 回到起点则结束
        if cx == sx && cy == sy {
            break;
        }
    }

    // 去除末尾重复的起点（如有）
    if contour.len() > 1 {
        let last = contour[contour.len() - 1];
        let first = contour[0];
        if (last.0 - first.0).abs() < 0.5 && (last.1 - first.1).abs() < 0.5 {
            contour.pop();
        }
    }

    contour
}

// ===================== 线简化 =====================

/// Douglas-Peucker 线简化算法
pub(super) fn douglas_peucker(points: &[(f32, f32)], epsilon: f32) -> Vec<(f32, f32)> {
    if points.len() <= 2 {
        return points.to_vec();
    }

    // 找到离首尾连线最远的点
    let (first, last) = (points[0], points[points.len() - 1]);
    let mut max_dist = 0.0f32;
    let mut max_idx = 0;
    for (i, &p) in points.iter().enumerate().skip(1).take(points.len() - 2) {
        let d = point_line_distance(p, first, last);
        if d > max_dist {
            max_dist = d;
            max_idx = i;
        }
    }

    if max_dist > epsilon {
        let mut left = douglas_peucker(&points[..=max_idx], epsilon);
        let right = douglas_peucker(&points[max_idx..], epsilon);
        left.pop(); // 去掉重复的连接点
        left.extend_from_slice(&right);
        left
    } else {
        vec![first, last]
    }
}

/// 点到线段的距离（Douglas-Peucker 内部使用）
fn point_line_distance(p: (f32, f32), a: (f32, f32), b: (f32, f32)) -> f32 {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    let len_sq = dx * dx + dy * dy;
    if len_sq < 1e-12 {
        let ex = p.0 - a.0;
        let ey = p.1 - a.1;
        return (ex * ex + ey * ey).sqrt();
    }
    let t = ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len_sq;
    let t = t.max(0.0).min(1.0);
    let proj_x = a.0 + t * dx;
    let proj_y = a.1 + t * dy;
    let ex = p.0 - proj_x;
    let ey = p.1 - proj_y;
    (ex * ex + ey * ey).sqrt()
}
