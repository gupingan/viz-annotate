use std::fs;
use crate::models::AppError;

/// 删除指定文件。
///
/// # Arguments
/// * `path` - 文件路径
#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), AppError> {
    fs::remove_file(&path).map_err(|e| AppError::detail("file.removeFailed", e))?;
    Ok(())
}
