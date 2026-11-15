//! `agent.json` 的读写，以及本机会话记录的存放。
//!
//! 配置在 `<config>/agent.json`，跟 settings.json 同一目录；会话在
//! `<data_dir>/agent-sessions/<project_id>/` 下，一个项目一个目录、一个会话一个文件。
//! 会话目录不进任何同步清单，它随对话长，云上放不下。
use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{AgentConfig, AgentSession, CURRENT_SESSION_VERSION};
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
fn safe_segment(seg: &str) -> Result<&str, String> {
    let is_all_dots = !seg.is_empty() && seg.chars().all(|c| c == '.');
    if seg.trim().is_empty() || seg.contains(['/', '\\']) || seg.contains("..") || is_all_dots {
        return Err(format!("[agent] 非法的标识：{seg}"));
    }
    Ok(seg)
}

/// 某个项目的会话目录。`root` 是会话根目录，由调用方给，这一层不读全局。
fn session_dir(root: &Path, project_id: &str) -> Result<PathBuf, String> {
    Ok(root.join(safe_segment(project_id)?))
}

/// 会话文件路径。
fn session_path(root: &Path, project_id: &str, session_id: &str) -> Result<PathBuf, String> {
    let name = format!("{}.{SESSION_FILE_EXT}", safe_segment(session_id)?);
    Ok(session_dir(root, project_id)?.join(name))
}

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
pub fn save_agent(config: &AgentConfig) -> Result<(), String> {
    save_agent_to(&get_agent_path(), config)
}

/// 写指定路径的 agent.json，版本号在这里盖章。
///
/// 同步层用它落地拉回来的那份，路径由调用方给。
pub fn save_agent_to(path: &Path, config: &AgentConfig) -> Result<(), String> {
    let mut config = config.clone();
    config.set_version(crate::models::CURRENT_AGENT_CONFIG_VERSION);
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    write_atomic(path, &json)
}

// ======================== 会话 ========================

/// 新建一个会话并落盘。
pub fn create_session(
    root: &Path,
    project_id: &str,
    title: &str,
    revert_steps: u32,
) -> Result<AgentSession, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let session = AgentSession {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: safe_segment(project_id)?.to_string(),
        title: title.to_string(),
        created_at: now.clone(),
        updated_at: now,
        ..AgentSession::default()
    };
    save_session(root, &session, revert_steps)?;
    Ok(session)
}

/// 列出一个项目的全部会话，按更新时间倒序。
///
/// 单个坏文件跳过，不该让整个列表读不出来。
pub fn list_sessions(root: &Path, project_id: &str) -> Result<Vec<AgentSession>, String> {
    let dir = session_dir(root, project_id)?;
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if Path::new(&name).extension().and_then(|e| e.to_str()) != Some(SESSION_FILE_EXT) {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        match load_session_json(&content) {
            Ok(s) => out.push(s),
            Err(e) => eprintln!("[agent] 会话解析失败 {}: {e}", path.display()),
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

/// 读一个会话。
pub fn load_session(
    root: &Path,
    project_id: &str,
    session_id: &str,
) -> Result<AgentSession, String> {
    let path = session_path(root, project_id, session_id)?;
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    load_session_json(&content)
}

/// 写一个会话：裁掉超出的回滚点，盖上版本号与更新时间。
///
/// 回滚点带的是每张图动手前后的整份标注，不裁就是看着它长满磁盘。
pub fn save_session(root: &Path, session: &AgentSession, revert_steps: u32) -> Result<(), String> {
    let mut session = session.clone();
    trim_snapshots(&mut session, revert_steps);
    session.version = CURRENT_SESSION_VERSION;
    session.updated_at = chrono::Utc::now().to_rfc3339();
    let json = serde_json::to_string_pretty(&session).map_err(|e| e.to_string())?;
    write_atomic(
        &session_path(root, &session.project_id, &session.id)?,
        &json,
    )
}

/// 删掉一个会话。不存在视为成功。
pub fn delete_session(root: &Path, project_id: &str, session_id: &str) -> Result<(), String> {
    let path = session_path(root, project_id, session_id)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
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
    project_id: &str,
    session_id: &str,
    at: &str,
    revert_steps: u32,
) -> Result<AgentSession, String> {
    let mut session = load_session(root, project_id, session_id)?;
    let idx = session
        .snapshots
        .iter()
        .position(|s| s.at == at)
        .ok_or_else(|| format!("[agent] 找不到回滚点：{at}"))?;

    let changes: Vec<_> = session.snapshots[idx]
        .images
        .iter()
        .map(|c| (c.filename.clone(), c.before.clone()))
        .collect();
    super::project::restore_records(records_dir, &changes)?;

    let dropped = session.snapshots.len() - idx;
    session.snapshots.truncate(idx);
    session.audit.push(crate::models::SessionAuditEntry {
        at: chrono::Utc::now().to_rfc3339(),
        kind: crate::models::AUDIT_REVERT.to_string(),
        target: at.to_string(),
        detail: format!("撤销这一步，连同之后的 {} 个回滚点", dropped - 1),
        ok: true,
    });
    save_session(root, &session, revert_steps)?;
    Ok(session)
}

/// 只保留最新的 `keep` 个回滚点，最老的先走。
fn trim_snapshots(session: &mut AgentSession, keep: u32) {
    let keep = keep as usize;
    if session.snapshots.len() <= keep {
        return;
    }
    let drop = session.snapshots.len() - keep;
    session.snapshots.drain(..drop);
}

/// 从一段 JSON 读会话。读不出来要报错：会话是用户的内容，
/// 悄悄给个空会话等于把对话弄丢了。
fn load_session_json(content: &str) -> Result<AgentSession, String> {
    let raw: serde_json::Value =
        serde_json::from_str(content).map_err(|e| format!("[agent] 解析失败: {e}"))?;
    adopt::<AgentSession>(raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每条测试独立目录，测试并行跑会互相删文件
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

        save_session(&root, &s, 2).unwrap();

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
            "annotation_type": "point",
            "label_id": "l1",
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
            });
        }
        save_session(&root, &s, 20).unwrap();
        crate::persist::project::write_record(
            &records.join(crate::persist::project::record_filename("a.png")),
            record_with("a.png", 3),
        )
        .unwrap();

        // t2 是第二步，它动手前只有一条
        let back = revert_snapshot(&root, &records, "p1", &s.id, "t2", 20).unwrap();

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
        assert!(revert_snapshot(&root, &records, "p1", &s.id, "t3", 20).is_err());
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
        });
        save_session(&root, &s, 20).unwrap();

        let back = revert_snapshot(&root, &records, "p1", &s.id, "t1", 20).unwrap();

        assert!(back.snapshots.is_empty());
        assert!(fs::read_dir(&records).unwrap().next().is_none());
    }
}
