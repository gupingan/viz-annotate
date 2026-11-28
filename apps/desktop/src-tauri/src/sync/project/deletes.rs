//! 本机删掉的标注在云端还留着的那份备份。
//!
//! 墓碑是唯一的依据：只清本机明确删过的东西，不猜、不扫。云端没有墓碑的
//! 文件一个都不碰，那是还没拉下来的内容。

use std::path::Path;

use futures_util::stream::{self, StreamExt};

use crate::sync::store::RemoteStore;

use super::state::SyncState;
use crate::models::{AppError, ReportError};

/// 本机删掉、云端还留着的远端路径，按名字排序。
pub fn deleted_remotes(project_dir: &Path, remote_id: &str) -> Result<Vec<String>, AppError> {
    Ok(sorted_deleted(&SyncState::load(project_dir, remote_id)?))
}

fn sorted_deleted(state: &SyncState) -> Vec<String> {
    let mut out: Vec<String> = state
        .entries
        .iter()
        .filter(|(_, e)| e.deleted_at.is_some())
        .map(|(k, _)| k.clone())
        .collect();
    out.sort();
    out
}

/// 清掉这些备份，返回删了哪些远端路径。
///
/// 删成功的摘掉墓碑：云端那份已经没了，留着墓碑只会挡住将来同一份文件
/// 的恢复。目标不存在也算删成功，所以中断之后重跑能自己收尾。
pub async fn cleanup_deleted(
    client: &dyn RemoteStore,
    project_dir: &Path,
) -> Result<Vec<String>, AppError> {
    let mut state = SyncState::load(project_dir, &client.identity())?;
    let targets = sorted_deleted(&state);

    // buffer_unordered 会打乱顺序，末尾再排序以保证结果稳定
    let results: Vec<(String, Result<(), AppError>)> = stream::iter(targets)
        .map(|path| async move {
            let removed = client.remove(&path).await;
            (path, removed)
        })
        .buffer_unordered(client.concurrency())
        .collect()
        .await;

    let mut removed = Vec::with_capacity(results.len());
    let mut errors: Vec<ReportError> = Vec::new();
    for (path, result) in results {
        match result {
            Ok(()) => {
                state.entries.remove(&path);
                removed.push(path);
            }
            // 已经删掉的那些照样摘墓碑，重跑不必再走一遍
            Err(e) => errors.push(ReportError { path, error: e }),
        }
    }
    removed.sort();
    if !removed.is_empty() {
        state.save(project_dir)?;
    }
    if !errors.is_empty() {
        // 子错误跟着 params 走，前端逐条翻好拼在标题后面
        return Err(AppError::with(
            "sync.cleanupFailed",
            serde_json::json!({ "count": errors.len(), "errors": errors }),
        ));
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::Mutex;

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::sync::project::state::{SyncStateEntry, mark_deleted};
    use crate::sync::store::{GetSink, PutOutcome, PutProgress, RemoteEntry, TransferOutcome};

    /// 假远端的身份，`FakeStore::identity` 回的就是它
    const REMOTE_ID: &str = "fake";

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-del-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 只认 remove 的内存远端
    struct FakeStore {
        alive: Mutex<HashSet<String>>,
        removes: Mutex<Vec<String>>,
        failing: Mutex<HashSet<String>>,
    }

    impl FakeStore {
        fn new(paths: &[&str]) -> Self {
            Self {
                alive: Mutex::new(paths.iter().map(|p| (*p).to_string()).collect()),
                removes: Mutex::new(vec![]),
                failing: Mutex::new(HashSet::new()),
            }
        }

        /// 这几个路径删不掉
        fn fail_on(&self, path: &str) {
            self.failing.lock().unwrap().insert(path.to_string());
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

        fn list<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>> {
            Box::pin(async move { Err("只测删除".into()) })
        }

        fn get<'a>(
            &'a self,
            _path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
            Box::pin(async move { Err("只测删除".into()) })
        }

        fn get_into<'a>(
            &'a self,
            _path: &'a str,
            _sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>> {
            Box::pin(async move { Err("只测删除".into()) })
        }

        fn put<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a str,
            _expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
            Box::pin(async move { Err("只测删除".into()) })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
            Box::pin(async move { Err("只测删除".into()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
            Box::pin(async move { Ok(self.alive.lock().unwrap().contains(path)) })
        }

        fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move {
                if self.failing.lock().unwrap().contains(path) {
                    return Err(format!("删不掉：{path}").into());
                }
                self.alive.lock().unwrap().remove(path);
                self.removes.lock().unwrap().push(path.to_string());
                Ok(())
            })
        }
    }

    #[test]
    fn deleted_remotes_lists_only_the_tombstones() {
        let dir = scratch_dir("list");
        let mut state = SyncState::default();
        state.entries.insert(
            "projects/demo/records/a.jpg.json".into(),
            SyncStateEntry {
                deleted_at: Some("2026-11-03T00:00:00".into()),
                ..Default::default()
            },
        );
        state.entries.insert(
            "projects/demo/records/b.jpg.json".into(),
            SyncStateEntry::default(),
        );
        state.save(&dir).unwrap();

        let got = deleted_remotes(&dir, REMOTE_ID).unwrap();

        assert_eq!(got, vec!["projects/demo/records/a.jpg.json".to_string()]);
    }

    #[test]
    fn cleanup_deleted_purges_the_remote_and_drops_the_tombstone() {
        let dir = scratch_dir("purge");
        mark_deleted(&dir, "a.jpg", "projects/demo/records/a.jpg.json", REMOTE_ID).unwrap();
        mark_deleted(&dir, "z.jpg", "projects/demo/records/z.jpg.json", REMOTE_ID).unwrap();
        let store = FakeStore::new(&[
            "projects/demo/records/a.jpg.json",
            "projects/demo/records/z.jpg.json",
            "projects/demo/records/keep.jpg.json",
        ]);

        let removed = tauri::async_runtime::block_on(cleanup_deleted(&store, &dir)).unwrap();

        assert_eq!(
            removed,
            vec![
                "projects/demo/records/a.jpg.json".to_string(),
                "projects/demo/records/z.jpg.json".to_string()
            ]
        );
        {
            let alive = store.alive.lock().unwrap();
            assert!(alive.contains("projects/demo/records/keep.jpg.json"));
            assert_eq!(alive.len(), 1, "没有墓碑的不该被清");
        }
        assert!(
            SyncState::load(&dir, REMOTE_ID).unwrap().entries.is_empty(),
            "墓碑要摘掉"
        );
    }

    /// 一半删不掉：删成功的照样摘墓碑，报错里点名失败的那个
    #[test]
    fn cleanup_keeps_going_when_one_delete_fails() {
        let dir = scratch_dir("partial");
        mark_deleted(&dir, "a.jpg", "projects/demo/records/a.jpg.json", REMOTE_ID).unwrap();
        mark_deleted(&dir, "b.jpg", "projects/demo/records/b.jpg.json", REMOTE_ID).unwrap();
        let store = FakeStore::new(&[
            "projects/demo/records/a.jpg.json",
            "projects/demo/records/b.jpg.json",
        ]);
        store.fail_on("projects/demo/records/b.jpg.json");

        let err = tauri::async_runtime::block_on(cleanup_deleted(&store, &dir))
            .unwrap_err()
            .to_string();

        assert!(err.contains("b.jpg.json"), "{err}");
        let state = SyncState::load(&dir, REMOTE_ID).unwrap();
        assert!(
            state
                .entries
                .contains_key("projects/demo/records/b.jpg.json"),
            "没删掉的墓碑要留着"
        );
        assert!(
            !state
                .entries
                .contains_key("projects/demo/records/a.jpg.json"),
            "删掉的要摘掉墓碑"
        );
    }
}
