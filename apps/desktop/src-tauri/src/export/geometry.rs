//! 导出用的纯几何：bbox 夹到图内、AABB、多边形面积。
use crate::models::Point;

/// 将 bbox clamp 到图片边界内 [0, 0, img_w, img_h]
pub fn clamp_bbox(
    bx: f64,
    by: f64,
    bw: f64,
    bh: f64,
    img_w: f64,
    img_h: f64,
) -> (f64, f64, f64, f64) {
    let x = bx.max(0.0);
    let y = by.max(0.0);
    let x2 = (bx + bw).min(img_w);
    let y2 = (by + bh).min(img_h);
    let w = (x2 - x).max(0.0);
    let h = (y2 - y).max(0.0);
    (x, y, w, h)
}

/// 计算标注点集的 AABB 包围盒 (x, y, w, h)
pub fn compute_ann_bbox(points: &[Point]) -> (f64, f64, f64, f64) {
    if points.is_empty() {
        return (0.0, 0.0, 0.0, 0.0);
    }
    let mut min_x = f64::MAX;
    let mut min_y = f64::MAX;
    let mut max_x = f64::MIN;
    let mut max_y = f64::MIN;
    for p in points {
        min_x = min_x.min(p.x);
        min_y = min_y.min(p.y);
        max_x = max_x.max(p.x);
        max_y = max_y.max(p.y);
    }
    (
        min_x,
        min_y,
        (max_x - min_x).max(0.0),
        (max_y - min_y).max(0.0),
    )
}

/// 计算多边形面积（Shoelace 公式）
pub fn polygon_area(points: &[Point]) -> f64 {
    if points.len() < 3 {
        return 0.0;
    }
    let mut area = 0.0;
    let n = points.len();
    for i in 0..n {
        let j = (i + 1) % n;
        area += points[i].x * points[j].y;
        area -= points[j].x * points[i].y;
    }
    (area / 2.0).abs()
}
