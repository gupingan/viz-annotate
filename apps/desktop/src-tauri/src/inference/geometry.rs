/// 轮廓与掩码的纯几何换算。
///
/// 推理后端都要把掩码变成标注用的多边形，这里的算法与具体模型无关：
/// `yolo_onnx` 读解码出来的掩码，`segment_worker` 读 worker 回传的 RLE。
/// 后端之间不许互相 import，公共几何只走这一层。

/// Moore 邻域偏移常量：右→右下→下→左下→左→左上→上→右上
///
/// 下标 4 必须是「左」，`trace_contour` 的起始回溯方向按这个约定写死。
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
///
/// 只取外轮廓：一个掩码里有多个连通块时，返回最先扫到的那块。
pub fn trace_contour(mask: &[bool], w: usize, h: usize) -> Vec<(f32, f32)> {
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

/// Douglas-Peucker 线简化算法
pub fn douglas_peucker(points: &[(f32, f32)], epsilon: f32) -> Vec<(f32, f32)> {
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

/// 掩码 RLE 解码。
///
/// 行优先游程：`counts[0]` 是开头的背景游程长度，之后背景/前景交替。
/// 传给 worker 的也是这一套，两端口径必须一致。
pub fn rle_to_mask(counts: &[u32], w: usize, h: usize) -> Result<Vec<bool>, String> {
    let total = w
        .checked_mul(h)
        .ok_or_else(|| "mask size overflows".to_string())?;
    let mut mask = vec![false; total];
    let mut at = 0usize;
    let mut foreground = false;
    for &run in counts {
        let run = run as usize;
        if at + run > total {
            return Err("rle runs past the mask size".to_string());
        }
        if foreground {
            for slot in mask.iter_mut().take(at + run).skip(at) {
                *slot = true;
            }
        }
        at += run;
        foreground = !foreground;
    }
    if at != total {
        return Err("rle runs shorter than the mask size".to_string());
    }
    Ok(mask)
}

/// 闭合多边形面积（鞋带公式的绝对值），用来滤掉退化轮廓。
pub fn polygon_area(points: &[(f32, f32)]) -> f32 {
    if points.len() < 3 {
        return 0.0;
    }
    let mut sum = 0.0f32;
    for i in 0..points.len() {
        let (x1, y1) = points[i];
        let (x2, y2) = points[(i + 1) % points.len()];
        sum += x1 * y2 - x2 * y1;
    }
    sum.abs() * 0.5
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 单位方块的游程是 [前置背景, 前景]，解回来要逐格对上
    #[test]
    fn rle_round_trips_a_square() {
        // 4x3 掩码，中间 2x2 为前景
        let mut expect = vec![false; 12];
        for y in 1..3 {
            for x in 1..3 {
                expect[y * 4 + x] = true;
            }
        }
        let counts = vec![5, 2, 2, 2, 1];
        let got = rle_to_mask(&counts, 4, 3).unwrap();
        assert_eq!(got, expect);
    }

    /// 游程长度对不上画布大小时明确报错，不静默截断
    #[test]
    fn rle_rejects_runs_that_do_not_fill_the_mask() {
        assert!(rle_to_mask(&[5, 2, 2], 4, 3).is_err());
        assert!(rle_to_mask(&[100, 2], 4, 3).is_err());
    }

    /// 3x3 实心方块要得到一圈 8 个边界点
    #[test]
    fn traces_the_outline_of_a_block() {
        let mask = vec![true; 9];
        let contour = trace_contour(&mask, 3, 3);
        assert_eq!(contour.len(), 8);
    }

    /// 简化不能改变首尾，否则闭合处会错位
    #[test]
    fn simplification_keeps_endpoints() {
        let points: Vec<(f32, f32)> = (0..20).map(|i| (i as f32, (i % 3) as f32 * 0.01)).collect();
        let simple = douglas_peucker(&points, 1.0);
        assert_eq!(simple.first(), points.first());
        assert_eq!(simple.last(), points.last());
    }

    /// 退化轮廓不该被当成有效标注
    #[test]
    fn area_of_a_degenerate_polygon_is_zero() {
        assert_eq!(polygon_area(&[(0.0, 0.0), (1.0, 1.0)]), 0.0);
        assert!((polygon_area(&[(0.0, 0.0), (2.0, 0.0), (2.0, 2.0), (0.0, 2.0)]) - 4.0).abs() < 1e-4);
    }
}
