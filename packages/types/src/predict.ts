/** 推理结果（所有 provider 统一输出格式） */
export interface PredictResult {
  label_name: string;
  confidence: number;
  /** 边界框 `[x1, y1, x2, y2]`（像素坐标），所有 provider 均会填充 */
  bbox: [number, number, number, number];
  /** 分割多边形顶点坐标（像素坐标），仅 segment 任务的 polygon-capable provider 填充 */
  polygon?: [number, number][];
  /** 旋转边界框 `[cx, cy, w, h, angle]`（像素坐标 + 弧度），预留 OBB 任务 */
  obb?: number[];
  /** 关键点坐标 `[[x, y, visible], ...]`（像素坐标），预留 Pose 任务 */
  keypoints?: [number, number, number][];
}

/** 辅助标注配置（持久化到 predict.json） */
export interface PredictConfig {
  /** 配置 schema 版本。0 = 版本化之前的老文件；由 Rust 侧维护，前端只读不写，因此构造时可不给 */
  version?: number;
  /** 推理提供者类型 */
  provider: 'yolo-onnx' | 'vision-api' | 'ultralytics-api' | 'python-script';
  /** 模型文件路径（.onnx，yolo-onnx 专用） */
  model_path: string;
  /** 模型输入尺寸（yolo-onnx 专用） */
  input_size: number;
  /** 置信度阈值 */
  conf_threshold: number;
  /** NMS IoU 阈值（yolo-onnx 专用） */
  iou_threshold: number;
  /** 分割多边形简化精度 0.01~1.0（仅 segment 任务生效） */
  seg_simplify: number;
  /** 模型类别名 → 项目标签名映射 */
  label_mapping: Record<string, string>;
  /** 视觉模型 API 基础 URL（OpenAI 兼容格式） */
  api_endpoint: string;
  /** API 密钥 */
  api_key: string;
  /** 视觉模型名称（如 qwen3-vl-plus） */
  vision_model: string;
  /** 视觉模型检测目标（逗号分类别名，替换 prompt 中的 {targets}；为空则检测所有物体） */
  vision_targets: string;
  // ---- Ultralytics API ----
  /** Ultralytics API 模式：platform=平台REST API，dedicated=自部署专用端点 */
  ultralytics_mode: 'platform' | 'dedicated';
  /** Ultralytics API Key（ul_ 开头） */
  ultralytics_api_key: string;
  /** Ultralytics 模型 ID（如 "ul://yolov8n" 或完整部署 URL） */
  ultralytics_model_id: string;
  /** Ultralytics 自部署专用端点 URL（dedicated 模式使用） */
  ultralytics_endpoint_url: string;
  // ---- Python Script ----
  /** Python 可执行文件路径（venv 或系统 python） */
  python_executable: string;
  /** 脚本来源模式：true=内联编辑，false=文件路径 */
  python_inline: boolean;
  /** 脚本文件路径（python_inline=false 时使用） */
  python_script: string;
  /** 内联脚本代码（python_inline=true 时使用） */
  python_code: string;
  /** 模型类别名（class_id → class_name），从模型元数据加载后持久化 */
  class_names: Record<string, string>;
}
