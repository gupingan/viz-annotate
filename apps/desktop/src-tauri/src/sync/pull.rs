//! 拉取编排：远端清单 → 本地写入。
//!
//! 合并只经 `into_local`，落盘只经 `persist::write_*`。本地没有该项目时即为新建。

use std::path::Path;

use chrono::Utc;
use futures_util::stream::{self, StreamExt};
use serde::Serialize;

use crate::persist::{
    CFG_FILE, RECORDS_DIR, parse_record, read_predict_config, read_project_config,
    write_predict_config, write_project_config, write_record,
};

use super::remote::{PredictConfigRemote, ProjectConfigRemote};
use super::state::{SyncState, SyncStateEntry};
use super::store::RemoteStore;
use super::targets::{
    REMOTE_PROJECTS_DIR, SyncKind, SyncTarget, is_sync_enabled, remote_project_dir, remote_target,
};

/// 同时在飞的下载数，避免被服务器限流。
const MAX_INFLIGHT: usize = 4;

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
    /// 拉到了 cfg 但本机缺少图片目录
    pub needs_relink: bool,
    /// 每项形如 `远端路径: 原因`
    pub errors: Vec<String>,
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
pub async fn list_remote_projects(client: &dyn RemoteStore) -> Result<Vec<RemoteProject>, String> {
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

/// 远端 cfg 里的 id 必须等于远端目录名。
///
/// 对不上说明这份是从别的项目拷来的，拉下来就会与正主共用身份。老数据没有 id，
/// 那种放行：它只是还没被赋过身份。
async fn check_remote_id(client: &dyn RemoteStore, project_id: &str) -> Result<(), String> {
    let path = format!("{}/{CFG_FILE}", remote_project_dir(project_id));
    // 连 cfg 都读不到就没什么可验的，后面的流程自会报出来
    let Ok((body, _)) = client.get(&path).await else {
        return Ok(());
    };
    let in_file = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| v.get("id").and_then(|i| i.as_str()).map(str::to_string))
        .unwrap_or_default();
    if in_file.is_empty() || in_file == project_id {
        return Ok(());
    }
    Err(format!(
        "云端 {project_id} 的 cfg 里写着 id {in_file}，与目录名对不上，拉下来会与别的项目撞身份"
    ))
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
) -> Result<PullReport, String> {
    if !is_sync_enabled(projects_dir, project_id) {
        return Err(format!("项目「{project_id}」未开启云同步"));
    }
    // 远端那份的身份先验一遍，不验就把别的项目的副本拉进来了
    check_remote_id(client, project_id).await?;

    // 不在这里建项目目录：文件写入与台账都会自建父目录，
    // 提前建会让「远端没有这个项目」的拉取在本地留下一个空目录
    let project_dir = projects_dir.join(project_id);
    let mut state = SyncState::load(&project_dir)?;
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

    // 分拣后再进下载队列
    let mut jobs: Vec<(SyncTarget, Option<String>)> = Vec::new();
    for (rel, etag) in items {
        let Some(target) = remote_target(projects_dir, &rel) else {
            report.skipped.push(rel);
            continue;
        };
        if !include_predict && matches!(target.kind, SyncKind::Predict) {
            report.skipped.push(rel);
            continue;
        }
        jobs.push((target, etag));
    }

    // buffer_unordered 会打乱顺序，末尾再排序以保证报告稳定
    let results: Vec<(String, Option<String>, Result<bool, String>)> = stream::iter(jobs)
        .map(|(target, etag)| async move {
            let rel = target.remote.clone();
            let r = pull_one(client, project_id, &target).await;
            (rel, etag, r)
        })
        .buffer_unordered(MAX_INFLIGHT)
        .collect()
        .await;

    for (rel, etag, result) in results {
        match result {
            Ok(needs_relink) => {
                report.pulled.push(rel.clone());
                report.needs_relink |= needs_relink;
                state.entries.insert(
                    rel,
                    SyncStateEntry {
                        etag,
                        last_synced_at: Utc::now().to_rfc3339(),
                    },
                );
            }
            Err(e) => report.errors.push(format!("{rel}: {e}")),
        }
    }
    report.pulled.sort();
    report.skipped.sort();
    report.errors.sort();

    // 台账只在真的写过东西后才落盘，否则一个文件都没有也要造出目录来
    if !report.pulled.is_empty() {
        state.save(&project_dir)?;
    }
    Ok(report)
}

/// 拉取单个目标并落地，返回本机是否缺少图片目录。
async fn pull_one(
    client: &dyn RemoteStore,
    project_id: &str,
    target: &SyncTarget,
) -> Result<bool, String> {
    let (body, _etag) = client.get(&target.remote).await?;
    match &target.kind {
        SyncKind::Config => {
            let remote: ProjectConfigRemote = serde_json::from_str(&body)
                .map_err(|e| format!("[cfg] 远端 JSON 解析失败: {e}"))?;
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
            Ok(needs_relink)
        }
        SyncKind::Predict => {
            let remote: PredictConfigRemote = serde_json::from_str(&body)
                .map_err(|e| format!("[predict] 远端 JSON 解析失败: {e}"))?;
            let local = read_predict_config(&target.local).ok();
            let cfg = remote.into_local(local.as_ref());
            write_predict_config(&target.local, cfg)?;
            Ok(false)
        }
        SyncKind::Record { image_filename } => {
            // 记录没有机器相关字段，走 parse_record 以过 adopt 管版本
            let record = parse_record(&body)?;
            // 图片名与文件名不符时不猜测归属
            if &record.image_filename != image_filename {
                return Err(format!(
                    "记录里的图片名「{}」与文件名不符",
                    record.image_filename
                ));
            }
            write_record(&target.local, record)?;
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeSet, HashMap};
    use std::path::PathBuf;

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::persist::{project_cfg_path, project_records_dir};
    use crate::sync::store::{GetSink, PutOutcome, PutProgress, RemoteEntry, TransferOutcome};

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-pull-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    /// 内存远端。用它跑拉取，是为了钉住编排层不依赖任何具体传输实现。
    struct FakeStore {
        files: HashMap<String, String>,
    }

    impl RemoteStore for FakeStore {
        fn list<'a>(&'a self, dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>> {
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
                            etag: Some("v1".into()),
                            content_length: None,
                            modified: None,
                        }),
                    }
                }
                // 对不存在的集合 PROPFIND 会 404
                if files.is_empty() && dirs.is_empty() && !prefix.is_empty() {
                    return Err(format!("远端路径不存在：{dir}"));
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
        ) -> BoxFuture<'a, Result<(String, Option<String>), String>> {
            Box::pin(async move {
                self.files
                    .get(path)
                    .map(|body| (body.clone(), Some("v1".to_string())))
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
                    .get(path)
                    .ok_or_else(|| format!("远端路径不存在：{path}"))?;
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
        ) -> BoxFuture<'a, Result<PutOutcome, String>> {
            Box::pin(async move { Err("FakeStore 只读".to_string()) })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, String>> {
            Box::pin(async move { Err("FakeStore 只读".to_string()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, String>> {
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

        fn remove<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Err("FakeStore 只读".to_string()) })
        }
    }

    /// 远端 cfg 的 id 与目录名对不上，就是从别处拷来的，拉下来会与正主撞身份
    #[test]
    fn foreign_remote_id_is_refused() {
        let store = FakeStore {
            files: HashMap::from([(
                "projects/b/cfg.json".to_string(),
                r#"{"id":"a","name":"demo","task":"detect","labels":[],"created_at":"2026-01-01T00:00:00"}"#
                    .to_string(),
            )]),
        };
        let err = tauri::async_runtime::block_on(check_remote_id(&store, "b")).unwrap_err();
        assert!(err.contains("撞身份"), "{err}");
    }

    /// 老数据没有 id，那种放行：它只是还没被赋过身份
    #[test]
    fn remote_without_an_id_is_accepted() {
        let store = FakeStore {
            files: HashMap::from([(
                "projects/b/cfg.json".to_string(),
                r#"{"name":"demo","task":"detect","labels":[],"created_at":"2026-01-01T00:00:00"}"#
                    .to_string(),
            )]),
        };
        tauri::async_runtime::block_on(check_remote_id(&store, "b")).unwrap();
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
        let store = FakeStore { files };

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
        let store = FakeStore {
            files: HashMap::new(),
        };

        let err =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap_err();
        assert!(err.contains("远端路径不存在"), "{err}");
        assert!(!dir.join("demo").exists(), "不该留下空的项目目录");
    }

    /// 一个同步目标都没拉到时，也不该为了台账建目录
    #[test]
    fn pull_creates_no_dir_when_nothing_written() {
        let dir = scratch_dir("nowrite");
        let mut files = HashMap::new();
        files.insert("projects/demo/notes.txt".to_string(), "x".to_string());
        let store = FakeStore { files };

        let report =
            tauri::async_runtime::block_on(pull_project(&store, &dir, "demo", true)).unwrap();

        assert!(report.pulled.is_empty());
        assert_eq!(report.skipped, vec!["projects/demo/notes.txt"]);
        assert!(!dir.join("demo").exists(), "不该留下空的项目目录");
    }
}
