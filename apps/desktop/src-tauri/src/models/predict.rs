//! 辅助标注推理相关数据模型。
//!
//! 包含推理配置（`PredictConfig`）和推理结果（`PredictResult`）。
//! 配置持久化到 `predict.json`。
use serde::{Deserialize, Serialize};

use crate::versioned::VersionedConfig;

/// predict.json 的 schema 版本
pub const CURRENT_PREDICT_CONFIG_VERSION: u32 = 2;

// ======================== 通用参数 ========================

/// 各推理接口共用的参数。
///
/// 线上与落盘一律 camelCase，与 settings.json / cfg.json 同口径。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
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
    /// 落标注前的过筛策略：`all` / `existing` / `mapped`
    pub result_filter: String,
}

impl Default for PredictCommon {
    fn default() -> Self {
        Self {
            conf_threshold: 0.25,
            iou_threshold: 0.45,
            seg_simplify: 0.5,
            class_names: std::collections::HashMap::new(),
            label_mapping: std::collections::HashMap::new(),
            result_filter: "all".to_string(),
        }
    }
}

// ======================== 各接口专有参数 ========================

/// 本地 ONNX 推理。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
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
#[serde(rename_all = "camelCase")]
pub struct UltralyticsApiConfig {
    /// `"platform"` = 平台 REST API，`"dedicated"` = 自部署专用端点
    pub mode: String,
    /// API Key（`ul_` 开头，从平台 Settings → API Keys 获取）
    pub api_key: String,
    /// 模型标识 `owner/project/model`（平台模式下从项目/模型选择）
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
#[serde(rename_all = "camelCase")]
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

/// 本地分割模型（SAM 系）。
///
/// 只记「用哪个模型包」：权重与解释器是机器级的，登记在 `model-packs.json`，
/// 这里引用包的 `id`。项目上云后换台机器各解析各的路径，`id` 保持不变。
/// 一条概念提示。一次推理里每个概念各跑一遍，实例按这一行的标签落。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SegmentPrompt {
    /// 概念提示，短名词短语，如 `person` / `红细胞`
    pub text: String,
    /// 这条概念的实例落成的标签名。空着就用概念提示当标签名
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SegmentConfig {
    /// 模型包 id
    pub pack_id: String,
    /// 概念提示，一条一个概念短语
    pub prompts: Vec<SegmentPrompt>,
}

impl Default for SegmentConfig {
    fn default() -> Self {
        Self {
            pack_id: String::new(),
            prompts: Vec::new(),
        }
    }
}

// ======================== 推理配置 ========================

/// 辅助标注配置（持久化到 `predict.json`）。
///
/// 顶层只留「用哪个接口」，参数按接口分组，打开文件一眼能看出归属。
/// 支持的 backend：
/// - `"yolo-onnx"` — 本地 ONNX 模型推理
/// - `"ultralytics-api"` — Ultralytics Cloud REST API
/// - `"python-script"` — 用户自定义 Python 脚本
/// - `"segment"` — 本地分割模型（SAM 系）
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct PredictConfig {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 推理接口类型
    pub backend: String,
    /// 各接口共用的阈值与类别表
    pub common: PredictCommon,
    /// 本地 ONNX 参数
    pub yolo_onnx: YoloOnnxConfig,
    /// Ultralytics Cloud 参数
    pub ultralytics_api: UltralyticsApiConfig,
    /// 自定义 Python 脚本参数
    pub python_script: PythonScriptConfig,
    /// 本地分割模型参数
    pub segment: SegmentConfig,
}

impl Default for PredictConfig {
    fn default() -> Self {
        Self {
            version: 0,
            backend: "yolo-onnx".to_string(),
            common: PredictCommon::default(),
            yolo_onnx: YoloOnnxConfig::default(),
            ultralytics_api: UltralyticsApiConfig::default(),
            python_script: PythonScriptConfig::default(),
            segment: SegmentConfig::default(),
        }
    }
}

impl VersionedConfig for PredictConfig {
    const CURRENT: u32 = CURRENT_PREDICT_CONFIG_VERSION;
    const LABEL: &str = crate::persist::PREDICT_CONFIG_FILE;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }

    fn migrate_step(from: u32, raw: &mut serde_json::Value) {
        if from != 1 {
            return;
        }
        // v1 → v2：单条 textPrompt/label 收成 prompts 的一行。
        // 空提示不生成空行，界面上的空行是打开弹窗时补的
        let Some(seg) = raw.get_mut("segment").and_then(|v| v.as_object_mut()) else {
            return;
        };
        if seg.contains_key("prompts") {
            return;
        }
        let text = seg
            .remove("textPrompt")
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_default();
        let label = seg
            .remove("label")
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_default();
        let rows = if text.trim().is_empty() {
            Vec::new()
        } else {
            vec![serde_json::json!({ "text": text, "label": label })]
        };
        seg.insert("prompts".into(), serde_json::Value::Array(rows));
    }
}

// ======================== 推理结果 ========================

/// 预测推理结果（单个检测框或分割实例）。
///
/// 入站是用户脚本经 `viz_sdk.submit()` 发的 JSON，SDK 文档里写的是 `label_name`；
/// alias 保住这个对外契约，出站给前端则是 camelCase 的 `labelName`。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PredictResult {
    /// 检测到的类别名
    #[serde(alias = "label_name")]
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
    /// 关键点坐标 `[[x, y, conf], ...]`（像素坐标 + 该点置信度 0~1），仅 Pose 模型产生。
    #[serde(default)]
    pub keypoints: Vec<[f32; 3]>,
}

/// 分割的点提示。`positive` 为假是「不要这块」的负点。
#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct PointPrompt {
    pub x: f32,
    pub y: f32,
    pub positive: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// predict.json 按接口分组，顶层只留「用哪个接口」和分组本身
    #[test]
    fn predict_config_serialises_in_backend_groups() {
        let json = serde_json::to_value(PredictConfig::default()).unwrap();
        // serde_json 的 Map 是有序表，比集合不比顺序
        let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        let mut expected = [
            "version",
            "backend",
            "common",
            "yoloOnnx",
            "ultralyticsApi",
            "pythonScript",
            "segment",
        ];
        expected.sort_unstable();
        assert_eq!(keys, expected);
        // 扁平字段与 vision 字段都不许回到顶层，两种拼写都查
        for gone in [
            "model_path",
            "modelPath",
            "conf_threshold",
            "confThreshold",
            "api_key",
            "apiKey",
            "api_endpoint",
            "vision_model",
            "vision_targets",
        ] {
            assert!(json.get(gone).is_none(), "{gone} 不该出现在顶层");
        }
    }

    /// v1 的单条提示收成 prompts 的一行，值一个都不能丢
    #[test]
    fn migrate_v1_single_prompt_into_rows() {
        let raw = serde_json::json!({
            "version": 1,
            "backend": "segment",
            "segment": { "packId": "p1", "textPrompt": "person", "label": "人" }
        });
        let cfg: PredictConfig = crate::versioned::adopt(raw).expect("v1 必须能升上来");
        assert_eq!(cfg.version, CURRENT_PREDICT_CONFIG_VERSION);
        assert_eq!(cfg.segment.pack_id, "p1");
        assert_eq!(cfg.segment.prompts.len(), 1);
        assert_eq!(cfg.segment.prompts[0].text, "person");
        assert_eq!(cfg.segment.prompts[0].label, "人");
    }

    /// 空提示不生成空行，界面上那条空行是打开弹窗时补的
    #[test]
    fn migrate_v1_blank_prompt_stays_empty() {
        let raw = serde_json::json!({
            "version": 1,
            "segment": { "packId": "p1", "textPrompt": "   ", "label": "人" }
        });
        let cfg: PredictConfig = crate::versioned::adopt(raw).expect("v1 必须能升上来");
        assert!(cfg.segment.prompts.is_empty());
    }

    /// 已经是 prompts 形态的不动它，迁移只补没见过的键
    #[test]
    fn migrate_v1_keeps_existing_rows() {
        let raw = serde_json::json!({
            "version": 1,
            "segment": {
                "packId": "p1",
                "textPrompt": "person",
                "label": "人",
                "prompts": [{ "text": "bus", "label": "车" }]
            }
        });
        let cfg: PredictConfig = crate::versioned::adopt(raw).expect("必须能升上来");
        assert_eq!(cfg.segment.prompts.len(), 1);
        assert_eq!(cfg.segment.prompts[0].text, "bus");
    }

    /// Python 脚本经 viz_sdk 回传的结果一直是 `label_name`，这个对外契约不能改。
    #[test]
    fn sdk_result_keeps_accepting_label_name() {
        let r: PredictResult = serde_json::from_str(
            r#"{"label_name":"cat","confidence":0.9,"bbox":[1.0,2.0,3.0,4.0]}"#,
        )
        .unwrap();
        assert_eq!(r.label_name, "cat");
        // 出站给前端才是 camelCase
        let out = serde_json::to_string(&r).unwrap();
        assert!(out.contains("\"labelName\"") && !out.contains("label_name"), "{out}");
    }
}
