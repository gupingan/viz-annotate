/// 推理引擎模块。
///
/// 按 backend 类型分为独立子模块，互不依赖：
/// - `yolo_onnx` — 本地 ONNX 模型推理（YOLO 前/后处理 + NMS）
/// - `python_script` — 用户自定义 Python 脚本（stdout sentinel 协议）
/// - `ultralytics_api` — Ultralytics Cloud REST API
/// - `segment_worker` — 分割常驻进程（SAM 类模型，stdio JSON 行协议）
///
/// `geometry` 是公共几何，不属于任何后端。
pub mod geometry;
pub mod python_script;
pub mod segment_worker;
pub mod ultralytics_api;
pub mod yolo_onnx;
