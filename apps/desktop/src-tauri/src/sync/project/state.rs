//! 同步台账：记录上次同步时每个远端文件的 etag，和本地那份的哈希。
//!
//! 存在项目目录下的 `.sync-state.json`，由 `sync_targets` 的白名单排除。
//! P4 的 If-Match 读这份台账，脏标记供推拉判断本地动没动过。

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use crate::persist::write_atomic;
use crate::versioned::{VersionedConfig, adopt, merge_missing_fields};

pub const SYNC_STATE_FILE: &str = ".sync-state.json";

pub const CURRENT_SYNC_STATE_VERSION: u32 = 2;

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    pub version: u32,
    /// 远端相对路径 → 上次同步时的记录
    pub entries: HashMap<String, SyncStateEntry>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStateEntry {
    /// 上次同步时服务器返回的 etag
    pub etag: Option<String>,
    /// 上次同步时 [`cloud_body`] 的哈希，本机那份没动过它就不变
    pub body_hash: Option<String>,
    /// 应用删掉这份的时间。有墓碑就说明是真删，拉取不复活
    pub deleted_at: Option<String>,
    /// RFC3339 时间
    pub last_synced_at: String,
}

/// 一份云端形态字节的哈希，十六进制。
///
/// 只用来判断本机那份动没动过，不做安全用途。
pub fn cloud_body_hash(body: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(body.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// 记下应用删掉了这个文件。
///
/// 墓碑是「真删」与「误删」的分界：有它拉取就不复活，没有就照拉回来。
pub fn mark_deleted(project_dir: &Path, remote: &str) -> Result<(), String> {
    let mut state = SyncState::load(project_dir)?;
    state.entries.insert(
        remote.to_string(),
        SyncStateEntry {
            deleted_at: Some(Utc::now().to_rfc3339()),
            ..Default::default()
        },
    );
    state.save(project_dir)
}

impl VersionedConfig for SyncState {
    const CURRENT: u32 = CURRENT_SYNC_STATE_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn fill_defaults(raw: &mut serde_json::Value) {
        let def = serde_json::to_value(SyncState::default()).expect("SyncState::default 可序列化");
        merge_missing_fields(raw, &def);
    }
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {}
}

impl SyncState {
    /// 读台账。文件不存在返回默认值。
    pub fn load(project_dir: &Path) -> Result<Self, String> {
        let path = project_dir.join(SYNC_STATE_FILE);
        if !path.exists() {
            return Ok(Self::default());
        }
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).map_err(|e| e.to_string())?)
                .map_err(|e| format!("[sync-state] invalid JSON: {e}"))?;
        adopt::<SyncState>(raw)
    }

    pub fn save(&self, project_dir: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        write_atomic(&project_dir.join(SYNC_STATE_FILE), &json)
    }
}
