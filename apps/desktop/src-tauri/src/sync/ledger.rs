//! 单文件配置的同步台账。
//!
//! 每台远端一本账，记它那份文件的版本令牌。没有它就分不清「我自己上次推的」
//! 和「别的设备改过的」，每次改完再推都会多留一份冲突副本。它只是服务器令牌的
//! 缓存，读不出来就当没有，因此不走 adopt 的迁移流水线。

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::persist::write_atomic;

use super::store::{RemoteStore, get_optional};
use crate::models::AppError;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct Ledger {
    /// 每台远端各自的账。令牌是某台服务器给的，换一台就不成立
    pub books: HashMap<String, LedgerBook>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct LedgerBook {
    /// 远端那份文件的版本令牌
    pub etag: Option<String>,
    pub last_synced_at: String,
}

impl Ledger {
    pub fn load(dir: &Path, ledger_file: &str, remote_id: &str) -> Self {
        let raw = fs::read_to_string(dir.join(ledger_file))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
        let Some(mut raw) = raw else {
            return Self::default();
        };
        claim_legacy_book(&mut raw, remote_id);
        serde_json::from_value(raw).unwrap_or_default()
    }

    pub fn save(&self, dir: &Path, ledger_file: &str) -> Result<(), AppError> {
        let json = serde_json::to_string_pretty(self).map_err(|e| AppError::detail("file.writeFailed", e))?;
        write_atomic(&dir.join(ledger_file), &json)
    }

    pub fn book(&mut self, remote_id: &str) -> &mut LedgerBook {
        self.books.entry(remote_id.to_string()).or_default()
    }

    /// 作废一台远端的账，返回还剩几本。剩 0 本时调用方可以把台账文件一起删掉。
    pub fn drop_book(&mut self, remote_id: &str) -> usize {
        self.books.remove(remote_id);
        self.books.len()
    }

    /// 记下一次同步拿到的令牌。
    ///
    /// 拉取那边用它：令牌是这次 GET 拿到的，不必再取一遍。
    pub fn note(&mut self, remote_id: &str, etag: Option<String>) {
        let book = self.book(remote_id);
        book.etag = etag;
        book.last_synced_at = Utc::now().to_rfc3339();
    }

    /// 记下远端当前那份的令牌。
    ///
    /// 取 GET 拿到的，不用 PUT 的响应：服务器经常不回 ETag，
    /// 记它的话下次推送又会被判成远端被改过。
    pub async fn record(
        &mut self,
        dir: &Path,
        ledger_file: &str,
        remote_id: &str,
        client: &dyn RemoteStore,
        remote_path: &str,
    ) -> Result<(), AppError> {
        let etag = get_optional(client, remote_path).await?.and_then(|(_, e)| e);
        self.note(remote_id, etag);
        self.save(dir, ledger_file)
    }
}

/// 旧版把账平铺在顶层且不记归属，只能认领给正在用的这台远端。
fn claim_legacy_book(raw: &mut serde_json::Value, remote_id: &str) {
    let has_books = raw
        .get("books")
        .and_then(|b| b.as_object())
        .is_some_and(|m| !m.is_empty());
    if has_books || raw.get("etag").is_none() {
        return;
    }
    let etag = raw.get("etag").cloned().unwrap_or(serde_json::Value::Null);
    let last_synced_at = raw
        .get("lastSyncedAt")
        .cloned()
        .unwrap_or_else(|| serde_json::json!(""));
    let mut books = serde_json::Map::new();
    books.insert(
        remote_id.to_string(),
        serde_json::json!({ "etag": etag, "lastSyncedAt": last_synced_at }),
    );
    if let Some(obj) = raw.as_object_mut() {
        obj.insert("books".to_string(), serde_json::Value::Object(books));
    }
}
