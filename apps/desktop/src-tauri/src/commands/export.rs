/// 导出命令 —— Tauri IPC 接口层。
///
/// 所有导出逻辑委托给 `export/` 子模块，本模块只负责：
/// 1. 接收 Tauri IPC 参数
/// 2. 分发到对应格式导出模块
/// 3. 返回结果

#[tauri::command]
pub async fn export_yolo(
    project_name: String,
    output_path: String,
    train_ratio: f64,
) -> Result<String, String> {
    crate::export::yolo::run(&project_name, &output_path, train_ratio)
}

#[tauri::command]
pub async fn export_coco(project_name: String, output_path: String) -> Result<String, String> {
    crate::export::coco::run(&project_name, &output_path)
}

#[tauri::command]
pub async fn export_voc(project_name: String, output_path: String) -> Result<String, String> {
    crate::export::voc::run(&project_name, &output_path)
}

#[tauri::command]
pub async fn export_csv(project_name: String, output_path: String) -> Result<String, String> {
    crate::export::csv::run(&project_name, &output_path)
}

#[tauri::command]
pub async fn export_json(project_name: String, output_path: String) -> Result<String, String> {
    crate::export::json::run(&project_name, &output_path)
}
