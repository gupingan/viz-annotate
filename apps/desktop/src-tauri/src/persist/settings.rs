//! settings.json 的读写，以及数据根目录的解析。

use std::fs;
use std::path::PathBuf;

use crate::models::{AppSettings, CURRENT_SETTINGS_VERSION};
use crate::versioned::{VersionedConfig, adopt};

use super::write_atomic;

pub const PROJECTS_DIR: &str = "projects";

/// 项目根目录 `<data_dir>/projects`。
///
/// 每次调用都重新读一遍 settings，不做缓存：`migrate_data_dir` 会在运行时改
/// `data_dir`，缓存会指向旧目录。
pub fn get_projects_dir() -> PathBuf {
    let settings = load_settings();
    PathBuf::from(&settings.data_dir).join(PROJECTS_DIR)
}

/// settings.json 的路径，即 `<dirs::data_dir()>/viz-annotate/config/settings.json`。
///
/// 从 `dirs::data_dir()` 推导，不读 `settings.data_dir`：换数据目录时设置文件
/// 自己不跟着走，否则迁移完就找不到设置了。
pub fn get_settings_path() -> PathBuf {
    let base = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("viz-annotate");
    base.join("config").join("settings.json")
}

/// 读 settings.json。
///
/// 文件不存在就写一份默认值再返回。文件损坏或反序列化失败时退回默认值并打日志，
/// 不阻塞启动。版本低于当前时迁移并回写一次。
pub fn load_settings() -> AppSettings {
    let path = get_settings_path();
    if !path.exists() {
        let settings = AppSettings::default();
        // 建默认文件失败不影响返回
        let _ = save_settings(&settings);
        return settings;
    }

    let content = fs::read_to_string(&path).unwrap_or_default();
    let Ok(raw) = serde_json::from_str::<serde_json::Value>(&content) else {
        return AppSettings::default();
    };
    let from = AppSettings::read_version(&raw);
    match adopt::<AppSettings>(raw) {
        Ok(settings) => {
            if from < CURRENT_SETTINGS_VERSION {
                println!(
                    "[settings] migrating config from version {from} to {CURRENT_SETTINGS_VERSION}"
                );
                if let Err(e) = save_settings(&settings) {
                    eprintln!("[settings] migration save failed: {e}");
                }
            }
            settings
        }
        Err(e) => {
            eprintln!("[settings] load failed: {e}");
            AppSettings::default()
        }
    }
}

/// 写 settings.json，版本号在这里盖章。
pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let mut settings = settings.clone();
    settings.version = CURRENT_SETTINGS_VERSION;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    write_atomic(&get_settings_path(), &json)
}
