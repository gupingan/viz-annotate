//! 自动推送的会话状态，以及退出前的尽力推送。
//!
//! 只推这一轮真写过的项目：退出时扫全部项目要读几千个文件，而退出推送
//! 要补的是「刚编辑完就退软件」这一种，别的留给下次启动的自动推送。

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use tauri::AppHandle;

use crate::persist::{get_projects_dir, get_settings_dir, load_settings};
use crate::sync::project::auto_push_project;
use crate::sync::project::targets::{is_predict_sync_enabled, is_sync_enabled};
use crate::sync::project_sync_lock;
use crate::sync::providers::client_for;
use crate::sync::settings::auto_push_settings;

/// 退出前最多等这么久。推不完就退，下次启动的自动推送会补上。
const EXIT_BUDGET: Duration = Duration::from_secs(5);

#[derive(Default)]
struct Touched {
    projects: HashSet<String>,
    settings: bool,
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

/// 有没有等着推出去的改动。没有就不该拖住退出。
pub fn is_dirty() -> bool {
    let t = touched();
    t.settings || !t.projects.is_empty()
}

/// 退出前把没推出去的改动送走。
///
/// 逐条吞掉错误：退出时没有地方可以报给用户，慢一秒不如下次启动补推。
pub async fn push_on_exit(app: AppHandle) {
    let watchdog = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(EXIT_BUDGET);
        watchdog.exit(0);
    });

    let (projects, settings_dirty) = {
        let mut t = touched();
        let mut ids: Vec<String> = t.projects.drain().collect();
        ids.sort();
        (ids, std::mem::take(&mut t.settings))
    };

    let cfg = load_settings();
    let config_dir = get_settings_dir();
    let projects_dir = get_projects_dir();

    if settings_dirty && cfg.sync_settings && cfg.auto_push_settings {
        match client_for(&cfg) {
            Ok(client) => {
                if let Err(e) = auto_push_settings(client.as_ref(), &config_dir, &cfg).await {
                    eprintln!("[sync] 退出前设置推送失败: {e}");
                }
            }
            Err(e) => eprintln!("[sync] 退出前设置推送失败: {e}"),
        }
    }

    if !cfg.auto_push_project {
        return;
    }
    for id in projects {
        if !is_sync_enabled(&projects_dir, &id) {
            continue;
        }
        let client = match client_for(&cfg) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("[sync] 退出前推送 {id} 失败: {e}");
                break;
            }
        };
        let predict = is_predict_sync_enabled(&projects_dir, &id);
        let lock = project_sync_lock(&id);
        let _guard = lock.lock().await;
        if let Err(e) = auto_push_project(client.as_ref(), &projects_dir, &id, predict).await {
            eprintln!("[sync] 退出前推送 {id} 失败: {e}");
        }
    }
}
