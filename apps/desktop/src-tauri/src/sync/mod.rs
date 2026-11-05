//! 云同步：本地与云端之间的形态转换、同步清单、台账和拉取。
//!
//! | 模块        | 职责                    |
//! |-----------|-----------------------|
//! | `store`     | 远端存储的抽象面，各同步方式实现它     |
//! | `providers` | 各同步方式的传输实现            |
//! | `remote`    | 本地结构与云端结构互转            |
//! | `project`   | 项目内容的推送与拉取            |
//! | `settings`  | settings.json 的推拉与副本     |
//! | `images`    | 云端项目图片的目录粗活           |
//! | `transfer`  | 图片传输任务                |
//! | `autopush`  | 自动推送的触发与退出前的尽力推送     |
//!
//! 字段同步范围：
//!
//! 1. 密钥（api_key 等）随配置上云，可撤销。
//! 2. 本机路径（image_dir、model_path、python_*）不上云。
//! 3. WebDAV 凭据不上云。
//!
//! 图片不进推送与拉取的清单，只由云管理按需搬，路径见 [`images`] 与 [`transfer`]。
//!
//! `remote`、`project`、`settings` 不认识任何传输协议，可脱离 Tauri 单测。
//! 协议细节关在 [`providers`] 里，编排层只对 [`store::RemoteStore`] 说话。

pub mod autopush;
pub mod images;
pub mod project;
pub mod providers;
pub mod remote;
pub mod runtime;
pub mod settings;
pub mod store;
pub mod transfer;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use chrono::Utc;
use tauri::async_runtime::Mutex as AsyncMutex;

use crate::persist::{CFG_FILE, write_atomic};
use crate::sync::store::RemoteStore;

/// 一个项目同时只跑一次同步的锁。
///
/// 自动推送会和手点撞上，两边同时写台账会丢更新。
static PROJECT_SYNC_LOCKS: LazyLock<Mutex<HashMap<String, Arc<AsyncMutex<()>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 取一个项目的同步锁。同一项目的推与拉排队跑，不同项目互不影响。
pub fn project_sync_lock(project_id: &str) -> Arc<AsyncMutex<()>> {
    PROJECT_SYNC_LOCKS
        .lock()
        .expect("同步锁表被毒化")
        .entry(project_id.to_string())
        .or_insert_with(|| Arc::new(AsyncMutex::new(())))
        .clone()
}

/// 副本名标记。从最后一个切，文件名本身可能带点。
pub(crate) const CONFLICT_MARK: &str = ".conflict-";

/// 这次同步是谁发起的。
///
/// 自动的一律不替用户做覆盖决定：云端被别的设备改过就只报不写。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushMode {
    Auto,
    Manual,
}

/// 把 `a.jpg.json.conflict-1719` 拆成 (`a.jpg.json`, 1719)。
pub(crate) fn split_conflict_name(name: &str) -> Option<(String, i64)> {
    let (original, ts) = name.rsplit_once(CONFLICT_MARK)?;
    if original.is_empty() {
        return None;
    }
    Some((original.to_string(), ts.parse().ok()?))
}

/// 把将被替换的那份存成正主旁边的副本，返回副本路径。
///
/// 项目与 settings.json 共用这一份命名规则。写不下就报错：留不下副本就不该覆盖。
pub(crate) fn save_copy(original: &Path, body: &str) -> Result<PathBuf, String> {
    let name = original
        .file_name()
        .ok_or_else(|| "副本要落在文件旁边".to_string())?
        .to_string_lossy()
        .into_owned();
    let copy = original.with_file_name(format!("{name}{CONFLICT_MARK}{}", Utc::now().timestamp()));
    write_atomic(&copy, body)?;
    Ok(copy)
}

/// 远端那份与上次同步时记下的版本令牌是否不一致。
///
/// 不一致说明它被改过、被删过，或者从没同步过却凭空多出来。
/// 这几种情况覆盖前要留底；对得上就还是自己上次推的那份。
pub(crate) fn is_conflict(saw: Option<&str>, remote: Option<&str>) -> bool {
    match (saw, remote) {
        (None, None) => false,
        (None, Some(_)) => true,
        (Some(_), None) => true,
        (Some(a), Some(b)) => a != b,
    }
}

/// 两份文本是否等价：字节相同，或者都是 JSON 且解析后相同。
///
/// 排版差异不是版本差异，为它留底或重写一次都没有意义。
pub(crate) fn same_content(a: &str, b: &str) -> bool {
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

/// 远端 cfg 里的 id 必须等于远端目录名，不一致就返回拒绝理由。
///
/// 对不上说明这份是从别的项目拷来的，动它就会与正主共用身份。老数据没有 id，
/// 那种放行：它只是还没被赋过身份。
pub fn remote_id_conflict(cfg_body: &str, project_id: &str) -> Option<String> {
    let in_file = serde_json::from_str::<serde_json::Value>(cfg_body)
        .ok()
        .and_then(|v| v.get("id").and_then(|i| i.as_str()).map(str::to_string))
        .unwrap_or_default();
    if in_file.is_empty() || in_file == project_id {
        return None;
    }
    Some(format!(
        "项目 ID 不一致：云端 {project_id} 的 cfg 里写着 {in_file}，这份像是从别的项目拷来的，先在云端处理好再同步"
    ))
}

/// 取远端 cfg 并核对它的 id。连 cfg 都读不到就当没有可验的。
pub async fn check_remote_id(client: &dyn RemoteStore, project_id: &str) -> Result<(), String> {
    let path = format!(
        "{}/{CFG_FILE}",
        project::targets::remote_project_dir(project_id)
    );
    let Ok((body, _)) = client.get(&path).await else {
        return Ok(());
    };
    remote_id_conflict(&body, project_id).map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 版本令牌的五种组合
    #[test]
    fn is_conflict_covers_the_five_cases() {
        assert!(!is_conflict(None, None), "从没同步过，远端也没有");
        assert!(is_conflict(None, Some("v")), "从没同步过但远端已有");
        assert!(is_conflict(Some("v"), None), "上次同步过但远端没了");
        assert!(is_conflict(Some("a"), Some("b")), "版本对不上");
        assert!(!is_conflict(Some("a"), Some("a")), "一致");
    }

    /// 排版差异不是版本差异
    #[test]
    fn same_content_ignores_json_formatting() {
        assert!(same_content("{}", "{}"));
        assert!(same_content(
            r#"{"a":1,"b":2}"#,
            "{\n  \"b\": 2,\n  \"a\": 1\n}"
        ));
        assert!(!same_content(r#"{"a":1}"#, r#"{"a":2}"#));
        assert!(!same_content("a", "b"), "不是 JSON 就按字节比");
    }

    /// 远端 cfg 的 id 与目录名对不上，就是从别处拷来的
    #[test]
    fn foreign_remote_id_is_reported() {
        let reason = remote_id_conflict(r#"{"id":"a","name":"demo"}"#, "b").unwrap();
        assert!(reason.contains("ID 不一致"), "{reason}");
        assert!(reason.contains('a') && reason.contains('b'), "{reason}");
    }

    /// 老数据没有 id，那种放行
    #[test]
    fn remote_without_an_id_is_accepted() {
        assert!(remote_id_conflict(r#"{"name":"demo"}"#, "b").is_none());
    }

    /// 对得上就放行
    #[test]
    fn matching_remote_id_is_accepted() {
        assert!(remote_id_conflict(r#"{"id":"b","name":"demo"}"#, "b").is_none());
    }
}
