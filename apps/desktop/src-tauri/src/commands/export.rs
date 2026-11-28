/// 导出命令 —— Tauri IPC 接口层。
///
/// 所有导出逻辑委托给 `export/` 子模块，本模块只负责：
/// 1. 接收 Tauri IPC 参数
/// 2. 分发到对应格式导出模块
/// 3. 返回结果

use crate::models::AppError;

#[tauri::command]
pub async fn export_yolo(
    project_id: String,
    output_zip: String,
    train_ratio: f64,
) -> Result<String, AppError> {
    crate::export::yolo::run(&project_id, &output_zip, train_ratio)
}

#[tauri::command]
pub async fn export_coco(project_id: String, output_zip: String) -> Result<String, AppError> {
    crate::export::coco::run(&project_id, &output_zip)
}

#[tauri::command]
pub async fn export_voc(project_id: String, output_zip: String) -> Result<String, AppError> {
    crate::export::voc::run(&project_id, &output_zip)
}

#[tauri::command]
pub async fn export_csv(project_id: String, output_zip: String) -> Result<String, AppError> {
    crate::export::csv::run(&project_id, &output_zip)
}

#[tauri::command]
pub async fn export_json(project_id: String, output_zip: String) -> Result<String, AppError> {
    crate::export::json::run(&project_id, &output_zip)
}

/// 导出包要落到哪。agent 不开保存对话框，落点只能由项目目录推出来。
///
/// 包名与格式都夹过：拼进路径的两个串不夹等于放人写任意文件。
fn export_target(project_id: &str, name: &str) -> Result<std::path::PathBuf, AppError> {
    super::project::validate_project_id(project_id)?;
    let clean: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let clean = clean.trim_matches(['_', '.']).to_string();
    let clean = if clean.is_empty() { "export".to_string() } else { clean };
    Ok(crate::persist::get_projects_dir()
        .join(project_id)
        .join("exports")
        .join(format!("{clean}.zip")))
}

/// 把标注导出成一个包，返回写出来的那个包的路径。
///
/// `output` 不给就落在项目的 `exports/` 下，包名由 `name` 推出来。
/// 与上面几件分开：那几件的路径来自保存对话框，是人选的。
#[tauri::command]
pub async fn export_project(
    project_id: String,
    format: String,
    name: String,
    train_ratio: f64,
    output: Option<String>,
) -> Result<String, AppError> {
    let target = match output.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(path) => {
            let p = std::path::PathBuf::from(&path);
            // 相对路径会落在哪儿取决于进程的工作目录，那是猜不出来的
            if !p.is_absolute() {
                return Err(AppError::new("export.outputNotAbsolute"));
            }
            // 不覆盖已有文件：模型给错一个名字就抹掉别人的东西，赔不起
            if p.exists() {
                return Err(AppError::with(
                    "export.fileExists",
                    serde_json::json!({ "path": path }),
                ));
            }
            if p.extension().map_or(true, |e| e != "zip") {
                return Err(AppError::new("export.outputNotZip"));
            }
            p
        }
        None => export_target(&project_id, &name)?,
    };
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|e| {
            AppError::with("export.createDirFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    let out = target.to_string_lossy().to_string();
    match format.trim().to_ascii_lowercase().as_str() {
        "yolo" => crate::export::yolo::run(&project_id, &out, train_ratio),
        "coco" => crate::export::coco::run(&project_id, &out),
        "voc" => crate::export::voc::run(&project_id, &out),
        "csv" => crate::export::csv::run(&project_id, &out),
        "json" => crate::export::json::run(&project_id, &out),
        other => Err(AppError::with(
            "export.unknownFormat",
            serde_json::json!({ "format": other }),
        )),
    }?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 包名要能当文件名用。分隔符和盘符那类字符一律换成下划线
    #[test]
    fn export_target_never_leaves_the_project_dir() {
        let p = export_target("p1", "a/b\\c:d").unwrap();
        let file = p.file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(file, "a_b_c_d.zip");
        assert!(p.to_string_lossy().contains("p1"));
        assert!(p.to_string_lossy().contains("exports"));
    }

    /// 空名字与全是符号的名字都落到默认名，不留空文件名
    #[test]
    fn export_target_falls_back_to_a_name() {
        assert!(export_target("p1", "...")
            .unwrap()
            .to_string_lossy()
            .ends_with("export.zip"));
        assert!(export_target("p1", "")
            .unwrap()
            .to_string_lossy()
            .ends_with("export.zip"));
    }

    /// 项目 id 夹不干净的要拒掉，它直接进路径
    #[test]
    fn export_target_rejects_an_unsafe_project_id() {
        assert!(export_target("../evil", "x").is_err());
        assert!(export_target("a/b", "x").is_err());
    }
}
