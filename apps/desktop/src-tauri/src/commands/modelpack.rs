//! 模型包登记命令：增删改查、环境检查、载入与卸载。
//!
//! 只管登记与生命周期，分割推理本身在 [`crate::inference::segment_worker`]。
//! 环境检查与载入都会拉起常驻 worker，走 `spawn_blocking`，别占着 async 运行时。

use crate::inference::segment_worker::{self, EnvReport, LoadReport};
use crate::models::{AppError, ModelPack};
use crate::persist;

/// 按 id 取包。项目里的引用可能指向另一台机器的包，查不到要给出能看懂的错。
pub(crate) fn resolve_pack(id: &str) -> Result<ModelPack, AppError> {
    persist::find_model_pack(id).ok_or_else(|| {
        AppError::with("predict.packNotFound", serde_json::json!({ "id": id }))
    })
}

#[tauri::command]
pub async fn list_model_packs() -> Result<Vec<ModelPack>, AppError> {
    Ok(persist::load_model_packs().packs)
}

/// 新增一个包。`id` 由后端生成，前端不必自己拼。
#[tauri::command]
pub async fn add_model_pack(name: String, model_path: String, python_path: String) -> Result<ModelPack, AppError> {
    let mut list = persist::load_model_packs();
    let pack = ModelPack::new(&name, "sam3", &model_path, &python_path);
    list.packs.push(pack.clone());
    persist::save_model_packs(&list)?;
    Ok(pack)
}

/// 改一个已登记的包。`id` 不变，改名不断引用。
#[tauri::command]
pub async fn update_model_pack(pack: ModelPack) -> Result<(), AppError> {
    let mut list = persist::load_model_packs();
    let slot = list
        .packs
        .iter_mut()
        .find(|p| p.id == pack.id)
        .ok_or_else(|| {
            AppError::with("predict.packNotFound", serde_json::json!({ "id": pack.id }))
        })?;
    // 旧的解释器/权重可能已载入，改完就该按新配置重来
    *slot = pack;
    persist::save_model_packs(&list)?;
    Ok(())
}

/// 删一个包。先卸掉它的常驻进程，别把几 GB 显存留在那儿。
#[tauri::command]
pub async fn remove_model_pack(pack_id: String) -> Result<(), AppError> {
    segment_worker::unload_pack(&pack_id);
    let mut list = persist::load_model_packs();
    let before = list.packs.len();
    list.packs.retain(|p| p.id != pack_id);
    if list.packs.len() == before {
        return Err(AppError::with(
            "predict.packNotFound",
            serde_json::json!({ "id": pack_id }),
        ));
    }
    persist::save_model_packs(&list)
}

/// 环境检查：解释器、torch、sam3、权重在不在。不载模型，几秒出结果。
///
/// 传进来的是一份还没落盘的草稿，用户改完点「检查环境」不该先保存。
#[tauri::command]
pub async fn check_model_pack(pack: ModelPack) -> Result<EnvReport, AppError> {
    tauri::async_runtime::spawn_blocking(move || segment_worker::check_pack(&pack))
        .await
        .map_err(|e| {
            AppError::with("inference.workerFailed", serde_json::json!({ "detail": e.to_string() }))
        })?
}

/// 载入模型。3.5GB 权重要读盘，首次会等一会儿。
#[tauri::command]
pub async fn load_model_pack(pack_id: String) -> Result<LoadReport, AppError> {
    let pack = resolve_pack(&pack_id)?;
    tauri::async_runtime::spawn_blocking(move || segment_worker::load_pack(&pack))
        .await
        .map_err(|e| {
            AppError::with("inference.workerFailed", serde_json::json!({ "detail": e.to_string() }))
        })?
}

/// 卸载模型并丢掉常驻进程，显存立刻还回去。
#[tauri::command]
pub async fn unload_model_pack(pack_id: String) -> Result<(), AppError> {
    segment_worker::unload_pack(&pack_id);
    Ok(())
}
