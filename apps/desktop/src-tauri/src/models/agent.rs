//! Agent 的数据模型：`config/agent.json` 的配置，以及本机的会话记录。
//!
//! 两者刻意分开：配置要换台机器还能用、要同步；会话只在本机，
//! 一个字节都不上云 —— 它随对话长，云上放不下。
use serde::{Deserialize, Serialize};

use super::error::AppMessage;
use super::project::{Annotation, LabelDef};
use crate::versioned::VersionedConfig;
/// agent.json 的 schema 版本
pub const CURRENT_AGENT_CONFIG_VERSION: u32 = 2;

/// 会话记录的 schema 版本
pub const CURRENT_SESSION_VERSION: u32 = 1;

/// 接口方言：Anthropic 的 Messages。
pub const DIALECT_ANTHROPIC: &str = "anthropic";
/// 接口方言：OpenAI 的 Chat Completions。Ollama、vLLM 这类本地端点也走它，
/// 靠 `base_url` 指过去，不另开第三种方言。
pub const DIALECT_OPENAI: &str = "openai";

fn auto_push_on() -> bool {
    true
}

fn default_revert_steps() -> u32 {
    20
}

// ======================== 模型配置 ========================

/// 一条模型配置。
///
/// `model` 是模型 ID，各平台各不相同，原样存原样发，不在这里校验。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentModel {
    /// 稳定标识，`active_model` 引用的就是它
    pub id: String,
    /// 列表里显示的名字
    pub name: String,
    /// 接口方言，取 [`DIALECT_ANTHROPIC`] 或 [`DIALECT_OPENAI`]
    pub dialect: String,
    /// 模型 ID
    pub model: String,
    /// 自部署端点，留空走官方端点
    pub base_url: String,
    /// API 密钥。随配置上云，可撤销
    pub api_key: String,
    /// 能不能读图
    pub supports_images: bool,
    /// 要不要深度思考。anthropic 方言带请求参数，openai 方言只管显不显示
    pub thinking: bool,
    /// 单次回复的输出 token 上限。不是上下文长度，填得比模型自己的上限大会被接口拒
    pub max_tokens: u32,
    /// 推理力度。空串表示交给端点自己的默认值。
    ///
    /// 只有 `openai` 方言有这个请求字段（`reasoning_effort`）；Anthropic 侧
    /// 这些模型只认 `thinking`，没有更细的档位可下发，所以那种方言不显示它。
    pub effort: String,
}

impl Default for AgentModel {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            dialect: DIALECT_ANTHROPIC.to_string(),
            model: String::new(),
            base_url: String::new(),
            api_key: String::new(),
            // 默认不读图：不是每个模型都收图，发了才报错不如先问过
            supports_images: false,
            thinking: false,
            max_tokens: 8192,
            effort: String::new(),
        }
    }
}

// ======================== 权限开关 ========================

/// 权限开关。L0 只读类永远放行，不在此列。
///
/// 开关的含义是「免确认」：关着就每次问，开着才直接做。
/// 逐条控制，没有总开关 —— 一开全开等于没控。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentPermissions {
    /// L1：增删改标注
    pub edit_annotations: bool,
    /// L1：增删改标签表
    pub edit_labels: bool,
    /// L1：回滚 Agent 自己改过的标注
    pub revert_changes: bool,
    /// L2：删除图片与它的标注记录
    pub delete_images: bool,
    /// L2：触发云同步推送
    pub push_sync: bool,
}

/// 一条权限的键。`key` 与 [`AgentPermissions`] 的字段同名，前端按它取开关。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    EditAnnotations,
    EditLabels,
    RevertChanges,
    DeleteImages,
    PushSync,
}

impl Permission {
    /// 与 TS 的 `AgentPermissionKey` 一致的键名
    pub fn key(self) -> &'static str {
        match self {
            Permission::EditAnnotations => "editAnnotations",
            Permission::EditLabels => "editLabels",
            Permission::RevertChanges => "revertChanges",
            Permission::DeleteImages => "deleteImages",
            Permission::PushSync => "pushSync",
        }
    }

    /// 这条现在是不是免确认
    pub fn allowed_by(self, p: &AgentPermissions) -> bool {
        match self {
            Permission::EditAnnotations => p.edit_annotations,
            Permission::EditLabels => p.edit_labels,
            Permission::RevertChanges => p.revert_changes,
            Permission::DeleteImages => p.delete_images,
            Permission::PushSync => p.push_sync,
        }
    }
}

// ======================== agent.json ========================

/// Agent 配置，持久化到 `<config>/agent.json`。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfig {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 模型表
    pub models: Vec<AgentModel>,
    /// 当前用哪条，空串表示还没选
    pub active_model: String,
    /// 权限开关
    pub permissions: AgentPermissions,
    /// 一个会话保留多少个可回滚点，超出的从最老一端丢
    pub revert_steps: u32,
    /// agent.json 同步，默认关闭。机器字段，不上云
    pub sync_agent: bool,
    /// 配置变动后自动推送，默认开启。机器字段，不上云
    #[serde(default = "auto_push_on")]
    pub auto_push_agent: bool,
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            version: 0,
            models: Vec::new(),
            active_model: String::new(),
            permissions: AgentPermissions::default(),
            revert_steps: default_revert_steps(),
            sync_agent: false,
            auto_push_agent: true,
        }
    }
}

impl VersionedConfig for AgentConfig {
    const CURRENT: u32 = CURRENT_AGENT_CONFIG_VERSION;
    const LABEL: &str = crate::persist::AGENT_CONFIG_FILE;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }

    fn migrate_step(from: u32, raw: &mut serde_json::Value) {
        if from == 1 {
            // v1 -> v2：provider 这个键名同时被同步配置用来指云端厂商，
            // 这里存的是接口方言，改名 dialect
            if let Some(models) = raw.get_mut("models").and_then(|m| m.as_array_mut()) {
                for m in models {
                    if let Some(obj) = m.as_object_mut() {
                        if let Some(v) = obj.remove("provider") {
                            obj.insert("dialect".into(), v);
                        }
                    }
                }
            }
        }
    }
}

// ======================== 会话记录 ========================

/// 一次工具调用的记录。
///
/// `output` 还是空串表示这条还没跑过，此时 `ok` 不代表结果。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionToolCall {
    /// 模型给的 tool_use id，回填 tool_result 时要对上
    pub id: String,
    /// 工具名
    pub name: String,
    /// 模型给的入参，形状随工具而变
    pub input: serde_json::Value,
    /// 跑成功没有
    pub ok: bool,
    /// 回给模型的那段结果
    pub output: String,
}

impl Default for SessionToolCall {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            input: serde_json::Value::Null,
            ok: true,
            output: String::new(),
        }
    }
}

/// 会话里的一条消息。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionMessage {
    /// `"user"` | `"assistant"`。工具调用与它的结果都在 assistant 这条上
    pub role: String,
    /// 正文
    pub text: String,
    /// 正文之前想的那段。模型不支持深度思考时留空
    pub thinking: String,
    /// 想了多久，秒。没开深度思考时是 0
    pub thinking_seconds: f32,
    /// 这条消息带了哪几张图，只记文件名
    pub images: Vec<String>,
    /// 工具调用，纯文本时为 `None`
    pub tool: Option<SessionToolCall>,
    /// 产生时间
    pub at: String,
}

impl Default for SessionMessage {
    fn default() -> Self {
        Self {
            role: "user".to_string(),
            text: String::new(),
            thinking: String::new(),
            thinking_seconds: 0.0,
            images: Vec::new(),
            tool: None,
            at: String::new(),
        }
    }
}

/// 一张图在某一步前后的标注，回滚就是把 `before` 写回去。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionImageChange {
    pub filename: String,
    /// 动手前的标注
    pub before: Vec<Annotation>,
    /// 动手后的标注
    pub after: Vec<Annotation>,
}

/// 标签表在某一步前后的样子。整份存，比算增删改的差量可靠。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionLabelChange {
    pub before: Vec<LabelDef>,
    pub after: Vec<LabelDef>,
}

/// 一个可回滚点，挂在一条用户发言上。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    /// 对应的那条用户发言的时间，靠它把回滚按钮挂到气泡上
    pub at: String,
    /// 这一步做了什么
    pub summary: String,
    pub images: Vec<SessionImageChange>,
    /// 标签表也跟着回滚。没动过就是 `None`
    pub labels: Option<SessionLabelChange>,
}

impl Default for SessionSnapshot {
    fn default() -> Self {
        Self {
            at: String::new(),
            summary: String::new(),
            images: Vec::new(),
            labels: None,
        }
    }
}

/// 审计记录的种类。完整取值见 `packages/types` 的 `SessionAuditKind`，
/// 这里只留 Rust 侧自己会写的那一个。
pub const AUDIT_REVERT: &str = "revert";

/// 审计日志里的一条。
///
/// 只记消息里看不到的事：权限判定、回滚、配置改动。工具调用本身在
/// [`SessionMessage::tool`] 里，日志视图按时间把它和这里合并。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SessionAuditEntry {
    pub at: String,
    pub kind: String,
    /// 目标：权限键、回滚点摘要、配置项
    pub target: String,
    #[serde(deserialize_with = "de_detail")]
    pub detail: AppMessage,
    pub ok: bool,
}

/// detail 旧版是纯字符串，按 raw 回退读回。
fn de_detail<'de, D: serde::Deserializer<'de>>(d: D) -> Result<AppMessage, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    if let Some(s) = v.as_str() {
        return Ok(AppMessage::from(s.to_string()));
    }
    Ok(AppMessage {
        code: v.get("code").and_then(|c| c.as_str()).unwrap_or_default().to_string(),
        params: v.get("params").cloned().unwrap_or_default(),
        fallback: v.get("fallback").and_then(|f| f.as_str()).unwrap_or_default().to_string(),
    })
}

/// 一个 Agent 会话，单文件放在 `agent-sessions/<project_id>/` 下。
///
/// 一个项目可以有很多个会话。这个目录不参与任何同步：会话随对话长，
/// 云上放不下，也没必要放。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    pub id: String,
    pub project_id: String,
    /// 列表里显示的标题
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub messages: Vec<SessionMessage>,
    /// 可回滚点，最新的在最后。长度由 [`AgentConfig::revert_steps`] 控住
    pub snapshots: Vec<SessionSnapshot>,
    /// 审计记录。工具调用不在这里，看 `messages` 里的 `tool`
    pub audit: Vec<SessionAuditEntry>,
}

impl Default for AgentSession {
    fn default() -> Self {
        Self {
            version: 0,
            id: String::new(),
            project_id: String::new(),
            title: String::new(),
            created_at: String::new(),
            updated_at: String::new(),
            messages: Vec::new(),
            snapshots: Vec::new(),
            audit: Vec::new(),
        }
    }
}

impl VersionedConfig for AgentSession {
    const CURRENT: u32 = CURRENT_SESSION_VERSION;
    const LABEL: &str = crate::persist::SESSION_META_FILE;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
}

/// 会话列表用的摘要。对话本身可以很大，列表不该把它整个搬过来。
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionSummary {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    /// 对话有几条
    pub message_count: usize,
    /// 还留着几个可回滚点
    pub snapshot_count: usize,
}

impl From<&AgentSession> for AgentSessionSummary {
    fn from(s: &AgentSession) -> Self {
        Self {
            id: s.id.clone(),
            project_id: s.project_id.clone(),
            title: s.title.clone(),
            created_at: s.created_at.clone(),
            updated_at: s.updated_at.clone(),
            message_count: s.messages.len(),
            snapshot_count: s.snapshots.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// agent.json 顶层是配置的分组，机器字段要能被云端那层单独挡下
    #[test]
    fn agent_config_serialises_in_groups() {
        let json = serde_json::to_value(AgentConfig::default()).unwrap();
        let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        let mut expected = [
            "version",
            "models",
            "activeModel",
            "permissions",
            "revertSteps",
            "syncAgent",
            "autoPushAgent",
        ];
        expected.sort_unstable();
        assert_eq!(keys, expected);
    }

    /// 权限开关默认全关：先问再做，一开全开等于没控
    #[test]
    fn permissions_default_to_asking() {
        let p = AgentPermissions::default();
        assert!(!p.edit_annotations);
        assert!(!p.revert_changes);
        assert!(!p.delete_images);
        assert!(!p.push_sync);
    }

    /// 旧文件缺字段要补默认值，不能读出零
    #[test]
    fn missing_fields_become_defaults() {
        let cfg: AgentConfig = crate::versioned::adopt(serde_json::json!({
            "models": [{ "id": "a", "name": "A" }]
        }))
        .unwrap();

        assert_eq!(cfg.version, CURRENT_AGENT_CONFIG_VERSION);
        assert_eq!(cfg.revert_steps, default_revert_steps());
        assert!(cfg.auto_push_agent);
        assert!(!cfg.sync_agent);
        assert_eq!(cfg.models.len(), 1);
        assert_eq!(cfg.models[0].dialect, DIALECT_ANTHROPIC);
        assert_eq!(cfg.models[0].max_tokens, 8192);
        assert_eq!(cfg.models[0].effort, "", "缺字段读成空，交给端点默认");
    }

    /// v1 的 models[].provider 升级到 v2 变成 dialect，值不丢
    #[test]
    fn v1_provider_key_becomes_dialect() {
        let cfg: AgentConfig = crate::versioned::adopt(serde_json::json!({
            "version": 1,
            "models": [{ "id": "a", "name": "A", "provider": "openai" }]
        }))
        .unwrap();

        assert_eq!(cfg.version, CURRENT_AGENT_CONFIG_VERSION);
        assert_eq!(cfg.models[0].dialect, DIALECT_OPENAI);
    }

    /// 会话同样走 adopt，缺字段补默认值
    #[test]
    fn session_missing_fields_become_defaults() {
        let s: AgentSession =
            crate::versioned::adopt(serde_json::json!({ "id": "s1", "projectId": "p1" })).unwrap();
        assert_eq!(s.version, CURRENT_SESSION_VERSION);
        assert_eq!(s.id, "s1");
        assert!(s.messages.is_empty());
        assert!(s.snapshots.is_empty());
        assert!(s.audit.is_empty());
    }

    /// 审计记录 round trip 后字段不丢
    #[test]
    fn audit_entry_round_trips() {
        let e = SessionAuditEntry {
            at: "2026-11-15T00:00:00Z".into(),
            kind: AUDIT_REVERT.into(),
            target: "2026-11-14T10:00:00Z".into(),
            detail: "撤销这一步".into(),
            ok: true,
        };
        let back: SessionAuditEntry =
            serde_json::from_str(&serde_json::to_string(&e).unwrap()).unwrap();
        assert_eq!(back.kind, AUDIT_REVERT);
        assert_eq!(back.target, e.target);
        assert!(back.ok);
    }
    /// 权限键要与 AgentPermissions 的字段同名，前端就是按它取开关
    #[test]
    fn permission_keys_match_the_struct_fields() {
        let all = [
            Permission::EditAnnotations,
            Permission::EditLabels,
            Permission::RevertChanges,
            Permission::DeleteImages,
            Permission::PushSync,
        ];
        assert_eq!(
            all.map(|p| p.key()),
            [
                "editAnnotations",
                "editLabels",
                "revertChanges",
                "deleteImages",
                "pushSync",
            ]
        );

        // 默认全关：每条都要问人
        let off = AgentPermissions::default();
        for p in all {
            assert!(!p.allowed_by(&off), "{} 默认不该免确认", p.key());
        }
        let on = AgentPermissions {
            edit_annotations: true,
            ..AgentPermissions::default()
        };
        assert!(Permission::EditAnnotations.allowed_by(&on));
    }
}
