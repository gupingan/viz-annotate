/// 应用设置相关数据模型。
///
/// 包含全局设置（`AppSettings`）、工作区配置、画布绘制参数、
/// 面板布局、快捷键绑定、主题和语言等类型。
/// 所有设置持久化到 `settings.json`。
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

use crate::versioned::{VersionedConfig, merge_missing_fields};

/// settings.json 的 schema 版本
pub const CURRENT_SETTINGS_VERSION: u32 = 4;

// ======================== 工作区 — 画布绘制 ========================

/// 十字辅助线样式配置。
/// 字段名与前端引擎 AuxiliaryConfig 对齐，可直接透传。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AuxiliarySettings {
    /// 是否启用
    pub enabled: bool,
    /// 准星颜色（CSS rgba 字符串）
    pub color: String,
    /// 准星线宽（像素）
    pub crosshair_width: f32,
    /// 准星线样式（`"solid"` | `"dashed"` | `"dotted"`）
    pub line_style: String,
    /// 交叉线与中心的间隔距离
    pub gap: f32,
}

impl Default for AuxiliarySettings {
    fn default() -> Self {
        Self {
            enabled: true,
            color: "rgba(250,204,21,0.9)".to_string(),
            crosshair_width: 1.0,
            line_style: "dashed".to_string(),
            gap: 16.0,
        }
    }
}

/// 鼠标指示线设置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct RulerIndicatorSettings {
    /// 是否显示指示线
    pub enabled: bool,
    /// 指示线颜色（空字符串 = 使用预设色）
    pub color: String,
}

impl Default for RulerIndicatorSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            color: String::new(),
        }
    }
}

/// 标尺显示设置。底色与文字色跟随主题，不对外配置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct RulerSettings {
    /// 是否显示标尺
    pub enabled: bool,
    /// 鼠标指示线
    pub indicator: RulerIndicatorSettings,
}

impl Default for RulerSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            indicator: RulerIndicatorSettings::default(),
        }
    }
}

/// 拖拽吸附设置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SnapSettings {
    /// 是否启用吸附
    pub enabled: bool,
    /// 网格吸附
    pub grid_snap: bool,
    /// 形状边缘吸附
    pub edge_snap: bool,
    /// 网格边长（世界坐标 = 图片像素）
    pub grid_size: f32,
}

impl Default for SnapSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            grid_snap: false,
            edge_snap: false,
            grid_size: 50.0,
        }
    }
}

/// 画布绘制相关设置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct DrawingSettings {
    /// 十字辅助线配置
    pub auxiliary: AuxiliarySettings,
    /// 标尺显示设置
    pub ruler: RulerSettings,
    /// 拖拽吸附设置
    pub snap: SnapSettings,
    /// 标注边框线宽（像素）
    pub line_width: f32,
    /// resize 锚点尺寸（像素）
    pub resize_handle_size: f32,
    /// 类名角标基准字号（屏幕像素），形状小到托不住时角标自动缩小
    pub label_font_size: f32,
}

impl Default for DrawingSettings {
    fn default() -> Self {
        Self {
            auxiliary: AuxiliarySettings::default(),
            ruler: RulerSettings::default(),
            snap: SnapSettings::default(),
            line_width: 2.0,
            resize_handle_size: 8.0,
            label_font_size: 12.0,
        }
    }
}

// ======================== 工作区 — 面板布局 ========================

/// 侧区宽度配置（像素）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct ZoneWidths {
    /// 左侧区宽度
    pub left: f32,
    /// 右侧区宽度
    pub right: f32,
}

impl Default for ZoneWidths {
    fn default() -> Self {
        Self {
            left: 250.0,
            right: 280.0,
        }
    }
}

/// 面板设置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct PanelSettings {
    /// 侧区宽度（像素）
    pub zone_widths: ZoneWidths,
    /// 各面板的 flex-grow 比例（拖拽调整高度后持久化）
    pub panel_ratios: std::collections::HashMap<String, f32>,
    /// 用户自定义布局
    pub custom_layout: CustomLayout,
    /// 用户主动选择的预设 ID
    pub selected_preset_id: String,
    /// Agent 面板宽度（像素）。它盖在右侧区上，宽度单独记
    pub agent_width: f32,
}

/// 用户自定义布局面板配置
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CustomLayout {
    pub left_layout: Vec<String>,
    pub right_layout: Vec<String>,
}

impl Default for CustomLayout {
    fn default() -> Self {
        Self {
            left_layout: vec![
                "images".to_string(),
                "labels".to_string(),
                "kp_config".to_string(),
            ],
            right_layout: vec![
                "detail".to_string(),
                "annotations".to_string(),
                "keypoints".to_string(),
            ],
        }
    }
}

impl Default for PanelSettings {
    fn default() -> Self {
        Self {
            zone_widths: ZoneWidths::default(),
            panel_ratios: std::collections::HashMap::new(),
            custom_layout: CustomLayout::default(),
            selected_preset_id: "default".to_string(),
            agent_width: 360.0,
        }
    }
}

/// 工作区设置（画布 + 面板）。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSettings {
    pub drawing: DrawingSettings,
    pub panel: PanelSettings,
}

// ======================== 快捷键 ========================

/// 快捷键绑定配置。
///
/// 每个字段为一个按键字符串，支持修饰键组合（如 `"ctrl+z"`、`"Delete"`）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutConfig {
    // 图片导航
    /// 上一张图片
    pub prev_image: String,
    /// 下一张图片
    pub next_image: String,
    // 标签切换
    /// 上一个标签
    pub prev_label: String,
    /// 下一个标签
    pub next_label: String,
    /// 搜索标签
    pub label_search: String,
    // 画布操作
    /// 适应画布
    pub fit_image: String,
    /// 居中图片
    pub center_image: String,
    /// 切换十字辅助线
    pub toggle_auxiliary: String,
    // 标注操作
    /// 切换锁定
    pub toggle_lock: String,
    /// 切换可见性
    pub toggle_visibility: String,
    /// 搜索图片
    pub toggle_search: String,
    /// 撤销
    pub undo: String,
    /// 重做
    pub redo: String,
    /// 删除
    pub delete: String,
    /// 全选
    pub select_all: String,
    /// 复制
    pub copy: String,
    /// 粘贴
    pub paste: String,
    /// 取消/退出
    pub escape: String,
    /// 信任标注
    pub trust_selected: String,
}

impl Default for ShortcutConfig {
    fn default() -> Self {
        Self {
            prev_image: "a".to_string(),
            next_image: "d".to_string(),
            prev_label: "q".to_string(),
            next_label: "e".to_string(),
            label_search: "`".to_string(),
            fit_image: "f".to_string(),
            center_image: "c".to_string(),
            toggle_lock: "l".to_string(),
            toggle_visibility: "v".to_string(),
            toggle_search: "ctrl+f".to_string(),
            toggle_auxiliary: "x".to_string(),
            undo: "ctrl+z".to_string(),
            redo: "ctrl+y".to_string(),
            delete: "Delete".to_string(),
            select_all: "ctrl+a".to_string(),
            copy: "ctrl+c".to_string(),
            paste: "ctrl+v".to_string(),
            escape: "Escape".to_string(),
            trust_selected: "t".to_string(),
        }
    }
}

// ======================== 主题与语言 ========================

/// 主题设置。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    /// 暗色主题
    Dark,
    /// 亮色主题
    Light,
    /// 跟随系统
    System,
}

impl Default for Theme {
    fn default() -> Self {
        Self::System
    }
}

/// 应用语言。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Locale {
    /// 英文
    En,
    /// 简体中文
    #[serde(rename = "zh-cn")]
    ZhCn,
}

impl Default for Locale {
    fn default() -> Self {
        Self::En
    }
}

// ======================== 云同步设置 ========================

/// 坚果云的 WebDAV 地址。这家只有这一个入口，预设写死
pub const NUTSTORE_ENDPOINT: &str = "https://dav.jianguoyun.com/dav/";

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncProvider {
    /// 不同步
    None,
    /// 自定义 WebDAV
    WebDav,
    /// 坚果云。走 WebDAV 传输，地址是预设的
    Nutstore,
}

impl Default for SyncProvider {
    fn default() -> Self {
        Self::None
    }
}

impl SyncProvider {
    /// settings.json 里那个小写写法。
    pub fn as_str(&self) -> &'static str {
        match self {
            SyncProvider::None => "none",
            SyncProvider::WebDav => "webdav",
            SyncProvider::Nutstore => "nutstore",
        }
    }
}

/// 一份 WebDAV 连接配置。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSettings {
    pub endpoint: String,
    pub username: String,
    pub password: String,
    /// 远端根路径，例：/viz-annotate/
    pub base_path: String,
    /// 一次同步同时发多少个请求
    pub concurrency: usize,
    /// 触发限流后，自动推送静默暂停多少分钟
    pub pause_minutes: u32,
}

impl Default for WebDavSettings {
    fn default() -> Self {
        Self {
            endpoint: String::new(),
            username: String::new(),
            password: String::new(),
            base_path: String::new(),
            concurrency: 4,
            pause_minutes: 10,
        }
    }
}

impl WebDavSettings {
    /// 连接身份：地址与根路径都算。
    ///
    /// 同步台账按它分家，换一台服务器就是另一本账。
    /// 斜杠写法与反斜杠先归一，否则同一台远端会被记成两本账。
    pub fn identity(&self) -> String {
        let endpoint = self.endpoint.trim().replace('\\', "/");
        let base_path = self.base_path.trim().replace('\\', "/");
        format!(
            "{}\u{1f}{}",
            endpoint.trim_end_matches('/'),
            base_path.trim_matches('/')
        )
    }
}

/// 各同步方式各自的连接配置，一家一份。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SyncProviders {
    /// 自定义 WebDAV
    pub webdav: WebDavSettings,
    /// 坚果云
    pub nutstore: WebDavSettings,
}

impl Default for SyncProviders {
    fn default() -> Self {
        Self {
            webdav: WebDavSettings::default(),
            // 坚果云对请求频率敏感，并发压低，被限流后多歇一会儿
            nutstore: WebDavSettings {
                endpoint: NUTSTORE_ENDPOINT.to_string(),
                concurrency: 2,
                pause_minutes: 15,
                ..WebDavSettings::default()
            },
        }
    }
}

// ======================== 全局设置 ========================

/// 应用全局设置（持久化到 `settings.json`）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// 设置文件格式版本号（用于迁移）
    #[serde(default)]
    pub version: u32,
    /// 数据存储根目录
    pub data_dir: String,
    /// 主题
    pub theme: Theme,
    /// 主题色（预设名：green, blue, purple, red, orange, teal）
    pub color: String,
    /// 语言
    pub locale: Locale,
    /// 是否显示最近项目
    pub show_recent_projects: bool,
    /// 工作区设置
    pub workspace: WorkspaceSettings,
    /// 快捷键
    pub shortcuts: ShortcutConfig,
    /// 云同步方式
    pub sync_provider: SyncProvider,
    /// 各同步方式各自的连接配置
    pub providers: SyncProviders,
    /// settings.json 同步，默认关闭
    pub sync_settings: bool,
    /// 设置变动后自动推送，默认开启
    #[serde(default = "default_on")]
    pub auto_push_settings: bool,
    /// 项目配置与标注变动后自动推送，默认开启
    #[serde(default = "default_on")]
    pub auto_push_project: bool,
}

/// 自动推送两项默认开：本机路径与凭据都不进云端，自动推也只是备份自己的活。
fn default_on() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        let data_dir = dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("viz-annotate")
            .to_string_lossy()
            .to_string();
        Self {
            version: 0,
            data_dir,
            theme: Theme::default(),
            color: "green".to_string(),
            locale: Locale::default(),
            show_recent_projects: true,
            workspace: WorkspaceSettings::default(),
            shortcuts: ShortcutConfig::default(),
            sync_provider: SyncProvider::default(),
            providers: SyncProviders::default(),
            sync_settings: false,
            auto_push_settings: true,
            auto_push_project: true,
        }
    }
}

impl AppSettings {
    /// 当前同步方式用的那份连接配置。
    ///
    /// 没启用云同步时给 webdav 那份：墓碑与脏标记的读写不等开关打开，
    /// 台账分家总得先有个名字。
    pub fn provider_config(&self) -> &WebDavSettings {
        match self.sync_provider {
            SyncProvider::None => &self.providers.webdav,
            SyncProvider::WebDav => &self.providers.webdav,
            SyncProvider::Nutstore => &self.providers.nutstore,
        }
    }
}

impl VersionedConfig for AppSettings {
    const CURRENT: u32 = CURRENT_SETTINGS_VERSION;
    const LABEL: &str = crate::persist::SETTINGS_FILE;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn fill_defaults(raw: &mut serde_json::Value) {
        let def =
            serde_json::to_value(AppSettings::default()).expect("AppSettings::default 必可序列化");
        merge_missing_fields(raw, &def);
    }
    fn migrate_step(from: u32, raw: &mut serde_json::Value) {
        if from == 1 {
            // 迁移说明 v1 -> ~
            // 1. 根据 webdav 中的 enabled 决定同步选项
            // 2，移除 webdav 中的 enabled 键
            let was_on = raw
                .get("webdav")
                .and_then(|w| w.get("enabled"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            if was_on {
                raw["syncProvider"] = serde_json::json!("webdav");
            }

            if let Some(w) = raw.get_mut("webdav").and_then(|w| w.as_object_mut()) {
                w.remove("enabled");
            }
        }
        if from == 2 {
            // v2 只有一份 webdav，WebDAV 与坚果云共用它。
            // 归位看 syncProvider；没开同步就按地址认，地址是哪家的就归哪家
            let old = raw.as_object_mut().and_then(|m| m.remove("webdav"));
            if let Some(old) = old {
                let endpoint = old.get("endpoint").and_then(|v| v.as_str());
                let slot = match raw.get("syncProvider").and_then(|v| v.as_str()) {
                    Some("webdav") => "webdav",
                    Some("nutstore") => "nutstore",
                    _ if endpoint == Some(NUTSTORE_ENDPOINT) => "nutstore",
                    _ => "webdav",
                };
                if let Some(providers) = raw.get_mut("providers").and_then(|p| p.as_object_mut()) {
                    providers.insert(slot.to_string(), old);
                }
            }
        }
        if from == 3 {
            // v3 -> v4：准星线宽改名 crosshairWidth，与画笔线宽 lineWidth 分开
            if let Some(aux) = raw
                .get_mut("workspace")
                .and_then(|w| w.get_mut("drawing"))
                .and_then(|d| d.get_mut("auxiliary"))
                .and_then(|a| a.as_object_mut())
            {
                if let Some(v) = aux.remove("lineWidth") {
                    aux.insert("crosshairWidth".into(), v);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::versioned::adopt;

    #[test]
    fn v1_webdav_enabled_folds_into_sync_provider() {
        let raw = serde_json::json!({
            "version": 1,
            "webdav": { "enabled": true, "endpoint": "https://dav.example.com/dav/" }
        });
        let s: AppSettings = adopt(raw).unwrap();
        assert_eq!(s.sync_provider, SyncProvider::WebDav);
        assert_eq!(s.providers.webdav.endpoint, "https://dav.example.com/dav/");
        assert_eq!(s.version, CURRENT_SETTINGS_VERSION);
    }

    #[test]
    fn v1_disabled_stays_none() {
        let raw = serde_json::json!({ "version": 1, "webdav": { "enabled": false } });
        let s: AppSettings = adopt(raw).unwrap();
        assert_eq!(s.sync_provider, SyncProvider::None);
    }

    /// v2 那一份是给两家共用的，归位看当前启用的是哪家
    #[test]
    fn v2_shared_block_follows_the_active_provider() {
        let raw = serde_json::json!({
            "version": 2,
            "syncProvider": "nutstore",
            "webdav": { "endpoint": NUTSTORE_ENDPOINT, "username": "me", "password": "pw" }
        });
        let s: AppSettings = adopt(raw).unwrap();
        assert_eq!(s.providers.nutstore.username, "me");
        assert!(
            s.providers.webdav.endpoint.is_empty(),
            "另一家不该被带上东西"
        );
    }

    /// 没开同步就没有归属，按地址认
    #[test]
    fn v2_unassigned_block_follows_the_endpoint() {
        let nutstore = serde_json::json!({
            "version": 2,
            "webdav": { "endpoint": NUTSTORE_ENDPOINT, "username": "me" }
        });
        let s: AppSettings = adopt(nutstore).unwrap();
        assert_eq!(s.providers.nutstore.username, "me");

        let custom = serde_json::json!({
            "version": 2,
            "webdav": { "endpoint": "http://nas:5005/dav/", "username": "nas" }
        });
        let s: AppSettings = adopt(custom).unwrap();
        assert_eq!(s.providers.webdav.username, "nas");
        assert_eq!(s.providers.nutstore.username, "");
    }

    /// v3 的 auxiliary.lineWidth 升到 v4 变成 crosshairWidth，值不丢
    #[test]
    fn v3_auxiliary_line_width_renames() {
        let s: AppSettings = adopt(serde_json::json!({
            "version": 3,
            "workspace": { "drawing": { "auxiliary": { "lineWidth": 2.5 } } }
        }))
        .unwrap();

        assert_eq!(s.version, CURRENT_SETTINGS_VERSION);
        assert_eq!(s.workspace.drawing.auxiliary.crosshair_width, 2.5);
        assert_eq!(s.workspace.drawing.line_width, 2.0, "画笔线宽不受影响");
    }

    #[test]
    fn providers_keep_their_own_settings() {
        let mut s = AppSettings::default();
        s.providers.webdav.endpoint = "http://nas:5005/dav/".into();
        s.providers.nutstore.username = "me".into();

        s.sync_provider = SyncProvider::WebDav;
        assert_eq!(s.provider_config().endpoint, "http://nas:5005/dav/");

        s.sync_provider = SyncProvider::Nutstore;
        assert_eq!(s.provider_config().username, "me");
        assert_eq!(s.provider_config().endpoint, NUTSTORE_ENDPOINT);
    }

    /// 两份配置落到 settings.json 里是两个独立的槽
    #[test]
    fn providers_serialize_into_separate_slots() {
        let mut s = AppSettings::default();
        s.providers.webdav.password = "nas-secret".into();
        let raw = serde_json::to_value(&s).unwrap();
        assert_eq!(raw["providers"]["webdav"]["password"], "nas-secret");
        assert!(raw.get("webdav").is_none(), "顶层不再有共用的那份");
    }

    /// 台账按身份分家：地址或根路径不同就是两本账
    #[test]
    fn identity_separates_connections() {
        let a = WebDavSettings {
            endpoint: "http://nas/dav/".into(),
            base_path: "/viz-annotate/".into(),
            ..Default::default()
        };
        let same = WebDavSettings {
            endpoint: "http://nas/dav".into(),
            base_path: r"\viz-annotate\".into(),
            ..Default::default()
        };
        assert_eq!(a.identity(), same.identity(), "斜杠写法不算差异");

        let other_dir = WebDavSettings {
            base_path: "/other/".into(),
            ..a.clone()
        };
        assert_ne!(a.identity(), other_dir.identity());

        let other_host = WebDavSettings {
            endpoint: "http://other/dav/".into(),
            ..a.clone()
        };
        assert_ne!(a.identity(), other_host.identity());
    }
}
