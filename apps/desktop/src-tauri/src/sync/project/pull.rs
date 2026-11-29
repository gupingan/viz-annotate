//! 拉取编排：远端清单 → 本地写入。
//!
//! 合并只经 `into_local`，落盘只经 `persist::write_*`。本地没有该项目时即为新建。

use std::fs;
use std::path::Path;

use chrono::Utc;
use futures_util::stream::{self, StreamExt};
use serde::Serialize;

use crate::models::{AppError, ReportError};
use crate::persist::{
    CFG_FILE, DELETED_FILE, RECORDS_DIR, merge_deleted, parse_record, read_predict_config,
    read_project_config, write_predict_config, write_project_config, write_record,
};

use crate::sync::remote::{PredictConfigRemote, ProjectConfigRemote};
use crate::sync::save_copy;
use crate::sync::store::{RemoteStore, get_optional};

use super::state::{SyncState, SyncStateEntry, cloud_body_hash};
use super::targets::{
    REMOTE_PROJECTS_DIR, SyncKind, SyncTarget, cloud_body, is_sync_enabled, remote_project_dir,
    remote_target,
};

/// 一次拉取的结果。
///
/// 逐条列出成功、跳过与失败，不只给一个成败。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullReport {
    /// 写入成功的远端相对路径，已排序
    pub pulled: Vec<String>,
    /// 不是同步目标，跳过的远端相对路径（台账、冲突副本、未知布局）
    pub skipped: Vec<String>,
    /// 远端还是上次同步那版，没有拉的远端相对路径
    pub unchanged: Vec<String>,
    /// 远端还在、本机已经删掉的远端相对路径，按删除跳过不复活
    pub deleted_locally: Vec<String>,
    /// 拉到了 cfg 但本机缺少图片目录
    pub needs_relink: bool,
    /// 每项是出错的远端相对路径与原因
    pub errors: Vec<ReportError>,
}

/// 云端的一个项目。目录名是 ID，显示名去那份 cfg.json 里读。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProject {
    pub id: String,
    pub name: String,
}

/// 列出 `projects/` 下的子目录，即云端已有的项目。
///
/// 这一层还没有就是还没有项目，不算错。
pub async fn list_remote_projects(client: &dyn RemoteStore) -> Result<Vec<RemoteProject>, AppError> {
    if !client.exists(REMOTE_PROJECTS_DIR).await? {
        return Ok(vec![]);
    }
    let prefix = format!("{REMOTE_PROJECTS_DIR}/");
    let mut ids: Vec<String> = client
        .list(REMOTE_PROJECTS_DIR)
        .await?
        .into_iter()
        .filter(|e| e.is_dir)
        .filter_map(|e| e.path.strip_prefix(prefix.as_str()).map(str::to_string))
        .collect();
    ids.sort();

    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let name = remote_project_name(client, &id).await;
        out.push(RemoteProject { id, name });
    }
    Ok(out)
}

/// 云端那份 cfg.json 里的项目名。读不出来就退回 ID，列表总得有个字可显示。
async fn remote_project_name(client: &dyn RemoteStore, id: &str) -> String {
    let path = format!("{}/{CFG_FILE}", remote_project_dir(id));
    let Ok((body, _)) = client.get(&path).await else {
        return id.to_string();
    };
    serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| {
            v.get("name")
                .and_then(|n| n.as_str())
                .map(str::to_string)
                .filter(|n| !n.is_empty())
        })
        .unwrap_or_else(|| id.to_string())
}

/// 把一个项目的远端内容拉回本地。
///
/// 远端优先，机器相关字段由 `into_local` 取自本地那份；本地没有该项目即为新建，
/// 机器字段留空。调用方需确保该项目未打开，否则未落盘的编辑会被覆盖。
pub async fn pull_project(
    client: &dyn RemoteStore,
    projects_dir: &Path,
    project_id: &str,
    include_predict: bool,
) -> Result<PullReport, AppError> {
    if !is_sync_enabled(projects_dir, project_id) {
        return Err(AppError::with(
            "sync.projectCloudSyncOff",
            serde_json::json!({ "projectId": project_id }),
        ));
    }
    // 远端那份的身份先验一遍，不验就把别的项目的副本拉进来了
    crate::sync::check_remote_id(client, project_id).await?;

    // 不在这里建项目目录：文件写入与台账都会自建父目录，
    // 提前建会让「远端没有这个项目」的拉取在本地留下一个空目录
    let project_dir = projects_dir.join(project_id);
    let remote_id = client.identity();
    let mut state = SyncState::load(&project_dir, &remote_id)?;
    let mut report = PullReport::default();

    // 只列两层：项目根和 records/。
    // path 相对 base，records 目录得到的是「projects/项目/records」。
    let remote_dir = remote_project_dir(project_id);
    let records_rel = format!("{remote_dir}/{RECORDS_DIR}");
    let mut items: Vec<(String, Option<String>)> = Vec::new();
    let root_entries = client.list(&remote_dir).await?;
    let has_records = root_entries
        .iter()
        .any(|e| e.is_dir && e.path == records_rel);
    for e in root_entries {
        items.push((e.path, e.etag));
    }
    if has_records {
        for e in client.list(&records_rel).await? {
            items.push((e.path, e.etag));
        }
    }

    // 墓碑清单先落盘：它决定哪些记录不该被拉回来。
    // 远端没有这份清单时不必为它发请求
    let deleted_remote = format!("{remote_dir}/{DELETED_FILE}");
    let remote_body = if items.iter().any(|(rel, _)| rel == &deleted_remote) {
        get_optional(client, &deleted_remote).await?.map(|(b, _)| b)
    } else {
        None
    };
    let deleted = merge_deleted(&project_dir.join(DELETED_FILE), remote_body.as_deref())?;

    // 分拣后再进下载队列
    let mut jobs: Vec<(SyncTarget, Option<String>, bool)> = Vec::new();
    for (rel, etag) in items {
        let Some(target) = remote_target(projects_dir, &rel) else {
            report.skipped.push(rel);
            continue;
        };
        // 清单本身刚才已经合并过，不再走下载
        if matches!(target.kind, SyncKind::Tombstones) {
            continue;
        }
        if !include_predict && matches!(target.kind, SyncKind::Predict) {
            report.skipped.push(rel);
            continue;
        }
        // 已删的不复活；本地还留着的一并清掉，这就是删除的传播
        if let SyncKind::Record { image_filename } = &target.kind {
            if deleted.deleted.contains_key(image_filename) {
                if target.local.exists() {
                    let _ = fs::remove_file(&target.local);
                }
                report.deleted_locally.push(rel);
                continue;
            }
        }
        let entry = state.entries.get(&rel);
        // 墓碑是「真删」与「误删」的分界：应用删的不复活，其余照拉回来
        if entry.is_some_and(|e| e.deleted_at.is_some()) {
            report.deleted_locally.push(rel);
            continue;
        }
        // 本地没有就一定要拉，误删只有这条路能找回来
        if target.local.exists() {
            // 远端还是上次同步那版：云端没有新东西，本地动没动都不该拉
            let remote_unchanged = matches!(
                (state.etag(&remote_id, &rel), etag.as_deref()),
                (Some(a), Some(b)) if a == b
            );
            if remote_unchanged {
                report.unchanged.push(rel);
                continue;
            }
        }
        let local_clean = local_is_clean(entry, &target);
        jobs.push((target, etag, local_clean));
    }

    // buffer_unordered 会打乱顺序，末尾再排序以保证报告稳定
    let results: Vec<(String, Option<String>, Result<PullOutcome, AppError>)> = stream::iter(jobs)
        .map(|(target, etag, local_clean)| async move {
            let rel = target.remote.clone();
            let r = pull_one(client, project_id, &target, local_clean).await;
            (rel, etag, r)
        })
        .buffer_unordered(client.concurrency())
        .collect()
        .await;

    for (rel, etag, result) in results {
        match result {
            Ok(out) => {
                report.pulled.push(rel.clone());
                report.needs_relink |= out.needs_relink;
                state.set_etag(&remote_id, &rel, etag);
                state.entries.insert(
                    rel,
                    SyncStateEntry {
                        body_hash: out.body_hash,
                        deleted_at: None,
                        last_synced_at: Utc::now().to_rfc3339(),
                    },
                );
            }
            Err(e) => report.errors.push(ReportError { path: rel, error: e }),
        }
    }
    report.pulled.sort();
    report.skipped.sort();
    report.unchanged.sort();
    report.deleted_locally.sort();
    report.errors.sort_by(|a, b| a.path.cmp(&b.path));

    // 台账只在真的写过东西后才落盘，否则一个文件都没有也要造出目录来
    if !report.pulled.is_empty() {
        state.save(&project_dir)?;
    }
    Ok(report)
}

/// 拉取单个目标并落地的结果。
#[derive(Debug)]
struct PullOutcome {
    /// 本机缺少图片目录
    needs_relink: bool,
    /// 落地之后那份的脏标记，进台账
    body_hash: Option<String>,
}

/// 本地那份自上次同步以来动过没有。
///
/// 台账没有它的哈希，或者读不出云端形态，都算动过：保守的一边是留底。
fn local_is_clean(entry: Option<&SyncStateEntry>, target: &SyncTarget) -> bool {
    let Some(hash) = entry.and_then(|e| e.body_hash.as_deref()) else {
        return false;
    };
    cloud_body(target).is_ok_and(|b| cloud_body_hash(&b) == hash)
}

/// 拉取单个目标并落地。
///
/// 本地有没同步出去的改动时，覆盖前把它存成副本；留不下副本就不覆盖。
async fn pull_one(
    client: &dyn RemoteStore,
    project_id: &str,
    target: &SyncTarget,
    local_clean: bool,
) -> Result<PullOutcome, AppError> {
    let (body, _etag) = client.get(&target.remote).await?;
    if !local_clean && target.local.exists() {
        let old = fs::read_to_string(&target.local).map_err(|e| AppError::detail("file.readFailed", e))?;
        save_copy(&target.local, &old, &client.provider())?;
    }
    let needs_relink = match &target.kind {
        // 清单不走这条：分拣时已由 merge_deleted 合并落盘
        SyncKind::Tombstones => false,
        SyncKind::Config => {
            let remote: ProjectConfigRemote = serde_json::from_str(&body).map_err(|e| {
                AppError::with(
                    "file.parseFailed",
                    serde_json::json!({ "file": target.remote, "detail": e.to_string() }),
                )
            })?;
            // 本地那份读不出来就当作没有
            let local = read_project_config(&target.local).ok();
            let mut cfg = remote.into_local(local.as_ref());
            // 身份只认目录名。名字是标签：云端没带就沿用本地那份
            cfg.id = project_id.to_string();
            if cfg.name.is_empty() {
                cfg.name = local
                    .as_ref()
                    .map(|l| l.name.clone())
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| project_id.to_string());
            }
            let needs_relink = cfg.image_dir.is_empty();
            write_project_config(&target.local, &cfg)?;
            needs_relink
        }
        SyncKind::Predict => {
            let remote: PredictConfigRemote = serde_json::from_str(&body).map_err(|e| {
                AppError::with(
                    "file.parseFailed",
                    serde_json::json!({ "file": target.remote, "detail": e.to_string() }),
                )
            })?;
            let local = read_predict_config(&target.local).ok();
            let cfg = remote.into_local(local.as_ref());
            write_predict_config(&target.local, cfg)?;
            false
        }
        SyncKind::Record { image_filename } => {
            // 记录没有机器相关字段，走 parse_record 以过 adopt 管版本
            let record = parse_record(&body)?;
            // 图片名与文件名不符时不猜测归属
            if &record.image_filename != image_filename {
                return Err(AppError::with(
                    "sync.recordImageMismatch",
                    serde_json::json!({ "name": record.image_filename }),
                ));
            }
            write_record(&target.local, record)?;
            false
        }
    };
    // 台账记的是「下次推送会写的那串字节」，两条管线必须同一个出口
    Ok(PullOutcome {
        needs_relink,
        body_hash: cloud_body(target).ok().map(|b| cloud_body_hash(&b)),
    })
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeSet, HashMap};
    use std::path::PathBuf;

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::persist::{project_cfg_path, project_records_dir};
    use crate::sync::store::{
        ERR_MISSING, GetSink, PutOutcome, PutProgress, RemoteEntry, TransferOutcome,
    };

    /// 假远端的身份，`FakeStore::identity` 回的就是它
    const REMOTE_ID: &str = "fake";

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-pull-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    /// 内存远端。用它跑拉取，是为了钉住编排层不依赖任何具体传输实现。
    #[derive(Default)]
    struct FakeStore {
        files: HashMap<String, String>,
        etags: HashMap<String, String>,
        gets: std::sync::atomic::AtomicUsize,
    }

    impl FakeStore {
        /// 预置一份远端内容与它的版本令牌
        fn seed(files: HashMap<String, String>, etags: &[(&str, &str)]) -> Self {
            let mut store = Self {
                files,
                ..Default::default()
            };
            for (path, etag) in etags {
                store.etags.insert((*path).to_string(), (*etag).to_string());
            }
            store
        }

        fn etag_of(&self, path: &str) -> Option<String> {
            self.etags.get(path).cloned()
        }

        /// 已经发出的读次数。跳过分支的断言靠它。
        fn gets(&self) -> usize {
            self.gets.load(std::sync::atomic::Ordering::Relaxed)
        }

        fn reset_gets(&self) {
            self.gets.store(0, std::sync::atomic::Ordering::Relaxed);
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
            Box::pin(async move {
                let prefix = if dir.is_empty() {
                    String::new()
                } else {
                    format!("{dir}/")
                };
                let mut files = vec![];
                let mut dirs: BTreeSet<String> = BTreeSet::new();
                for key in self.files.keys() {
                    let Some(rest) = key.strip_prefix(prefix.as_str()) else {
                        continue;
                    };
                    match rest.split_once('/') {
                        // 子目录下的东西只报一次目录名
                        Some((head, _)) => {
                            dirs.insert(head.to_string());
                        }
                        None => files.push(RemoteEntry {
                            path: key.clone(),
                            is_dir: false,
                            etag: self.etag_of(key),
                            content_length: None,
                            modified: None,
                        }),
                    }
                }
                // 对不存在的集合 PROPFIND 会 404
                if files.is_empty() && dirs.is_empty() && !prefix.is_empty() {
                    return Err(AppError::new(ERR_MISSING));
                }
                let mut out: Vec<RemoteEntry> = dirs
                    .into_iter()
                    .map(|head| RemoteEntry {
                        path: format!("{prefix}{head}"),
                        is_dir: true,
                        etag: None,
                        content_length: None,
                        modified: None,
                    })
                    .collect();
                out.extend(files);
                Ok(out)
            })
        }

        fn get<'a>(
            &'a self,
            path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
            Box::pin(async move {
                self.gets.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                self.files
                    .get(path)
                    .map(|body| (body.clone(), self.etag_of(path)))
                    .ok_or_else(|| AppError::new(ERR_MISSING))
            })
        }

        fn get_into<'a>(
            &'a self,
            path: &'a str,
            sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>> {
            Box::pin(async move {
                let body = self
                    .files
                    .get(path)
                    .ok_or_else(|| AppError::new(ERR_MISSING))?;
                if !sink(body.as_bytes()) {
                    return Ok(TransferOutcome::Aborted);
                }
                Ok(TransferOutcome::Done(Some("v1".to_string())))
            })
        }

        fn put<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a str,
            _expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
            Box::pin(async move { Err("FakeStore 只读".into()) })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
            Box::pin(async move { Err("FakeStore 只读".into()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
            Box::pin(async move {
                if path.is_empty() {
                    return Ok(!self.files.is_empty());
                }
                Ok(self
                    .files
                    .keys()
                    .any(|k| k == path || k.starts_with(&format!("{path}/"))))
            })
        }

        fn remove<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { Err("FakeStore 只读".into()) })
        }
    }

    #[test]
    fn pull_works_against_any_remote_store() {
        let dir = scratch_dir("anystore");
        let mut files = HashMap::new();
        files.insert(
            "projects/demo/cfg.json".to_string(),
            r#"{"name":"demo","task":"detect","labels":[],"created_at":"2026-01-01T00:00:00"}"#
                .to_string(),
        );
        files.insert(
            "projects/demo/records/a.jpg.json".to_string(),
            r#"{"image_filename":"a.jpg","image_width":1,"image_height":1,"annotations":[]}"#
                .to_string(),
        );
        files.insert(
            "projects/demo/.sync-state.json".to_string(),
            "{}".to_string(),
        );
        let store = FakeStore::seed(files, &[]);

        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(
            report.pulled,
            vec!["projects/demo/cfg.json", "projects/demo/records/a.jpg.json"]
        );
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert!(
            report
                .skipped
                .contains(&"projects/demo/.sync-state.json".to_string())
        );
        assert!(report.needs_relink, "本地没有图片目录");
        assert!(project_cfg_path(&dir, "demo").exists());
        assert!(
            project_records_dir(&dir, "demo")
                .join("a.jpg.json")
                .exists()
        );
    }

    /// 远端没有这个项目时直接报错，本地一个字节都不该写
    #[test]
    fn pull_missing_remote_creates_nothing() {
        let dir = scratch_dir("missing");
        let store = FakeStore::default();

        let err =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap_err();
        assert_eq!(err.code, ERR_MISSING, "{err}");
        assert!(!dir.join("demo").exists(), "不该留下空的项目目录");
    }

    /// 一个同步目标都没拉到时，也不该为了台账建目录
    #[test]
    fn pull_creates_no_dir_when_nothing_written() {
        let dir = scratch_dir("nowrite");
        let mut files = HashMap::new();
        files.insert("projects/demo/notes.txt".to_string(), "x".to_string());
        let store = FakeStore::seed(files, &[]);

        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.pulled.is_empty());
        assert_eq!(report.skipped, vec!["projects/demo/notes.txt"]);
        assert!(!dir.join("demo").exists(), "不该留下空的项目目录");
    }

    /// 云端的一条记录，宽度用来区分是哪一版
    fn one_record(files: &mut HashMap<String, String>, width: u32) {
        files.insert(
            "projects/demo/records/a.jpg.json".to_string(),
            format!(
                r#"{{"image_filename":"a.jpg","image_width":{width},"image_height":1,"annotations":[]}}"#
            ),
        );
    }

    /// 找记录旁边的名字形如 `<file_name>.conflict-<ts>` 的副本
    fn find_conflict_copy(dir: &Path, project_id: &str, file_name: &str) -> Option<PathBuf> {
        let prefix = format!("{file_name}.conflict-");
        std::fs::read_dir(project_records_dir(dir, project_id))
            .ok()?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
            })
    }

    /// 远端还是上次同步那版：一次请求都不发
    #[test]
    fn pull_sends_no_request_when_the_remote_is_unchanged() {
        let dir = scratch_dir("skip");
        let mut files = HashMap::new();
        one_record(&mut files, 1);
        let store = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v7")]);
        tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        store.reset_gets();
        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.unchanged, vec!["projects/demo/records/a.jpg.json"]);
        assert!(report.pulled.is_empty(), "{:?}", report.pulled);
        assert_eq!(store.gets(), 1, "只剩身份核验那一次读");
    }

    /// 本机删掉的记录不因拉取复活：有墓碑才算真删
    #[test]
    fn pull_keeps_a_tombstoned_file_deleted() {
        let dir = scratch_dir("no-resurrect");
        let mut files = HashMap::new();
        one_record(&mut files, 1);
        let store = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v7")]);
        tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();
        let record = project_records_dir(&dir, "demo").join("a.jpg.json");
        std::fs::remove_file(&record).unwrap();
        crate::sync::project::state::mark_deleted(
            &dir.join("demo"),
            "a.jpg",
            "projects/demo/records/a.jpg.json",
            REMOTE_ID,
        )
        .unwrap();

        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(
            report.deleted_locally,
            vec!["projects/demo/records/a.jpg.json"]
        );
        assert!(!record.exists(), "删掉的不该复活");
    }

    /// 没有墓碑就当误删：拉一次能找回来
    #[test]
    fn pull_restores_a_file_deleted_without_a_tombstone() {
        let dir = scratch_dir("restore");
        let mut files = HashMap::new();
        one_record(&mut files, 1);
        let store = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v7")]);
        tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();
        let record = project_records_dir(&dir, "demo").join("a.jpg.json");
        std::fs::remove_file(&record).unwrap();

        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert_eq!(report.pulled, vec!["projects/demo/records/a.jpg.json"]);
        assert!(record.exists(), "误删的文件该被拉回来");
    }

    /// 本地有没同步出去的改动：覆盖前留副本
    #[test]
    fn pull_saves_a_copy_before_overwriting_local_changes() {
        let dir = scratch_dir("local-copy");
        let mut files = HashMap::new();
        one_record(&mut files, 1);
        let store = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v7")]);
        tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        // 本机改了那条记录，还没推
        let record = project_records_dir(&dir, "demo").join("a.jpg.json");
        std::fs::write(
            &record,
            r#"{"image_filename":"a.jpg","image_width":2,"image_height":1,"annotations":[]}"#,
        )
        .unwrap();
        // 别的设备又推了新版
        let mut files = HashMap::new();
        one_record(&mut files, 9);
        let newer = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v8")]);

        let report =
            tauri::async_runtime::block_on(pull_project(&newer, &dir, "demo", true)).unwrap();

        assert_eq!(report.pulled, vec!["projects/demo/records/a.jpg.json"]);
        let copy = find_conflict_copy(&dir, "demo", "a.jpg.json").expect("覆盖前该留副本");
        let saved: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&copy).unwrap()).unwrap();
        assert_eq!(saved["image_width"], 2, "副本该是本机那份（老拼写原样留着）");
        let now: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&record).unwrap()).unwrap();
        assert_eq!(now["imageWidth"], 9, "正主换成云端那份");
    }

    /// 本地没动过：直接覆盖，不留副本
    #[test]
    fn pull_overwrites_a_clean_local_without_a_copy() {
        let dir = scratch_dir("clean-local");
        let mut files = HashMap::new();
        one_record(&mut files, 1);
        let store = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v7")]);
        tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        let mut files = HashMap::new();
        one_record(&mut files, 9);
        let newer = FakeStore::seed(files, &[("projects/demo/records/a.jpg.json", "v8")]);

        let report =
            tauri::async_runtime::block_on(pull_project(&newer, &dir, "demo", true)).unwrap();

        assert_eq!(report.pulled, vec!["projects/demo/records/a.jpg.json"]);
        assert!(
            find_conflict_copy(&dir, "demo", "a.jpg.json").is_none(),
            "本地没动过就不该留副本"
        );
    }
}
