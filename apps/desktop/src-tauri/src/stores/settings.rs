use std::fs;
use std::path::PathBuf;

use crate::models::{AppSettings, CURRENT_SETTINGS_VERSION};
use crate::versioned::{VersionedConfig, adopt};

pub const PROJECTS_DIR: &str = "projects";

/// 获取项目根目录路径，先读应用设置，走 adopt 通道
pub fn get_projects_dir() -> PathBuf {
    let settings = load_settings();
    PathBuf::from(&settings.data_dir).join(PROJECTS_DIR)
}

/// 获取设置文件路径（{dirs::data_dir()}/{viz-annotate}/config/settings.json）
pub fn get_settings_path() -> PathBuf {
    let base = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("viz-annotate");
    base.join("config").join("settings.json")
}

/// 加载应用设置。文件不存在则创建默认设置，版本过低则自动迁移。
pub fn load_settings() -> AppSettings {
    let path = get_settings_path();
    if !path.exists() {
        let settings = AppSettings::default();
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

/// 保存应用设置到 settings.json
pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let mut settings = settings.clone();
    settings.version = CURRENT_SETTINGS_VERSION;
    let path = get_settings_path();
    let _ = fs::create_dir_all(path.parent().unwrap());
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}
