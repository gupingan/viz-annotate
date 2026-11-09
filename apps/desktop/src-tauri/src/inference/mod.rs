/// 推理引擎模块。
///
/// 按 provider 类型分为三个独立子模块，互不依赖：
/// - `yolo_onnx` — 本地 ONNX 模型推理（YOLO 前/后处理 + NMS）
/// - `python_script` — 用户自定义 Python 脚本（stdout sentinel 协议）
/// - `ultralytics_api` — Ultralytics Cloud REST API
pub mod python_script;
pub mod ultralytics_api;
pub mod yolo_onnx;
