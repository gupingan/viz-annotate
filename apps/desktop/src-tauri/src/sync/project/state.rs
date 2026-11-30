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
use crate::models::AppError;

pub const SYNC_STATE_FILE: &str = ".sync-state.json";

pub const CURRENT_SYNC_STATE_VERSION: u32 = 3;

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    pub version: u32,
    /// 版本令牌账：连接身份 → 远端相对路径 → etag。
    ///
    /// etag 是某台服务器给的，换一台就不成立，所以每台各记各的。
    pub etags: HashMap<String, HashMap<String, String>>,
    /// 远端相对路径 → 上次同步时的记录。
    /// 脏标记与墓碑是本机事实，跟人走，不跟服务器走。
    pub entries: HashMap<String, SyncStateEntry>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStateEntry {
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

/// 记下应用删掉了这张图的标注。
///
/// 台账里的墓碑是「真删」与「误删」的分界：有它拉取就不复活，没有就照拉回来。
/// `deleted.json` 里那份是同步事实，另一台机器据此跟着删。
pub fn mark_deleted(
    project_dir: &Path,
    image_filename: &str,
    remote: &str,
    remote_id: &str,
) -> Result<(), AppError> {
    crate::persist::add_deleted(
        &project_dir.join(crate::persist::DELETED_FILE),
        image_filename,
    )?;
    let mut state = SyncState::load(project_dir, remote_id)?;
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
    const LABEL: &str = SYNC_STATE_FILE;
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
    /// 上次与这台远端同步时记下的版本令牌。
    pub fn etag(&self, remote_id: &str, remote: &str) -> Option<&str> {
        self.etags.get(remote_id)?.get(remote).map(String::as_str)
    }

    /// 记下这台远端当前的版本令牌。
    ///
    /// 服务器没给就按没有算，留个空壳下次反而当成对得上。
    pub fn set_etag(&mut self, remote_id: &str, remote: &str, etag: Option<String>) {
        let Some(etag) = etag else {
            if let Some(book) = self.etags.get_mut(remote_id) {
                book.remove(remote);
            }
            return;
        };
        self.etags
            .entry(remote_id.to_string())
            .or_default()
            .insert(remote.to_string(), etag);
    }

    /// 读台账。文件不存在返回默认值。
    ///
    /// `remote_id` 只在认领旧版平铺的 etag 时用到。
    pub fn load(project_dir: &Path, remote_id: &str) -> Result<Self, AppError> {
        let path = project_dir.join(SYNC_STATE_FILE);
        if !path.exists() {
            return Ok(Self::default());
        }
        let mut raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).map_err(|e| {
                AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
            })?)
            .map_err(|e| {
                AppError::with(
                    "file.parseFailed",
                    serde_json::json!({ "file": "sync-state", "detail": e.to_string() }),
                )
            })?;
        claim_legacy_etags(&mut raw, remote_id);
        adopt::<SyncState>(raw)
    }

    pub fn save(&self, project_dir: &Path) -> Result<(), AppError> {
        let json = serde_json::to_string_pretty(self).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        write_atomic(&project_dir.join(SYNC_STATE_FILE), &json)
    }
}

/// 旧版把 etag 平铺在 `entries` 里且不记归属，只能认领给正在用的这台远端。
///
/// 早于反序列化做：没声明的字段到那一步就丢了。
fn claim_legacy_etags(raw: &mut serde_json::Value, remote_id: &str) {
    let has_books = raw
        .get("etags")
        .and_then(|t| t.as_object())
        .is_some_and(|m| !m.is_empty());
    if has_books {
        return;
    }
    let mut book = serde_json::Map::new();
    if let Some(entries) = raw.get("entries").and_then(|e| e.as_object()) {
        for (path, entry) in entries {
            if let Some(etag) = entry.get("etag").and_then(|v| v.as_str()) {
                book.insert(path.clone(), serde_json::Value::from(etag));
            }
        }
    }
    if book.is_empty() {
        return;
    }
    let mut books = serde_json::Map::new();
    books.insert(remote_id.to_string(), serde_json::Value::Object(book));
    if let Some(obj) = raw.as_object_mut() {
        obj.insert("etags".to_string(), serde_json::Value::Object(books));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每台远端各自的账，换一台不影响另一台
    #[test]
    fn etag_books_are_per_remote() {
        let mut state = SyncState::default();
        state.set_etag("a", "projects/demo/cfg.json", Some("a-1".into()));
        state.set_etag("b", "projects/demo/cfg.json", Some("b-1".into()));

        assert_eq!(state.etag("a", "projects/demo/cfg.json"), Some("a-1"));
        assert_eq!(state.etag("b", "projects/demo/cfg.json"), Some("b-1"));
        assert_eq!(state.etag("c", "projects/demo/cfg.json"), None);

        state.set_etag("a", "projects/demo/cfg.json", None);
        assert_eq!(state.etag("a", "projects/demo/cfg.json"), None);
        assert_eq!(
            state.etag("b", "projects/demo/cfg.json"),
            Some("b-1"),
            "一台的清除不该动到另一台"
        );
    }

    /// 旧版平铺的 etag 不记归属，认领给正在用的这台远端
    #[test]
    fn legacy_flat_etags_are_claimed_by_the_current_remote() {
        let dir = std::env::temp_dir().join(format!("viz-state-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(SYNC_STATE_FILE),
            r#"{"version":2,"entries":{"projects/demo/cfg.json":{"etag":"v9","bodyHash":"h"}}}"#,
        )
        .unwrap();

        let state = SyncState::load(&dir, "nas").unwrap();
        assert_eq!(state.etag("nas", "projects/demo/cfg.json"), Some("v9"));
        assert_eq!(state.etag("other", "projects/demo/cfg.json"), None);
        assert_eq!(
            state.entries["projects/demo/cfg.json"].body_hash.as_deref(),
            Some("h"),
            "本机事实照常读出来"
        );
    }
}
