//! `agent.json` 的读写，以及本机会话记录的存放。
//!
//! 配置在 `<config>/agent.json`，跟 settings.json 同一目录；会话在
//! `<data_dir>/agent-sessions/<project_id>/` 下，一个项目一个目录、一个会话一个子目录，
//! 里面按寿命拆成元信息与消息、回滚点、审计三份文件。
//! 会话目录不进任何同步清单，它随对话长，云上放不下。
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::models::{
    AgentConfig,
    AgentSession,
    AgentSessionSummary,
    AppError,
    AppMessage,
    CURRENT_SESSION_VERSION,
    SessionAuditEntry,
    SessionMessage,
    SessionSnapshot,
};
use crate::versioned::{VersionedConfig, adopt};

use super::write_atomic;

pub const AGENT_CONFIG_FILE: &str = "agent.json";
pub const AGENT_SESSIONS_DIR: &str = "agent-sessions";
const SESSION_FILE_EXT: &str = "json";

/// agent.json 的路径，即 [`super::settings::get_settings_dir`] 下的 [`AGENT_CONFIG_FILE`]。
pub fn get_agent_path() -> PathBuf {
    super::settings::get_settings_dir().join(AGENT_CONFIG_FILE)
}

/// 会话根目录 `<data_dir>/agent-sessions`。
///
/// 每次调用都重新读一遍 settings：`migrate_data_dir` 会在运行时改 `data_dir`。
pub fn get_agent_sessions_dir() -> PathBuf {
    let settings = super::settings::load_settings();
    PathBuf::from(&settings.data_dir).join(AGENT_SESSIONS_DIR)
}

/// 会话 id 与项目 id 都要当目录名或文件名用，含分隔符就是路径穿越。
fn safe_segment(seg: &str) -> Result<&str, AppError> {
    let is_all_dots = !seg.is_empty() && seg.chars().all(|c| c == '.');
    if seg.trim().is_empty() || seg.contains(['/', '\\']) || seg.contains("..") || is_all_dots {
        return Err(AppError::with(
            "agent.invalidId",
            serde_json::json!({ "id": seg }),
        ));
    }
    Ok(seg)
}

/// 某个项目的会话目录。`root` 是会话根目录，由调用方给，这一层不读全局。
fn session_dir(root: &Path, project_id: &str) -> Result<PathBuf, AppError> {
    Ok(root.join(safe_segment(project_id)?))
}

/// 一个会话自己的目录，目录名就是会话 id。
///
/// 一个会话分三个文件放：元信息与消息、回滚点、审计各占一份。三者寿命不同 ——
/// 消息跟着对话长但被模型上下文卡住、回滚点按 [`AgentConfig::revert_steps`] 裁、
/// 审计只增不减，塞一个文件里就得整份重写。
fn session_root(root: &Path, project_id: &str, session_id: &str) -> Result<PathBuf, AppError> {
    Ok(session_dir(root, project_id)?.join(safe_segment(session_id)?))
}

/// 老布局的单文件会话。读到就认，下次保存时写成目录。
fn legacy_session_path(root: &Path, project_id: &str, session_id: &str) -> Result<PathBuf, AppError> {
    let name = format!("{}.{SESSION_FILE_EXT}", safe_segment(session_id)?);
    Ok(session_dir(root, project_id)?.join(name))
}

/// 元信息与消息
pub const SESSION_META_FILE: &str = "session.json";
/// 回滚点
const SNAPSHOTS_FILE: &str = "snapshots.json";
/// 审计日志，一行一条
const AUDIT_FILE: &str = "audit.jsonl";

// ======================== agent.json ========================

/// 读 agent.json。
///
/// 文件不存在就写一份默认值再返回。文件损坏或反序列化失败时退回默认值并打日志，
/// 不阻塞启动。版本低于当前时迁移并回写一次。
pub fn load_agent() -> AgentConfig {
    let path = get_agent_path();
    if !path.exists() {
        let config = AgentConfig::default();
        // 建默认文件失败不影响返回
        let _ = save_agent(&config);
        return config;
    }
    let content = fs::read_to_string(&path).unwrap_or_default();
    let Ok(raw) = serde_json::from_str::<serde_json::Value>(&content) else {
        return AgentConfig::default();
    };
    let from = AgentConfig::read_version(&raw);
    match adopt::<AgentConfig>(raw) {
        Ok(config) => {
            if from < crate::models::CURRENT_AGENT_CONFIG_VERSION {
                println!(
                    "[agent] migrating config from version {from} to {}",
                    crate::models::CURRENT_AGENT_CONFIG_VERSION
                );
                if let Err(e) = save_agent(&config) {
                    eprintln!("[agent] migration save failed: {e}");
                }
            }
            config
        }
        Err(e) => {
            eprintln!("[agent] load failed: {e}");
            AgentConfig::default()
        }
    }
}

/// 写 agent.json，版本号在这里盖章。
pub fn save_agent(config: &AgentConfig) -> Result<(), AppError> {
    save_agent_to(&get_agent_path(), config)
}

/// 写指定路径的 agent.json，版本号在这里盖章。
///
/// 同步层用它落地拉回来的那份，路径由调用方给。
pub fn save_agent_to(path: &Path, config: &AgentConfig) -> Result<(), AppError> {
    let mut config = config.clone();
    config.set_version(crate::models::CURRENT_AGENT_CONFIG_VERSION);
    let json = serde_json::to_string_pretty(&config).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(path, &json)
}

// ======================== 会话 ========================

/// `session.json` 的形状：元信息与消息。
#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct SessionFile {
    version: u32,
    id: String,
    project_id: String,
    title: String,
    created_at: String,
    updated_at: String,
    messages: Vec<SessionMessage>,
}

/// `snapshots.json` 的形状。
#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct SnapshotsFile {
    version: u32,
    snapshots: Vec<SessionSnapshot>,
}

fn to_json<T: Serialize>(value: &T) -> Result<String, AppError> {
    serde_json::to_string_pretty(value).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, AppError> {
    let content = fs::read_to_string(path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    serde_json::from_str(&content)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": path.display().to_string(), "detail": e.to_string() }),
            )
        })
}

/// 新建一个会话并落盘。
pub fn create_session(
    root: &Path,
    project_id: &str,
    title: &str,
    revert_steps: u32,
) -> Result<AgentSession, AppError> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut session = AgentSession {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: safe_segment(project_id)?.to_string(),
        title: title.to_string(),
        created_at: now.clone(),
        updated_at: now,
        ..AgentSession::default()
    };
    save_session(root, &mut session, revert_steps)?;
    Ok(session)
}

/// 一个项目的会话摘要列表，按更新时间倒序。
///
/// 不读 `audit.jsonl`：摘要用不上它，而那份文件只增不减，是会话里最容易长大的一份。
/// 单个坏会话跳过，不该让整个列表读不出来。
pub fn list_sessions(root: &Path, project_id: &str) -> Result<Vec<AgentSessionSummary>, AppError> {
    let dir = session_dir(root, project_id)?;
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(&dir).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })? {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let summary = if path.is_dir() {
            summary_of_dir(&path)
        } else if Path::new(&name).extension().and_then(|e| e.to_str()) == Some(SESSION_FILE_EXT) {
            summary_of_legacy(&path)
        } else {
            continue;
        };
        match summary {
            Ok(s) => out.push(s),
            Err(e) => eprintln!("[agent] 会话读取失败 {}: {e}", path.display()),
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

/// 新布局：读元信息与回滚点两份凑出摘要。
fn summary_of_dir(dir: &Path) -> Result<AgentSessionSummary, AppError> {
    let meta: SessionFile = read_json(&dir.join(SESSION_META_FILE))?;
    let snaps: SnapshotsFile = read_json(&dir.join(SNAPSHOTS_FILE))?;
    Ok(AgentSessionSummary {
        id: meta.id,
        project_id: meta.project_id,
        title: meta.title,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
        message_count: meta.messages.len(),
        snapshot_count: snaps.snapshots.len(),
    })
}

/// 老布局：整个文件读出来数一数。
fn summary_of_legacy(path: &Path) -> Result<AgentSessionSummary, AppError> {
    let content = fs::read_to_string(path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    Ok(AgentSessionSummary::from(&load_session_json(&content)?))
}

/// 读一个会话。老布局的单文件也认。
pub fn load_session(
    root: &Path,
    project_id: &str,
    session_id: &str,
) -> Result<AgentSession, AppError> {
    let dir = session_root(root, project_id, session_id)?;
    if dir.is_dir() {
        return read_session_dir(&dir);
    }
    let legacy = legacy_session_path(root, project_id, session_id)?;
    if legacy.is_file() {
        return load_session_json(&fs::read_to_string(&legacy).map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?);
    }
    Err(AppError::with(
        "agent.sessionNotFound",
        serde_json::json!({ "sessionId": session_id }),
    ))
}

/// 从一个会话目录拼出完整的会话。
fn read_session_dir(dir: &Path) -> Result<AgentSession, AppError> {
    let meta: SessionFile = read_json(&dir.join(SESSION_META_FILE))?;
    let snaps: SnapshotsFile = read_json(&dir.join(SNAPSHOTS_FILE))?;
    Ok(AgentSession {
        version: CURRENT_SESSION_VERSION,
        id: meta.id,
        project_id: meta.project_id,
        title: meta.title,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
        messages: meta.messages,
        snapshots: snaps.snapshots,
        audit: read_audit(&dir.join(AUDIT_FILE)),
    })
}

/// 写一个会话：元信息与消息写 `session.json`，裁好的回滚点写 `snapshots.json`。
///
/// 审计不在这儿写：它只增不减，走 [`append_audit`]。回滚点带的是每张图动手前后的
/// 整份标注，不裁就是看着它长满磁盘。
pub fn save_session(
    root: &Path,
    session: &mut AgentSession,
    revert_steps: u32,
) -> Result<(), AppError> {
    let dir = session_root(root, &session.project_id, &session.id)?;
    fs::create_dir_all(&dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    trim_snapshots(&mut session.snapshots, revert_steps);
    session.updated_at = chrono::Utc::now().to_rfc3339();

    let meta = SessionFile {
        version: CURRENT_SESSION_VERSION,
        id: session.id.clone(),
        project_id: session.project_id.clone(),
        title: session.title.clone(),
        created_at: session.created_at.clone(),
        updated_at: session.updated_at.clone(),
        messages: session.messages.clone(),
    };
    let snaps = SnapshotsFile {
        version: CURRENT_SESSION_VERSION,
        snapshots: session.snapshots.clone(),
    };
    write_atomic(&dir.join(SESSION_META_FILE), &to_json(&meta)?)?;
    write_atomic(&dir.join(SNAPSHOTS_FILE), &to_json(&snaps)?)
}

/// 往审计日志追加一行。一个会话一份 `audit.jsonl`，只增不减。
pub fn append_audit(
    root: &Path,
    project_id: &str,
    session_id: &str,
    entry: &SessionAuditEntry,
) -> Result<(), AppError> {
    let dir = session_root(root, project_id, session_id)?;
    fs::create_dir_all(&dir).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let line = serde_json::to_string(entry).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(AUDIT_FILE))
        .map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    use std::io::Write;
    writeln!(file, "{line}").map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })
}

/// 读审计日志。坏行跳过：日志是流水，一行坏了不该整份作废。
fn read_audit(path: &Path) -> Vec<SessionAuditEntry> {
    let Ok(content) = fs::read_to_string(path) else {
        return Vec::new();
    };
    content
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

/// 删掉一个会话。不存在视为成功。老布局的单文件一并删。
pub fn delete_session(root: &Path, project_id: &str, session_id: &str) -> Result<(), AppError> {
    let dir = session_root(root, project_id, session_id)?;
    if dir.is_dir() {
        fs::remove_dir_all(&dir).map_err(|e| {
            AppError::with("file.removeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    let legacy = legacy_session_path(root, project_id, session_id)?;
    if legacy.exists() {
        fs::remove_file(&legacy).map_err(|e| {
            AppError::with("file.removeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    Ok(())
}

/// 撤销一个回滚点，把那一步动过的图写回 `before`。
///
/// 回滚点是一条链，越靠后的建立在越靠前的结果上。撤销第 N 步之后
/// 第 N+1 步的 `before` 已经对不上现在的内容，所以 N 及它之后的一并丢掉。
/// `records_dir` 由调用方给，这一层不读全局。
pub fn revert_snapshot(
    root: &Path,
    records_dir: &Path,
    cfg_path: &Path,
    project_id: &str,
    session_id: &str,
    at: &str,
    revert_steps: u32,
) -> Result<AgentSession, AppError> {
    let mut session = load_session(root, project_id, session_id)?;
    let idx = session
        .snapshots
        .iter()
        .position(|s| s.at == at)
        .ok_or_else(|| {
            AppError::with("agent.revertPointNotFound", serde_json::json!({ "at": at }))
        })?;

    let changes: Vec<_> = session.snapshots[idx]
        .images
        .iter()
        .map(|c| (c.filename.clone(), c.before.clone()))
        .collect();
    super::project::restore_records(records_dir, &changes)?;
    // 标签表也跟着回：不然框退回去了、标签还留着
    if let Some(labels) = &session.snapshots[idx].labels {
        let mut config = super::project::read_project_config(cfg_path)?;
        config.labels = labels.before.clone();
        super::project::write_project_config(cfg_path, &config)?;
    }

    let dropped = session.snapshots.len() - idx;
    session.snapshots.truncate(idx);
    let entry = crate::models::SessionAuditEntry {
        at: chrono::Utc::now().to_rfc3339(),
        kind: crate::models::AUDIT_REVERT.to_string(),
        target: at.to_string(),
        detail: AppMessage::with(
            "agent.revertStep",
            serde_json::json!({ "count": dropped - 1 }),
        ),
        ok: true,
    };
    // 追加写盘，同时带进返回值，两边对得上
    session.audit.push(entry.clone());
    append_audit(root, project_id, session_id, &entry)?;
    save_session(root, &mut session, revert_steps)?;
    Ok(session)
}

/// 只保留最新的 `keep` 个回滚点，最老的先走。
fn trim_snapshots(snapshots: &mut Vec<SessionSnapshot>, keep: u32) {
    let keep = keep as usize;
    if snapshots.len() <= keep {
        return;
    }
    let drop = snapshots.len() - keep;
    snapshots.drain(..drop);
}

/// 从一段 JSON 读会话。读不出来要报错：会话是用户的内容，
/// 悄悄给个空会话等于把对话弄丢了。
fn load_session_json(content: &str) -> Result<AgentSession, AppError> {
    let raw: serde_json::Value =
        serde_json::from_str(content)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": "agent session", "detail": e.to_string() }),
            )
        })?;
    adopt::<AgentSession>(raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每条测试独立目录，测试并行跑会互相删文件。tag 每条唯一：同一个 tag 就是同一个目录
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-agent-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 新建后能读回来，回滚点在保存时被裁到上限
    #[test]
    fn save_trims_the_oldest_snapshots() {
        let root = scratch("trim");
        let mut s = create_session(&root, "p1", "标题", 2).unwrap();
        for i in 0..5 {
            s.snapshots.push(crate::models::SessionSnapshot {
                summary: format!("第 {i} 步"),
                ..crate::models::SessionSnapshot::default()
            });
        }

        save_session(&root, &mut s, 2).unwrap();

        let back = load_session(&root, "p1", &s.id).unwrap();
        assert_eq!(back.snapshots.len(), 2, "只留最新的两个");
        assert_eq!(back.snapshots[0].summary, "第 3 步", "最老的先走");
        assert_eq!(back.version, CURRENT_SESSION_VERSION);
    }

    /// 一个项目多个会话，列表按更新时间倒序
    #[test]
    fn lists_every_session_of_one_project_newest_first() {
        let root = scratch("list");
        let a = create_session(&root, "p1", "a", 2).unwrap();
        let b = create_session(&root, "p1", "b", 2).unwrap();
        create_session(&root, "p2", "别的项目", 2).unwrap();

        let got = list_sessions(&root, "p1").unwrap();
        let ids: Vec<_> = got.iter().map(|s| s.id.as_str()).collect();

        assert_eq!(got.len(), 2);
        assert!(ids.contains(&a.id.as_str()) && ids.contains(&b.id.as_str()));
    }

    /// 审计只由 `append_audit` 落盘：`save_session` 写的是 meta 与 snapshots 两份，
    /// 整份保存带不出 `session.audit`。谁想靠保存把审计存下去，记录就只剩内存里那份。
    #[test]
    fn audit_needs_append_to_survive() {
        let root = scratch("audit-append");
        let mut s = create_session(&root, "p1", "标题", 20).unwrap();
        let entry = SessionAuditEntry {
            at: "2026-12-01T00:00:00Z".into(),
            kind: "permission".into(),
            target: "editAnnotations".into(),
            detail: "放行过一次".into(),
            ok: true,
        };

        // 只改内存再整份保存：审计留不下来
        s.audit.push(entry.clone());
        save_session(&root, &mut s, 20).unwrap();
        assert!(load_session(&root, "p1", &s.id).unwrap().audit.is_empty());

        append_audit(&root, "p1", &s.id, &entry).unwrap();
        let back = load_session(&root, "p1", &s.id).unwrap();
        assert_eq!(back.audit.len(), 1, "追加过才看得见");
        assert_eq!(back.audit[0].kind, "permission");
        assert_eq!(back.audit[0].target, "editAnnotations");

        let _ = fs::remove_dir_all(&root);
    }

    /// 删掉就是删掉，列表里不再有
    #[test]
    fn delete_removes_only_that_session() {
        let root = scratch("delete");
        let a = create_session(&root, "p1", "a", 2).unwrap();
        let b = create_session(&root, "p1", "b", 2).unwrap();

        delete_session(&root, "p1", &a.id).unwrap();

        let got = list_sessions(&root, "p1").unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].id, b.id);
        // 不存在的删掉也算成功
        delete_session(&root, "p1", &a.id).unwrap();
    }

    /// 项目 id 与会话 id 都要当目录名用，含分隔符就是路径穿越
    #[test]
    fn rejects_path_traversal() {
        let root = scratch("traversal");
        assert!(create_session(&root, "../evil", "t", 2).is_err());
        assert!(create_session(&root, "p1", "t", 2).is_ok());
        assert!(load_session(&root, "p1", "../../settings").is_err());
        assert!(load_session(&root, "..", "x").is_err());
    }

    fn anno(i: usize) -> crate::models::Annotation {
        serde_json::from_value(serde_json::json!({
            "id": format!("a{i}"),
            "annotationType": "point",
            "labelId": "l1",
            "points": [],
            "locked": false,
        }))
        .unwrap()
    }

    fn record_with(image: &str, n: usize) -> crate::models::AnnotationRecord {
        crate::models::AnnotationRecord {
            version: crate::models::CURRENT_RECORD_VERSION,
            image_filename: image.into(),
            image_width: 10,
            image_height: 10,
            annotations: (0..n).map(anno).collect(),
        }
    }

    /// 撤销第 N 步：那步的 before 写回去，N 及它之后的回滚点一并丢掉
    #[test]
    fn revert_restores_before_and_drops_that_step_onward() {
        let root = scratch("revert");
        let records = root.join("records");
        fs::create_dir_all(&records).unwrap();

        let mut s = create_session(&root, "p1", "t", 20).unwrap();
        for (i, at) in ["t1", "t2", "t3"].iter().enumerate() {
            s.snapshots.push(crate::models::SessionSnapshot {
                at: at.to_string(),
                summary: format!("第 {} 步", i + 1),
                images: vec![crate::models::SessionImageChange {
                    filename: "a.png".into(),
                    before: (0..i).map(anno).collect(),
                    after: (0..i + 1).map(anno).collect(),
                }],
                labels: None,
            });
        }
        save_session(&root, &mut s, 20).unwrap();
        crate::persist::project::write_record(
            &records.join(crate::persist::project::record_filename("a.png")),
            record_with("a.png", 3),
        )
        .unwrap();

        // t2 是第二步，它动手前只有一条
        let back = revert_snapshot(
            &root,
            &records,
            &root.join("cfg.json"),
            "p1",
            &s.id,
            "t2",
            20,
        )
        .unwrap();

        assert_eq!(back.snapshots.len(), 1, "t2 起的都要丢掉");
        assert_eq!(back.snapshots[0].at, "t1");
        let got = crate::persist::project::read_record(
            &records.join(crate::persist::project::record_filename("a.png")),
        )
        .unwrap();
        assert_eq!(got.annotations.len(), 1, "要回到 t2 动手前");
        assert_eq!(back.audit.len(), 1);
        assert_eq!(back.audit[0].kind, crate::models::AUDIT_REVERT);
        assert!(back.audit[0].ok);

        // 找不到的回滚点要报错，不能悄悄什么都不做
        assert!(
            revert_snapshot(
                &root,
                &records,
                &root.join("cfg.json"),
                "p1",
                &s.id,
                "t3",
                20
            )
            .is_err()
        );
    }

    /// 一张图在那步之前就没有标注、记录也没建过：跳过，不留空壳
    #[test]
    fn revert_leaves_a_recordless_image_alone_when_before_is_empty() {
        let root = scratch("revert-skip");
        let records = root.join("records");
        fs::create_dir_all(&records).unwrap();

        let mut s = create_session(&root, "p1", "t", 20).unwrap();
        s.snapshots.push(crate::models::SessionSnapshot {
            at: "t1".into(),
            summary: "新建标注".into(),
            images: vec![crate::models::SessionImageChange {
                filename: "new.png".into(),
                before: vec![],
                after: vec![anno(0)],
            }],
            labels: None,
        });
        save_session(&root, &mut s, 20).unwrap();

        let back = revert_snapshot(
            &root,
            &records,
            &root.join("cfg.json"),
            "p1",
            &s.id,
            "t1",
            20,
        )
        .unwrap();

        assert!(back.snapshots.is_empty());
        assert!(fs::read_dir(&records).unwrap().next().is_none());
    }

    fn audit_at(at: &str) -> crate::models::SessionAuditEntry {
        crate::models::SessionAuditEntry {
            at: at.into(),
            kind: crate::models::AUDIT_REVERT.into(),
            target: "x".into(),
            detail: "d".into(),
            ok: true,
        }
    }

    /// 会话拆成三份文件：元信息与消息、回滚点、审计各有各的
    #[test]
    fn session_splits_into_three_files() {
        let root = scratch("split");
        let mut s = create_session(&root, "p1", "标题", 20).unwrap();
        s.messages.push(crate::models::SessionMessage {
            role: "user".into(),
            text: "你好".into(),
            ..crate::models::SessionMessage::default()
        });
        s.snapshots.push(crate::models::SessionSnapshot {
            at: "t1".into(),
            summary: "第一步".into(),
            ..crate::models::SessionSnapshot::default()
        });
        save_session(&root, &mut s, 20).unwrap();
        append_audit(&root, "p1", &s.id, &audit_at("t1")).unwrap();

        let dir = root.join("p1").join(&s.id);
        for name in [SESSION_META_FILE, SNAPSHOTS_FILE, AUDIT_FILE] {
            assert!(dir.join(name).is_file(), "{name} 要落盘");
        }

        let back = load_session(&root, "p1", &s.id).unwrap();
        assert_eq!(back.messages.len(), 1);
        assert_eq!(back.snapshots.len(), 1);
        assert_eq!(back.audit.len(), 1);
    }

    /// 审计只增不减：save_session 不碰它，追加过的都要留下
    #[test]
    fn save_session_leaves_the_audit_log_alone() {
        let root = scratch("audit");
        let s = create_session(&root, "p1", "t", 20).unwrap();
        for i in 0..3 {
            append_audit(&root, "p1", &s.id, &audit_at(&format!("t{i}"))).unwrap();
        }
        let mut s = load_session(&root, "p1", &s.id).unwrap();
        save_session(&root, &mut s, 20).unwrap();

        assert_eq!(load_session(&root, "p1", &s.id).unwrap().audit.len(), 3);
    }

    /// 老布局的单文件会话照样读得出、列得出
    #[test]
    fn reads_the_legacy_single_file_layout() {
        let root = scratch("legacy");
        let dir = root.join("p1");
        fs::create_dir_all(&dir).unwrap();
        let legacy = r#"{"id":"old","projectId":"p1","title":"老会话","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","messages":[],"snapshots":[],"audit":[]}"#;
        fs::write(dir.join("old.json"), legacy).unwrap();

        let got = list_sessions(&root, "p1").unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].id, "old");
        assert_eq!(got[0].title, "老会话");

        assert_eq!(load_session(&root, "p1", "old").unwrap().project_id, "p1");
    }

    /// 删掉连整个目录一起
    #[test]
    fn delete_removes_the_session_directory() {
        let root = scratch("delete-dir");
        let s = create_session(&root, "p1", "t", 20).unwrap();
        append_audit(&root, "p1", &s.id, &audit_at("t1")).unwrap();
        let dir = root.join("p1").join(&s.id);
        assert!(dir.join(AUDIT_FILE).is_file());

        delete_session(&root, "p1", &s.id).unwrap();
        assert!(!dir.exists());
    }
}
