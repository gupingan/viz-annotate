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

pub mod agent;
pub mod autopush;
pub mod images;
pub mod ledger;
pub mod project;
pub mod providers;
pub mod remote;
pub mod runtime;
pub mod settings;
pub mod store;
pub mod transfer;

/// 单测用的假远端与临时目录。
#[cfg(test)]
pub(crate) mod testutil;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use chrono::Utc;
use tauri::async_runtime::Mutex as AsyncMutex;

use crate::persist::{CFG_FILE, write_atomic};
use crate::sync::store::{RemoteStore, get_optional};
use crate::models::AppError;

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

/// 副本名拆出来的东西。
pub(crate) struct ConflictName {
    /// 原文件名
    pub original: String,
    /// 留下副本的是哪台连接。旧格式没这一段
    pub provider: Option<String>,
    /// 产生时间，秒级时间戳
    pub created_at_sec: i64,
}

/// 把 `a.jpg.json.conflict-nutstore-1719` 拆开。
///
/// 旧格式 `a.jpg.json.conflict-1719` 不带来源，那种 `provider` 为 `None`，
/// 仍然要认得出来，否则升级前留下的副本会从列表里消失。
pub(crate) fn split_conflict_name(name: &str) -> Option<ConflictName> {
    let (original, tail) = name.rsplit_once(CONFLICT_MARK)?;
    if original.is_empty() {
        return None;
    }
    let (provider, ts) = match tail.rsplit_once('-') {
        Some((p, t)) if !p.is_empty() => (Some(p.to_string()), t),
        _ => (None, tail),
    };
    Some(ConflictName {
        original: original.to_string(),
        provider,
        created_at_sec: ts.parse().ok()?,
    })
}

/// 把将被替换的那份存成原文件旁边的副本，返回副本路径。
///
/// 项目与 settings.json 共用这一份命名规则。写不下就报错：留不下副本就不该覆盖。
pub(crate) fn save_copy(original: &Path, body: &str, provider: &str) -> Result<PathBuf, AppError> {
    let name = original
        .file_name()
        .ok_or_else(|| AppError::new("sync.copyBesideOriginal"))?
        .to_string_lossy()
        .into_owned();
    // 来源进文件名后还得拆得回来：分隔符与非字母数字一律压掉
    let tag: String = provider
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let ts = Utc::now().timestamp();
    // 来源空着就退回旧写法，免得写出 `conflict--123` 这种拆不回来的名字
    let suffix = if tag.is_empty() {
        format!("{ts}")
    } else {
        format!("{tag}-{ts}")
    };
    let copy = original.with_file_name(format!("{name}{CONFLICT_MARK}{suffix}"));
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

/// 远端 cfg 里的 id 必须等于远端目录名，不一致就返回那份 id。
///
/// 对不上说明这份是从别的项目拷来的，动它就会与原文件共用身份。老数据没有 id，
/// 那种放行：它只是还没被赋过身份。
pub fn remote_id_conflict(cfg_body: &str, project_id: &str) -> Option<String> {
    let in_file = serde_json::from_str::<serde_json::Value>(cfg_body)
        .ok()
        .and_then(|v| v.get("id").and_then(|i| i.as_str()).map(str::to_string))
        .unwrap_or_default();
    if in_file.is_empty() || in_file == project_id {
        return None;
    }
    Some(in_file)
}

/// 取远端 cfg 并核对它的 id。连 cfg 都读不到就当没有可验的。
pub async fn check_remote_id(client: &dyn RemoteStore, project_id: &str) -> Result<(), AppError> {
    let path = format!(
        "{}/{CFG_FILE}",
        project::targets::remote_project_dir(project_id)
    );
    let Some((body, _)) = get_optional(client, &path).await? else {
        return Ok(());
    };
    match remote_id_conflict(&body, project_id) {
        Some(remote_id) => Err(AppError::with(
            "sync.projectIdMismatch",
            serde_json::json!({ "projectId": project_id, "remoteId": remote_id }),
        )),
        None => Ok(()),
    }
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
        let remote_id = remote_id_conflict(r#"{"id":"a","name":"demo"}"#, "b").unwrap();
        assert_eq!(remote_id, "a");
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

    /// 新名字带来源，升级前留下的旧名字也得认得出来
    #[test]
    fn conflict_name_splits_both_shapes() {
        let tagged = split_conflict_name("a.jpg.json.conflict-nutstore-1719").unwrap();
        assert_eq!(tagged.original, "a.jpg.json");
        assert_eq!(tagged.provider.as_deref(), Some("nutstore"));
        assert_eq!(tagged.created_at_sec, 1719);

        let legacy = split_conflict_name("a.jpg.json.conflict-1719").unwrap();
        assert_eq!(legacy.original, "a.jpg.json");
        assert_eq!(legacy.provider, None);
        assert_eq!(legacy.created_at_sec, 1719);
    }

    /// 写下去的名字必须拆得回来，原名里带点也不例外
    #[test]
    fn conflict_name_round_trips_through_save_copy() {
        let dir = std::env::temp_dir().join(format!("viz-copy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let copy = save_copy(&dir.join("a.jpg.json"), "body", "webdav").unwrap();
        let name = copy.file_name().unwrap().to_string_lossy().into_owned();

        let parsed = split_conflict_name(&name).unwrap();
        assert_eq!(parsed.original, "a.jpg.json");
        assert_eq!(parsed.provider.as_deref(), Some("webdav"));
    }

    /// 来源里的分隔符会被压掉，否则名字拆不回来
    #[test]
    fn conflict_name_survives_a_messy_provider() {
        let dir = std::env::temp_dir().join(format!("viz-copy-messy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let copy = save_copy(&dir.join("cfg.json"), "body", "my-webdav/x").unwrap();
        let name = copy.file_name().unwrap().to_string_lossy().into_owned();

        let parsed = split_conflict_name(&name).unwrap();
        assert_eq!(parsed.provider.as_deref(), Some("my_webdav_x"));
    }

    /// 来源空着就退回旧写法，`conflict--123` 那种拆不回来
    #[test]
    fn conflict_name_without_a_provider_keeps_the_old_shape() {
        let dir = std::env::temp_dir().join(format!("viz-copy-blank-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let copy = save_copy(&dir.join("cfg.json"), "body", "").unwrap();
        let name = copy.file_name().unwrap().to_string_lossy().into_owned();

        let parsed = split_conflict_name(&name).unwrap();
        assert_eq!(parsed.provider, None);
    }
}
