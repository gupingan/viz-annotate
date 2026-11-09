//! 辅助标注推理相关数据模型。
//!
//! 包含推理配置（`PredictConfig`）和推理结果（`PredictResult`）。
//! 配置持久化到 `predict.json`。
use serde::{Deserialize, Serialize};

use crate::versioned::VersionedConfig;

/// predict.json 的 schema 版本
pub const CURRENT_PREDICT_CONFIG_VERSION: u32 = 2;

// ======================== 通用参数 ========================

/// 三种推理接口共用的参数。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct PredictCommon {
    /// 置信度阈值（默认 0.25）
    pub conf_threshold: f32,
    /// NMS IoU 阈值（默认 0.45）
    pub iou_threshold: f32,
    /// 分割多边形简化精度（0.01~1.0，默认 0.5）。1.0=完整轮廓，0.01=最简略。仅 segment 任务生效。
    pub seg_simplify: f32,
    /// class_id → class_name 映射，如 `{"0": "person", "1": "bicycle", ...}`
    pub class_names: std::collections::HashMap<String, String>,
    /// 模型类别名 → 项目标签名的映射（为空时使用当前激活标签）
    pub label_mapping: std::collections::HashMap<String, String>,
}

impl Default for PredictCommon {
    fn default() -> Self {
        Self {
            conf_threshold: 0.25,
            iou_threshold: 0.45,
            seg_simplify: 0.5,
            class_names: std::collections::HashMap::new(),
            label_mapping: std::collections::HashMap::new(),
        }
    }
}

// ======================== 各接口专有参数 ========================

/// 本地 ONNX 推理。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct YoloOnnxConfig {
    /// 模型文件路径（.onnx）
    pub model_path: String,
    /// 模型输入尺寸（默认 640）
    pub input_size: u32,
}

impl Default for YoloOnnxConfig {
    fn default() -> Self {
        Self {
            model_path: String::new(),
            input_size: 640,
        }
    }
}

/// Ultralytics Cloud REST API。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct UltralyticsApiConfig {
    /// `"platform"` = 平台 REST API，`"dedicated"` = 自部署专用端点
    pub mode: String,
    /// API Key（`ul_` 开头，从平台 Settings → API Keys 获取）
    pub api_key: String,
    /// 模型 ID（平台模式下从项目/模型选择）
    pub model_id: String,
    /// 自部署专用端点 URL（dedicated 模式使用）
    pub endpoint_url: String,
}

impl Default for UltralyticsApiConfig {
    fn default() -> Self {
        Self {
            mode: "platform".to_string(),
            api_key: String::new(),
            model_id: String::new(),
            endpoint_url: String::new(),
        }
    }
}

/// 用户自定义 Python 脚本。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct PythonScriptConfig {
    /// Python 可执行文件路径（venv 或系统 python）
    pub python_executable: String,
    /// 脚本来源模式：`true` = 内联编辑，`false` = 文件路径
    pub inline: bool,
    /// 内联脚本代码（`inline = true` 时使用）
    pub code: String,
    /// 脚本文件路径（`inline = false` 时使用）
    pub script_path: String,
}

impl Default for PythonScriptConfig {
    fn default() -> Self {
        Self {
            python_executable: String::new(),
            inline: false,
            code: String::new(),
            script_path: String::new(),
        }
    }
}

// ======================== 推理配置 ========================

/// 辅助标注配置（持久化到 `predict.json`）。
///
/// 顶层只留「用哪个接口」，参数按接口分组，打开文件一眼能看出归属。
/// 支持的 provider：
/// - `"yolo-onnx"` — 本地 ONNX 模型推理
/// - `"ultralytics-api"` — Ultralytics Cloud REST API
/// - `"python-script"` — 用户自定义 Python 脚本
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct PredictConfig {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 推理接口类型
    pub provider: String,
    /// 三种接口共用的阈值与类别表
    pub common: PredictCommon,
    /// 本地 ONNX 参数
    pub yolo_onnx: YoloOnnxConfig,
    /// Ultralytics Cloud 参数
    pub ultralytics_api: UltralyticsApiConfig,
    /// 自定义 Python 脚本参数
    pub python_script: PythonScriptConfig,
}

impl Default for PredictConfig {
    fn default() -> Self {
        Self {
            version: 0,
            provider: "yolo-onnx".to_string(),
            common: PredictCommon::default(),
            yolo_onnx: YoloOnnxConfig::default(),
            ultralytics_api: UltralyticsApiConfig::default(),
            python_script: PythonScriptConfig::default(),
        }
    }
}

impl VersionedConfig for PredictConfig {
    const CURRENT: u32 = CURRENT_PREDICT_CONFIG_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {
        // v1 是扁平结构，v2 按接口分组。两版形状对不上，不做字段搬运。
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

#[cfg(test)]
mod tests {
    use super::*;

    /// predict.json 按接口分组，顶层只留「用哪个接口」和分组本身
    #[test]
    fn predict_config_serialises_in_provider_groups() {
        let json = serde_json::to_value(PredictConfig::default()).unwrap();
        // serde_json 的 Map 是有序表，比集合不比顺序
        let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        let mut expected = [
            "version",
            "provider",
            "common",
            "yolo_onnx",
            "ultralytics_api",
            "python_script",
        ];
        expected.sort_unstable();
        assert_eq!(keys, expected);
        // 扁平字段与 vision 字段都不许回到顶层
        for gone in [
            "model_path",
            "conf_threshold",
            "api_key",
            "api_endpoint",
            "vision_model",
            "vision_targets",
        ] {
            assert!(json.get(gone).is_none(), "{gone} 不该出现在顶层");
        }
    }
}
