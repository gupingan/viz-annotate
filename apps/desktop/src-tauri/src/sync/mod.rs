//! 云同步：本地与云端之间的形态转换、同步清单、台账和拉取。
//!
//! | 模块       | 职责                 |
//! |----------|--------------------|
//! | `store`    | 远端存储的抽象面，各同步方式实现它  |
//! | `webdav`   | WebDAV 实现          |
//! | `remote`   | 本地结构与云端结构互转         |
//! | `targets`  | 同步清单：本地枚举、远端反解析     |
//! | `state`    | 同步台账，记录上次同步的 etag  |
//! | `pull`     | 拉取编排               |
//! | `push`     | 推送编排               |
//! | `conflicts` | 覆盖前留下的副本           |
//! | `images`   | 云端项目图片的目录粗活        |
//! | `transfer` | 图片传输任务             |
//!
//! 字段同步范围：
//!
//! 1. 密钥（api_key 等）随配置上云，可撤销。
//! 2. 本机路径（image_dir、model_path、python_*）不上云。
//! 3. WebDAV 凭据不上云。
//!
//! 图片不进推送与拉取的清单，只由云管理按需搬，路径见 [`images`] 与 [`transfer`]。
//!
//! `remote`、`targets`、`state` 不含网络代码，可脱离 Tauri 单测。

pub mod conflicts;
pub mod images;
pub mod pull;
pub mod push;
pub mod remote;
pub mod state;
pub mod store;
pub mod targets;
pub mod transfer;
pub mod webdav;

use crate::models::{AppSettings, SyncProvider};
use crate::persist::load_settings;

pub use pull::PullReport;
pub use store::RemoteStore;
pub use webdav::WebDavClient;

/// 按当前同步方式造客户端。
///
/// 不写 `_ =>` 分支，新增同步方式时编译器会指出漏改的位置。
pub fn client_for(s: &AppSettings) -> Result<Box<dyn RemoteStore>, String> {
    match s.sync_provider {
        SyncProvider::None => Err("未启用云同步".to_string()),
        SyncProvider::WebDav => Ok(Box::new(WebDavClient::new(
            &s.webdav.endpoint,
            &s.webdav.username,
            &s.webdav.password,
            &s.webdav.base_path,
        )?)),
    }
}

/// 把项目在云端的目录从 `old` 改成 `new`。总开关关着就不动。
///
/// 只改本地会留下一个对不上的旧目录，下次拉取还会把旧名的项目拉回来。
pub async fn rename_remote_project(old: &str, new: &str) -> Result<(), String> {
    let s = load_settings();
    if s.sync_provider == SyncProvider::None {
        return Ok(());
    }
    let client = client_for(&s)?;
    move_remote_project(client.as_ref(), old, new).await
}

/// 云端目录的搬家。目标被占就拒，源不在就当没有可搬的。
///
/// 目标要先查：本地那份迟早要往 `new` 推，不管 `old` 在不在云端，
/// 只要那边已经有东西就不是同一个项目，不能让两个项目混进一个目录。
pub async fn move_remote_project(
    client: &dyn RemoteStore,
    old: &str,
    new: &str,
) -> Result<(), String> {
    let to = targets::remote_project_dir(new);
    if client.exists(&to).await? {
        return Err(format!("云端已有「{new}」，先处理那边再改名"));
    }
    let from = targets::remote_project_dir(old);
    if !client.exists(&from).await? {
        return Ok(());
    }
    client.rename(&from, &to).await
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::sync::Mutex;

    use futures_util::future::BoxFuture;

    use super::*;
    use crate::sync::store::{GetSink, PutOutcome, PutProgress, RemoteEntry, TransferOutcome};

    /// 只有 `exists` 与 `rename` 会被碰到
    struct Fake {
        paths: HashSet<String>,
        moved: Mutex<Vec<(String, String)>>,
    }

    impl Fake {
        fn new(paths: &[&str]) -> Self {
            Self {
                paths: paths.iter().map(|p| (*p).to_string()).collect(),
                moved: Mutex::new(Vec::new()),
            }
        }
    }

    impl RemoteStore for Fake {
        fn list<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn get<'a>(
            &'a self,
            _path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn get_into<'a>(
            &'a self,
            _path: &'a str,
            _sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn put<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a str,
            _expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<bool, String>> {
            Box::pin(async move { Ok(self.paths.contains(path)) })
        }

        fn remove<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move { Err("Fake 不支持".to_string()) })
        }

        fn rename<'a>(&'a self, from: &'a str, to: &'a str) -> BoxFuture<'a, Result<(), String>> {
            self.moved
                .lock()
                .unwrap()
                .push((from.to_string(), to.to_string()));
            Box::pin(async move { Ok(()) })
        }
    }

    /// 目标被占就拒，哪怕云端压根没有旧目录
    #[test]
    fn move_refuses_a_taken_target_even_without_the_source() {
        let store = Fake::new(&["projects/b"]);
        let err =
            tauri::async_runtime::block_on(move_remote_project(&store, "a", "b")).unwrap_err();
        assert!(err.contains("云端已有"), "{err}");
        assert!(store.moved.lock().unwrap().is_empty(), "不该动");
    }

    /// 源不在就没有可搬的，但目标空着就放行
    #[test]
    fn move_is_a_no_op_when_the_source_is_absent() {
        let store = Fake::new(&[]);
        tauri::async_runtime::block_on(move_remote_project(&store, "a", "b")).unwrap();
        assert!(store.moved.lock().unwrap().is_empty());
    }

    #[test]
    fn move_renames_the_whole_project_dir() {
        let store = Fake::new(&["projects/a"]);
        tauri::async_runtime::block_on(move_remote_project(&store, "a", "b")).unwrap();
        assert_eq!(
            *store.moved.lock().unwrap(),
            vec![("projects/a".to_string(), "projects/b".to_string())]
        );
    }
}
