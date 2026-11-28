//! 推送编排：本地写入 → 远端。
//!
//! 形态转换只经 [`cloud_body`]，本地落盘只经 `persist::write_*`。

use std::collections::HashMap;
use std::path::Path;

use chrono::Utc;
use serde::Serialize;

use crate::models::{AppError, ReportError};
use crate::persist::{RECORDS_DIR, merge_deleted};

use crate::sync::store::{PutOutcome, RemoteStore};
use crate::sync::{PushMode, same_content, save_copy};

use super::state::{SyncState, SyncStateEntry, cloud_body_hash};
use super::targets::{
    SyncKind, SyncTarget, cloud_body, is_sync_enabled, remote_project_dir, sync_targets,
};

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
    /// 云端自上次同步后被别的设备改过，本次没有覆盖的远端相对路径
    ///
    /// 只有自动推送会填它：要不要覆盖别人改过的东西是人的决定。
    pub remote_changed: Vec<String>,
    /// 每项是出错的远端相对路径与原因
    pub errors: Vec<ReportError>,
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
) -> Result<(Option<String>, bool), AppError> {
    match client.put(&target.remote, body, expected).await? {
        PutOutcome::Written { etag } => Ok((etag, false)),
        PutOutcome::Conflict => {
            let (old, _) = client.get(&target.remote).await?;
            let replaced = !same_content(&old, body);
            if replaced {
                save_copy(&target.local, &old, &client.provider())?;
            }
            match client.put(&target.remote, body, None).await? {
                PutOutcome::Written { etag } => Ok((etag, replaced)),
                PutOutcome::Conflict => Err(AppError::new("sync.writeRefused")),
            }
        }
    }
}

/// 把一个项目的本地内容推到云端（手动）。
///
/// 推送就是覆盖，用户在确认框里已经同意。远端若与上次同步的版本不同，
/// 覆盖前会把它存成本地副本；留不下副本就不覆盖。
/// `cloud_sync` 关着时一个文件都不出。
pub async fn push_project(
    client: &dyn RemoteStore,
    projects_dir: &Path,
    project_id: &str,
    include_predict: bool,
) -> Result<PushReport, AppError> {
    run_push(
        client,
        projects_dir,
        project_id,
        include_predict,
        PushMode::Manual,
    )
    .await
}

/// 自动推送：只写「本地改过、云端没被动过」的那些。
///
/// 云端被别的设备改过时一个字节都不写，只报进 [`PushReport::remote_changed`]。
/// `cloud_sync` 关着时一个文件都不出。
pub async fn auto_push_project(
    client: &dyn RemoteStore,
    projects_dir: &Path,
    project_id: &str,
    include_predict: bool,
) -> Result<PushReport, AppError> {
    run_push(
        client,
        projects_dir,
        project_id,
        include_predict,
        PushMode::Auto,
    )
    .await
}

async fn run_push(
    client: &dyn RemoteStore,
    projects_dir: &Path,
    project_id: &str,
    include_predict: bool,
    mode: PushMode,
) -> Result<PushReport, AppError> {
    if !is_sync_enabled(projects_dir, project_id) {
        return Err(AppError::with(
            "sync.projectCloudSyncOff",
            serde_json::json!({ "projectId": project_id }),
        ));
    }
    // 远端那份的身份先验一遍，不验就把别的项目的副本覆盖了
    crate::sync::check_remote_id(client, project_id).await?;

    let mut report = PushReport::default();
    let targets = sync_targets(projects_dir, project_id, include_predict)?;
    if targets.is_empty() {
        return Ok(report);
    }

    // 目录由写入产生，缺的从 base 一层层补下来
    let remote_dir = remote_project_dir(project_id);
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

    let project_dir = projects_dir.join(project_id);
    let remote_id = client.identity();
    let mut state = SyncState::load(&project_dir, &remote_id)?;

    // 墓碑清单先合并再推：两台机器各删各的，取并集才不会互相盖掉
    let deleted = if let Some(t) = targets
        .iter()
        .find(|t| matches!(t.kind, SyncKind::Tombstones))
    {
        let remote_body = client.get(&t.remote).await.ok().map(|(b, _)| b);
        merge_deleted(&t.local, remote_body.as_deref())?
    } else {
        Default::default()
    };

    for target in targets {
        // 清单里的记录不推：删了就别再送回云端
        if let SyncKind::Record { image_filename } = &target.kind {
            if deleted.deleted.contains_key(image_filename) {
                continue;
            }
        }
        let entry = state.entries.get(&target.remote);
        let saw = state.etag(&remote_id, &target.remote);
        let now = remote_etag.get(&target.remote).and_then(|e| e.as_deref());
        let on_remote = remote_etag.contains_key(&target.remote);

        let body = match cloud_body(&target) {
            Ok(b) => b,
            Err(e) => {
                report.errors.push(ReportError { path: target.remote.clone(), error: e });
                continue;
            }
        };
        let body_hash = cloud_body_hash(&body);
        let local_clean = entry.and_then(|e| e.body_hash.as_deref()) == Some(body_hash.as_str());
        // 两边都拿得出同一个令牌才证明得了远端没动过。拿不出令牌就当它动过，
        // 宁可多读一次也不能盲覆盖
        let remote_unchanged = matches!((saw, now), (Some(a), Some(b)) if a == b);

        // 两边都没动：一个请求都不发
        if on_remote && remote_unchanged && local_clean {
            report.unchanged.push(target.remote.clone());
            continue;
        }
        // 别的设备改过云端：自动推送只报不写
        if on_remote && !remote_unchanged && mode == PushMode::Auto {
            report.remote_changed.push(target.remote.clone());
            continue;
        }

        // 版本令牌对不上时把远端那份读回来比内容：台账记的令牌经常与列表不一致，
        // 只凭它判冲突会给没动过的文件留下一堆副本
        let mut old: Option<String> = None;
        if on_remote && !remote_unchanged {
            match client.get(&target.remote).await {
                Ok((remote_body, _)) => old = Some(remote_body),
                Err(e) => {
                    report.errors.push(ReportError { path: target.remote.clone(), error: e });
                    continue;
                }
            }
        }

        // 内容已经一样：不留副本，也不必再写一遍，台账对齐到远端当前版本即可
        if old.as_deref().is_some_and(|o| same_content(o, &body)) {
            state.set_etag(&remote_id, &target.remote, now.map(str::to_string));
            state.entries.insert(
                target.remote.clone(),
                SyncStateEntry {
                    body_hash: Some(body_hash.clone()),
                    deleted_at: None,
                    last_synced_at: Utc::now().to_rfc3339(),
                },
            );
            report.unchanged.push(target.remote.clone());
            continue;
        }

        let replacing = old.is_some();
        if let Some(old) = old {
            // 留不下副本就不覆盖，否则远端那份就真没了
            if let Err(e) = save_copy(&target.local, &old, &client.provider()) {
                report.errors.push(ReportError { path: target.remote.clone(), error: e });
                continue;
            }
        }

        match put_file(client, &target, &body, now).await {
            Ok((etag, raced)) => {
                report.pushed.push(target.remote.clone());
                if replacing || raced {
                    report.overwritten.push(target.remote.clone());
                }
                state.set_etag(&remote_id, &target.remote, etag);
                state.entries.insert(
                    target.remote.clone(),
                    SyncStateEntry {
                        body_hash: Some(body_hash.clone()),
                        deleted_at: None,
                        last_synced_at: Utc::now().to_rfc3339(),
                    },
                );
            }
            Err(e) => {
                report.errors.push(ReportError { path: target.remote.clone(), error: e })
            }
        }
    }

    report.pushed.sort();
    report.overwritten.sort();
    report.unchanged.sort();
    report.remote_changed.sort();
    report.errors.sort_by(|a, b| a.path.cmp(&b.path));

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
                state.set_etag(&remote_id, p, Some(etag.clone()));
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
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::models::{AppError, CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig, Task};
    use crate::persist::{
        project_cfg_path, project_deleted_path, project_records_dir, read_project_config,
        write_project_config,
    };
    use crate::sync::store::{ERR_MISSING, GetSink, PutProgress, RemoteEntry, TransferOutcome};

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-push-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn write_test_cfg(dir: &Path, project_id: &str) {
        let cfg = ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            id: project_id.to_string(),
            name: project_id.to_string(),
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
        write_project_config(&project_cfg_path(dir, project_id), &cfg).unwrap();
    }

    /// 找项目目录下某个文件的副本，名字形如 `<file_name>.conflict-<ts>`
    fn find_conflict_copy(dir: &Path, project_id: &str, file_name: &str) -> Option<PathBuf> {
        let prefix = format!("{file_name}.conflict-");
        fs::read_dir(dir.join(project_id))
            .ok()?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
            })
    }

    /// 假远端的身份，`FakeStore::identity` 回的就是它
    const REMOTE_ID: &str = "fake";

    /// 往台账里写一条版本令牌
    fn seed_ledger(dir: &Path, project_id: &str, remote: &str, etag: &str) {
        let mut state = SyncState::default();
        state.set_etag(REMOTE_ID, remote, Some(etag.into()));
        state.save(&dir.join(project_id)).unwrap();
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
        /// 列表也不给版本令牌，模拟无令牌可比的服务器
        omit_list_etag: AtomicBool,
        gets: AtomicUsize,
        puts: AtomicUsize,
    }

    impl FakeStore {
        fn new() -> Self {
            Self {
                state: Mutex::new(State::default()),
                seq: Mutex::new(0),
                fail_conditional: AtomicBool::new(false),
                omit_etag: AtomicBool::new(false),
                omit_list_etag: AtomicBool::new(false),
                gets: AtomicUsize::new(0),
                puts: AtomicUsize::new(0),
            }
        }

        /// 已经发出的读、写次数。跳过分支的断言靠它。
        fn counts(&self) -> (usize, usize) {
            (
                self.gets.load(Ordering::Relaxed),
                self.puts.load(Ordering::Relaxed),
            )
        }

        fn reset_counts(&self) {
            self.gets.store(0, Ordering::Relaxed);
            self.puts.store(0, Ordering::Relaxed);
        }

        /// 之后的列表不再返回版本令牌
        fn omit_list_etags(&self) {
            self.omit_list_etag.store(true, Ordering::Relaxed);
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
        fn ensure_dir_sync(&self, dir: &str) -> Result<(), AppError> {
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

        fn list_sync(&self, dir: &str) -> Result<Vec<RemoteEntry>, AppError> {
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
                        etag: if self.omit_list_etag.load(Ordering::Relaxed) {
                            None
                        } else {
                            s.etags.get(key).cloned()
                        },
                        content_length: None,
                        modified: None,
                    }),
                }
            }
            // 对不存在的集合 PROPFIND 会 404。目录是 mkdir 建出来的，空的也算存在
            let exists = s.dirs.contains(dir.trim_end_matches('/'));
            if files.is_empty() && dirs.is_empty() && !prefix.is_empty() && !exists {
                return Err(AppError::new(ERR_MISSING));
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

        fn get_sync(&self, path: &str) -> Result<(String, Option<String>), AppError> {
            let s = self.state.lock().unwrap();
            let bytes = s
                .files
                .get(path)
                .ok_or_else(|| AppError::new(ERR_MISSING))?;
            let text = String::from_utf8(bytes.clone()).map_err(|e| e.to_string())?;
            Ok((text, s.etags.get(path).cloned()))
        }

        fn put_sync(
            &self,
            path: &str,
            body: &str,
            expected: Option<&str>,
        ) -> Result<PutOutcome, AppError> {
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
        fn identity(&self) -> String {
            REMOTE_ID.to_string()
        }

        fn provider(&self) -> String {
            "fake".to_string()
        }

        fn concurrency(&self) -> usize {
            1
        }

        fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>> {
            Box::pin(async move { self.list_sync(dir) })
        }

        fn get<'a>(
            &'a self,
            path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
            Box::pin(async move {
                self.gets.fetch_add(1, Ordering::Relaxed);
                self.get_sync(path)
            })
        }

        fn get_into<'a>(
            &'a self,
            path: &'a str,
            sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>> {
            Box::pin(async move {
                let (bytes, etag) = {
                    let s = self.state.lock().unwrap();
                    let b = s
                        .files
                        .get(path)
                        .ok_or_else(|| AppError::new(ERR_MISSING))?;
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
        ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
            Box::pin(async move {
                self.puts.fetch_add(1, Ordering::Relaxed);
                self.put_sync(path, body, expected)
            })
        }

        fn put_bytes<'a>(
            &'a self,
            path: &'a str,
            body: &'a [u8],
            progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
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

        fn ensure_dir<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { self.ensure_dir_sync(dir) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
            Box::pin(async move {
                let s = self.state.lock().unwrap();
                Ok(s.files.contains_key(path) || s.dirs.contains(path.trim_end_matches('/')))
            })
        }

        fn remove<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move {
                let mut s = self.state.lock().unwrap();
                let prefix = format!("{}/", dir.trim_end_matches('/'));
                s.files.retain(|k, _| !k.starts_with(&prefix) && k != dir);
                s.etags.retain(|k, _| !k.starts_with(&prefix) && k != dir);
                s.dirs.retain(|k| !k.starts_with(&prefix) && k != dir);
                Ok(())
            })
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
        assert_ne!(
            store.body("projects/demo/cfg.json").unwrap(),
            r#"{"labels":[]}"#
        );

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

    /// 远端那份已经没了，没有旧版可救，重建时不留副本
    /// 清单里的记录不推：删了就别再送回云端
    #[test]
    fn push_skips_a_record_listed_in_the_manifest() {
        let dir = scratch_dir("skip-deleted");
        write_test_cfg(&dir, "demo");
        let records = project_records_dir(&dir, "demo");
        fs::create_dir_all(&records).unwrap();
        let rec = |img: &str| {
            format!(
                r#"{{"image_filename":"{img}","image_width":10,"image_height":10,"annotations":[]}}"#
            )
        };
        fs::write(records.join("a.jpg.json"), rec("a.jpg")).unwrap();
        fs::write(records.join("b.jpg.json"), rec("b.jpg")).unwrap();
        fs::write(
            project_deleted_path(&dir, "demo"),
            r#"{"version":1,"deleted":{"a.jpg":"2026-11-06T10:00:00.000Z"}}"#,
        )
        .unwrap();
        let store = FakeStore::new();

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert!(
            store.body("projects/demo/records/a.jpg.json").is_none(),
            "已删的不该被推上去"
        );
        assert!(
            store.body("projects/demo/records/b.jpg.json").is_some(),
            "没删的照常推"
        );
    }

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
        let state = SyncState::load(&dir.join("demo"), REMOTE_ID).unwrap();
        assert_eq!(
            state.etag(REMOTE_ID, "projects/demo/cfg.json"),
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

        let state = SyncState::load(&dir.join("demo"), REMOTE_ID).unwrap();
        assert_eq!(state.etag(REMOTE_ID, "projects/demo/cfg.json"), Some("v1"));

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_none(),
            "内容没变不该反复留副本"
        );
    }

    /// 只动机器相关字段：云端形态一个字都不变，脏标记不该动
    fn touch_machine_fields(dir: &Path, project_id: &str) {
        let path = project_cfg_path(dir, project_id);
        let mut cfg = read_project_config(&path).unwrap();
        cfg.image_dir = r"E:\other".into();
        cfg.last_active_image = Some("b.jpg".into());
        cfg.last_used_at = Some("2026-11-02T00:00:00".into());
        write_project_config(&path, &cfg).unwrap();
    }

    /// 两边都没动：一次请求都不发
    #[test]
    fn push_sends_no_request_when_neither_side_moved() {
        let dir = scratch_dir("no-request");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        store.reset_counts();
        let report =
            tauri::async_runtime::block_on(auto_push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert_eq!(report.unchanged, vec!["projects/demo/cfg.json"]);
        assert!(report.pushed.is_empty(), "{:?}", report.pushed);
        assert_eq!(store.counts(), (1, 0), "只剩身份核验那一次读");
    }

    /// 别的设备改过云端：自动推送一个字节都不写，只报出来
    #[test]
    fn auto_push_reports_but_never_writes_a_changed_remote() {
        let dir = scratch_dir("auto-guard");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();
        let theirs = r#"{"id":"demo","name":"theirs"}"#;
        store.seed("projects/demo/cfg.json", theirs, "v9");

        store.reset_counts();
        let report =
            tauri::async_runtime::block_on(auto_push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.remote_changed, vec!["projects/demo/cfg.json"]);
        assert!(report.pushed.is_empty(), "{:?}", report.pushed);
        assert_eq!(store.counts().1, 0, "自动推送不该覆盖别人改过的东西");
        assert_eq!(
            store.body("projects/demo/cfg.json").as_deref(),
            Some(theirs)
        );
    }

    /// 手动推送是用户同意的覆盖：留底之后照写
    #[test]
    fn manual_push_overwrites_a_changed_remote_and_keeps_a_copy() {
        let dir = scratch_dir("manual-copy");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();
        store.seed(
            "projects/demo/cfg.json",
            r#"{"id":"demo","name":"theirs"}"#,
            "v9",
        );

        let report =
            tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.overwritten, vec!["projects/demo/cfg.json"]);
        assert!(
            find_conflict_copy(&dir, "demo", "cfg.json").is_some(),
            "被替换的远端那份要留底"
        );
    }

    /// 只改机器字段的编辑不该触发推送
    #[test]
    fn push_ignores_an_edit_that_never_reaches_the_cloud() {
        let dir = scratch_dir("machine-fields");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();
        touch_machine_fields(&dir, "demo");

        store.reset_counts();
        let report =
            tauri::async_runtime::block_on(auto_push_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.unchanged, vec!["projects/demo/cfg.json"]);
        assert_eq!(store.counts(), (1, 0), "改的字段不上云，等于没改");
    }

    /// 服务器不给版本令牌时不能当成「远端没动过」，那会变成盲跳
    #[test]
    fn auto_push_never_skips_without_a_usable_etag() {
        let dir = scratch_dir("no-etag");
        write_test_cfg(&dir, "demo");
        let store = FakeStore::new();
        tauri::async_runtime::block_on(push_project(&store, &dir, "demo", true)).unwrap();
        store.omit_list_etags();

        store.reset_counts();
        let report =
            tauri::async_runtime::block_on(auto_push_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.unchanged.is_empty(), "拿不出令牌就不该判成没动过");
        assert_eq!(report.remote_changed, vec!["projects/demo/cfg.json"]);
    }
}
