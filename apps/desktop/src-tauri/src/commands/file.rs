use std::fs;
use crate::models::AppError;

/// 删除指定文件。
///
/// path 是绝对路径，不做项目作用域校验，能碰到哪些文件由 fs capability 决定。
#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), AppError> {
    fs::remove_file(&path).map_err(|e| AppError::detail("file.removeFailed", e))?;
    Ok(())
}
