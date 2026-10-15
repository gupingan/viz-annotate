/// 辅助标注推理相关数据模型。
///
/// 包含推理配置（`PredictConfig`）和推理结果（`PredictResult`）。
/// 配置持久化到 `predict.json`。
use serde::{Deserialize, Serialize};

use crate::versioned::VersionedConfig;

/// predict.json 的 schema 版本
pub const CURRENT_PREDICT_CONFIG_VERSION: u32 = 1;

/// 辅助标注配置（持久化到 `predict.json`）。
///
/// 采用扁平结构 + provider 字段区分，便于序列化和前端绑定。
/// 支持的 provider：
/// - `"yolo-onnx"` — 本地 ONNX 模型推理
/// - `"vision-api"` — 远程视觉大模型 API（OpenAI 兼容格式）
/// - `"python-script"` — 用户自定义 Python 脚本
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct PredictConfig {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 推理提供者类型（`"yolo-onnx"` | `"vision-api"` | `"python-script"`）
    pub provider: String,
    // ---- ONNX ----
    /// 模型文件路径（.onnx）
    pub model_path: String,
    /// 模型输入尺寸（默认 640）
    pub input_size: u32,
    // ---- 阈值 ----
    /// 置信度阈值（默认 0.25）
    pub conf_threshold: f32,
    /// NMS IoU 阈值（默认 0.45）
    pub iou_threshold: f32,
    /// 分割多边形简化精度（0.01~1.0，默认 0.5）。1.0=完整轮廓，0.01=最简略。仅 segment 任务生效。
    pub seg_simplify: f32,
    // ---- 标签映射 ----
    /// 模型类别名 → 项目标签名的映射（为空时使用当前激活标签）
    pub label_mapping: std::collections::HashMap<String, String>,
    // ---- Vision API ----
    /// 视觉大模型基础 URL（OpenAI 兼容格式）
    pub api_endpoint: String,
    /// API 密钥
    pub api_key: String,
    /// 视觉模型名称（如 `"qwen3-vl-plus"`）
    pub vision_model: String,
    /// 视觉模型检测目标（逗号分隔类别名，替换 prompt 中的 `{targets}`；为空则检测所有物体）
    pub vision_targets: String,
    // ---- Ultralytics API ----
    /// Ultralytics API 模式：`"platform"` = 平台 REST API，`"dedicated"` = 自部署专用端点
    pub ultralytics_mode: String,
    /// Ultralytics API Key（`ul_` 开头，从平台 Settings → API Keys 获取）
    pub ultralytics_api_key: String,
    /// Ultralytics 模型 ID（平台模式下从项目/模型选择）
    pub ultralytics_model_id: String,
    /// Ultralytics 自部署专用端点 URL（dedicated 模式使用）
    pub ultralytics_endpoint_url: String,
    // ---- Python Script ----
    /// Python 可执行文件路径（venv 或系统 python）
    pub python_executable: String,
    /// 脚本来源模式：`true` = 内联编辑，`false` = 文件路径
    pub python_inline: bool,
    /// 脚本文件路径（`python_inline = false` 时使用）
    pub python_script: String,
    /// 内联脚本代码（`python_inline = true` 时使用）
    pub python_code: String,
    // ---- 类别名 ----
    /// class_id → class_name 映射，如 `{"0": "person", "1": "bicycle", ...}`
    pub class_names: std::collections::HashMap<String, String>,
}

impl Default for PredictConfig {
    fn default() -> Self {
        Self {
            version: 0,
            provider: "yolo-onnx".to_string(),
            model_path: String::new(),
            input_size: 640,
            conf_threshold: 0.25,
            iou_threshold: 0.45,
            seg_simplify: 0.5,
            label_mapping: std::collections::HashMap::new(),
            api_endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1".to_string(),
            api_key: String::new(),
            vision_model: String::new(),
            vision_targets: String::new(),
            ultralytics_api_key: String::new(),
            ultralytics_mode: "platform".to_string(),
            ultralytics_model_id: String::new(),
            ultralytics_endpoint_url: String::new(),
            python_executable: String::new(),
            python_inline: false,
            python_script: String::new(),
            python_code: String::new(),
            class_names: std::collections::HashMap::new(),
        }
    }
}

impl VersionedConfig for PredictConfig {
    const CURRENT: u32 = CURRENT_PREDICT_CONFIG_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {
        // empty
    }
}

// ======================== 推理结果 ========================

/// 预测推理结果（单个检测框或分割实例）。
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PredictResult {
    /// 检测到的类别名
    pub label_name: String,
    /// 置信度（0.0 ~ 1.0）
    pub confidence: f32,
    /// 边界框坐标 `[x1, y1, x2, y2]`（像素坐标）
    pub bbox: [f32; 4],
    /// 分割多边形顶点坐标（像素坐标），仅分割模型产生。
    /// 为空时回退到 bbox 矩形标注。
    #[serde(default)]
    pub polygon: Vec<[f32; 2]>,
    /// 旋转边界框 `[cx, cy, w, h, angle]`（像素坐标 + 弧度），仅 OBB 模型产生。
    #[serde(default)]
    pub obb: Vec<f32>,
    /// 关键点坐标 `[[x, y, visible], ...]`（像素坐标），仅 Pose 模型产生。
    #[serde(default)]
    pub keypoints: Vec<[f32; 3]>,
}
