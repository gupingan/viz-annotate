//! 本地结构与云端结构互转。
//!
//! 云端只放换台机器仍然成立的字段。本机路径由 `into_local` 从本地那份取回，
//! 本地没有就留空，不填猜测值。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::models::{
    AgentConfig, AgentModel, AgentPermissions, AppSettings, LabelDef, Locale, PredictCommon,
    PredictConfig, ProjectConfig, PythonScriptConfig, SegmentConfig, SegmentPrompt, ShortcutConfig,
    SyncProvider,
    SyncProviders, Task, Theme, UltralyticsApiConfig, WorkspaceSettings, YoloOnnxConfig,
};

/// `ProjectConfig` 中不上云的字段名。
///
/// 白名单是 [`ProjectConfigRemote`] 自己的字段，这份只给差集单测用：
/// 增删字段时两边一起改，测试会比对字段集合。
#[cfg(test)]
pub const LOCAL_ONLY_CFG_FIELDS: &[&str] = &[
    "imageDir",
    "lastActiveLabelId",
    "lastActiveImageIndex",
    "lastActiveImage",
    "lastActiveDrawTool",
    "lastUsedAt",
    "cloudSync",
    "syncPredict",
];

/// `PredictConfig` 中不上云的字段名（都是路径，不是密钥）。
/// 约束同 `LOCAL_ONLY_CFG_FIELDS`。
#[cfg(test)]
pub const LOCAL_ONLY_PREDICT_FIELDS: &[&str] = &[
    "yoloOnnx.modelPath",
    "pythonScript.pythonExecutable",
    "pythonScript.scriptPath",
];

/// `AgentConfig` 中不上云的字段名。
///
/// 两个同步开关是这台机器自己的意愿，跟着配置上云就会被别的机器改掉。
/// 约束同 [`LOCAL_ONLY_CFG_FIELDS`]。
#[cfg(test)]
pub const LOCAL_ONLY_AGENT_FIELDS: &[&str] = &["syncAgent", "autoPushAgent"];

/// `AppSettings` 中不上云的字段名。
///
/// 走白名单：字段默认不上云，要同步得显式进 [`AppSettingsRemote`]。
/// 约束同 `LOCAL_ONLY_CFG_FIELDS`。
#[cfg(test)]
pub const LOCAL_ONLY_SETTINGS_FIELDS: &[&str] = &[
    "dataDir",
    "syncProvider",
    "providers",
    "syncSettings",
    "autoPushSettings",
    "autoPushProject",
];

/// `ProjectConfig` 的云端形态：去掉机器相关字段。
///
/// `id` 与 `name` 都要上云：云端目录名是 ID，而换台机器还得认得出它叫什么。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfigRemote {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub task: Task,
    pub labels: Vec<LabelDef>,
    pub created_at: String,
}

impl From<&ProjectConfig> for ProjectConfigRemote {
    fn from(c: &ProjectConfig) -> Self {
        Self {
            version: c.version,
            id: c.id.clone(),
            name: c.name.clone(),
            task: c.task.clone(),
            labels: c.labels.clone(),
            created_at: c.created_at.clone(),
        }
    }
}

impl ProjectConfigRemote {
    /// 合回本地形态。
    ///
    /// 机器字段取自 `local`；`local` 为 `None` 时留空。
    /// `id` 与 `name` 一律以云端那份为准：它们是项目自身的身份与标签。
    pub fn into_local(self, local: Option<&ProjectConfig>) -> ProjectConfig {
        let (image_dir, label_id, idx, image, tool, last_used_at, cloud_sync, sync_predict) =
            match local {
                Some(l) => (
                    l.image_dir.clone(),
                    l.last_active_label_id.clone(),
                    l.last_active_image_index,
                    l.last_active_image.clone(),
                    l.last_active_draw_tool.clone(),
                    l.last_used_at.clone(),
                    l.cloud_sync,
                    l.sync_predict,
                ),
                // 新建项目的默认值是 false，但这里不同：这是「从云端导入」，
                // 这个项目本来就在云上，关掉它就再也拉不进来了
                None => (String::new(), None, None, None, None, None, true, true),
            };
        ProjectConfig {
            version: self.version,
            id: self.id,
            name: self.name,
            task: self.task,
            labels: self.labels,
            image_dir,
            created_at: self.created_at,
            last_used_at,
            last_active_label_id: label_id,
            last_active_image_index: idx,
            last_active_image: image,
            last_active_draw_tool: tool,
            cloud_sync,
            sync_predict,
        }
    }
}

/// `PredictConfig` 的云端形态。
///
/// 形状与本地一致，只是不含机器字段：路径不走，密钥上云、可撤销。
/// 每个分组都是独立类型，本地加字段不会自动跟着上云。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct PredictCommonRemote {
    pub conf_threshold: f32,
    pub iou_threshold: f32,
    pub seg_simplify: f32,
    pub label_mapping: HashMap<String, String>,
    pub class_names: HashMap<String, String>,
    #[serde(default = "default_result_filter")]
    pub result_filter: String,
}

/// 老云端配置没有这个字段，`#[derive(Default)]` 给的是空串
fn default_result_filter() -> String {
    "all".to_string()
}

/// 只有输入尺寸上云，模型路径是本机的。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct YoloOnnxRemote {
    pub input_size: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct UltralyticsApiRemote {
    pub mode: String,
    pub api_key: String,
    pub model_id: String,
    pub endpoint_url: String,
}

/// 只有脚本内容上云，解释器与脚本路径是本机的。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct PythonScriptRemote {
    pub inline: bool,
    pub code: String,
}

/// 一条概念提示的云端形态。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SegmentPromptRemote {
    pub text: String,
    pub label: String,
}

/// 引用与提示都上云。包本身是本机登记的，换台机器查不到就在那边重登记一次。
///
/// `text_prompt` / `label` 是只认单条提示的老字段。收下时并进 `prompts`，
/// 写出去时同步填一份，两端版本不一致时谁都不丢提示。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SegmentRemote {
    pub pack_id: String,
    pub prompts: Vec<SegmentPromptRemote>,
    pub text_prompt: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct PredictConfigRemote {
    pub version: u32,
    pub backend: String,
    pub common: PredictCommonRemote,
    pub yolo_onnx: YoloOnnxRemote,
    pub ultralytics_api: UltralyticsApiRemote,
    pub python_script: PythonScriptRemote,
    pub segment: SegmentRemote,
}

impl From<&PredictConfig> for PredictConfigRemote {
    fn from(c: &PredictConfig) -> Self {
        let first = c
            .segment
            .prompts
            .iter()
            .find(|p| !p.text.trim().is_empty())
            .map(|p| SegmentPromptRemote {
                text: p.text.clone(),
                label: p.label.clone(),
            })
            .unwrap_or_default();
        Self {
            version: c.version,
            backend: c.backend.clone(),
            common: PredictCommonRemote {
                conf_threshold: c.common.conf_threshold,
                iou_threshold: c.common.iou_threshold,
                seg_simplify: c.common.seg_simplify,
                label_mapping: c.common.label_mapping.clone(),
                class_names: c.common.class_names.clone(),
                result_filter: c.common.result_filter.clone(),
            },
            yolo_onnx: YoloOnnxRemote {
                input_size: c.yolo_onnx.input_size,
            },
            ultralytics_api: UltralyticsApiRemote {
                mode: c.ultralytics_api.mode.clone(),
                api_key: c.ultralytics_api.api_key.clone(),
                model_id: c.ultralytics_api.model_id.clone(),
                endpoint_url: c.ultralytics_api.endpoint_url.clone(),
            },
            python_script: PythonScriptRemote {
                inline: c.python_script.inline,
                code: c.python_script.code.clone(),
            },
            segment: SegmentRemote {
                pack_id: c.segment.pack_id.clone(),
                prompts: c
                    .segment
                    .prompts
                    .iter()
                    .map(|p| SegmentPromptRemote {
                        text: p.text.clone(),
                        label: p.label.clone(),
                    })
                    .collect(),
                // 老字段同步写第一条有效提示，老客户端那边不至于整个空掉
                text_prompt: first.text,
                label: first.label,
            },
        }
    }
}

impl PredictConfigRemote {
    /// 合回本地形态，机器字段的取法同 [`ProjectConfigRemote::into_local`]。
    pub fn into_local(self, local: Option<&PredictConfig>) -> PredictConfig {
        let (model_path, python_executable, script_path) = match local {
            Some(l) => (
                l.yolo_onnx.model_path.clone(),
                l.python_script.python_executable.clone(),
                l.python_script.script_path.clone(),
            ),
            None => (String::new(), String::new(), String::new()),
        };
        PredictConfig {
            version: self.version,
            backend: self.backend,
            common: PredictCommon {
                conf_threshold: self.common.conf_threshold,
                iou_threshold: self.common.iou_threshold,
                seg_simplify: self.common.seg_simplify,
                class_names: self.common.class_names,
                label_mapping: self.common.label_mapping,
                result_filter: self.common.result_filter,
            },
            yolo_onnx: YoloOnnxConfig {
                model_path,
                input_size: self.yolo_onnx.input_size,
            },
            ultralytics_api: UltralyticsApiConfig {
                mode: self.ultralytics_api.mode,
                api_key: self.ultralytics_api.api_key,
                model_id: self.ultralytics_api.model_id,
                endpoint_url: self.ultralytics_api.endpoint_url,
            },
            python_script: PythonScriptConfig {
                python_executable,
                inline: self.python_script.inline,
                code: self.python_script.code,
                script_path,
            },
            segment: {
                let SegmentRemote {
                    pack_id,
                    prompts,
                    text_prompt,
                    label,
                } = self.segment;
                let mut rows: Vec<SegmentPrompt> = prompts
                    .into_iter()
                    .map(|p| SegmentPrompt {
                        text: p.text,
                        label: p.label,
                    })
                    .collect();
                // 老客户端只发得出单条提示，prompts 为空时拿它兜底
                if rows.is_empty() && !text_prompt.trim().is_empty() {
                    rows.push(SegmentPrompt {
                        text: text_prompt,
                        label,
                    });
                }
                SegmentConfig {
                    pack_id,
                    prompts: rows,
                }
            },
        }
    }
}

/// `AppSettings` 的云端形态：只有偏好类设置。
///
/// `dataDir`、同步方式与凭据不走。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsRemote {
    #[serde(default)]
    pub version: u32,
    pub theme: Theme,
    pub color: String,
    pub locale: Locale,
    pub show_recent_projects: bool,
    // 老客户端推的云端副本没有这个字段，容器级 serde(default) 会给 String 空串，这里单独补
    #[serde(default = "default_home_card_layout")]
    pub home_card_layout: String,
    pub workspace: WorkspaceSettings,
    pub shortcuts: ShortcutConfig,
}

fn default_home_card_layout() -> String {
    AppSettings::default().home_card_layout
}

impl From<&AppSettings> for AppSettingsRemote {
    fn from(s: &AppSettings) -> Self {
        Self {
            version: s.version,
            theme: s.theme.clone(),
            color: s.color.clone(),
            locale: s.locale.clone(),
            show_recent_projects: s.show_recent_projects,
            home_card_layout: s.home_card_layout.clone(),
            workspace: s.workspace.clone(),
            shortcuts: s.shortcuts.clone(),
        }
    }
}

/// `AgentModel` 的云端形态。
///
/// 模型表整条上云，含密钥。密钥跟着配置走，可撤销。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelRemote {
    pub id: String,
    pub name: String,
    pub dialect: String,
    pub model: String,
    pub base_url: String,
    pub api_key: String,
    pub supports_images: bool,
    pub thinking: bool,
    pub max_tokens: u32,
    pub send_max_tokens: bool,
    pub effort: String,
}

impl From<&AgentModel> for AgentModelRemote {
    fn from(m: &AgentModel) -> Self {
        Self {
            id: m.id.clone(),
            name: m.name.clone(),
            dialect: m.dialect.clone(),
            model: m.model.clone(),
            base_url: m.base_url.clone(),
            api_key: m.api_key.clone(),
            supports_images: m.supports_images,
            thinking: m.thinking,
            max_tokens: m.max_tokens,
            send_max_tokens: m.send_max_tokens,
            effort: m.effort.clone(),
        }
    }
}

/// 缺字段时按本地默认值补，不能读出 0。云端那份可能出自少一个字段的老客户端。
impl Default for AgentModelRemote {
    fn default() -> Self {
        Self::from(&AgentModel::default())
    }
}

/// `AgentPermissions` 的云端形态：权限策略是偏好，换台机器照样成立。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentPermissionsRemote {
    pub edit_annotations: bool,
    pub edit_labels: bool,
    pub revert_changes: bool,
    pub delete_images: bool,
    pub push_sync: bool,
}

impl From<&AgentPermissions> for AgentPermissionsRemote {
    fn from(p: &AgentPermissions) -> Self {
        Self {
            edit_annotations: p.edit_annotations,
            edit_labels: p.edit_labels,
            revert_changes: p.revert_changes,
            delete_images: p.delete_images,
            push_sync: p.push_sync,
        }
    }
}

/// `AgentConfig` 的云端形态：模型表、权限与回滚深度。两个同步开关不上云。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfigRemote {
    #[serde(default)]
    pub version: u32,
    pub models: Vec<AgentModelRemote>,
    pub active_model: String,
    pub permissions: AgentPermissionsRemote,
    pub revert_steps: u32,
}

impl From<&AgentConfig> for AgentConfigRemote {
    fn from(c: &AgentConfig) -> Self {
        Self {
            version: c.version,
            models: c.models.iter().map(AgentModelRemote::from).collect(),
            active_model: c.active_model.clone(),
            permissions: AgentPermissionsRemote::from(&c.permissions),
            revert_steps: c.revert_steps,
        }
    }
}

impl AgentConfigRemote {
    /// 合回本地形态。两个同步开关跟本机走：它们说的是「这台机器要不要同步」。
    pub fn into_local(self, local: Option<&AgentConfig>) -> AgentConfig {
        let (sync_agent, auto_push_agent) = local
            .map(|l| (l.sync_agent, l.auto_push_agent))
            .unwrap_or_else(|| {
                let d = AgentConfig::default();
                (d.sync_agent, d.auto_push_agent)
            });
        AgentConfig {
            version: self.version,
            models: self.models.into_iter().map(Into::into).collect(),
            active_model: self.active_model,
            permissions: AgentPermissions {
                edit_annotations: self.permissions.edit_annotations,
                edit_labels: self.permissions.edit_labels,
                revert_changes: self.permissions.revert_changes,
                delete_images: self.permissions.delete_images,
                push_sync: self.permissions.push_sync,
            },
            revert_steps: self.revert_steps,
            sync_agent,
            auto_push_agent,
        }
    }
}

impl From<AgentModelRemote> for AgentModel {
    fn from(m: AgentModelRemote) -> Self {
        Self {
            id: m.id,
            name: m.name,
            dialect: m.dialect,
            model: m.model,
            base_url: m.base_url,
            api_key: m.api_key,
            supports_images: m.supports_images,
            thinking: m.thinking,
            max_tokens: m.max_tokens,
            send_max_tokens: m.send_max_tokens,
            effort: m.effort,
        }
    }
}

impl AppSettingsRemote {
    /// 合回本地形态，机器字段的取法同 [`ProjectConfigRemote::into_local`]。
    pub fn into_local(self, local: Option<&AppSettings>) -> AppSettings {
        let (data_dir, provider, providers, sync_settings) = match local {
            Some(l) => (
                l.data_dir.clone(),
                l.sync_provider,
                l.providers.clone(),
                l.sync_settings,
            ),
            // 本机没有那份：路径与凭据给默认值，参与开关要打开。拉下来了就说明
            // 这台机器要同步，关着它下次就再也拉不进来
            None => (
                AppSettings::default().data_dir,
                SyncProvider::default(),
                SyncProviders::default(),
                true,
            ),
        };
        // 自动推送两项跟本机走：带宽与电池是这台机器的事，不是偏好
        let (auto_push_settings, auto_push_project) = local
            .map(|l| (l.auto_push_settings, l.auto_push_project))
            .unwrap_or_else(|| {
                let d = AppSettings::default();
                (d.auto_push_settings, d.auto_push_project)
            });
        AppSettings {
            version: self.version,
            data_dir,
            theme: self.theme,
            color: self.color,
            locale: self.locale,
            show_recent_projects: self.show_recent_projects,
            home_card_layout: self.home_card_layout,
            workspace: self.workspace,
            shortcuts: self.shortcuts,
            sync_provider: provider,
            providers,
            sync_settings,
            auto_push_settings,
            auto_push_project,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;
    use crate::models::PredictConfig;

    fn sample_local_cfg() -> ProjectConfig {
        let label = LabelDef {
            id: "cc-cc-test".to_string(),
            name: "test".to_string(),
            color: "#ffff00".to_string(),
            keypoint_defs: Some(vec![]),
            skeleton: Some(vec![]),
        };
        ProjectConfig {
            version: 1,
            id: "8f3c1a24".into(),
            name: "demo".into(),
            task: Task::Detect,
            labels: vec![label],
            image_dir: r"D:\pics".into(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: Some("2026-01-02T00:00:00".into()),
            last_active_label_id: Some("l1".into()),
            last_active_image_index: Some(3),
            last_active_image: Some("a.jpg".into()),
            last_active_draw_tool: Some("rect".into()),
            cloud_sync: true,
            sync_predict: false,
        }
    }

    fn keys(v: &serde_json::Value) -> BTreeSet<String> {
        v.as_object().unwrap().keys().cloned().collect()
    }

    /// 取到叶子的点路径。每层键都记，空对象也记，否则漏一个分组看不出来。
    fn keys_deep(v: &serde_json::Value, prefix: &str, out: &mut BTreeSet<String>) {
        let Some(map) = v.as_object() else {
            return;
        };
        for (k, child) in map {
            let path = if prefix.is_empty() {
                k.clone()
            } else {
                format!("{prefix}.{k}")
            };
            out.insert(path.clone());
            keys_deep(child, &path, out);
        }
    }

    #[test]
    fn cfg_remote_covers_exactly_the_shared_fields() {
        let local = sample_local_cfg();
        let lk = keys(&serde_json::to_value(&local).unwrap());
        let rk = keys(&serde_json::to_value(&ProjectConfigRemote::from(&local)).unwrap());

        let mut missing: Vec<_> = lk.difference(&rk).cloned().collect();
        missing.sort();
        let mut expected: Vec<_> = LOCAL_ONLY_CFG_FIELDS.to_vec();
        expected.sort_unstable();
        assert_eq!(
            missing, expected,
            "ProjectConfig 字段变了，同步范围要跟着定"
        );
    }

    #[test]
    fn predict_remote_covers_exactly_the_shared_fields() {
        let p = PredictConfig::default();
        let pv = serde_json::to_value(&p).unwrap();
        let rv = serde_json::to_value(&PredictConfigRemote::from(&p)).unwrap();
        let mut lk = BTreeSet::new();
        keys_deep(&pv, "", &mut lk);
        let mut rk = BTreeSet::new();
        keys_deep(&rv, "", &mut rk);

        let mut missing: Vec<_> = lk.difference(&rk).cloned().collect();
        missing.sort();
        let mut expected: Vec<_> = LOCAL_ONLY_PREDICT_FIELDS.to_vec();
        expected.sort_unstable();
        assert_eq!(
            missing, expected,
            "PredictConfig 字段变了，同步范围要跟着定"
        );
    }

    #[test]
    fn agent_remote_covers_exactly_the_shared_fields() {
        let mut a = AgentConfig::default();
        // 空模型表走不到嵌套字段，带上一条才看得出 AgentModel 变没变
        a.models.push(AgentModel::default());
        let av = serde_json::to_value(&a).unwrap();
        let rv = serde_json::to_value(&AgentConfigRemote::from(&a)).unwrap();
        let mut lk = BTreeSet::new();
        keys_deep(&av, "", &mut lk);
        let mut rk = BTreeSet::new();
        keys_deep(&rv, "", &mut rk);

        let mut missing: Vec<_> = lk.difference(&rk).cloned().collect();
        missing.sort();
        let mut expected: Vec<_> = LOCAL_ONLY_AGENT_FIELDS.to_vec();
        expected.sort_unstable();
        assert_eq!(
            missing, expected,
            "AgentConfig 字段变了，同步范围要跟着定"
        );
    }

    #[test]
    fn predict_remote_keeps_keys_but_drops_paths() {
        let mut p = PredictConfig::default();
        p.ultralytics_api.api_key = "ul-secret".into();
        p.yolo_onnx.model_path = r"D:\models\x.onnx".into();
        p.python_script.python_executable = r"D:\py\python.exe".into();
        p.python_script.script_path = "detect.py".into();
        let r = serde_json::to_value(&PredictConfigRemote::from(&p)).unwrap();
        assert_eq!(r["ultralyticsApi"]["apiKey"], "ul-secret");
        assert!(r["yoloOnnx"].get("modelPath").is_none());
        assert!(r["pythonScript"].get("pythonExecutable").is_none());
        assert!(r["pythonScript"].get("scriptPath").is_none());
    }

    #[test]
    fn cfg_round_trip_keeps_local_fields() {
        let local = sample_local_cfg();
        let back = ProjectConfigRemote::from(&local).into_local(Some(&local));
        assert_eq!(back.image_dir, local.image_dir);
        assert_eq!(back.last_active_image, local.last_active_image);
        assert_eq!(back.labels, local.labels);
        assert_eq!(back.id, local.id, "id 是身份，要跟着上云再回来");
        assert_eq!(back.name, local.name, "名字换台机器还要认得出来");
    }

    /// cloud_sync 只在本机生效，往返不能被云端改动
    #[test]
    fn cloud_sync_is_local_and_survives_round_trip() {
        let mut local = sample_local_cfg();
        local.cloud_sync = false;

        let remote = serde_json::to_value(&ProjectConfigRemote::from(&local)).unwrap();
        assert!(remote.get("cloudSync").is_none());

        let mut off = ProjectConfigRemote::from(&local).into_local(Some(&local));
        assert!(!off.cloud_sync);

        // 本地没有那份是导入场景，这里必须默认开，否则项目无法再次拉取
        off = ProjectConfigRemote::from(&local).into_local(None);
        assert!(off.cloud_sync);
    }

    #[test]
    fn predict_round_trip_keeps_local_fields() {
        let mut p = PredictConfig::default();
        p.yolo_onnx.model_path = r"D:\models\x.onnx".into();
        p.ultralytics_api.api_key = "ul-secret".into();
        p.python_script.code = "print(1)".into();
        let back = PredictConfigRemote::from(&p).into_local(Some(&p));
        assert_eq!(back.yolo_onnx.model_path, p.yolo_onnx.model_path);
        assert_eq!(back.ultralytics_api.api_key, p.ultralytics_api.api_key);
        assert_eq!(back.python_script.code, p.python_script.code);
    }

    /// 本地没有那份时机器字段留空
    #[test]
    fn into_local_without_local_leaves_machine_fields_empty() {
        let local = sample_local_cfg();
        let back = ProjectConfigRemote::from(&local).into_local(None);
        assert_eq!(back.image_dir, "");
        assert_eq!(back.last_active_label_id, None);
        assert_eq!(back.last_active_image_index, None);
        assert_eq!(back.last_active_image, None);
        assert_eq!(back.last_active_draw_tool, None);
        // 共享字段照常落地
        assert_eq!(back.labels, local.labels);

        let p = PredictConfigRemote::from(&PredictConfig::default()).into_local(None);
        assert_eq!(p.yolo_onnx.model_path, "");
        assert_eq!(p.python_script.python_executable, "");
        assert_eq!(p.python_script.script_path, "");
    }

    /// 本地形态的 cfg 原样放上云也能读：多余字段忽略，机器字段仍以本地为准
    #[test]
    fn local_shaped_json_is_readable_as_remote() {
        let local = sample_local_cfg();
        let mut raw = serde_json::to_value(&local).unwrap();
        // 远端路径不得覆盖本机的
        raw["imageDir"] = serde_json::json!(r"D:\other-machine\pics");

        // 本地形态多出来的 name 等字段被忽略
        let remote: ProjectConfigRemote = serde_json::from_value(raw).unwrap();

        let back = remote.into_local(Some(&local));
        assert_eq!(back.image_dir, local.image_dir);
    }

    fn sample_settings() -> AppSettings {
        let mut s = AppSettings::default();
        s.data_dir = r"D:\data".into();
        s.color = "blue".into();
        s.show_recent_projects = false;
        s.providers.webdav.password = "secret".into();
        s.providers.nutstore.password = "nutstore-secret".into();
        s.sync_settings = true;
        s
    }

    /// 字段变了要跟着定，白名单就靠这道差集把关
    #[test]
    fn settings_remote_covers_exactly_the_shared_fields() {
        let local = sample_settings();
        let lk = keys(&serde_json::to_value(&local).unwrap());
        let rk = keys(&serde_json::to_value(&AppSettingsRemote::from(&local)).unwrap());

        let mut missing: Vec<_> = lk.difference(&rk).cloned().collect();
        missing.sort();
        let mut expected = LOCAL_ONLY_SETTINGS_FIELDS.to_vec();
        expected.sort_unstable();
        assert_eq!(missing, expected, "AppSettings 字段变了，同步范围要跟着定");
    }

    #[test]
    fn settings_machine_fields_never_reach_the_cloud() {
        let r = serde_json::to_value(&AppSettingsRemote::from(&sample_settings())).unwrap();
        for field in LOCAL_ONLY_SETTINGS_FIELDS {
            assert!(r.get(field).is_none(), "{field} 不该上云");
        }
    }

    /// 机器字段往返后还是本机那份，偏好跟着上云再回来
    #[test]
    fn settings_round_trip_keeps_machine_fields() {
        let local = sample_settings();
        let back = AppSettingsRemote::from(&local).into_local(Some(&local));
        assert_eq!(back.data_dir, local.data_dir);
        assert_eq!(
            back.providers.webdav.password,
            local.providers.webdav.password
        );
        assert_eq!(
            back.providers.nutstore.password,
            local.providers.nutstore.password
        );
        assert!(back.sync_settings);
        assert_eq!(back.color, local.color);
        assert_eq!(back.show_recent_projects, local.show_recent_projects);
        assert_eq!(
            back.workspace.drawing.line_width,
            local.workspace.drawing.line_width
        );
    }

    /// 本机没有那份是导入场景，参与开关要打开，否则再也拉不进来
    #[test]
    fn into_local_without_local_opens_the_settings_switch() {
        let back = AppSettingsRemote::from(&sample_settings()).into_local(None);
        assert!(back.sync_settings);
        assert_eq!(back.data_dir, AppSettings::default().data_dir);
        assert_eq!(back.providers.webdav.password, "");
        assert_eq!(back.providers.nutstore.password, "");
    }

    /// 本地形态的 settings 原样放上云也能读：多余字段忽略，机器字段仍以本地为准
    #[test]
    fn local_shaped_settings_is_readable_as_remote() {
        let local = sample_settings();
        let mut raw = serde_json::to_value(&local).unwrap();
        raw["dataDir"] = serde_json::json!(r"D:\other-machine");
        raw["providers"] = serde_json::json!({ "webdav": { "password": "leak" } });

        let remote: AppSettingsRemote = serde_json::from_value(raw).unwrap();
        let back = remote.into_local(Some(&local));
        assert_eq!(back.data_dir, local.data_dir);
        assert_eq!(
            back.providers.webdav.password,
            local.providers.webdav.password
        );
        assert_eq!(
            back.providers.nutstore.password,
            local.providers.nutstore.password
        );
    }
}
