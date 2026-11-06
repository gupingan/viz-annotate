//! yolo_onnx 模块测试。
//!
//! 测试命名与原 yolo_onnx.rs 完全一致，保证重构后行为不变。

use super::common::*;
use super::detect::*;
use super::obb::*;
use super::segment::*;
use ort::session::Session;

/// test_models 有几百兆，不随仓库分发；拿到路径的同时确认两个文件都在。
///
/// 缺了就跳过这些用例，别让 clone 下来的人一跑测试就红。
fn model_pair(model: &str, image: &str) -> Option<(String, String)> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../test_models");
    let m = root.join(model);
    let i = root.join(image);
    (m.exists() && i.exists()).then(|| {
        (
            m.to_string_lossy().into_owned(),
            i.to_string_lossy().into_owned(),
        )
    })
}

#[test]
fn test_sigmoid() {
    assert!((sigmoid(0.0) - 0.5).abs() < 1e-6);
    assert!(sigmoid(10.0) > 0.9999);
    assert!(sigmoid(-10.0) < 0.0001);
}

#[test]
fn test_bilinear_resize_f32() {
    // 2x2 → 4x4 (bilinear, align_corners=False + zero-padding)
    // src 布局: row0=[1.0, 0.0], row1=[0.0, 1.0]
    let src = vec![1.0, 0.0, 0.0, 1.0];
    let dst = bilinear_resize_f32(&src, 2, 2, 4, 4);
    assert_eq!(dst.len(), 16);
    // 角像素: 与 zero padding 混合 → 1.0 * 0.75 * 0.75 = 0.5625
    assert!((dst[0] - 0.5625).abs() < 1e-4, "dst[0]={}", dst[0]);
    assert!((dst[15] - 0.5625).abs() < 1e-4, "dst[15]={}", dst[15]);
    // 中心区域应有平滑过渡
    assert!(dst[5] > 0.0 && dst[5] < 1.0, "dst[5]={}", dst[5]);
    // 所有值应在 [0, 1] 范围内（无外推）
    for (i, &v) in dst.iter().enumerate() {
        assert!(
            v >= -1e-6 && v <= 1.0 + 1e-6,
            "dst[{}]={} out of [0,1]",
            i,
            v
        );
    }
}

#[test]
fn test_douglas_peucker_simple() {
    // 直线上的点应该简化为两个端点
    let pts = vec![(0.0, 0.0), (1.0, 0.0), (2.0, 0.0), (3.0, 0.0)];
    let simplified = douglas_peucker(&pts, 0.1);
    assert_eq!(simplified.len(), 2);
    assert_eq!(simplified[0], (0.0, 0.0));
    assert_eq!(simplified[1], (3.0, 0.0));
}

#[test]
fn test_douglas_peucker_corner() {
    // L 形拐角应保留拐点
    let pts = vec![(0.0, 0.0), (1.0, 0.0), (2.0, 0.0), (2.0, 1.0), (2.0, 2.0)];
    let simplified = douglas_peucker(&pts, 0.1);
    assert_eq!(simplified.len(), 3);
    assert_eq!(simplified[0], (0.0, 0.0));
    assert_eq!(simplified[1], (2.0, 0.0));
    assert_eq!(simplified[2], (2.0, 2.0));
}

#[test]
fn test_point_line_distance() {
    // 点 (0,1) 到线段 (0,0)-(2,0) 的距离应为 1.0
    let d = point_line_distance_test((0.0, 1.0), (0.0, 0.0), (2.0, 0.0));
    assert!((d - 1.0).abs() < 1e-6);

    // 端点到端点的距离
    let d = point_line_distance_test((0.0, 0.0), (0.0, 0.0), (2.0, 0.0));
    assert!((d - 0.0).abs() < 1e-6);
}

/// 用于测试的点到线段距离（复制自 common.rs 的 private 函数）
fn point_line_distance_test(p: (f32, f32), a: (f32, f32), b: (f32, f32)) -> f32 {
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

#[test]
fn test_real_model_detection() {
    let Some((model_path, image_path)) = model_pair("onnx/yolo26n.onnx", "bus.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };

    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();

    let (output, _orig_w, _orig_h, _scale, _pad_x, _pad_y) =
        super::run_inference(&mut session, &image_path, 640).unwrap();

    let detections = yolo_postprocess(&output, 0.25, 0.45);
    // Python: 5 detections
    assert!(
        detections.len() >= 4 && detections.len() <= 6,
        "expected ~5 detections, got {}",
        detections.len()
    );
}

#[test]
fn test_real_model_v8_detection() {
    let Some((model_path, image_path)) = model_pair("onnx/yolov8n.onnx", "bus.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };

    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();

    let (output, orig_w, orig_h, scale, pad_x, pad_y) =
        super::run_inference(&mut session, &image_path, 640).unwrap();

    println!("[v8] output shape: {:?}", output.shape);
    println!(
        "[v8] orig: {}x{}, scale={:.4}, pad=({:.1},{:.1})",
        orig_w, orig_h, scale, pad_x, pad_y
    );

    let detections = yolo_postprocess(&output, 0.25, 0.45);
    println!("[v8] conf=0.25 → {} detections:", detections.len());
    for (i, d) in detections.iter().enumerate() {
        let (ox1, oy1) = unletterbox(
            d.x1,
            d.y1,
            scale,
            pad_x,
            pad_y,
            orig_w as f32,
            orig_h as f32,
        );
        let (ox2, oy2) = unletterbox(
            d.x2,
            d.y2,
            scale,
            pad_x,
            pad_y,
            orig_w as f32,
            orig_h as f32,
        );
        println!(
            "  [{}] conf={:.4} cls={} bbox=[{:.1},{:.1},{:.1},{:.1}]",
            i, d.confidence, d.class_id, ox1, oy1, ox2, oy2
        );
    }

    // Python ultralytics: 5 detections
    assert!(
        detections.len() >= 4 && detections.len() <= 6,
        "expected ~5 v8 detections, got {}",
        detections.len()
    );
}

#[test]
fn test_real_model_seg() {
    let Some((model_path, image_path)) = model_pair("onnx/yolo26n-seg.onnx", "bus.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };

    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();

    let (det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y) =
        super::run_seg_inference(&mut session, &image_path, 640).unwrap();

    println!(
        "[seg] det shape: {:?}, proto shape: {:?}",
        det_out.shape, proto_out.shape
    );
    println!(
        "[seg] orig: {}x{}, scale={:.6}, pad=({:.1},{:.1})",
        orig_w, orig_h, scale, pad_x, pad_y
    );

    // 手动检查第一个检测
    let d = &det_out.data;
    println!(
        "[seg] det[0]: x1={:.1} y1={:.1} x2={:.1} y2={:.1} conf={:.4} cls={}",
        d[0], d[1], d[2], d[3], d[4], d[5] as usize
    );

    // letterbox 映射
    let lb_x1 = d[0] * scale + pad_x;
    let lb_y1 = d[1] * scale + pad_y;
    println!(
        "[seg] det[0] bbox in letterbox space: ({:.1},{:.1})",
        lb_x1, lb_y1
    );

    // 计算 instance mask 并找前景区域
    let nm = proto_out.shape[1];
    let mask_h = proto_out.shape[2];
    let mask_w = proto_out.shape[3];
    let mask_size = mask_h * mask_w;
    let coeffs = &d[6..6 + nm];
    let proto_data = &proto_out.data;
    let mut raw_mask = vec![0.0f32; mask_size];
    for m in 0..mask_size {
        let mut val = 0.0f32;
        for k in 0..nm {
            val += coeffs[k] * proto_data[k * mask_size + m];
        }
        raw_mask[m] = sigmoid(val);
    }
    let resized = bilinear_resize_f32(&raw_mask, mask_w, mask_h, 640, 640);
    let (mut min_mx, mut max_mx) = (640usize, 0usize);
    let (mut min_my, mut max_my) = (640usize, 0usize);
    let mut fg_count = 0usize;
    for row in 0..640 {
        for col in 0..640 {
            if resized[row * 640 + col] > 0.5 {
                min_mx = min_mx.min(col);
                max_mx = max_mx.max(col);
                min_my = min_my.min(row);
                max_my = max_my.max(row);
                fg_count += 1;
            }
        }
    }
    println!(
        "[seg] mask fg: {} px, x=[{},{}] y=[{},{}]",
        fg_count, min_mx, max_mx, min_my, max_my
    );
    let orig_wf = orig_w as f32;
    let orig_hf = orig_h as f32;
    let (mox1, moy1) = unletterbox(
        min_mx as f32,
        min_my as f32,
        scale,
        pad_x,
        pad_y,
        orig_wf,
        orig_hf,
    );
    let (mox2, moy2) = unletterbox(
        max_mx as f32,
        max_my as f32,
        scale,
        pad_x,
        pad_y,
        orig_wf,
        orig_hf,
    );
    println!(
        "[seg] mask fg in orig: x=[{:.1},{:.1}] y=[{:.1},{:.1}]",
        mox1, moy1, mox2, moy2
    );
    println!("[seg] Python expected: fg=92089, x=[94,557] y=[134,433]");

    let results = yolo_seg_postprocess(
        &det_out, &proto_out, 0.25, 0.45, orig_w, orig_h, scale, pad_x, pad_y, 640, 0.5,
    );
    println!("[seg] {} detections", results.len());
    for (i, r) in results.iter().enumerate() {
        println!(
            "  [{}] cls={} polygon_pts={} first={:?}",
            i,
            r.class_id,
            r.polygon.len(),
            r.polygon.first()
        );
    }
}

#[test]
fn test_seg_output_parsing() {
    // 模拟 YOLOv8-seg 输出，class-first 布局: [bbox(4), class(80), mask(32)]
    let nm = 32usize;
    let nc = 80usize;
    let n = 8400usize;
    let features = 4 + nm + nc; // 116
    let mask_h = 160usize;
    let mask_w = 160usize;

    // 构造模拟 det_output [1, features, N]
    // 布局: [bbox(4), class_scores(80), mask_coeffs(32)]
    let mut det_data = vec![0.0f32; features * n];
    for (idx, (cx, cy, w, h, cls)) in [
        (320.0f32, 320.0f32, 100.0f32, 100.0f32, 0usize),
        (200.0, 200.0, 80.0, 60.0, 1),
        (400.0, 300.0, 50.0, 70.0, 5),
    ]
    .iter()
    .enumerate()
    {
        det_data[0 * n + idx] = *cx;
        det_data[1 * n + idx] = *cy;
        det_data[2 * n + idx] = *w;
        det_data[3 * n + idx] = *h;
        // class scores at [4..84), 类别 cls 的 score = 0.9
        det_data[(4 + cls) * n + idx] = 0.9;
        // mask coefficients at [84..116): 前 16 个=1.0, 后 16 个=0.0
        // 配合 proto（前16=1.0, 后16=-1.0）→ sum=16 → sigmoid≈1.0
        for k in 0..nm {
            det_data[(4 + nc + k) * n + idx] = if k < 16 { 1.0 } else { 0.0 };
        }
    }

    let det_output = RawOutput {
        shape: vec![1, features, n],
        data: det_data,
    };

    // 构造模拟 proto_output [1, nm, mask_h, mask_w]
    // 构造非均匀 proto：前 16 个 proto 为正，后 16 个为负
    // 配合正 mask 系数 → 产生清晰的前景区域
    let mut proto_data = vec![0.0f32; nm * mask_h * mask_w];
    for k in 0..nm {
        let val = if k < 16 { 1.0f32 } else { -1.0f32 };
        for m in 0..mask_h * mask_w {
            proto_data[k * mask_h * mask_w + m] = val;
        }
    }
    let proto_output = RawOutput {
        shape: vec![1, nm, mask_h, mask_w],
        data: proto_data,
    };

    let results = yolo_seg_postprocess(
        &det_output,
        &proto_output,
        0.25,
        0.45,
        640,
        640,
        1.0,
        0.0,
        0.0,
        640,
        1.0,
    );

    println!("[test] seg postprocess: {} detections", results.len());
    for (i, d) in results.iter().enumerate() {
        println!(
            "  [{}] conf={:.4} cls={} polygon_pts={}",
            i,
            d.confidence,
            d.class_id,
            d.polygon.len()
        );
    }

    assert_eq!(
        results.len(),
        3,
        "expected 3 seg detections, got {}",
        results.len()
    );
    // 每个检测应有多边形顶点
    for d in &results {
        assert!(
            d.polygon.len() >= 3,
            "polygon should have >= 3 points, got {}",
            d.polygon.len()
        );
    }
}

#[test]
fn test_v8seg_model_seg_path() {
    // yolov8n-seg: raw tensor [1,116,8400] — 验证分割路径正确跳过 mask 系数
    let Some((model_path, image_path)) = model_pair("onnx/yolov8n-seg.onnx", "bus.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };
    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();
    let (det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y) =
        super::run_seg_inference(&mut session, &image_path, 640).unwrap();
    println!(
        "[v8-seg] det shape: {:?}, proto shape: {:?}",
        det_out.shape, proto_out.shape
    );
    assert_eq!(det_out.shape.len(), 3);
    let results = yolo_seg_postprocess(
        &det_out, &proto_out, 0.25, 0.45, orig_w, orig_h, scale, pad_x, pad_y, 640, 0.5,
    );
    println!("[v8-seg] {} detections with polygons", results.len());
    // 应有合理数量的检测（不超过 max_det=300）
    assert!(
        results.len() > 0 && results.len() <= 300,
        "expected 1-300 detections, got {}",
        results.len()
    );
    // 至少第一个检测有多边形
    assert!(
        results[0].polygon.len() >= 3,
        "first detection should have polygon"
    );
}

#[test]
fn test_obb_model_probe() {
    let Some((model_path, image_path)) = model_pair("onnx/yolov8m-obb.onnx", "obb.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };

    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();

    let (output, orig_w, orig_h, scale, pad_x, pad_y) =
        super::run_inference(&mut session, &image_path, 640).unwrap();

    println!("[obb] output shape: {:?}", output.shape);
    println!(
        "[obb] orig: {}x{}, scale={:.4}, pad=({:.1},{:.1})",
        orig_w, orig_h, scale, pad_x, pad_y
    );

    let shape = &output.shape;
    let (dim1, dim2) = (shape[1], shape[2]);
    let (n, features) = if dim2 > dim1 {
        (dim2, dim1)
    } else {
        (dim1, dim2)
    };
    println!(
        "[obb] n={}, features={} (dim1={}, dim2={})",
        n, features, dim1, dim2
    );

    // 打印前 3 个 anchor 的原始数据
    let data = if dim2 > dim1 {
        transpose(&output.data, dim2, dim1)
    } else {
        output.data.to_vec()
    };
    for i in 0..3.min(n) {
        let base = i * features;
        let slice = &data[base..base + features.min(10)];
        println!("[obb] anchor[{}]: {:?}", i, slice);
    }
}

#[test]
fn test_obb_postprocess() {
    let Some((model_path, image_path)) = model_pair("onnx/yolov8m-obb.onnx", "obb.jpg") else {
        eprintln!("skip: test_models 不随仓库分发");
        return;
    };

    let mut session = Session::builder()
        .unwrap()
        .commit_from_file(&model_path)
        .unwrap();

    let (output, orig_w, orig_h, scale, pad_x, pad_y) =
        super::run_inference(&mut session, &image_path, 640).unwrap();

    let results = yolo_obb_postprocess(&output, 0.25, 0.45, orig_w, orig_h, scale, pad_x, pad_y);

    println!("[obb] {} detections:", results.len());
    for (i, d) in results.iter().enumerate() {
        println!(
            "  [{}] conf={:.4} cls={} corners=[{:.1},{:.1}] [{:.1},{:.1}] [{:.1},{:.1}] [{:.1},{:.1}]",
            i,
            d.confidence,
            d.class_id,
            d.corners[0].0,
            d.corners[0].1,
            d.corners[1].0,
            d.corners[1].1,
            d.corners[2].0,
            d.corners[2].1,
            d.corners[3].0,
            d.corners[3].1,
        );
    }

    // API 返回 2 个 plane 检测（conf 0.76, 0.89），ONNX 应一致
    assert!(
        results.len() == 2,
        "expected exactly 2 OBB detections, got {}",
        results.len()
    );
    assert_eq!(
        results[0].class_id, 0,
        "first detection should be class 0 (plane)"
    );
    assert!(
        results[0].confidence > 0.8,
        "first detection conf should be > 0.8, got {}",
        results[0].confidence
    );
    // 每个检测的 4 角点应构成有效矩形
    for d in &results {
        let area = polygon_area_obb(&d.corners);
        assert!(area > 1.0, "OBB area should be > 1, got {}", area);
    }
}
