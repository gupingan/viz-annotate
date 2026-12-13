mod commands;
mod export;
mod inference;
mod llm;
mod models;
mod persist;
mod sync;
mod versioned;

use std::sync::atomic::{AtomicBool, Ordering};

use inference::yolo_onnx::InferenceState;
use tauri::Manager;
use tauri_plugin_prevent_default::Flags;

/// 退出推送已经起过一次。二次退出请求直接放行，否则会绕回来再拖一次。
static EXIT_PUSH_STARTED: AtomicBool = AtomicBool::new(false);

/// 应用入口函数。
///
/// 注册的插件：
/// - `prevent_default`: 禁用浏览器默认行为（如右键菜单）
/// - `dialog`: 系统对话框
/// - `fs`: 文件系统访问
/// - `single_instance`: 单实例模式（重复打开时聚焦已有窗口）
///
/// 注册的 Tauri 命令见 `commands/` 模块。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let prevent = tauri_plugin_prevent_default::Builder::new()
        .with_flags(Flags::all())
        .build();

    let app = tauri::Builder::default()
        .plugin(prevent)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(InferenceState::new())
        .manage(commands::agent::AgentRuntime::default())
        .invoke_handler(tauri::generate_handler![
            commands::settings::get_app_settings,
            commands::settings::get_default_settings,
            commands::agent::load_agent_config,
            commands::agent::agent_list_tools,
            commands::agent::agent_probe_models,
            commands::agent::agent_probe_chat,
            commands::agent::save_agent_config,
            commands::agent::list_agent_sessions,
            commands::agent::create_agent_session,
            commands::agent::load_agent_session,
            commands::agent::save_agent_session,
            commands::agent::agent_append_audit,
            commands::agent::delete_agent_session,
            commands::agent::revert_agent_snapshot,
            commands::agent::agent_send_message,
            commands::agent::agent_interrupt,
            commands::agent::agent_apply_tools,
            commands::agent::agent_suggest_title,
            commands::settings::save_app_settings,
            commands::settings::migrate_data_dir,
            commands::settings::open_in_explorer,
            commands::project::list_projects,
            commands::project::create_project,
            commands::project::delete_project,
            commands::project::get_project_config,
            commands::project::get_project_data_dir,
            commands::project::save_project_config,
            commands::project::get_project_records,
            commands::project::save_current_record,
            commands::project::delete_project_record,
            commands::project::touch_project,
            commands::project::rename_label,
            commands::project::delete_label,
            commands::image::list_images_in_dir,
            commands::image::read_image_base64,
            commands::image::read_image_bytes,
            commands::image::get_image_dimensions,
            commands::image::request_thumbnails,
            commands::image::import_images,
            commands::export::export_yolo,
            commands::export::export_coco,
            commands::export::export_voc,
            commands::export::export_csv,
            commands::export::export_json,
            commands::export::export_project,
            commands::file::delete_file,
            commands::modelpack::list_model_packs,
            commands::modelpack::add_model_pack,
            commands::modelpack::update_model_pack,
            commands::modelpack::remove_model_pack,
            commands::modelpack::check_model_pack,
            commands::modelpack::load_model_pack,
            commands::modelpack::unload_model_pack,
            commands::predict::load_predict_model,
            commands::predict::unload_predict_model,
            commands::predict::load_predict_config,
            commands::predict::save_predict_config,
            commands::predict::run_predict_with_config,
            commands::predict::load_class_names_from_model,
            commands::predict::get_default_python,
            commands::predict::ultralytics_list_projects,
            commands::predict::ultralytics_list_models,
            commands::segment::segment_warmup,
            commands::segment::segment_with_text,
            commands::segment::segment_count,
            commands::segment::segment_with_points,
            commands::sync::sync_test_connection,
            commands::sync::sync_list_remote_projects,
            commands::sync::sync_pull_project,
            commands::sync::sync_push_project,
            commands::sync::sync_auto_push_project,
            commands::sync::sync_delete_remote_project,
            commands::sync::sync_remote_has_predict,
            commands::sync::sync_delete_remote_predict,
            commands::sync::sync_list_project_conflicts,
            commands::sync::sync_restore_project_conflict,
            commands::sync::sync_delete_project_conflict,
            commands::sync::sync_clear_project_conflicts,
            commands::sync::sync_list_deleted_records,
            commands::sync::sync_cleanup_deleted_records,
            commands::sync::sync_list_cloud_images,
            commands::sync::sync_local_presence,
            commands::sync::sync_remote_presence,
            commands::sync::sync_rename_cloud_image,
            commands::sync::sync_delete_cloud_images,
            commands::sync::sync_clear_cloud_images,
            commands::sync::sync_start_upload,
            commands::sync::sync_start_download,
            commands::sync::sync_cancel_transfer,
            commands::sync::sync_transfer_jobs,
            commands::sync::sync_push_agent,
            commands::sync::sync_pull_agent,
            commands::sync::sync_delete_remote_agent,
            commands::sync::sync_auto_push_agent,
            commands::sync::sync_list_agent_conflicts,
            commands::sync::sync_restore_agent_conflict,
            commands::sync::sync_delete_agent_conflict,
            commands::sync::sync_clear_agent_conflicts,
            commands::sync::sync_push_settings,
            commands::sync::sync_auto_push_settings,
            commands::sync::sync_pull_settings,
            commands::sync::sync_delete_remote_settings,
            commands::sync::sync_rate_limit_state,
            commands::sync::sync_rate_limit_resume,
            commands::sync::sync_flush_pending,
            commands::sync::sync_list_settings_conflicts,
            commands::sync::sync_restore_settings_conflict,
            commands::sync::sync_delete_settings_conflict,
            commands::sync::sync_clear_settings_conflicts,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|handle, event| match event {
        // 退出前尽力把没推出去的改动送走。没改过东西就不拖住退出；
        // 推不完也退，下次启动的自动推送会补上。
        tauri::RunEvent::ExitRequested { api, .. } => {
            if EXIT_PUSH_STARTED.swap(true, Ordering::SeqCst) || !sync::autopush::is_dirty() {
                return;
            }
            api.prevent_exit();
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                sync::autopush::push_on_exit(handle.clone()).await;
                handle.exit(0);
            });
        }
        // 退出前让在跑的传输收手，同时把半成品扫掉，远端与盘上都不留垃圾
        tauri::RunEvent::Exit => {
            sync::transfer::shutdown();
        }
        _ => {}
    });
}
