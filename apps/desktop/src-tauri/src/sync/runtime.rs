//! 本机的同步调度状态：限流暂停与待推清单。
//!
//! 存 `config_dir` 下的 `.sync-runtime.json`，不参与同步。暂停是服务端给的，
//! 重启后接着算数，否则一开软件就又撞上去。

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::persist::write_atomic;

const FILE: &str = ".sync-runtime.json";

/// 限流类错误的固定字样，[`is_rate_limited`] 认它。
///
/// 错误串会被各层包上文件路径之类的前缀，所以只能用 `contains` 认。
pub const RATE_LIMIT_MARK: &str = "限流：";

/// 这个错误是不是服务端在限流（429 / 503 一类）。
pub fn is_rate_limited(err: &str) -> bool {
    err.contains(RATE_LIMIT_MARK)
}

/// 自动推送暂停到哪一刻。不在暂停中返回 `None`。
pub fn pause_until(config_dir: &Path, remote_id: &str) -> Option<DateTime<Utc>> {
    let mut state = State::load(config_dir);
    let until = state
        .paused_until
        .get(remote_id)
        .and_then(|s| parse(s))
        .filter(|u| *u > Utc::now());
    if until.is_some() {
        return until;
    }
    // 过期的顺手清掉，不然文件里会一直堆着
    if state.paused_until.remove(remote_id).is_some() {
        let _ = state.save(config_dir);
    }
    None
}

/// 记下限流，返回暂停到哪一刻。
pub fn pause(config_dir: &Path, remote_id: &str, minutes: u32) -> DateTime<Utc> {
    let until = Utc::now() + Duration::minutes(i64::from(minutes.max(1)));
    let mut state = State::load(config_dir);
    state
        .paused_until
        .insert(remote_id.to_string(), until.to_rfc3339());
    let _ = state.save(config_dir);
    until
}

/// 解除这台远端的暂停。
pub fn resume(config_dir: &Path, remote_id: &str) {
    let mut state = State::load(config_dir);
    if state.paused_until.remove(remote_id).is_some() {
        let _ = state.save(config_dir);
    }
}

/// 没推出去的改动。
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub projects: Vec<String>,
    pub settings: bool,
    pub agent: bool,
}

impl Pending {
    pub fn is_empty(&self) -> bool {
        !self.settings && !self.agent && self.projects.is_empty()
    }
}

/// 把没推出去的改动记下来，下次接着推。
pub fn stash_pending(config_dir: &Path, pending: Pending) {
    if pending.is_empty() {
        return;
    }
    let mut state = State::load(config_dir);
    state.pending.settings |= pending.settings;
    state.pending.agent |= pending.agent;
    for id in pending.projects {
        if !state.pending.projects.contains(&id) {
            state.pending.projects.push(id);
        }
    }
    let _ = state.save(config_dir);
}

/// 取走待推清单，同时清空。
pub fn take_pending(config_dir: &Path) -> Pending {
    let mut state = State::load(config_dir);
    let out = std::mem::take(&mut state.pending);
    let _ = state.save(config_dir);
    out
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct State {
    paused_until: HashMap<String, String>,
    pending: Pending,
}

impl State {
    fn load(config_dir: &Path) -> Self {
        fs::read_to_string(config_dir.join(FILE))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save(&self, config_dir: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        write_atomic(&config_dir.join(FILE), &json)
    }
}

fn parse(s: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-runtime-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 一台被限流不影响另一台
    #[test]
    fn pause_is_per_remote() {
        let dir = scratch("per-remote");
        pause(&dir, "a", 10);

        assert!(pause_until(&dir, "a").is_some());
        assert!(pause_until(&dir, "b").is_none());

        resume(&dir, "a");
        assert!(pause_until(&dir, "a").is_none());
    }

    /// 暂停要活过重启
    #[test]
    fn pause_survives_a_reload() {
        let dir = scratch("reload");
        let until = pause(&dir, "a", 15);

        let again = pause_until(&dir, "a").expect("重启后还在暂停中");
        assert_eq!(again, until);
    }

    /// 待推清单取走即清空，重复记同一项不叠加
    #[test]
    fn pending_is_taken_once() {
        let dir = scratch("pending");
        stash_pending(
            &dir,
            Pending {
                projects: vec!["a".into(), "a".into()],
                settings: true,
                agent: false,
            },
        );

        let got = take_pending(&dir);
        assert_eq!(got.projects, vec!["a".to_string()]);
        assert!(got.settings);
        assert!(!got.agent);
        assert!(take_pending(&dir).is_empty());
    }
}
