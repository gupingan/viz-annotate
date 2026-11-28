/// YOLO ONNX 推理引擎。
///
/// 按任务类型拆分为子模块：
/// - `common`：共享数据结构（Detection, RawOutput）、letterbox 预处理、NMS、IoU、插值、轮廓追踪、Douglas-Peucker
/// - `detect`：目标检测后处理（bbox）
/// - `obb`：旋转目标检测后处理（OBB 角点 + 多边形 IoU NMS）
/// - `segment`：实例分割后处理（mask → polygon）
///
/// 本模块对外暴露推理运行器和模型辅助函数，后处理结果类型通过子模块 re-export。
pub mod common;
pub mod detect;
pub mod obb;
pub mod pose;
pub mod segment;
#[cfg(test)]
mod tests;

// ---- Re-exports（保持外部调用路径不变） ----
pub use common::{letterbox, unletterbox};
pub use detect::yolo_postprocess;
pub use obb::yolo_obb_postprocess;
pub use pose::yolo_pose_postprocess;
pub use segment::yolo_seg_postprocess;

use common::RawOutput;
use image::ImageReader;
use ort::session::Session;
use ort::value::Value;
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use crate::models::AppError;

// ===================== 推理状态 =====================

/// Tauri 管理的全局推理状态。
///
/// 模型生命周期：首次推理时加载，切换项目或应用退出时释放。
pub struct InferenceState {
    pub session: Mutex<Option<Session>>,
    pub model_dir: Mutex<Option<PathBuf>>,
    /// 模型类别名映射（class_id → class_name），从 ONNX 元数据提取
    pub class_names: Mutex<HashMap<usize, String>>,
}

impl InferenceState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
            model_dir: Mutex::new(None),
            class_names: Mutex::new(HashMap::new()),
        }
    }
}

// ===================== 模型加载 =====================

/// 从指定路径或目录查找 ONNX 模型文件。
///
/// - `path` 指向具体 `.onnx` 文件时直接加载
/// - `path` 指向目录时按 `find_onnx_file` 策略查找
pub fn load_model_from_path(path: &PathBuf) -> Result<PathBuf, AppError> {
    if path.is_file() {
        return Ok(path.clone());
    }
    // path 可能是目录，或者文件不存在——尝试按目录查找
    find_onnx_file(path)
}

pub fn find_onnx_file(dir: &PathBuf) -> Result<PathBuf, AppError> {
    if dir.join("model.onnx").exists() {
        return Ok(dir.join("model.onnx"));
    }
    std::fs::read_dir(dir)
        .map_err(|e| {
            AppError::with(
                "file.readFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .filter_map(|e| e.ok())
        .find(|e| {
            e.path()
                .extension()
                .map(|ext| ext == "onnx")
                .unwrap_or(false)
        })
        .map(|e| e.path())
        .ok_or_else(|| {
            AppError::with(
                "inference.modelNotFound",
                serde_json::json!({ "dir": dir.display().to_string() }),
            )
        })
}

// ===================== 模型元数据 =====================

/// 从 ONNX 模型元数据中提取类别名。
///
/// YOLO 模型（ultralytics 导出）在 metadata 中存储 `names` 字段，
/// 格式为 JSON：`{"0": "person", "1": "bicycle", ...}`
///
/// 返回 `class_id → class_name` 映射，提取失败时返回空 Map。
pub fn extract_class_names(session: &Session) -> HashMap<usize, String> {
    let mut map = HashMap::new();

    let metadata = match session.metadata() {
        Ok(m) => m,
        Err(_) => return map,
    };

    if let Some(text) = metadata.custom("names") {
        // 优先 JSON 格式：{"0": "person", "1": "bicycle", ...}
        // ultralytics 导出的 ONNX 元数据 names 是 Python dict repr：{0: 'person', 1: 'bicycle', ...}
        // 非标准序列化格式，按常见模式解析。若类别名含 ': 或 "', 会解析失败，
        // 可通过重新导出 ONNX 并手动设置 JSON 格式的 names 字段解决。
        if let Ok(JsonValue::Object(obj)) = serde_json::from_str::<JsonValue>(&text) {
            for (k, v) in &obj {
                if let (Ok(id), JsonValue::String(name)) = (k.parse::<usize>(), v) {
                    map.insert(id, name.clone());
                }
            }
        } else {
            // Python dict repr: {0: 'person', 1: 'bicycle', ...}
            let inner = text.trim().trim_start_matches('{').trim_end_matches('}');
            for pair in inner.split("', ") {
                let pair = pair.trim_end_matches('\'');
                if let Some((k, v)) = pair.split_once(':') {
                    let v = v.trim().trim_matches('\'').trim_matches('"');
                    if let Ok(id) = k.trim().parse::<usize>() {
                        map.insert(id, v.to_string());
                    }
                }
            }
        }
    }

    if !map.is_empty() {
        println!(
            "[predict] extracted {} class names from ONNX metadata",
            map.len()
        );
    } else {
        println!("[predict] no class names found in ONNX metadata");
    }

    map
}

// ===================== 推理执行 =====================

/// 执行完整的推理流程：解码 → 预处理 → ONNX 推理 → 提取输出。
///
/// 返回原始输出 tensor，由调用方决定后处理策略。
pub fn run_inference(
    session: &mut Session,
    image_path: &str,
    input_size: u32,
) -> Result<(RawOutput, u32, u32, f32, f32, f32), AppError> {
    let img = ImageReader::open(image_path)
        .map_err(|e| {
            AppError::with(
                "file.readFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .decode()
        .map_err(|e| AppError::detail("inference.decodeFailed", e))?;

    let (input_data, orig_w, orig_h, scale, pad_x, pad_y) = letterbox(&img, input_size)?;

    let input_shape: Vec<usize> = vec![1, 3, input_size as usize, input_size as usize];
    let input_value = Value::from_array((input_shape, input_data))
        .map_err(|e| {
            AppError::with(
                "inference.inputFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let outputs = session
        .run(ort::inputs![input_value])
        .map_err(|e| {
            AppError::with(
                "inference.runFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let (output_shape, output_data) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| {
            AppError::with(
                "inference.outputExtractFailed",
                serde_json::json!({ "index": 0, "detail": e.to_string() }),
            )
        })?;

    let shape: Vec<usize> = output_shape.as_ref().iter().map(|&s| s as usize).collect();

    Ok((
        RawOutput {
            shape,
            data: output_data.to_vec(),
        },
        orig_w,
        orig_h,
        scale,
        pad_x,
        pad_y,
    ))
}

/// 执行分割模型推理，返回两个原始输出（检测+mask原型）。
///
/// YOLOv8-seg 模型输出两个 tensor：
/// - outputs[0]: `[1, 4+32+nc, N]` — 检测 + mask 系数
/// - outputs[1]: `[1, 32, mask_h, mask_w]` — 原型 mask
pub fn run_seg_inference(
    session: &mut Session,
    image_path: &str,
    input_size: u32,
) -> Result<(RawOutput, RawOutput, u32, u32, f32, f32, f32), AppError> {
    let img = ImageReader::open(image_path)
        .map_err(|e| {
            AppError::with(
                "file.readFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .decode()
        .map_err(|e| AppError::detail("inference.decodeFailed", e))?;

    let (input_data, orig_w, orig_h, scale, pad_x, pad_y) = letterbox(&img, input_size)?;

    let input_shape: Vec<usize> = vec![1, 3, input_size as usize, input_size as usize];
    let input_value = Value::from_array((input_shape, input_data))
        .map_err(|e| {
            AppError::with(
                "inference.inputFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let outputs = session
        .run(ort::inputs![input_value])
        .map_err(|e| {
            AppError::with(
                "inference.runFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    if outputs.len() < 2 {
        return Err(AppError::with(
            "inference.segmentOutputCount",
            serde_json::json!({ "count": outputs.len() }),
        ));
    }

    let extract = |idx: usize| -> Result<RawOutput, AppError> {
        let (shape_ref, data_ref) = outputs[idx]
            .try_extract_tensor::<f32>()
            .map_err(|e| {
                AppError::with(
                    "inference.outputExtractFailed",
                    serde_json::json!({ "index": idx, "detail": e.to_string() }),
                )
            })?;
        Ok(RawOutput {
            shape: shape_ref.as_ref().iter().map(|&s| s as usize).collect(),
            data: data_ref.to_vec(),
        })
    };

    Ok((
        extract(0)?,
        extract(1)?,
        orig_w,
        orig_h,
        scale,
        pad_x,
        pad_y,
    ))
}
