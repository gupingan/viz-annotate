//! agent.json 的同步：推、拉，以及覆盖前留下的副本。
//!
//! 与 [`super::settings`] 同一套语义：云端那份只放换台机器仍成立的配置，
//! 两个同步开关在 [`AgentConfigRemote`] 那一层就被挡下。就一个文件，台账记
//! 版本令牌。会话不在这里 —— 它一个字节都不上云。

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::models::{AgentConfig, AppError, AppMessage};
use crate::persist::{AGENT_CONFIG_FILE, save_agent_to};

use super::PushMode;
use super::ledger::Ledger;
use super::remote::AgentConfigRemote;
use super::store::{PutOutcome, RemoteStore, get_optional};
use super::{ConflictName, is_conflict, same_content, save_copy, split_conflict_name};

/// 云端 agent.json 的相对路径，与本地 `<config>/agent.json` 对齐。
const REMOTE_AGENT_FILE: &str = "config/agent.json";

/// 上次同步时远端那份的版本令牌记在这个文件里。台账在 [`super::ledger`]。
const LEDGER_FILE: &str = ".agent-sync.json";

/// 一次 Agent 配置同步的结果。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSyncReport {
    /// 本次有没有真的写盘或落地
    pub changed: bool,
    /// 云端被别的设备改过，自动推送没有覆盖
    pub remote_changed: bool,
    /// 覆盖前留下的本地副本路径
    pub conflict_copy: Option<String>,
    /// 给 toast 用的一句话
    pub message: AppMessage,
}

/// agent.json 的一个冲突副本。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentConflict {
    /// 副本文件名，恢复与删除按它定位
    pub name: String,
    /// 留下副本的是哪台同步方式。旧格式的副本没这一段
    pub provider: Option<String>,
    /// 副本产生时间，秒级时间戳
    pub created_at_sec: i64,
}

/// 删掉云端的 agent.json，本机那份与副本都不动。目标不存在视为成功。
///
/// 这台远端的台账同时作废：远端没了，留着旧令牌会让下次推送误判成别人改过。
pub async fn delete_remote_agent(client: &dyn RemoteStore, config_dir: &Path) -> Result<(), AppError> {
    client.remove(REMOTE_AGENT_FILE).await?;
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, LEDGER_FILE, &remote_id);
    if ledger.drop_book(&remote_id) == 0 {
        let _ = fs::remove_file(config_dir.join(LEDGER_FILE));
    } else {
        ledger.save(config_dir, LEDGER_FILE)?;
    }
    Ok(())
}

/// 把本机 Agent 配置推到云端。
///
/// 覆盖的是别人改过的那份时，先把它存成 `config_dir` 里的副本；留不下副本就不覆盖。
pub async fn push_agent(
    client: &dyn RemoteStore,
    config_dir: &Path,
    config: &AgentConfig,
) -> Result<AgentSyncReport, AppError> {
    run_push_agent(client, config_dir, config, PushMode::Manual).await
}

/// 自动推送：云端被别的设备改过就一个字节不写。
pub async fn auto_push_agent(
    client: &dyn RemoteStore,
    config_dir: &Path,
    config: &AgentConfig,
) -> Result<AgentSyncReport, AppError> {
    run_push_agent(client, config_dir, config, PushMode::Auto).await
}

async fn run_push_agent(
    client: &dyn RemoteStore,
    config_dir: &Path,
    config: &AgentConfig,
    mode: PushMode,
) -> Result<AgentSyncReport, AppError> {
    let body = serde_json::to_string_pretty(&AgentConfigRemote::from(config))
        .map_err(|e| AppError::detail("file.writeFailed", e))?;
    let path = config_dir.join(AGENT_CONFIG_FILE);
    let mut report = AgentSyncReport::default();
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, LEDGER_FILE, &remote_id);

    let remote = get_optional(client, REMOTE_AGENT_FILE).await?;
    let now = remote.as_ref().and_then(|(_, e)| e.clone());
    if let Some((old, _)) = &remote {
        // 内容已经一样：不留副本，也不必再写一遍
        if same_content(old, &body) {
            ledger.book(&remote_id).etag = now;
            ledger.save(config_dir, LEDGER_FILE)?;
            report.message = AppMessage::new("agent.sync.inSync");
            return Ok(report);
        }
        let moved = is_conflict(ledger.book(&remote_id).etag.as_deref(), now.as_deref());
        // 别的设备改过云端：自动推送只报不写
        if moved && mode == PushMode::Auto {
            report.remote_changed = true;
            report.message = AppMessage::new("agent.sync.remoteChanged");
            return Ok(report);
        }
        // 台账对得上就还是自己上次推的那份，覆盖它不必留底
        if moved {
            let copy = save_copy(&path, old, &client.provider())?;
            report.conflict_copy = Some(copy.to_string_lossy().into_owned());
        }
    }

    // 上级目录要先建出来：坚果云这类服务不会替你补，缺了直接 409
    let remote_dir = REMOTE_AGENT_FILE.rsplit_once('/').map_or("", |(d, _)| d);
    client.ensure_dir(remote_dir).await?;

    match client.put(REMOTE_AGENT_FILE, &body, now.as_deref()).await? {
        PutOutcome::Written { .. } => {}
        PutOutcome::Conflict => {
            // 条件写入被拒说明取回来之后远端又变了：留底后无条件重写一次，
            // 推送是用户明确确认过的覆盖操作
            if let Some((raced, _)) = get_optional(client, REMOTE_AGENT_FILE).await? {
                if !same_content(&raced, &body) {
                    let copy = save_copy(&path, &raced, &client.provider())?;
                    report.conflict_copy = Some(copy.to_string_lossy().into_owned());
                }
            }
            match client.put(REMOTE_AGENT_FILE, &body, None).await? {
                PutOutcome::Written { .. } => {}
                PutOutcome::Conflict => return Err(AppError::new("sync.writeRefused")),
            }
        }
    }

    ledger
        .record(config_dir, LEDGER_FILE, &remote_id, client, REMOTE_AGENT_FILE)
        .await?;
    report.changed = true;
    report.message = AppMessage::new("agent.sync.pushed");
    Ok(report)
}

/// 把云端 Agent 配置拉回本机，两个同步开关保持本机那份。
///
/// 云端没有 agent.json 就报错，本地一个字节都不写。
pub async fn pull_agent(
    client: &dyn RemoteStore,
    config_dir: &Path,
    local: &AgentConfig,
) -> Result<AgentSyncReport, AppError> {
    let Some((body, etag)) = get_optional(client, REMOTE_AGENT_FILE).await? else {
        return Err(AppError::new("sync.cloudAgentMissing"));
    };
    let remote: AgentConfigRemote = serde_json::from_str(&body).map_err(|e| {
        AppError::with(
            "file.parseFailed",
            serde_json::json!({ "file": "agent.json", "detail": e.to_string() }),
        )
    })?;
    let mut report = AgentSyncReport::default();
    let remote_id = client.identity();
    let mut ledger = Ledger::load(config_dir, LEDGER_FILE, &remote_id);

    let ours = serde_json::to_string_pretty(&AgentConfigRemote::from(local))
        .map_err(|e| AppError::detail("file.writeFailed", e))?;
    if same_content(&body, &ours) {
        ledger.book(&remote_id).etag = etag;
        ledger.save(config_dir, LEDGER_FILE)?;
        report.message = AppMessage::new("agent.sync.inSync");
        return Ok(report);
    }

    // 走一遍 adopt：远端可能出自老版本客户端，缺的字段按迁移补
    let merged = remote.into_local(Some(local));
    let config = adopt_agent(merged)?;
    save_agent_to(&config_dir.join(AGENT_CONFIG_FILE), &config)?;

    // 拉完这份就是我的了：记下令牌，下次推送不要把它当别人的改动
    ledger.note(&remote_id, etag);
    ledger.save(config_dir, LEDGER_FILE)?;

    report.changed = true;
    report.message = AppMessage::new("agent.sync.pulled");
    Ok(report)
}

fn adopt_agent(config: AgentConfig) -> Result<AgentConfig, AppError> {
    crate::versioned::adopt(serde_json::to_value(config).map_err(|e| AppError::detail("file.writeFailed", e))?)
}

/// 列出 `config_dir` 里的 Agent 配置冲突副本，按产生时间倒序。
pub fn list_conflicts(config_dir: &Path) -> Result<Vec<AgentConflict>, AppError> {
    if !config_dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(config_dir).map_err(|e| AppError::detail("file.readFailed", e))? {
        let entry = entry.map_err(|e| AppError::detail("file.readFailed", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(ConflictName {
            original,
            provider,
            created_at_sec,
        }) = split_conflict_name(&name)
        else {
            continue;
        };
        // 只认 agent.json 的副本，同目录别的文件不归这里管
        if original != AGENT_CONFIG_FILE {
            continue;
        }
        out.push(AgentConflict {
            name,
            provider,
            created_at_sec,
        });
    }
    out.sort_by(|a, b| b.created_at_sec.cmp(&a.created_at_sec));
    Ok(out)
}

/// 副本文件名 → 绝对路径，只接受 `config_dir` 里 agent.json 的单个副本文件。
fn resolve(config_dir: &Path, name: &str) -> Result<PathBuf, AppError> {
    let bad = || AppError::new("sync.invalidConflictPath");
    let ConflictName { original, .. } = split_conflict_name(name).ok_or_else(bad)?;
    if original != AGENT_CONFIG_FILE || name.contains(['/', '\\']) || name.contains("..") {
        return Err(bad());
    }
    Ok(config_dir.join(name))
}

/// 把副本写回 agent.json，成功后删除副本。
///
/// 副本存的是云端形态，经 `into_local` 合并，两个同步开关保持不变。
pub fn restore_conflict(
    config_dir: &Path,
    name: &str,
    local: &AgentConfig,
) -> Result<(), AppError> {
    let copy = resolve(config_dir, name)?;
    let body = fs::read_to_string(&copy)
        .map_err(|e| AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() })))?;
    let remote: AgentConfigRemote = serde_json::from_str(&body).map_err(|e| {
        AppError::with(
            "file.parseFailed",
            serde_json::json!({ "file": name, "detail": e.to_string() }),
        )
    })?;
    let config = adopt_agent(remote.into_local(Some(local)))?;
    save_agent_to(&config_dir.join(AGENT_CONFIG_FILE), &config)?;
    fs::remove_file(&copy)
        .map_err(|e| AppError::with("file.removeFailed", serde_json::json!({ "detail": e.to_string() })))
}

/// 删掉一个副本。
pub fn delete_conflict(config_dir: &Path, name: &str) -> Result<(), AppError> {
    fs::remove_file(resolve(config_dir, name)?).map_err(|e| AppError::detail("file.removeFailed", e))
}

/// 删掉全部副本，返回删除条数。
pub fn clear_conflicts(config_dir: &Path) -> Result<usize, AppError> {
    let items = list_conflicts(config_dir)?;
    for item in &items {
        delete_conflict(config_dir, &item.name)?;
    }
    Ok(items.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::testutil::{MemStore, REMOTE_ID, scratch};

    fn sample() -> AgentConfig {
        let mut c = AgentConfig::default();
        c.sync_agent = true;
        c.active_model = "m1".into();
        c.models = vec![crate::models::AgentModel {
            id: "m1".into(),
            name: "主模型".into(),
            api_key: "sk-secret".into(),
            max_tokens: 2048,
            ..crate::models::AgentModel::default()
        }];
        c
    }

    #[test]
    fn push_without_a_remote_writes_and_leaves_no_copy() {
        let dir = scratch("agent-push-new");
        let store = MemStore::empty();

        let report =
            tauri::async_runtime::block_on(push_agent(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        assert_eq!(report.conflict_copy, None);
        assert!(store.body(REMOTE_AGENT_FILE).is_some());
        assert_eq!(list_conflicts(&dir).unwrap().len(), 0);
    }

    #[test]
    fn push_saves_a_copy_before_overwriting() {
        let dir = scratch("agent-push-backup");
        let store = MemStore::with(REMOTE_AGENT_FILE, r#"{"activeModel":"other"}"#);

        let report =
            tauri::async_runtime::block_on(push_agent(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        let copy = report.conflict_copy.expect("覆盖前要留底");
        assert!(fs::read_to_string(&copy).unwrap().contains("other"));
        assert_eq!(list_conflicts(&dir).unwrap().len(), 1);
    }

    /// 机器字段不上云，拉回来也别被云端改掉
    #[test]
    fn pull_keeps_machine_fields() {
        let dir = scratch("agent-pull-keep");
        let mut remote = sample();
        remote.active_model = "m2".into();
        remote.sync_agent = false;
        remote.auto_push_agent = false;
        let body =
            serde_json::to_string_pretty(&AgentConfigRemote::from(&remote)).unwrap();
        let store = MemStore::with(REMOTE_AGENT_FILE, &body);

        let report =
            tauri::async_runtime::block_on(pull_agent(&store, &dir, &sample())).unwrap();

        assert!(report.changed);
        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(AGENT_CONFIG_FILE)).unwrap()).unwrap();
        assert_eq!(written["activeModel"], "m2", "偏好要跟着云端走");
        assert_eq!(written["syncAgent"], true, "同步开关是本机的");
        assert_eq!(written["autoPushAgent"], true);
        assert_eq!(written["models"][0]["apiKey"], "sk-secret", "密钥随配置上云");
    }

    #[test]
    fn pull_reports_a_missing_remote_without_writing() {
        let dir = scratch("agent-pull-none");
        let store = MemStore::empty();

        let err = tauri::async_runtime::block_on(pull_agent(&store, &dir, &sample())).unwrap_err();
        assert_eq!(err.code, "sync.cloudAgentMissing", "{err}");
        assert!(!dir.join(AGENT_CONFIG_FILE).exists(), "本地一个字节都不该写");
    }

    /// 读远端失败不是「云端没有」：认证失败、断网这些得原样冒出去，
    /// 否则用户会当成云端是空的，转头就去覆盖
    #[test]
    fn pull_reports_a_read_failure_instead_of_an_empty_cloud() {
        let dir = scratch("agent-pull-denied");
        let store = MemStore::failing_get(AppError::new("sync.authFailed"));

        let err = tauri::async_runtime::block_on(pull_agent(&store, &dir, &sample())).unwrap_err();
        assert_eq!(err.code, "sync.authFailed", "{err}");
        assert!(!dir.join(AGENT_CONFIG_FILE).exists(), "本地一个字节都不该写");
    }

    /// 只认 agent.json 的副本，settings.json 的副本不该被这里碰
    #[test]
    fn resolve_rejects_a_foreign_copy_name() {
        let dir = scratch("agent-resolve");
        assert!(resolve(&dir, "settings.json.conflict-1719").is_err());
        assert!(resolve(&dir, "../agent.json.conflict-1719").is_err());
        assert!(resolve(&dir, &format!("{AGENT_CONFIG_FILE}.conflict-1719")).is_ok());
    }

    /// 自动推送撞上别人的改动只报不写
    #[test]
    fn auto_push_writes_nothing_when_the_remote_moved() {
        let dir = scratch("agent-auto");
        let store = MemStore::with(REMOTE_AGENT_FILE, r#"{"activeModel":"other"}"#);
        // 台账记一个对不上的令牌，让推送以为远端被别的设备动过
        let mut ledger = Ledger::load(&dir, LEDGER_FILE, REMOTE_ID);
        ledger.note(REMOTE_ID, Some("stale".into()));
        ledger.save(&dir, LEDGER_FILE).unwrap();

        let report =
            tauri::async_runtime::block_on(auto_push_agent(&store, &dir, &sample())).unwrap();

        assert!(!report.changed);
        assert!(report.remote_changed);
    }

    /// 删远端只作废它自己的账
    #[test]
    fn delete_remote_agent_keeps_the_other_books() {
        let dir = scratch("agent-keep-books");
        let store = MemStore::with(REMOTE_AGENT_FILE, r#"{"activeModel":"x"}"#);
        let mut ledger = Ledger::load(&dir, LEDGER_FILE, REMOTE_ID);
        ledger.book("other").etag = Some("o-1".into());
        ledger.save(&dir, LEDGER_FILE).unwrap();

        tauri::async_runtime::block_on(delete_remote_agent(&store, &dir)).unwrap();

        let reloaded = Ledger::load(&dir, LEDGER_FILE, "other");
        assert_eq!(reloaded.books.get("other").unwrap().etag.as_deref(), Some("o-1"));
    }
}
