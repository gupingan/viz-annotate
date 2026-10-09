use std::fs;
use std::path::PathBuf;

use crate::models::{AppSettings, CURRENT_SETTINGS_VERSION};

/// 获取设置文件路径（{data_dir}/config/settings.json）
/// 使用 dirs::data_dir() 独立计算，不依赖 settings.json 自身的 data_dir 字段，避免循环依赖。
pub fn get_settings_path(_app: &tauri::AppHandle) -> PathBuf {
    let base = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("viz-annotate");
    base.join("config").join("settings.json")
}

/// Recursively merge missing fields from `default` into `old`.
/// Preserves existing values, fills in new defaults, drops obsolete keys.
fn merge_missing_fields(old: &mut serde_json::Value, default: &serde_json::Value) {
    if let (Some(old_map), Some(default_map)) = (old.as_object_mut(), default.as_object()) {
        for (key, default_val) in default_map {
            if !old_map.contains_key(key) {
                old_map.insert(key.clone(), default_val.clone());
            } else if default_val.is_object() {
                if let Some(old_val) = old_map.get_mut(key) {
                    merge_missing_fields(old_val, default_val);
                }
            }
        }
    }
}

/// 将旧版本设置迁移到当前版本（递归合并缺失字段，保留已有值）
fn migrate_settings(old: AppSettings) -> AppSettings {
    let defaults = AppSettings::default();
    let mut old_value = serde_json::to_value(&old).unwrap();
    let default_value = serde_json::to_value(&defaults).unwrap();
    merge_missing_fields(&mut old_value, &default_value);
    serde_json::from_value(old_value).unwrap_or(defaults)
}

/// 加载应用设置。文件不存在则创建默认设置，版本过低则自动迁移。
pub fn load_settings(app: &tauri::AppHandle) -> AppSettings {
    let path = get_settings_path(app);
    if path.exists() {
        let content = fs::read_to_string(&path).unwrap_or_default();
        let settings: AppSettings = serde_json::from_str(&content).unwrap_or_default();
        if settings.version < CURRENT_SETTINGS_VERSION {
                println!(
                    "[settings] migrating config from version {} to {}",
                    settings.version, CURRENT_SETTINGS_VERSION
                );
            let mut migrated = migrate_settings(settings);
            migrated.version = CURRENT_SETTINGS_VERSION;
            if let Err(e) = save_settings(app, &migrated) {
                eprintln!("[settings] migration save failed: {}", e);
            } else {
                println!("[settings] migration complete (version: {})", migrated.version);
            }
            return migrated;
        }
        settings
    } else {
        let settings = AppSettings::default();
        let _ = fs::create_dir_all(path.parent().unwrap());
        let _ = fs::write(&path, serde_json::to_string_pretty(&settings).unwrap());
        settings
    }
}

/// 保存应用设置到 settings.json
pub fn save_settings(app: &tauri::AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = get_settings_path(app);
    let _ = fs::create_dir_all(path.parent().unwrap());
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// 获取项目根目录路径（data_dir/projects/）
pub fn get_projects_dir(app: &tauri::AppHandle) -> PathBuf {
    let settings = load_settings(app);
    PathBuf::from(&settings.data_dir).join("projects")
}
