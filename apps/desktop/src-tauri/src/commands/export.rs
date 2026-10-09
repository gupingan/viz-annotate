/// 导出命令 —— Tauri IPC 接口层。
///
/// 所有导出逻辑委托给 `export/` 子模块，本模块只负责：
/// 1. 接收 Tauri IPC 参数
/// 2. 分发到对应格式导出模块
/// 3. 返回结果

#[tauri::command]
pub async fn export_yolo(
    app: tauri::AppHandle,
    project_name: String,
    output_path: String,
    train_ratio: f64,
) -> Result<String, String> {
    crate::export::yolo::run(&app, &project_name, &output_path, train_ratio)
}

#[tauri::command]
pub async fn export_coco(
    app: tauri::AppHandle,
    project_name: String,
    output_path: String,
) -> Result<String, String> {
    crate::export::coco::run(&app, &project_name, &output_path)
}

#[tauri::command]
pub async fn export_voc(
    app: tauri::AppHandle,
    project_name: String,
    output_path: String,
) -> Result<String, String> {
    crate::export::voc::run(&app, &project_name, &output_path)
}

#[tauri::command]
pub async fn export_csv(
    app: tauri::AppHandle,
    project_name: String,
    output_path: String,
) -> Result<String, String> {
    crate::export::csv::run(&app, &project_name, &output_path)
}

#[tauri::command]
pub async fn export_json(
    app: tauri::AppHandle,
    project_name: String,
    output_path: String,
) -> Result<String, String> {
    crate::export::json::run(&app, &project_name, &output_path)
}
