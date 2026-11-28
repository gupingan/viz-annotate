/// Python 脚本推理模块。
///
/// 执行用户提供的 Python 脚本，通过 stdout sentinel 协议获取检测结果。
///
/// ## 脚本执行契约
///
/// Tauri 启动 Python 进程，传入以下参数：
/// - `--image <图片路径>`
/// - `--labels <JSON 格式标签列表>`
/// - `--project-dir <项目目录>`
///
/// 脚本的正常日志应输出到 **stderr**（不影响结果解析）。
/// 最终检测结果以 `__PREDICT_RESULT__ <JSON>` 格式输出到 **stdout**。
///
/// ## 结果 JSON 格式
///
/// 目标检测（bbox）：
/// ```json
/// [{"label_name": "person", "confidence": 0.95, "bbox": [100, 50, 300, 400]}]
/// ```
/// 分割（polygon，优先于 bbox）：
/// ```json
/// [{"label_name": "cat", "confidence": 0.9, "polygon": [[x1,y1],[x2,y2],[x3,y3],...]}]
/// ```
/// 旋转目标检测（obb，支持两种格式）：
/// ```json
/// [{"label_name": "ship", "obb": [x1,y1,x2,y2,x3,y3,x4,y4]}]
/// [{"label_name": "ship", "obb": [cx,cy,w,h,angle]}]
/// ```
/// 姿态估计（keypoints）：
/// ```json
/// [{"label_name": "person", "bbox": [100,50,300,400], "keypoints": [[x,y,visible], ...]}]
/// ```
/// - `bbox` 为像素坐标 `[x1, y1, x2, y2]`。
/// - `polygon` 为像素坐标顶点数组（≥3 个点）。
/// - `obb` 为 4 角点坐标（8 浮点数）或 `[cx,cy,w,h,angle]`（5 浮点数，angle 为弧度）。
/// - `keypoints` 为 `[[x, y, visible], ...]`（visible: 0=不可见, 1=遮挡, 2=可见）。
/// - 所有字段均可同时存在，后端全部保留，前端按项目任务类型选择使用哪个字段。
/// - 缺失的 bbox 会从 polygon 或 obb 自动推导。
use crate::models::{AppError, PredictConfig, PredictResult};
use serde::Deserialize;
use std::path::PathBuf;

/// stdout 中用于标记检测结果的前缀。
pub const RESULT_SENTINEL: &str = "__PREDICT_RESULT__";

/// SDK 模块源码（编译时嵌入，执行时写入临时目录供用户脚本 import）。
const SDK_SOURCE: &str = include_str!("../../assets/viz_sdk.py");

/// SDK 模块文件名。
const SDK_FILENAME: &str = "viz_sdk.py";

/// Python 脚本返回的原始检测结果（所有字段均可选，confidence 默认 1.0）。
#[derive(Deserialize)]
struct RawDetection {
    label_name: String,
    /// 边界框 `[x1, y1, x2, y2]`（像素坐标）
    #[serde(default)]
    bbox: Vec<f32>,
    /// 分割多边形顶点 `[[x, y], ...]`（像素坐标），≥3 个点时启用分割模式
    #[serde(default)]
    polygon: Vec<Vec<f32>>,
    /// 旋转边界框（两种格式均支持）：
    /// - 8 浮点数 `[x1,y1,x2,y2,x3,y3,x4,y4]`（四角点坐标，与 ONNX 输出一致）
    /// - 5 浮点数 `[cx,cy,w,h,angle]`（中心+尺寸+弧度角，会被自动转换为四角点）
    #[serde(default)]
    obb: Vec<f32>,
    /// 关键点坐标 `[[x, y, visible], ...]`（像素坐标），仅 Pose 模型产生
    #[serde(default)]
    keypoints: Vec<Vec<f32>>,
    #[serde(default = "default_confidence")]
    confidence: f32,
}

fn default_confidence() -> f32 {
    1.0
}

/// 执行 Python 脚本并返回检测结果。
///
/// 此函数为同步阻塞调用，调用方应通过 `spawn_blocking` 包装以避免阻塞异步运行时。
///
/// # 参数
/// - `image_path`：待检测图片路径
/// - `project_dir`：项目目录
/// - `config`：预测配置（包含 Python 路径、脚本来源、类别名等）
pub fn run_python_script(
    image_path: &str,
    project_dir: &str,
    config: &PredictConfig,
) -> Result<Vec<PredictResult>, AppError> {
    // 1. 确定 Python 可执行文件（必须已填写，不在执行时回退检测）
    let python = config.python_script.python_executable.trim();
    if python.is_empty() {
        return Err(AppError::new("predict.pythonNotConfigured"));
    }

    // 2. 确定脚本来源，将 SDK 写入专用临时目录
    let (script_path, _work_dir) = prepare_script(config)?;
    let sdk_path = write_sdk()?;

    // 3. 构造标签列表 JSON
    let labels_json =
        serde_json::to_string(&config.common.class_names.values().collect::<Vec<_>>())
            .unwrap_or_else(|_| "[]".to_string());

    // 4. 执行 Python 进程（PYTHONPATH 包含工作目录，使 viz_sdk 可 import）
    let python_owned = python.to_string();
    let mut cmd = std::process::Command::new(&python_owned);
    cmd.arg(&script_path)
        .arg("--image")
        .arg(image_path)
        .arg("--labels")
        .arg(&labels_json)
        .arg("--project-dir")
        .arg(project_dir)
        .env("PYTHONPATH", &sdk_path)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    let output = cmd
        .output()
        .map_err(|e| {
            AppError::with(
                "inference.pythonLaunchFailed",
                serde_json::json!({ "path": python_owned, "detail": e.to_string() }),
            )
        })?;

    // 5. 处理 stderr（日志输出）
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.is_empty() {
        eprintln!("[python-script] stderr:\n{stderr}");
    }

    if !output.status.success() {
        let code = output.status.code().unwrap_or(-1);
        let tail: String = stderr
            .chars()
            .rev()
            .take(500)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        return Err(AppError::with(
            "inference.pythonScriptExited",
            serde_json::json!({ "exitCode": code, "path": python_owned, "stderr": tail }),
        ));
    }

    // 6. 从 stdout 中解析 sentinel 后的 JSON
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_output(&stdout)
}

/// 检测系统中可用的 Python 可执行文件完整路径。
///
/// Windows 上优先 `python`（避免 WindowsApps 的 python3 桩程序），
/// Unix 上优先 `python3`。使用 `where`/`which` 获取完整路径。
/// 均不可用时返回空字符串。
pub fn get_default_python() -> String {
    let candidates = if cfg!(target_os = "windows") {
        vec!["python", "python3", "py"]
    } else {
        vec!["python3", "python"]
    };

    let find_cmd = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };

    for candidate in &candidates {
        if let Ok(output) = std::process::Command::new(find_cmd)
            .arg(candidate)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .output()
        {
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout);
                let first_line = path.lines().next().unwrap_or("").trim();
                if !first_line.is_empty() {
                    return first_line.to_string();
                }
            }
        }
    }
    String::new()
}

/// SDK 模块写入的临时目录（与脚本工作目录分离，避免污染用户项目）。
fn sdk_dir() -> PathBuf {
    std::env::temp_dir().join("viz-annotate-py")
}

/// 准备脚本文件：内联代码写入临时文件，或验证文件路径存在。
///
/// 返回 `(脚本路径, 工作目录)`。
/// - inline 模式：两者都在临时目录
/// - 文件模式：脚本路径为用户指定的 .py 文件，工作目录为其所在目录
fn prepare_script(config: &PredictConfig) -> Result<(PathBuf, PathBuf), AppError> {
    if config.python_script.inline {
        if config.python_script.code.trim().is_empty() {
            return Err(AppError::new("predict.pythonScriptEmpty"));
        }
        let dir = sdk_dir();
        std::fs::create_dir_all(&dir).map_err(|e| {
            AppError::with(
                "file.writeFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;
        let path = dir.join("__inline_script__.py");
        std::fs::write(&path, &config.python_script.code)
            .map_err(|e| {
                AppError::with(
                    "inference.tempScriptWriteFailed",
                    serde_json::json!({ "detail": e.to_string() }),
                )
            })?;
        Ok((path, dir))
    } else {
        let p = PathBuf::from(config.python_script.script_path.trim());
        if !p.exists() {
            return Err(AppError::with(
                "predict.pythonScriptNotFound",
                serde_json::json!({ "path": p.display().to_string() }),
            ));
        }
        let dir = p.parent().unwrap_or(&p).to_path_buf();
        Ok((p, dir))
    }
}

/// 将 SDK 模块写入专用临时目录，使用户脚本可 `import viz_sdk`。
///
/// SDK 始终写入 `TEMP/viz-annotate-py/`，不写入用户项目目录。
/// 通过 PYTHONPATH 环境变量使 Python 可找到该模块。
fn write_sdk() -> Result<PathBuf, AppError> {
    let dir = sdk_dir();
    std::fs::create_dir_all(&dir).map_err(|e| {
        AppError::with(
            "file.writeFailed",
            serde_json::json!({ "detail": e.to_string() }),
        )
    })?;
    let sdk_path = dir.join(SDK_FILENAME);
    if !sdk_path.exists() || std::fs::read_to_string(&sdk_path).map_or(true, |c| c != SDK_SOURCE) {
        std::fs::write(&sdk_path, SDK_SOURCE).map_err(|e| {
            AppError::with(
                "inference.sdkWriteFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;
    }
    Ok(dir)
}

/// 将 Python 传入的关键点数据转为 `[f32; 3]` 数组。
///
/// 输入格式 `[[x, y, visible], ...]` 或 `[[x, y], ...]`（visible 默认 0.0）。
fn parse_keypoints(raw: &[Vec<f32>]) -> Vec<[f32; 3]> {
    raw.iter()
        .filter(|p| p.len() >= 2)
        .map(|p| [p[0], p[1], if p.len() >= 3 { p[2] } else { 0.0 }])
        .collect()
}

/// 从 Python 脚本 stdout 中提取 sentinel 标记后的 JSON 结果。
fn parse_output(stdout: &str) -> Result<Vec<PredictResult>, AppError> {
    // 从后向前找最后一个 sentinel（脚本可能有多行输出，取最后一次）
    let result_line = stdout
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with(RESULT_SENTINEL));

    let line = result_line.ok_or_else(|| {
        AppError::with(
            "predict.noOutput",
            serde_json::json!({ "sentinel": RESULT_SENTINEL }),
        )
    })?;

    let json_str = line
        .trim_start()
        .strip_prefix(RESULT_SENTINEL)
        .unwrap()
        .trim();

    let raw: Vec<RawDetection> = serde_json::from_str(json_str).map_err(|e| {
        AppError::with(
            "predict.outputNotJson",
            serde_json::json!({
                "detail": e.to_string(),
                "raw": &json_str[..json_str.len().min(200)]
            }),
        )
    })?;

    Ok(raw
        .into_iter()
        .filter(|d| d.polygon.len() >= 3 || d.obb.len() >= 5 || d.bbox.len() >= 4)
        .map(|d| {
            let kps = parse_keypoints(&d.keypoints);

            // ---- obb：标准化为 8 浮点数四角点 ----
            let obb = if d.obb.len() == 8 {
                // 已经是四角点 [x1,y1,x2,y2,x3,y3,x4,y4]
                d.obb.clone()
            } else if d.obb.len() >= 5 {
                // [cx, cy, w, h, angle] → 四角点
                let (cx, cy, w, h, angle) = (d.obb[0], d.obb[1], d.obb[2], d.obb[3], d.obb[4]);
                let (cos_a, sin_a) = (angle.cos(), angle.sin());
                let (hw, hh) = (w / 2.0, h / 2.0);
                let corners = [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]
                    .map(|(dx, dy)| [cx + dx * cos_a - dy * sin_a, cy + dx * sin_a + dy * cos_a]);
                corners.into_iter().flat_map(|p| p.to_vec()).collect()
            } else {
                vec![]
            };

            // ---- polygon：标准化为 [[f32; 2]] ----
            let polygon: Vec<[f32; 2]> = if d.polygon.len() >= 3 {
                d.polygon
                    .iter()
                    .filter(|p| p.len() >= 2)
                    .map(|p| [p[0], p[1]])
                    .collect()
            } else {
                vec![]
            };

            // ---- bbox：用户有就用，没有则从 polygon / obb 推导 ----
            let bbox = if d.bbox.len() >= 4 {
                [d.bbox[0], d.bbox[1], d.bbox[2], d.bbox[3]]
            } else if !polygon.is_empty() {
                let (mut min_x, mut min_y) = (f32::MAX, f32::MAX);
                let (mut max_x, mut max_y) = (f32::MIN, f32::MIN);
                for &[x, y] in &polygon {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
                [min_x, min_y, max_x, max_y]
            } else if !obb.is_empty() {
                let xs: Vec<f32> = obb.iter().step_by(2).copied().collect();
                let ys: Vec<f32> = obb.iter().skip(1).step_by(2).copied().collect();
                [
                    xs.iter().copied().fold(f32::MAX, f32::min),
                    ys.iter().copied().fold(f32::MAX, f32::min),
                    xs.iter().copied().fold(f32::MIN, f32::max),
                    ys.iter().copied().fold(f32::MIN, f32::max),
                ]
            } else {
                [0.0, 0.0, 0.0, 0.0]
            };

            PredictResult {
                label_name: d.label_name,
                confidence: d.confidence,
                bbox,
                polygon,
                obb,
                keypoints: kps,
            }
        })
        .collect())
}

// ======================== 测试 ========================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_output_valid() {
        // 不含 confidence — 默认 1.0
        let stdout = "some log\n__PREDICT_RESULT__ [{\"label_name\":\"person\",\"bbox\":[100.0,50.0,300.0,400.0]}]\n";
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].label_name, "person");
        assert!((results[0].confidence - 1.0).abs() < 0.001);
        assert_eq!(results[0].bbox, [100.0, 50.0, 300.0, 400.0]);
    }

    #[test]
    fn test_parse_output_with_confidence() {
        // 含 confidence — 使用用户提供的值
        let stdout = "__PREDICT_RESULT__ [{\"label_name\":\"car\",\"confidence\":0.85,\"bbox\":[10.0,20.0,30.0,40.0]}]\n";
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert!((results[0].confidence - 0.85).abs() < 0.001);
    }

    #[test]
    fn test_parse_output_no_sentinel() {
        let stdout = "just some output\nno result here\n";
        let err = parse_output(stdout).unwrap_err();
        assert_eq!(err.code, "predict.noOutput");
    }

    #[test]
    fn test_parse_output_invalid_json() {
        let stdout = "__PREDICT_RESULT__ not json\n";
        let err = parse_output(stdout).unwrap_err();
        assert_eq!(err.code, "predict.outputNotJson");
    }

    #[test]
    fn test_parse_output_polygon() {
        // 用户只提供 polygon，无 bbox → bbox 从 polygon 推导
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"cat","confidence":0.9,"polygon":[[100.0,200.0],[300.0,200.0],[300.0,400.0],[100.0,400.0]]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].polygon.len(), 4);
        assert_eq!(results[0].bbox, [100.0, 200.0, 300.0, 400.0]); // 自动推导
    }

    #[test]
    fn test_parse_output_polygon_with_user_bbox() {
        // 用户同时提供 polygon 和 bbox → bbox 原样保留
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"cat","polygon":[[100.0,200.0],[300.0,200.0],[300.0,400.0],[100.0,400.0]],"bbox":[50.0,150.0,350.0,450.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].polygon.len(), 4);
        assert_eq!(results[0].bbox, [50.0, 150.0, 350.0, 450.0]); // 用户提供的值原样保留
    }

    #[test]
    fn test_parse_output_polygon_and_bbox_both_preserved() {
        // polygon 和 bbox 同时存在时，两个都保留
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"dog","polygon":[[0.0,0.0],[10.0,0.0],[10.0,10.0]],"bbox":[5.0,5.0,20.0,20.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].polygon.len(), 3);
        assert_eq!(results[0].bbox, [5.0, 5.0, 20.0, 20.0]); // 用户提供的 bbox 原样保留
    }

    #[test]
    fn test_parse_output_obb_corners() {
        // OBB 四角点格式（8 浮点数）— bbox 由用户提供，原样保留
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"ship","confidence":0.92,"obb":[10.0,10.0,50.0,10.0,50.0,30.0,10.0,30.0],"bbox":[10.0,10.0,50.0,30.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].obb.len(), 8);
        assert_eq!(results[0].bbox, [10.0, 10.0, 50.0, 30.0]); // 用户提供的 bbox 原样保留
    }

    #[test]
    fn test_parse_output_obb_without_bbox_derived() {
        // OBB 无 bbox 时，bbox 从 obb 四角点推导
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"ship","obb":[10.0,10.0,50.0,10.0,50.0,30.0,10.0,30.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].bbox, [10.0, 10.0, 50.0, 30.0]);
    }

    #[test]
    fn test_parse_output_obb_cx_cy_w_h_angle() {
        // OBB [cx, cy, w, h, angle] 格式（5 浮点数）
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"car","confidence":0.8,"obb":[50.0,50.0,40.0,20.0,0.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].obb.len(), 8);
        // angle=0 时：四角点应为 (30,40), (70,40), (70,60), (30,60)
        let o = &results[0].obb;
        assert!((o[0] - 30.0).abs() < 0.01);
        assert!((o[1] - 40.0).abs() < 0.01);
        assert!((o[4] - 70.0).abs() < 0.01);
        assert!((o[5] - 60.0).abs() < 0.01);
    }

    #[test]
    fn test_parse_output_keypoints() {
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"person","bbox":[10.0,20.0,30.0,40.0],"keypoints":[[15.0,25.0,2.0],[20.0,30.0,1.0]]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].keypoints.len(), 2);
        assert_eq!(results[0].keypoints[0], [15.0, 25.0, 2.0]);
        assert_eq!(results[0].keypoints[1], [20.0, 30.0, 1.0]);
    }

    #[test]
    fn test_parse_output_all_fields_preserved() {
        // obb、polygon、bbox 同时存在时，全部保留
        let stdout = r#"__PREDICT_RESULT__ [{"label_name":"plane","obb":[10.0,10.0,50.0,10.0,50.0,30.0,10.0,30.0],"polygon":[[0.0,0.0],[1.0,0.0],[1.0,1.0]],"bbox":[99.0,99.0,200.0,200.0]}]"#;
        let results = parse_output(stdout).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].obb.len(), 8);
        assert_eq!(results[0].polygon.len(), 3);
        assert_eq!(results[0].bbox, [99.0, 99.0, 200.0, 200.0]); // 用户提供的 bbox 原样保留
    }
}
