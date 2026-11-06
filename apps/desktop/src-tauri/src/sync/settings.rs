//! settings.json 的同步：推、拉，以及覆盖前留下的副本。
//!
//! 云端那份只放偏好类设置，机器相关的字段在 [`AppSettingsRemote`] 那一层就被挡下。
//! 就一个文件，每次同步读一遍远端比内容；台账只存版本令牌，不是逐文件的账。
//!
//! 配置目录与当前设置由调用方给，不读全局，所以这一层能脱离真实配置跑单测。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::models::AppSettings;
use crate::persist::{SETTINGS_FILE, save_settings_to, write_atomic};
use crate::versioned::adopt;

use super::PushMode;
use super::remote::AppSettingsRemote;
use super::store::{PutOutcome, RemoteStore};
use super::{ConflictName, is_conflict, same_content, save_copy, split_conflict_name};

/// 云端 settings.json 的相对路径，与本地 `<config>/settings.json` 对齐。
const REMOTE_SETTINGS_FILE: &str = "config/settings.json";

/// 上次同步时远端那份的版本令牌，存在 `config_dir` 下。
///
/// 没有它就分不清「我自己上次推的」和「别的机器改过的」，每次改完设置再推都会
/// 多留一份副本。它只是服务器令牌的缓存，读不出来就当没有，
/// 因此不走 adopt 的迁移流水线。
const LEDGER_FILE: &str = ".settings-sync.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct Ledger {
    /// 每台远端各自的账。令牌是某台服务器给的，换一台就不成立
    books: HashMap<String, LedgerBook>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct LedgerBook {
    /// 远端 settings.json 的版本令牌
    etag: Option<String>,
    last_synced_at: String,
}

impl Ledger {
    fn load(config_dir: &Path, remote_id: &str) -> Self {
        let raw = fs::read_to_string(config_dir.join(LEDGER_FILE))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
        let Some(mut raw) = raw else {
            return Self::default();
        };
        claim_legacy_book(&mut raw, remote_id);
        serde_json::from_value(raw).unwrap_or_default()
    }

    fn save(&self, config_dir: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        write_atomic(&config_dir.join(LEDGER_FILE), &json)
    }

    fn book(&mut self, remote_id: &str) -> &mut LedgerBook {
        self.books.entry(remote_id.to_string()).or_default()
    }

    /// 记下远端当前那份的令牌。
    ///
    /// 取 GET 拿到的，不用 PUT 的响应：服务器经常不回 ETag，
    /// 记它的话下次推送又会被判成远端被改过。
    async fn record(
        &mut self,
        config_dir: &Path,
        remote_id: &str,
        client: &dyn RemoteStore,
    ) -> Result<(), String> {
        let etag = client
            .get(REMOTE_SETTINGS_FILE)
            .await
            .ok()
            .and_then(|(_, e)| e);
        let book = self.book(remote_id);
        book.etag = etag;
        book.last_synced_at = Utc::now().to_rfc3339();
        self.save(config_dir)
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

/// 一次设置同步的结果。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSyncReport {
    /// 本次有没有真的写盘或落地
    pub changed: bool,
    /// 云端被别的设备改过，自动推送没有覆盖
    pub remote_changed: bool,
    /// 覆盖前留下的本地副本路径
    pub conflict_copy: Option<String>,
    /// 给 toast 用的一句话
    pub message: String,
}

/// settings.json 的一个冲突副本。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsConflict {
    /// 副本文件名，恢复与删除按它定位
    pub name: String,
    /// 留下副本的是哪台同步方式。旧格式的副本没这一段
    pub provider: Option<String>,
    /// 副本产生时间，秒级时间戳
    pub created_at: i64,
}

/// 删掉云端的 settings.json，本机那份与副本都不动。目标不存在视为成功。
///
/// 这台远端的台账一并作废：远端没了，留着旧令牌会让下次推送误判成别人改过。
pub async fn delete_remote_settings(
    client: &dyn RemoteStore,
    config_dir: &Path,
) -> Result<(), String> {
    client.remove(REMOTE_SETTINGS_FILE).await?;
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, &remote_id);
    ledger.books.remove(&remote_id);
    if ledger.books.is_empty() {
        let _ = fs::remove_file(config_dir.join(LEDGER_FILE));
    } else {
        ledger.save(config_dir)?;
    }
    Ok(())
}

/// 把本机设置推到云端。
///
/// 覆盖的是别人改过的那份时，先把它存成 `config_dir` 里的副本；留不下副本就不覆盖。
pub async fn push_settings(
    client: &dyn RemoteStore,
    config_dir: &Path,
    settings: &AppSettings,
) -> Result<SettingsSyncReport, String> {
    run_push_settings(client, config_dir, settings, PushMode::Manual).await
}

/// 自动推送设置：云端被别的设备改过就一个字节不写。
pub async fn auto_push_settings(
    client: &dyn RemoteStore,
    config_dir: &Path,
    settings: &AppSettings,
) -> Result<SettingsSyncReport, String> {
    run_push_settings(client, config_dir, settings, PushMode::Auto).await
}

async fn run_push_settings(
    client: &dyn RemoteStore,
    config_dir: &Path,
    settings: &AppSettings,
    mode: PushMode,
) -> Result<SettingsSyncReport, String> {
    let body = serde_json::to_string_pretty(&AppSettingsRemote::from(settings))
        .map_err(|e| e.to_string())?;
    let path = config_dir.join(SETTINGS_FILE);
    let mut report = SettingsSyncReport::default();
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, &remote_id);

    let remote: Option<(String, Option<String>)> = client.get(REMOTE_SETTINGS_FILE).await.ok();
    let now = remote.as_ref().and_then(|(_, e)| e.clone());
    if let Some((old, _)) = &remote {
        // 内容已经一样：不留副本，也不必再写一遍
        if same_content(old, &body) {
            ledger.book(&remote_id).etag = now;
            ledger.save(config_dir)?;
            report.message = "设置与云端一致".to_string();
            return Ok(report);
        }
        let moved = is_conflict(ledger.book(&remote_id).etag.as_deref(), now.as_deref());
        // 别的设备改过云端：自动推送只报不写
        if moved && mode == PushMode::Auto {
            report.remote_changed = true;
            report.message =
                "云端设置不是我上次推的那份，自动推送没有覆盖；确认后手动推送即可".to_string();
            return Ok(report);
        }
        // 台账对得上就还是自己上次推的那份，覆盖它不必留底
        if moved {
            let copy = save_copy(&path, old, &client.provider())?;
            report.conflict_copy = Some(copy.to_string_lossy().into_owned());
        }
    }

    // 上级目录要先建出来：坚果云这类服务不会替你补，缺了直接 409
    let remote_dir = REMOTE_SETTINGS_FILE.rsplit_once('/').map_or("", |(d, _)| d);
    client.ensure_dir(remote_dir).await?;

    match client
        .put(REMOTE_SETTINGS_FILE, &body, now.as_deref())
        .await?
    {
        PutOutcome::Written { .. } => {}
        PutOutcome::Conflict => {
            // 条件写入被拒说明取回来之后远端又变了：留底后无条件重写一次，
            // 推送是用户明确确认过的覆盖操作
            if let Ok((raced, _)) = client.get(REMOTE_SETTINGS_FILE).await {
                if !same_content(&raced, &body) {
                    let copy = save_copy(&path, &raced, &client.provider())?;
                    report.conflict_copy = Some(copy.to_string_lossy().into_owned());
                }
            }
            match client.put(REMOTE_SETTINGS_FILE, &body, None).await? {
                PutOutcome::Written { .. } => {}
                PutOutcome::Conflict => return Err("服务端连续拒绝写入".to_string()),
            }
        }
    }

    ledger.record(config_dir, &remote_id, client).await?;
    report.changed = true;
    report.message = "设置已推送到云端".to_string();
    Ok(report)
}

/// 把云端设置拉回本机，机器相关字段保持本机那份。
///
/// 云端没有 settings.json 就报错，本地一个字节都不写。
pub async fn pull_settings(
    client: &dyn RemoteStore,
    config_dir: &Path,
    local: &AppSettings,
) -> Result<SettingsSyncReport, String> {
    let (body, etag) = client
        .get(REMOTE_SETTINGS_FILE)
        .await
        .map_err(|_| "云端还没有设置".to_string())?;
    let remote: AppSettingsRemote =
        serde_json::from_str(&body).map_err(|e| format!("[settings] 远端 JSON 解析失败: {e}"))?;
    let mut report = SettingsSyncReport::default();
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, &remote_id);

    let ours =
        serde_json::to_string_pretty(&AppSettingsRemote::from(local)).map_err(|e| e.to_string())?;
    if same_content(&body, &ours) {
        ledger.book(&remote_id).etag = etag;
        ledger.save(config_dir)?;
        report.message = "设置与云端一致".to_string();
        return Ok(report);
    }

    // 走一遍 adopt：远端可能出自老版本客户端，缺的字段按迁移补
    let merged = remote.into_local(Some(local));
    let config = adopt::<AppSettings>(serde_json::to_value(&merged).map_err(|e| e.to_string())?)?;
    save_settings_to(&config_dir.join(SETTINGS_FILE), &config)?;

    // 拉完这份就是我的了：记下令牌，下次推送不要把它当别人的改动
    let book = ledger.book(&remote_id);
    book.etag = etag;
    book.last_synced_at = Utc::now().to_rfc3339();
    ledger.save(config_dir)?;

    report.changed = true;
    report.message = "已从云端拉取设置".to_string();
    Ok(report)
}

/// 列出 `config_dir` 里的设置冲突副本，按产生时间倒序。
pub fn list_conflicts(config_dir: &Path) -> Result<Vec<SettingsConflict>, String> {
    if !config_dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(config_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(ConflictName {
            original,
            provider,
            created_at,
        }) = split_conflict_name(&name)
        else {
            continue;
        };
        // 只认 settings.json 的副本，同目录别的文件不归这里管
        if original != SETTINGS_FILE {
            continue;
        }
        out.push(SettingsConflict {
            name,
            provider,
            created_at,
        });
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

/// 副本文件名 → 绝对路径，只接受 `config_dir` 里 settings.json 的单个副本文件。
fn resolve(config_dir: &Path, name: &str) -> Result<PathBuf, String> {
    let bad = "非法的副本路径".to_string();
    let ConflictName { original, .. } = split_conflict_name(name).ok_or_else(|| bad.clone())?;
    if original != SETTINGS_FILE || name.contains(['/', '\\']) || name.contains("..") {
        return Err(bad);
    }
    Ok(config_dir.join(name))
}

/// 把副本写回 settings.json，成功后删除副本。
///
/// 副本存的是云端形态，经 `into_local` 合并，本机字段保持不变。
pub fn restore_conflict(config_dir: &Path, name: &str, local: &AppSettings) -> Result<(), String> {
    let copy = resolve(config_dir, name)?;
    let body = fs::read_to_string(&copy).map_err(|e| e.to_string())?;
    let remote: AppSettingsRemote =
        serde_json::from_str(&body).map_err(|e| format!("[settings] 副本 JSON 解析失败: {e}"))?;
    let merged = remote.into_local(Some(local));
    let config = adopt::<AppSettings>(serde_json::to_value(&merged).map_err(|e| e.to_string())?)?;
    save_settings_to(&config_dir.join(SETTINGS_FILE), &config)?;
    fs::remove_file(&copy).map_err(|e| e.to_string())
}

/// 删掉一个副本。
pub fn delete_conflict(config_dir: &Path, name: &str) -> Result<(), String> {
    fs::remove_file(resolve(config_dir, name)?).map_err(|e| e.to_string())
}

/// 删掉全部副本，返回删除条数。
pub fn clear_conflicts(config_dir: &Path) -> Result<usize, String> {
    let items = list_conflicts(config_dir)?;
    for item in &items {
        delete_conflict(config_dir, &item.name)?;
    }
    Ok(items.len())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::sync::store::{GetSink, PutProgress, RemoteEntry, TransferOutcome};

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-settings-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 假远端的身份，`MemStore::identity` 回的就是它
    const REMOTE_ID: &str = "fake";

    fn sample() -> AppSettings {
        let mut s = AppSettings::default();
        s.data_dir = r"D:\data".into();
        s.color = "blue".into();
        s.providers.webdav.password = "secret".into();
        s.sync_settings = true;
        s
    }

    /// 可读可写的内存远端。`force_conflict` 让条件写入一律被拒，
    /// 用来走「取回来之后远端又变了」那条分支。
    struct MemStore {
        files: Mutex<HashMap<String, String>>,
        force_conflict: bool,
    }

    impl MemStore {
        fn empty() -> Self {
            Self {
                files: Mutex::new(HashMap::new()),
                force_conflict: false,
            }
        }

        fn with(path: &str, body: &str) -> Self {
            let store = Self::empty();
            store
                .files
                .lock()
                .unwrap()
                .insert(path.to_string(), body.to_string());
            store
        }

        fn body(&self, path: &str) -> Option<String> {
            self.files.lock().unwrap().get(path).cloned()
        }
    }

    impl RemoteStore for MemStore {
        fn identity(&self) -> String {
            REMOTE_ID.to_string()
        }

        fn provider(&self) -> String {
            "fake".to_string()
        }

        fn concurrency(&self) -> usize {
            1
        }

        fn list<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>> {
            Box::pin(async move { Ok(vec![]) })
        }

        fn get<'a>(
            &'a self,
            path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), String>> {
            Box::pin(async move {
                self.files
                    .lock()
                    .unwrap()
                    .get(path)
                    .map(|b| (b.clone(), Some("v1".to_string())))
                    .ok_or_else(|| format!("远端路径不存在：{path}"))
            })
        }

        fn get_into<'a>(
            &'a self,
            path: &'a str,
            sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, String>> {
            Box::pin(async move {
                let body = self
                    .files
                    .lock()
                    .unwrap()
                    .get(path)
                    .cloned()
                    .ok_or_else(|| format!("远端路径不存在：{path}"))?;
                if !sink(body.as_bytes()) {
                    return Ok(TransferOutcome::Aborted);
                }
                Ok(TransferOutcome::Done(Some("v1".to_string())))
            })
        }

        fn put<'a>(
            &'a self,
            path: &'a str,
            body: &'a str,
            expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, String>> {
            Box::pin(async move {
                if expected.is_some() && self.force_conflict {
                    return Ok(PutOutcome::Conflict);
                }
                self.files
                    .lock()
                    .unwrap()
                    .insert(path.to_string(), body.to_string());
                Ok(PutOutcome::Written {
                    etag: Some("v2".to_string()),
                })
            })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, String>> {
            Box::pin(async move { Err("MemStore 不传二进制".to_string()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, String>> {
            Box::pin(async move { Ok(self.files.lock().unwrap().contains_key(path)) })
        }

        fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                self.files.lock().unwrap().remove(path);
                Ok(())
            })
        }
    }

    #[test]
    fn push_without_a_remote_writes_and_leaves_no_copy() {
        let dir = scratch("push-new");
        let store = MemStore::empty();

        let report =
            tauri::async_runtime::block_on(push_settings(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        assert_eq!(report.conflict_copy, None);
        assert!(store.body(REMOTE_SETTINGS_FILE).is_some());
        assert!(list_conflicts(&dir).unwrap().is_empty());
    }

    #[test]
    fn push_leaves_no_copy_when_the_remote_matches() {
        let dir = scratch("push-same");
        let body = serde_json::to_string_pretty(&AppSettingsRemote::from(&sample())).unwrap();
        let store = MemStore::with(REMOTE_SETTINGS_FILE, &body);

        let report =
            tauri::async_runtime::block_on(push_settings(&store, &dir, &sample())).unwrap();

        assert!(!report.changed);
        assert_eq!(report.conflict_copy, None);
        assert!(list_conflicts(&dir).unwrap().is_empty());
    }

    #[test]
    fn push_saves_a_copy_before_overwriting() {
        let dir = scratch("push-backup");
        let store = MemStore::with(REMOTE_SETTINGS_FILE, r#"{"color":"red"}"#);

        let report =
            tauri::async_runtime::block_on(push_settings(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        let copy = report.conflict_copy.expect("覆盖前要留底");
        assert!(
            fs::read_to_string(&copy).unwrap().contains("red"),
            "副本要装着被替换的那份"
        );
        assert_eq!(list_conflicts(&dir).unwrap().len(), 1);
    }

    /// 条件写入被拒时留底后无条件重写一次，推送是用户确认过的覆盖
    #[test]
    fn push_writes_again_when_the_etag_goes_stale() {
        let dir = scratch("push-stale");
        let store = MemStore {
            files: Mutex::new(HashMap::from([(
                REMOTE_SETTINGS_FILE.to_string(),
                r#"{"color":"red"}"#.to_string(),
            )])),
            force_conflict: true,
        };

        let report =
            tauri::async_runtime::block_on(push_settings(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        assert!(report.conflict_copy.is_some());
        assert!(store.body(REMOTE_SETTINGS_FILE).unwrap().contains("blue"));
    }

    /// 覆盖自己上次推的那份不留底，只有别人的改动才留
    #[test]
    fn push_leaves_no_copy_over_its_own_last_upload() {
        let dir = scratch("push-own");
        let store = MemStore::with(REMOTE_SETTINGS_FILE, r#"{"color":"red"}"#);

        // 第一次推送没有台账，照例留一份底
        tauri::async_runtime::block_on(push_settings(&store, &dir, &sample())).unwrap();
        assert_eq!(list_conflicts(&dir).unwrap().len(), 1);

        // 改个偏好再推：远端还是我推的那份，不该再留底
        let mut changed = sample();
        changed.color = "green".into();
        let report = tauri::async_runtime::block_on(push_settings(&store, &dir, &changed)).unwrap();

        assert_eq!(report.conflict_copy, None);
        assert_eq!(list_conflicts(&dir).unwrap().len(), 1);
    }

    /// 每台远端各自的账，换一台不影响另一台
    #[test]
    fn ledger_keeps_one_book_per_remote() {
        let dir = scratch("books");
        let mut ledger = Ledger::load(&dir, "a");
        ledger.book("a").etag = Some("a-1".into());
        ledger.book("b").etag = Some("b-1".into());
        ledger.save(&dir).unwrap();

        let mut a = Ledger::load(&dir, "a");
        assert_eq!(a.book("a").etag.as_deref(), Some("a-1"));
        assert_eq!(a.book("b").etag.as_deref(), Some("b-1"));
        let mut c = Ledger::load(&dir, "c");
        assert_eq!(c.book("a").etag.as_deref(), Some("a-1"), "换回来账还在");
        assert_eq!(c.book("c").etag.as_deref(), None, "没对过账的那台是空的");
    }

    /// 旧版平铺的账不记归属，只能认领给正在用的这台远端
    #[test]
    fn ledger_claims_the_flat_book_for_the_current_remote() {
        let dir = scratch("claim");
        fs::write(
            dir.join(LEDGER_FILE),
            r#"{"etag":"v1","lastSyncedAt":"2026-11-03T00:00:00"}"#,
        )
        .unwrap();

        let mut ledger = Ledger::load(&dir, "nas");
        assert_eq!(ledger.book("nas").etag.as_deref(), Some("v1"));
    }

    /// 清理一台远端只作废它自己的账
    #[test]
    fn delete_remote_settings_keeps_the_other_books() {
        let dir = scratch("keep-books");
        let store = MemStore::with(REMOTE_SETTINGS_FILE, r#"{"color":"red"}"#);
        let mut ledger = Ledger::load(&dir, REMOTE_ID);
        ledger.book("other").etag = Some("o-1".into());
        ledger.save(&dir).unwrap();

        tauri::async_runtime::block_on(delete_remote_settings(&store, &dir)).unwrap();

        let mut reloaded = Ledger::load(&dir, "other");
        assert_eq!(reloaded.book("other").etag.as_deref(), Some("o-1"));
        assert_eq!(reloaded.book(REMOTE_ID).etag.as_deref(), None);
    }

    /// 机器字段不上云，拉回来也别被云端改掉
    #[test]
    fn pull_keeps_machine_fields() {
        let dir = scratch("pull-keep");
        let mut remote = sample();
        remote.color = "red".into();
        remote.data_dir = r"D:\other".into();
        remote.providers.webdav.password = "leak".into();
        remote.sync_settings = false;
        let body = serde_json::to_string_pretty(&AppSettingsRemote::from(&remote)).unwrap();
        let store = MemStore::with(REMOTE_SETTINGS_FILE, &body);

        let report =
            tauri::async_runtime::block_on(pull_settings(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!(written["color"], "red", "偏好要跟着云端走");
        assert_eq!(written["dataDir"], r"D:\data", "数据目录是本机的");
        assert_eq!(
            written["providers"]["webdav"]["password"], "secret",
            "凭据是本机的"
        );
        assert_eq!(written["syncSettings"], true);
    }

    #[test]
    fn pull_reports_a_missing_remote_without_writing() {
        let dir = scratch("pull-none");
        let store = MemStore::empty();

        let err =
            tauri::async_runtime::block_on(pull_settings(&store, &dir, &sample())).unwrap_err();
        assert!(err.contains("云端还没有设置"), "{err}");
        assert!(!dir.join(SETTINGS_FILE).exists(), "本地一个字节都不该写");
    }

    /// 副本是云端形态，恢复时同样只换共享字段
    #[test]
    fn restore_merges_the_copy_and_keeps_machine_fields() {
        let dir = scratch("restore");
        let mut remote = sample();
        remote.color = "red".into();
        let copy = dir.join(format!("{SETTINGS_FILE}.conflict-1719000000"));
        fs::write(
            &copy,
            serde_json::to_string_pretty(&AppSettingsRemote::from(&remote)).unwrap(),
        )
        .unwrap();

        restore_conflict(
            &dir,
            &copy.file_name().unwrap().to_str().unwrap(),
            &sample(),
        )
        .unwrap();

        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!(written["color"], "red");
        assert_eq!(written["providers"]["webdav"]["password"], "secret");
        assert!(!copy.exists(), "恢复完副本要删掉");
    }

    /// 只认 settings.json 的副本，别的文件名不该被这里碰
    #[test]
    fn resolve_rejects_a_foreign_copy_name() {
        let dir = scratch("resolve");
        assert!(resolve(&dir, "cfg.json.conflict-1719").is_err());
        assert!(resolve(&dir, "../settings.json.conflict-1719").is_err());
        assert!(resolve(&dir, "settings.json").is_err());
        assert!(resolve(&dir, &format!("{SETTINGS_FILE}.conflict-1719")).is_ok());
    }

    /// 清空只删副本，正主留着
    #[test]
    fn clear_removes_only_the_copies() {
        let dir = scratch("clear");
        for ts in [1719000000, 1719000001] {
            fs::write(dir.join(format!("{SETTINGS_FILE}.conflict-{ts}")), "{}").unwrap();
        }
        fs::write(dir.join(SETTINGS_FILE), "{}").unwrap();
        fs::write(dir.join("cfg.json.conflict-1719000002"), "{}").unwrap();

        assert_eq!(clear_conflicts(&dir).unwrap(), 2);
        assert!(dir.join(SETTINGS_FILE).exists());
        assert!(dir.join("cfg.json.conflict-1719000002").exists());
    }
}
