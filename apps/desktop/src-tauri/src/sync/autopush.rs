//! 自动推送的会话状态，以及退出前的尽力推送。
//!
//! 只推这一轮真写过的项目：退出时扫全部项目要读几千个文件，而退出推送
//! 要补的是「刚编辑完就退软件」这一种，别的留给下次启动的自动推送。

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use tauri::AppHandle;

use crate::persist::{get_projects_dir, get_settings_dir, load_agent, load_settings};
use crate::sync::agent::auto_push_agent;
use crate::sync::project::auto_push_project;
use crate::sync::project::targets::{is_predict_sync_enabled, is_sync_enabled};
use crate::sync::project_sync_lock;
use crate::sync::providers::client_for;
use crate::sync::runtime::{self, Pending};
use crate::sync::settings::auto_push_settings;

/// 退出前最多等这么久。推不完就退，下次启动的自动推送会补上。
const EXIT_BUDGET: Duration = Duration::from_secs(5);

#[derive(Default)]
struct Touched {
    projects: HashSet<String>,
    settings: bool,
    agent: bool,
}

static TOUCHED: LazyLock<Mutex<Touched>> = LazyLock::new(|| Mutex::new(Touched::default()));

fn touched() -> std::sync::MutexGuard<'static, Touched> {
    TOUCHED.lock().expect("改动集被毒化")
}

/// 记下这个项目被写过。
pub fn mark_project(project_id: &str) {
    touched().projects.insert(project_id.to_string());
}

/// 记下 settings.json 被写过。
pub fn mark_settings() {
    touched().settings = true;
}

/// 记下 agent.json 被写过。
pub fn mark_agent() {
    touched().agent = true;
}

/// 有没有等着推出去的改动。没有就不该拖住退出。
pub fn is_dirty() -> bool {
    let t = touched();
    t.settings || t.agent || !t.projects.is_empty()
}

/// 自动推送暂停到哪一刻。`None` 表示现在可以推。
pub fn paused_until() -> Option<DateTime<Utc>> {
    let cfg = load_settings();
    runtime::pause_until(&get_settings_dir(), &cfg.provider_config().identity())
}

/// 取走攒下的改动。
fn drain_touched() -> Pending {
    let mut t = touched();
    let mut projects: Vec<String> = t.projects.drain().collect();
    projects.sort();
    Pending {
        projects,
        settings: std::mem::take(&mut t.settings),
        agent: std::mem::take(&mut t.agent),
    }
}

/// 把攒下的改动送出去，返回真的送走了几项。
///
/// 逐条吞掉错误：自动推送没有地方可以报给用户，慢一秒不如下次补推。
/// 暂停中一个请求都不发，改动原样留着；被限流就当场收手，剩下的记进
/// 待推清单，别把服务端的封禁拖长。
pub async fn flush() -> usize {
    let cfg = load_settings();
    let config_dir = get_settings_dir();
    if runtime::pause_until(&config_dir, &cfg.provider_config().identity()).is_some() {
        return 0;
    }

    let stashed = runtime::take_pending(&config_dir);
    let mut pending = drain_touched();
    pending.settings |= stashed.settings;
    pending.projects.extend(stashed.projects);
    pending.projects.sort();
    pending.projects.dedup();
    if pending.is_empty() {
        return 0;
    }

    let projects_dir = get_projects_dir();
    let mut sent = 0usize;

    if pending.settings && cfg.sync_settings && cfg.auto_push_settings {
        if let Ok(client) = client_for(&cfg) {
            match auto_push_settings(client.as_ref(), &config_dir, &cfg).await {
                Ok(_) => sent += 1,
                Err(e) => {
                    eprintln!("[sync] 设置推送失败: {e}");
                    if runtime::is_rate_limited(&e) {
                        // 收手：这一项和剩下的都留到恢复后再推
                        runtime::stash_pending(&config_dir, pending);
                        return sent;
                    }
                }
            }
        }
    }

    let agent_cfg = load_agent();
    if pending.agent && agent_cfg.sync_agent && agent_cfg.auto_push_agent {
        if let Ok(client) = client_for(&cfg) {
            match auto_push_agent(client.as_ref(), &config_dir, &agent_cfg).await {
                Ok(_) => sent += 1,
                Err(e) => {
                    eprintln!("[sync] Agent 配置推送失败: {e}");
                    if runtime::is_rate_limited(&e) {
                        // 收手：这一项和剩下的都留到恢复后再推
                        runtime::stash_pending(&config_dir, pending);
                        return sent;
                    }
                }
            }
        }
    }

    if !cfg.auto_push_project {
        return sent;
    }
    let ids = pending.projects.clone();
    for (i, id) in ids.iter().enumerate() {
        if !is_sync_enabled(&projects_dir, id) {
            continue;
        }
        let Ok(client) = client_for(&cfg) else {
            continue;
        };
        let predict = is_predict_sync_enabled(&projects_dir, id);
        let lock = project_sync_lock(id);
        let _guard = lock.lock().await;
        let result = auto_push_project(client.as_ref(), &projects_dir, id, predict).await;
        drop(_guard);

        let stopped = match result {
            Ok(report) => {
                sent += 1;
                report.errors.iter().any(|e| runtime::is_rate_limited(e))
            }
            Err(e) => {
                eprintln!("[sync] 推送 {id} 失败: {e}");
                runtime::is_rate_limited(&e)
            }
        };
        if stopped {
            // 当前这个也可能只推出去一半，一起留到恢复后再推
            runtime::stash_pending(
                &config_dir,
                Pending {
                    projects: ids[i..].to_vec(),
                    settings: false,
                    agent: false,
                },
            );
            return sent;
        }
    }
    sent
}

/// 退出前把没推出去的改动送走。
pub async fn push_on_exit(app: AppHandle) {
    let watchdog = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(EXIT_BUDGET);
        watchdog.exit(0);
    });

    if paused_until().is_some() {
        // 推了只会把封禁拖长。记进待推清单，下次启动接着推
        runtime::stash_pending(&get_settings_dir(), drain_touched());
        return;
    }
    flush().await;
}
