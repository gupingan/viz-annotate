use std::fs;


/// 删除指定文件。
///
/// # Arguments
/// * `path` - 文件路径
#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), String> {
    fs::remove_file(&path).map_err(|e| e.to_string())?;
    Ok(())
}
