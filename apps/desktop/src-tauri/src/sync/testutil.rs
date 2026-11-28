//! 同步单测共用的假远端与临时目录。
//!
//! 只在 `cfg(test)` 下编译。真远端在 [`super::providers`]，这里只求
//! 「可读可写、能造出条件写入被拒」，够跑推送与拉取的分支就行。

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use futures_util::future::BoxFuture;

use super::store::{
    ERR_MISSING, GetSink, PutOutcome, PutProgress, RemoteEntry, RemoteStore, TransferOutcome,
};
use crate::models::AppError;

/// 每条测试独立目录，测试并行跑会互相删文件
pub fn scratch(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("viz-sync-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// 假远端的身份，[`MemStore::identity`] 回的就是它
pub const REMOTE_ID: &str = "fake";

/// 可读可写的内存远端。`force_conflict` 让条件写入一律被拒，
/// 用来走「取回来之后远端又变了」那条分支。
pub struct MemStore {
    files: Mutex<HashMap<String, String>>,
    pub force_conflict: bool,
    /// `get` 直接抛它。用来证明读失败不会被当成「远端没有」
    pub get_error: Option<AppError>,
}

impl MemStore {
    pub fn empty() -> Self {
        Self {
            files: Mutex::new(HashMap::new()),
            force_conflict: false,
            get_error: None,
        }
    }

    pub fn with(path: &str, body: &str) -> Self {
        let store = Self::empty();
        store
            .files
            .lock()
            .unwrap()
            .insert(path.to_string(), body.to_string());
        store
    }

    /// 条件写入一律被拒的远端，用来走「取回来之后又变了」那条分支
    pub fn conflicting(path: &str, body: &str) -> Self {
        let mut store = Self::with(path, body);
        store.force_conflict = true;
        store
    }

    pub fn body(&self, path: &str) -> Option<String> {
        self.files.lock().unwrap().get(path).cloned()
    }

    /// 读什么都失败的远端，比如连不上或凭据不对
    pub fn failing_get(err: AppError) -> Self {
        let mut store = Self::empty();
        store.get_error = Some(err);
        store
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

    fn list<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>> {
        Box::pin(async move { Ok(vec![]) })
    }

    fn get<'a>(
        &'a self,
        path: &'a str,
    ) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
        Box::pin(async move {
            if let Some(e) = &self.get_error {
                return Err(e.clone());
            }
            self.files
                .lock()
                .unwrap()
                .get(path)
                .map(|b| (b.clone(), Some("v1".to_string())))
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
                .lock()
                .unwrap()
                .get(path)
                .cloned()
                .ok_or_else(|| AppError::new(ERR_MISSING))?;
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
    ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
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
    ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
        Box::pin(async move { Err("MemStore 不传二进制".into()) })
    }

    fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
        Box::pin(async move { Ok(()) })
    }

    fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
        Box::pin(async move { Ok(self.files.lock().unwrap().contains_key(path)) })
    }

    fn remove<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
        Box::pin(async move {
            self.files.lock().unwrap().remove(path);
            Ok(())
        })
    }
}
