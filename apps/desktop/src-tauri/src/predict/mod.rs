/// 推理引擎模块。
///
/// 按 provider 类型分为四个独立子模块，互不依赖：
/// - `yolo_onnx` — 本地 ONNX 模型推理（YOLO 前/后处理 + NMS）
/// - `vision_api` — 远程视觉大模型 API（OpenAI 兼容格式）
/// - `python_script` — 用户自定义 Python 脚本（stdout sentinel 协议）
/// - `ultralytics_api` — Ultralytics Cloud REST API

pub mod python_script;
pub mod ultralytics_api;
pub mod vision_api;
pub mod yolo_onnx;
