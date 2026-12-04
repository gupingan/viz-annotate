use std::path::PathBuf;

use crate::models::{AppError, AppSettings};
use crate::persist::{AGENT_SESSIONS_DIR, PROJECTS_DIR, load_settings, save_settings};

/// 获取当前应用设置（从 settings.json 加载）
#[tauri::command]
pub fn get_app_settings() -> Result<AppSettings, AppError> {
    Ok(load_settings())
}

/// 获取默认设置（不读取文件，直接返回硬编码默认值）
#[tauri::command]
pub fn get_default_settings() -> AppSettings {
    AppSettings::default()
}

/// 保存应用设置到 settings.json
#[tauri::command]
pub fn save_app_settings(settings: AppSettings) -> Result<(), AppError> {
    crate::sync::autopush::mark_settings();
    save_settings(&settings)
}

/// 递归复制目录
fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> Result<(), AppError> {
    std::fs::create_dir_all(dst).map_err(|e| AppError::detail("file.writeFailed", e))?;
    for entry in std::fs::read_dir(src).map_err(|e| AppError::detail("file.readFailed", e))? {
        let entry = entry.map_err(|e| AppError::detail("file.readFailed", e))?;
        let ty = entry.file_type().map_err(|e| AppError::detail("file.readFailed", e))?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            std::fs::copy(entry.path(), dst.join(entry.file_name()))
                .map_err(|e| AppError::detail("file.writeFailed", e))?;
        }
    }
    Ok(())
}

/// 迁移数据目录到新路径。
///
/// 处理三种情况：
/// 1. 旧路径存在且不同于新路径 → 复制 projects 到新路径，删除旧路径
/// 2. 旧路径不存在但新路径已有 projects → 直接切换
/// 3. 都不存在 → 创建新目录结构
#[tauri::command]
pub fn migrate_data_dir(new_path: String) -> Result<(), AppError> {
    let old_settings = load_settings();
    let old_dir = PathBuf::from(&old_settings.data_dir);
    let new_dir = PathBuf::from(&new_path);
    let new_projects = new_dir.join(PROJECTS_DIR);

    if old_dir.exists() && old_dir != new_dir {
        // 根目录下按名字起的子目录都跟着走：会话留在原地就等于丢了
        for sub in [PROJECTS_DIR, AGENT_SESSIONS_DIR] {
            let from = old_dir.join(sub);
            if !from.exists() {
                continue;
            }
            copy_dir_all(&from, &new_dir.join(sub))?;
            let _ = std::fs::remove_dir_all(&from);
        }
        // 如果原目录为空则删除
        if old_dir.read_dir().map_or(false, |mut d| d.next().is_none()) {
            let _ = std::fs::remove_dir(&old_dir);
        }
    } else if new_projects.exists() {
        // 原路径已不存在，但新路径已有 projects 目录，直接切换
    } else {
        // 原路径不存在，新路径也没有 projects，创建目录结构
        std::fs::create_dir_all(&new_projects).map_err(|e| AppError::detail("file.writeFailed", e))?;
    }

    let new_settings = AppSettings {
        data_dir: new_path,
        ..old_settings
    };
    save_settings(&new_settings)?;
    Ok(())
}

/// 在系统文件管理器中打开并选中指定路径。
///
/// 跨平台实现：
/// - Windows: `explorer /select,{path}`
/// - macOS: `open -R {path}`
/// - Linux: `nautilus --select {path}`，失败则 `xdg-open {parent_dir}`
#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), AppError> {
    #[cfg(target_os = "windows")]
    {
        // 关键：Windows explorer的/select参数必须和路径合并为单个参数，不能分开
        let select_arg = format!("/select,{}", path);
        std::process::Command::new("explorer")
            .arg(&select_arg)
            .spawn()
            .map_err(|e| AppError::detail("app.openFailed", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        // macOS使用-R参数在Finder中显示并选中文件
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| AppError::detail("app.openFailed", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        // Linux先尝试nautilus(GNOME)的选中功能，失败则打开父目录
        // 全限定写法：这段只在 Linux 编译，顶部加 use 会让 Windows 侧报未使用
        let parent_dir = std::path::Path::new(&path)
            .parent()
            .unwrap_or_else(|| std::path::Path::new("/"))
            .to_string_lossy();

        let nautilus_result = std::process::Command::new("nautilus")
            .args(["--select", &path])
            .spawn();

        if nautilus_result.is_err() {
            // 其他桌面环境 fallback 到打开父目录
            std::process::Command::new("xdg-open")
                .arg(&*parent_dir)
                .spawn()
                .map_err(|e| AppError::detail("app.openFailed", e))?;
        }
    }
    Ok(())
}
