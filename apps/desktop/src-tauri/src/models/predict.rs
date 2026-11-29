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
///
/// 线上与落盘一律 camelCase，与 settings.json / cfg.json 同口径；每个多词字段带 `alias`，
/// 老的 predict.json 是 snake_case，靠 alias 读进来、下次保存写成 camelCase。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct PredictCommon {
    /// 置信度阈值（默认 0.25）
    #[serde(alias = "conf_threshold")]
    pub conf_threshold: f32,
    /// NMS IoU 阈值（默认 0.45）
    #[serde(alias = "iou_threshold")]
    pub iou_threshold: f32,
    /// 分割多边形简化精度（0.01~1.0，默认 0.5）。1.0=完整轮廓，0.01=最简略。仅 segment 任务生效。
    #[serde(alias = "seg_simplify")]
    pub seg_simplify: f32,
    /// class_id → class_name 映射，如 `{"0": "person", "1": "bicycle", ...}`
    #[serde(alias = "class_names")]
    pub class_names: std::collections::HashMap<String, String>,
    /// 模型类别名 → 项目标签名的映射（为空时使用当前激活标签）
    #[serde(alias = "label_mapping")]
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
#[serde(rename_all = "camelCase")]
pub struct YoloOnnxConfig {
    /// 模型文件路径（.onnx）
    #[serde(alias = "model_path")]
    pub model_path: String,
    /// 模型输入尺寸（默认 640）
    #[serde(alias = "input_size")]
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
    #[serde(alias = "api_key")]
    pub api_key: String,
    /// 模型标识 `owner/project/model`（平台模式下从项目/模型选择）
    #[serde(alias = "model_id")]
    pub model_id: String,
    /// 自部署专用端点 URL（dedicated 模式使用）
    #[serde(alias = "endpoint_url")]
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
    #[serde(alias = "python_executable")]
    pub python_executable: String,
    /// 脚本来源模式：`true` = 内联编辑，`false` = 文件路径
    pub inline: bool,
    /// 内联脚本代码（`inline = true` 时使用）
    pub code: String,
    /// 脚本文件路径（`inline = false` 时使用）
    #[serde(alias = "script_path")]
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
#[serde(rename_all = "camelCase")]
pub struct PredictConfig {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 推理接口类型
    pub provider: String,
    /// 三种接口共用的阈值与类别表
    pub common: PredictCommon,
    /// 本地 ONNX 参数
    #[serde(alias = "yolo_onnx")]
    pub yolo_onnx: YoloOnnxConfig,
    /// Ultralytics Cloud 参数
    #[serde(alias = "ultralytics_api")]
    pub ultralytics_api: UltralyticsApiConfig,
    /// 自定义 Python 脚本参数
    #[serde(alias = "python_script")]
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
    fn migrate_step(from: u32, raw: &mut serde_json::Value) {
        if from != 1 {
            return;
        }
        // v1 是扁平结构：字段按接口归位。vision-api 连同它的四个字段一起退场，
        // 那一档只能重选接口，没有可搬运的东西。
        let Some(obj) = raw.as_object_mut() else {
            return;
        };
        if obj.get("provider").and_then(|v| v.as_str()) == Some("vision-api") {
            obj.insert("provider".into(), serde_json::json!("yolo-onnx"));
        }
        for gone in ["api_endpoint", "api_key", "vision_model", "vision_targets"] {
            obj.remove(gone);
        }
        regroup(
            obj,
            "common",
            &[
                ("conf_threshold", "confThreshold"),
                ("iou_threshold", "iouThreshold"),
                ("seg_simplify", "segSimplify"),
                ("class_names", "classNames"),
                ("label_mapping", "labelMapping"),
            ],
        );
        regroup(
            obj,
            "yoloOnnx",
            &[("model_path", "modelPath"), ("input_size", "inputSize")],
        );
        regroup(
            obj,
            "ultralyticsApi",
            &[
                ("ultralytics_mode", "mode"),
                ("ultralytics_api_key", "apiKey"),
                ("ultralytics_model_id", "modelId"),
                ("ultralytics_endpoint_url", "endpointUrl"),
            ],
        );
        regroup(
            obj,
            "pythonScript",
            &[
                ("python_executable", "pythonExecutable"),
                ("python_inline", "inline"),
                ("python_code", "code"),
                ("python_script", "scriptPath"),
            ],
        );
    }
}

/// 把 v1 的扁平键挪进一个分组，键名按 `keys` 改写。
///
/// 先全部取走再放回去：`python_script` 既是 v1 的字段名又是 v2 的分组名，
/// 边取边放会把刚建好的分组又当成旧字段取走。
fn regroup(
    obj: &mut serde_json::Map<String, serde_json::Value>,
    block: &str,
    keys: &[(&str, &str)],
) {
    let mut out = serde_json::Map::new();
    for (old, new) in keys {
        if let Some(v) = obj.remove(*old) {
            out.insert((*new).to_string(), v);
        }
    }
    if !out.is_empty() {
        obj.insert(block.to_string(), serde_json::Value::Object(out));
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
            "yoloOnnx",
            "ultralyticsApi",
            "pythonScript",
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

    /// 改 camelCase 之前落盘的 predict.json 必须还能读回来。
    ///
    /// 这里存的是模型路径、API Key、类别映射：读丢了不是显示问题，是下次推理直接换参数。
    #[test]
    fn legacy_snake_case_predict_reads_intact() {
        let json = r#"{
            "version": 2,
            "provider": "ultralytics-api",
            "common": {
                "conf_threshold": 0.4, "iou_threshold": 0.6, "seg_simplify": 0.3,
                "class_names": {"0": "person"}, "label_mapping": {"person": "p1"}
            },
            "yolo_onnx": {"model_path": "D:/m.onnx", "input_size": 1280},
            "ultralytics_api": {"mode": "platform", "api_key": "ul-x", "model_id": "a/b/c",
                                "endpoint_url": "https://e"},
            "python_script": {"python_executable": "D:/py.exe", "inline": true,
                              "code": "print(1)", "script_path": "d.py"}
        }"#;
        let cfg: PredictConfig = serde_json::from_str(json).unwrap();

        assert_eq!(cfg.provider, "ultralytics-api");
        assert_eq!(cfg.common.conf_threshold, 0.4);
        assert_eq!(cfg.common.iou_threshold, 0.6);
        assert_eq!(cfg.common.seg_simplify, 0.3);
        assert_eq!(cfg.common.class_names.get("0").map(String::as_str), Some("person"));
        assert_eq!(cfg.common.label_mapping.get("person").map(String::as_str), Some("p1"));
        assert_eq!(cfg.yolo_onnx.model_path, "D:/m.onnx");
        assert_eq!(cfg.yolo_onnx.input_size, 1280);
        assert_eq!(cfg.ultralytics_api.api_key, "ul-x");
        assert_eq!(cfg.ultralytics_api.model_id, "a/b/c");
        assert_eq!(cfg.ultralytics_api.endpoint_url, "https://e");
        assert_eq!(cfg.python_script.python_executable, "D:/py.exe");
        assert_eq!(cfg.python_script.script_path, "d.py");

        let out = serde_json::to_string(&cfg).unwrap();
        assert!(out.contains("\"confThreshold\"") && out.contains("\"yoloOnnx\""));
        assert!(!out.contains("conf_threshold") && !out.contains("yolo_onnx"), "{out}");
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

#[cfg(test)]
mod migrate_tests {
    use super::*;

    /// v1 的扁平字段要按接口归位，一个都不能丢
    #[test]
    fn v1_flat_fields_move_into_provider_groups() {
        let v1 = serde_json::json!({
            "version": 1,
            "provider": "python-script",
            "model_path": r"D:\models\m.onnx",
            "input_size": 320,
            "conf_threshold": 0.4,
            "iou_threshold": 0.6,
            "seg_simplify": 0.25,
            "label_mapping": {"car": "vehicle"},
            "class_names": {"0": "car"},
            "ultralytics_mode": "dedicated",
            "ultralytics_api_key": "ul-1",
            "ultralytics_model_id": "m1",
            "ultralytics_endpoint_url": "https://u",
            "python_executable": "python3",
            "python_inline": true,
            "python_script": "detect.py",
            "python_code": "print(1)"
        });
        let cfg: PredictConfig = crate::versioned::adopt(v1).unwrap();

        assert_eq!(cfg.version, CURRENT_PREDICT_CONFIG_VERSION);
        assert_eq!(cfg.provider, "python-script");
        assert_eq!(cfg.common.conf_threshold, 0.4);
        assert_eq!(cfg.common.iou_threshold, 0.6);
        assert_eq!(cfg.common.seg_simplify, 0.25);
        assert_eq!(cfg.common.label_mapping["car"], "vehicle");
        assert_eq!(cfg.common.class_names["0"], "car");
        assert_eq!(cfg.yolo_onnx.model_path, r"D:\models\m.onnx");
        assert_eq!(cfg.yolo_onnx.input_size, 320);
        assert_eq!(cfg.ultralytics_api.mode, "dedicated");
        assert_eq!(cfg.ultralytics_api.api_key, "ul-1");
        assert_eq!(cfg.ultralytics_api.model_id, "m1");
        assert_eq!(cfg.ultralytics_api.endpoint_url, "https://u");
        assert_eq!(cfg.python_script.python_executable, "python3");
        assert!(cfg.python_script.inline);
        assert_eq!(cfg.python_script.script_path, "detect.py");
        assert_eq!(cfg.python_script.code, "print(1)");
    }

    /// v1 的 python_script 是字段名，v2 是分组名：改名后不能串味
    #[test]
    fn v1_script_path_does_not_come_back_as_the_group() {
        let v1 = serde_json::json!({
            "version": 1,
            "provider": "python-script",
            "python_script": "detect.py"
        });
        let cfg: PredictConfig = crate::versioned::adopt(v1).unwrap();
        assert_eq!(cfg.python_script.script_path, "detect.py");
        assert_eq!(cfg.python_script.code, "");
    }

    /// vision 接口退场：字段丢弃，落到那一档的配置退回 ONNX
    #[test]
    fn v1_vision_fields_are_dropped_and_the_provider_falls_back() {
        let v1 = serde_json::json!({
            "version": 1,
            "provider": "vision-api",
            "api_endpoint": "https://v",
            "api_key": "sk-1",
            "vision_model": "qwen-vl",
            "vision_targets": "car",
            "model_path": r"D:\models\m.onnx"
        });
        let cfg: PredictConfig = crate::versioned::adopt(v1).unwrap();
        assert_eq!(cfg.provider, "yolo-onnx");
        assert_eq!(cfg.yolo_onnx.model_path, r"D:\models\m.onnx");
    }
}
