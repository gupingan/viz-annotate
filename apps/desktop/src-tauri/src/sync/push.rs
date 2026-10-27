//! 推送编排：本地写入 → 远端。
//!
//! 形态转换只经 `ProjectConfigRemote::from` 之类的 From 实现，本地落盘只经 `persist::write_*`。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::Serialize;

use crate::persist::{read_predict_config, read_project_config, read_record, write_atomic};

use super::remote::{PredictConfigRemote, ProjectConfigRemote};
use super::state::{SyncState, SyncStateEntry};
use super::store::{PutOutcome, RemoteStore};
use super::targets::{SyncKind, SyncTarget, is_sync_enabled, remote_project_dir, sync_targets};
use crate::persist::RECORDS_DIR;

/// 一次推送的结果。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushReport {
    /// 写入成功的远端相对路径，已排序
    pub pushed: Vec<String>,
    /// 其中覆盖了远端不同版本的，旧版已存成本地副本
    pub overwritten: Vec<String>,
    /// 远端内容与本地要写的一致，没有写入的远端相对路径
    pub unchanged: Vec<String>,
    /// 每项形如 `远端路径: 原因`
    pub errors: Vec<String>,
}

/// 远端那份与台账记的版本令牌是否不一致。
///
/// 不一致说明它被改过、被删过，或者从没同步过却凭空多出来。
/// 这几种情况覆盖前要留底。
fn is_conflict(saw: Option<&str>, remote: Option<&str>) -> bool {
    match (saw, remote) {
        (None, None) => false,
        (None, Some(_)) => true,
        (Some(_), None) => true,
        (Some(a), Some(b)) => a != b,
    }
}

/// 远端内容与本地要写的那份是否等价。
///
/// 字节相同，或者都是 JSON 且解析后相同。排版差异不是版本差异，
/// 为它留底没有意义。
fn same_content(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    match (
        serde_json::from_str::<serde_json::Value>(a),
        serde_json::from_str::<serde_json::Value>(b),
    ) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// 把本地文件序列化成云端形态，机器相关字段在这一步被丢掉。
fn serialize(target: &SyncTarget) -> Result<String, String> {
    match &target.kind {
        SyncKind::Config => {
            let cfg = read_project_config(&target.local)?;
            serde_json::to_string_pretty(&ProjectConfigRemote::from(&cfg))
                .map_err(|e| e.to_string())
        }
        SyncKind::Predict => {
            let cfg = read_predict_config(&target.local)?;
            serde_json::to_string_pretty(&PredictConfigRemote::from(&cfg))
                .map_err(|e| e.to_string())
        }
        SyncKind::Record { .. } => {
            let record = read_record(&target.local)?;
            serde_json::to_string_pretty(&record).map_err(|e| e.to_string())
        }
    }
}

/// 把远端那份存成本地副本，覆盖前留底。
///
/// 副本名 `<原名>.conflict-<秒级时间戳>`，落在 `sync_targets` 的白名单之外，
/// 不会再被推上去。内容是云端形态的原样字节。
fn save_conflict_copy(target: &SyncTarget, remote_body: &str) -> Result<(), String> {
    let ts = Utc::now().timestamp();
    let copy = PathBuf::from(format!("{}.conflict-{ts}", target.local.display()));
    write_atomic(&copy, remote_body)
}

/// 写一个文件，返回 (新版本令牌, 是否覆盖了远端的不同版本)。
///
/// `expected` 是条件写入要对上的版本令牌，用列表刚拿到的那个，不是台账里的旧值。
/// 条件写入被拒说明列表之后远端又变了：留底后无条件重写一次，
/// 推送本身是用户明确确认过的覆盖操作。
async fn put_file(
    client: &dyn RemoteStore,
    target: &SyncTarget,
    body: &str,
    expected: Option<&str>,
) -> Result<(Option<String>, bool), String> {
    match client.put(&target.remote, body, expected).await? {
        PutOutcome::Written { etag } => Ok((etag, false)),
        PutOutcome::Conflict => {
            let (old, _) = client.get(&target.remote).await?;
            let replaced = !same_content(&old, body);
            if replaced {
                save_conflict_copy(target, &old)?;
            }
            match client.put(&target.remote, body, None).await? {
                PutOutcome::Written { etag } => Ok((etag, replaced)),
                PutOutcome::Conflict => Err("服务端连续拒绝写入".to_string()),
            }
        }
    }
}

/// 把一个项目的本地内容推到云端。
///
/// 推送就是覆盖，用户在确认框里已经同意。远端若与上次同步的版本不同，
/// 覆盖前会把它存成本地副本；留不下副本就不覆盖。
/// `cloud_sync` 关着时一个文件都不出。
pub async fn push_project(
    client: &dyn RemoteStore,
    projects_dir: &Path,
    project: &str,
    include_predict: bool,
) -> Result<PushReport, String> {
    if !is_sync_enabled(projects_dir, project) {
        return Err(format!("项目「{project}」未开启云同步"));
    }

    let mut report = PushReport::default();
    let targets = sync_targets(projects_dir, project, include_predict)?;
    if targets.is_empty() {
        return Ok(report);
    }

    // 目录由写入产生，缺的从 base 一层层补下来
    let remote_dir = remote_project_dir(project);
    let wants_records = targets
        .iter()
        .any(|t| matches!(t.kind, SyncKind::Record { .. }));
    let records_rel = format!("{remote_dir}/{RECORDS_DIR}");
    let deepest = if wants_records {
        records_rel.as_str()
    } else {
        remote_dir.as_str()
    };
    client.ensure_dir(deepest).await?;

    // 远端现状：留底判定与条件写入都用它。
    // 目录还没建出来是常事（第一次推送），那种情况没有东西可比，也就没什么可救
    let mut remote_etag: HashMap<String, Option<String>> = HashMap::new();
    if client.exists(&remote_dir).await? {
        for e in client.list(&remote_dir).await? {
            remote_etag.insert(e.path, e.etag);
        }
        if wants_records {
            for e in client.list(&records_rel).await? {
                remote_etag.insert(e.path, e.etag);
            }
        }
    }

    let project_dir = projects_dir.join(project);
    let mut state = SyncState::load(&project_dir)?;

    for target in targets {
        let saw = state
            .entries
            .get(&target.remote)
            .and_then(|e| e.etag.as_deref());
        let now = remote_etag.get(&target.remote).and_then(|e| e.as_deref());

        let body = match serialize(&target) {
            Ok(b) => b,
            Err(e) => {
                report.errors.push(format!("{}: {}", target.remote, e));
                continue;
            }
        };

        // 版本令牌对不上时把远端那份读回来比内容：台账记的令牌经常与列表不一致，
        // 只凭它判冲突会给没动过的文件留下一堆副本
        let mut old: Option<String> = None;
        if now.is_some() && is_conflict(saw, now) {
            match client.get(&target.remote).await {
                Ok((remote_body, _)) => old = Some(remote_body),
                Err(e) => {
                    report.errors.push(format!("{}: {}", target.remote, e));
                    continue;
                }
            }
        }

        // 内容已经一样：不留副本，也不必再写一遍，台账对齐到远端当前版本即可
        if old.as_deref().is_some_and(|o| same_content(o, &body)) {
            state.entries.insert(
                target.remote.clone(),
                SyncStateEntry {
                    etag: now.map(str::to_string),
                    last_synced_at: Utc::now().to_rfc3339(),
                },
            );
            report.unchanged.push(target.remote.clone());
            continue;
        }

        let replacing = old.is_some();
        if let Some(old) = old {
            if let Err(e) = save_conflict_copy(&target, &old) {
                // 留不下副本就不覆盖，否则远端那份就真没了
                report.errors.push(format!("{}: {}", target.remote, e));
                continue;
            }
        }

        match put_file(client, &target, &body, now).await {
            Ok((etag, raced)) => {
                report.pushed.push(target.remote.clone());
                if replacing || raced {
                    report.overwritten.push(target.remote.clone());
                }
                state.entries.insert(
                    target.remote.clone(),
                    SyncStateEntry {
                        etag,
                        last_synced_at: Utc::now().to_rfc3339(),
                    },
                );
            }
            Err(e) => report.errors.push(format!("{}: {}", target.remote, e)),
        }
    }

    report.pushed.sort();
    report.overwritten.sort();
    report.unchanged.sort();
    report.errors.sort();

    if report.pushed.is_empty() && report.unchanged.is_empty() {
        return Ok(report);
    }

    // 台账只与列表结果比较，写入后再列一次，把推过的记成列表里的那个值。
    // PUT 的响应经常不带 ETag，记它的话下次每个文件都会被判成冲突
    if !report.pushed.is_empty() {
        let mut dirs = vec![remote_dir.clone()];
        if wants_records {
            dirs.push(records_rel.clone());
        }
        let mut after: HashMap<String, Option<String>> = HashMap::new();
        for dir in &dirs {
            // 列不出来就留着 PUT 返回的值，下次推送时内容比对兜底
            if let Ok(entries) = client.list(dir).await {
                for e in entries {
                    after.insert(e.path, e.etag);
                }
            }
        }
        for p in &report.pushed {
            if let Some(Some(etag)) = after.get(p) {
                if let Some(entry) = state.entries.get_mut(p) {
                    entry.etag = Some(etag.clone());
                }
            }
        }
    }

    state.save(&project_dir)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::fs;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, Ordering};

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::models::{CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig, Task};
    use crate::persist::{project_cfg_path, write_project_config};
    use crate::sync::store::{GetSink, PutProgress, RemoteEntry, TransferOutcome};

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-push-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn write_test_cfg(dir: &Path, project: &str) {
        let cfg = ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            name: project.to_string(),
            task: Task::Detect,
            labels: vec![],
            image_dir: r"D:\pics".into(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync: true,
            sync_predict: false,
        };
        write_project_config(&project_cfg_path(dir, project), &cfg).unwrap();
    }

    /// 找项目目录下某个文件的副本，名字形如 `<file_name>.conflict-<ts>`
    fn find_conflict_copy(dir: &Path, project: &str, file_name: &str) -> Option<PathBuf> {
        let prefix = format!("{file_name}.conflict-");
        fs::read_dir(dir.join(project))
            .ok()?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
            })
    }

    /// 往台账里写一条记录
    fn seed_ledger(dir: &Path, project: &str, remote: &str, etag: &str) {
        let mut state = SyncState::default();
        state.entries.insert(
            remote.to_string(),
            SyncStateEntry {
                etag: Some(etag.into()),
                last_synced_at: String::new(),
            },
        );
        state.save(&dir.join(project)).unwrap();
    }

    #[derive(Default)]
    struct State {
        files: HashMap<String, Vec<u8>>,
        etags: HashMap<String, String>,
        dirs: BTreeSet<String>,
    }

    /// 内存远端，带版本令牌。
    struct FakeStore {
        state: Mutex<State>,
        seq: Mutex<u64>,
        /// 条件写入一律拒绝，模拟列表到写入之间远端又变了
        fail_conditional: AtomicBool,
        /// 写入成功但不给版本令牌，模拟 AList 这类 PUT 不带 ETag 的服务器
        omit_etag: AtomicBool,
    }

    impl FakeStore {
        fn new() -> Self {
            Self {
                state: Mutex::new(State::default()),
                seq: Mutex::new(0),
                fail_conditional: AtomicBool::new(false),
                omit_etag: AtomicBool::new(false),
            }
        }

        /// 之后所有带版本令牌的写入都被拒
        fn fail_conditional_puts(&self) {
            self.fail_conditional.store(true, Ordering::Relaxed);
        }

        /// 之后的写入不再返回版本令牌
        fn omit_put_etag(&self) {
            self.omit_etag.store(true, Ordering::Relaxed);
        }

        /// 预置一份远端内容
        fn seed(&self, path: &str, body: &str, etag: &str) {
            let mut s = self.state.lock().unwrap();
            s.files.insert(path.to_string(), body.as_bytes().to_vec());
            s.etags.insert(path.to_string(), etag.to_string());
        }

        fn body(&self, path: &str) -> Option<String> {
            self.state
                .lock()
                .unwrap()
                .files
                .get(path)
                .and_then(|v| String::from_utf8(v.clone()).ok())
        }

        /// 确保目录存在，缺的上级一起建
        fn ensure_dir_sync(&self, dir: &str) -> Result<(), String> {
            let mut s = self.state.lock().unwrap();
            s.dirs.insert(String::new());
            let mut level = String::new();
            for seg in dir.trim_matches('/').split('/').filter(|x| !x.is_empty()) {
                if !level.is_empty() {
                    level.push('/');
                }
                level.push_str(seg);
                s.dirs.insert(level.clone());
            }
            Ok(())
        }

        fn list_sync(&self, dir: &str) -> Result<Vec<RemoteEntry>, String> {
            let prefix = if dir.is_empty() {
                String::new()
            } else {
                format!("{dir}/")
            };
            let s = self.state.lock().unwrap();
            let mut files = vec![];
            let mut dirs: BTreeSet<String> = BTreeSet::new();
            for key in s.files.keys() {
                let Some(rest) = key.strip_prefix(prefix.as_str()) else {
                    continue;
                };
                match rest.split_once('/') {
                    Some((head, _)) => {
                        dirs.insert(head.to_string());
                    }
                    None => files.push(RemoteEntry {
                        path: key.clone(),
                        is_dir: false,
                        etag: s.etags.get(key).cloned(),
                        content_length: None,
                        modified: None,
                    }),
                }
            }
            // 对不存在的集合 PROPFIND 会 404。目录是 mkdir 建出来的，空的也算存在
            let exists = s.dirs.contains(dir.trim_end_matches('/'));
            if files.is_empty() && dirs.is_empty() && !prefix.is_empty() && !exists {
                return Err(format!("远端路径不存在：{dir}"));
            }
            files.extend(dirs.into_iter().map(|head| RemoteEntry {
                path: format!("{prefix}{head}"),
                is_dir: true,
                etag: None,
                content_length: None,
                modified: None,
            }));
            Ok(files)
        }

        fn get_sync(&self, path: &str) -> Result<(String, Option<String>), String> {
            let s = self.state.lock().unwrap();
            let bytes = s
                .files
                .get(path)
                .ok_or_else(|| format!("远端路径不存在：{path}"))?;
            let text = String::from_utf8(bytes.clone()).map_err(|e| e.to_string())?;
            Ok((text, s.etags.get(path).cloned()))
        }

        fn put_sync(
            &self,
            path: &str,
            body: &str,
            expected: Option<&str>,
        ) -> Result<PutOutcome, String> {
            let mut s = self.state.lock().unwrap();
            if expected.is_some() && self.fail_conditional.load(Ordering::Relaxed) {
                return Ok(PutOutcome::Conflict);
            }
            let cur = s.etags.get(path).cloned();
            if let Some(want) = expected {
                if cur.as_deref() != Some(want) {
                    return Ok(PutOutcome::Conflict);
                }
            }
            let mut seq = self.seq.lock().unwrap();
            *seq += 1;
            let etag = format!("v{seq}");
            s.files.insert(path.to_string(), body.as_bytes().to_vec());
            s.etags.insert(path.to_string(), etag.clone());
            let reported = if self.omit_etag.load(Ordering::Relaxed) {
                None
            } else {
                Some(etag)
            };
            Ok(PutOutcome::Written { etag: reported })
        }
    }

    impl RemoteStore for FakeStore {
        fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>> {
            Box::pin(async move { self.list_sync(dir) })
        }

        fn get<'a>(
            &'a self,
            path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), String>> {
            Box::pin(async move { self.get_sync(path) })
        }

        fn get_into<'a>(
            &'a self,
            path: &'a str,
            sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, String>> {
            Box::pin(async move {
                let (bytes, etag) = {
                    let s = self.state.lock().unwrap();
                    let b = s
                        .files
                        .get(path)
                        .ok_or_else(|| format!("远端路径不存在：{path}"))?;
                    (b.clone(), s.etags.get(path).cloned())
                };
                if sink(&bytes) {
                    Ok(TransferOutcome::Done(etag))
                } else {
                    Ok(TransferOutcome::Aborted)
                }
            })
        }

        fn put<'a>(
            &'a self,
            path: &'a str,
            body: &'a str,
            expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, String>> {
            Box::pin(async move { self.put_sync(path, body, expected) })
        }

        fn put_bytes<'a>(
            &'a self,
            path: &'a str,
            body: &'a [u8],
            progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, String>> {
            Box::pin(async move {
                if !progress(body.len() as u64, body.len() as u64) {
                    return Ok(TransferOutcome::Aborted);
                }
                let mut s = self.state.lock().unwrap();
                let mut seq = self.seq.lock().unwrap();
                *seq += 1;
                let etag = format!("v{seq}");
                s.files.insert(path.to_string(), body.to_vec());
                s.etags.insert(path.to_string(), etag.clone());
                Ok(TransferOutcome::Done(PutOutcome::Written {
                    etag: Some(etag),
                }))
            })
        }

        fn ensure_dir<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { self.ensure_dir_sync(dir) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, String>> {
            Box::pin(async move {
                let s = self.state.lock().unwrap();
                Ok(s.files.contains_key(path) || s.dirs.contains(path.trim_end_matches('/')))
            })
        }

        fn remove<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                let mut s = self.state.lock().unwrap();
                let prefix = format!("{}/", dir.trim_end_matches('/'));
                s.files.retain(|k, _| !k.starts_with(&prefix) && k != dir);
                s.etags.retain(|k, _| !k.starts_with(&prefix) && k != dir);
                s.dirs.retain(|k| !k.starts_with(&prefix) && k != dir);
                Ok(())
            })
        }

        fn rename<'a>(&'a self, _from: &'a str, _to: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Err("FakeStore 不支持改名".to_string()) })
        }
    }

    /// 上云的只能是云端形态，机器字段在序列化那一步就该没了
    #[test]
    fn push_writes_cloud_shape_without_machine_fields() {
        let dir = scratch_dir("shape");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.pushed, vec!["projects/demo/cfg.json"]);
        assert!(report.overwritten.is_empty());
        let body = store.body("projects/demo/cfg.json").unwrap();
        assert!(body.contains("\"labels\""));
        assert!(!body.contains("image_dir"), "{body}");
        assert!(!body.contains("cloud_sync"), "{body}");
    }

    /// 推送就是覆盖，但远端旧版要留底
    #[test]
    fn push_overwrites_and_keeps_backup_of_remote() {
        let dir = scratch_dir("backup");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        store.seed("projects/demo/cfg.json", r#"{"labels":[]}"#, "v-old");

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.pushed, vec!["projects/demo/cfg.json"]);
        assert_eq!(report.overwritten, vec!["projects/demo/cfg.json"]);
        assert_ne!(store.body("projects/demo/cfg.json").unwrap(), r#"{"labels":[]}"#);

        let copy = find_conflict_copy(&dir, "demo", "cfg.json").expect("应该留下远端旧版的副本");
        assert_eq!(fs::read_to_string(&copy).unwrap(), r#"{"labels":[]}"#);
    }

    /// 条件写入要用列表拿到的当前版本，不是台账里的旧值，否则必然 412
    #[test]
    fn push_uses_current_etag_not_ledger() {
        let dir = scratch_dir("ifmatch");
        write_test_cfg(&dir, "demo");
        seed_ledger(&dir, "demo", "projects/demo/cfg.json", "v-old");

        let store = FakeStore::new();
        store.seed("projects/demo/cfg.json", "{}", "v-new");

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert_eq!(report.pushed, vec!["projects/demo/cfg.json"]);
    }

    #[test]
    fn is_conflict_covers_the_five_cases() {
        assert!(!is_conflict(None, None), "从没同步过，远端也没有");
        assert!(is_conflict(None, Some("v")), "从没同步过但远端已有");
        assert!(is_conflict(Some("v"), None), "上次同步过但远端没了");
        assert!(is_conflict(Some("a"), Some("b")), "版本对不上");
        assert!(!is_conflict(Some("a"), Some("a")), "一致");
    }

    /// 远端那份已经没了，没有旧版可救，重建时不留副本
    #[test]
    fn push_recreates_deleted_remote_without_backup() {
        let dir = scratch_dir("resurrect");
        write_test_cfg(&dir, "demo");
        seed_ledger(&dir, "demo", "projects/demo/cfg.json", "v-old");
        let store = FakeStore::new();

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.pushed, vec!["projects/demo/cfg.json"]);
        assert!(report.overwritten.is_empty(), "远端没有旧版，不算覆盖");
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_none(),
            "没什么可留的"
        );
    }

    /// 条件写入被拒说明列表之后远端又变了：留底后无条件重写一次
    #[test]
    fn push_retries_unconditionally_when_if_match_fails() {
        let dir = scratch_dir("retry");
        write_test_cfg(&dir, "demo");
        // 台账与远端一致，预检不判冲突，走条件写入那条路
        seed_ledger(&dir, "demo", "projects/demo/cfg.json", "v-1");
        let store = FakeStore::new();
        store.seed("projects/demo/cfg.json", r#"{"labels":[]}"#, "v-1");
        store.fail_conditional_puts();

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert_eq!(report.pushed, vec!["projects/demo/cfg.json"]);
        assert_eq!(report.overwritten, vec!["projects/demo/cfg.json"]);
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_some(),
            "覆盖前要留底"
        );
    }

    /// 台账里的版本令牌与远端对不上但内容一样：没有东西可救，不留副本也不重写
    #[test]
    fn push_skips_when_remote_content_is_already_the_same() {
        let dir = scratch_dir("unchanged");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        // 台账被别的版本令牌盖过，远端内容并没有变
        seed_ledger(&dir, "demo", "projects/demo/cfg.json", "v-stale");

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert_eq!(report.unchanged, vec!["projects/demo/cfg.json"]);
        assert!(report.pushed.is_empty(), "{:?}", report.pushed);
        assert!(report.overwritten.is_empty());
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_none(),
            "内容一样，没什么可留的"
        );
        // 台账对齐到远端当前版本，下次不再走读回比对那条路
        let state = SyncState::load(&dir.join("demo")).unwrap();
        assert_eq!(
            state.entries["projects/demo/cfg.json"].etag.as_deref(),
            Some("v1"),
            "台账记的必须是列表给的值"
        );
    }

    /// PUT 不返回版本令牌时，台账要以写入后的列表为准。
    /// 记 PUT 那个空值的话，下次推送每个文件都会被判成冲突并留下副本。
    #[test]
    fn push_records_listing_etag_when_put_returns_none() {
        let dir = scratch_dir("noetag");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        store.omit_put_etag();

        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        let state = SyncState::load(&dir.join("demo")).unwrap();
        assert_eq!(state.entries["projects/demo/cfg.json"].etag.as_deref(), Some("v1"));

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_none(),
            "内容没变不该反复留副本"
        );
    }

    /// 排版差异不是版本差异
    #[test]
    fn same_content_ignores_json_formatting() {
        assert!(same_content("{}", "{}"));
        assert!(same_content(r#"{"a":1,"b":2}"#, "{\n  \"b\": 2,\n  \"a\": 1\n}"));
        assert!(!same_content(r#"{"a":1}"#, r#"{"a":2}"#));
        assert!(!same_content("a", "b"), "不是 JSON 就按字节比");
    }
}
