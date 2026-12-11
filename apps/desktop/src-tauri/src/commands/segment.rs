//! 交互式分割命令：「魔法棒」与 Agent 取点分割。
//!
//! 与辅助标注的批量推理分开。这里一次只答一个提示，候选掩码由人挑，
//! 返回的是多边形候选而不是直接落标注。

use crate::commands::modelpack::resolve_pack;
use crate::inference::segment_worker::{self, SegmentHit, SegmentResult};
use crate::models::{AppError, PointPrompt};

fn to_points(points: &[PointPrompt]) -> Vec<(f32, f32, bool)> {
    points.iter().map(|p| (p.x, p.y, p.positive)).collect()
}

/// 概念提示 → 该概念的全部实例，供人挑选。
///
/// `total` 是实例总数，`hits` 只带分数最高的前几条。
#[tauri::command]
pub async fn segment_with_text(
    pack_id: String,
    image_path: String,
    text: String,
    threshold: f32,
    simplify: f32,
) -> Result<SegmentResult, AppError> {
    let prompt = text.trim().to_string();
    if prompt.is_empty() {
        return Err(AppError::new("predict.noPrompt"));
    }
    let pack = resolve_pack(&pack_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        segment_worker::segment_text(&pack, &image_path, &prompt, threshold, simplify)
    })
    .await
    .map_err(|e| {
        AppError::with("inference.workerFailed", serde_json::json!({ "detail": e.to_string() }))
    })?
}

/// 预热：先载好权重、算好这张图的 embedding，之后点下去才跟得上手。
///
/// 失败不报给调用方：这是提前铺路，真去分割时才该看见错误。
#[tauri::command]
pub async fn segment_warmup(pack_id: String, image_path: String) -> Result<(), AppError> {
    let pack = resolve_pack(&pack_id)?;
    tauri::async_runtime::spawn_blocking(move || segment_worker::embed_image(&pack, &image_path))
        .await
        .map_err(|e| {
            AppError::with("inference.workerFailed", serde_json::json!({ "detail": e.to_string() }))
        })?
}

/// 点提示 → 该处物体的候选掩码。`multimask` 会给几个粒度，人挑最合身的那个。
#[tauri::command]
pub async fn segment_with_points(
    pack_id: String,
    image_path: String,
    points: Vec<PointPrompt>,
    simplify: f32,
) -> Result<Vec<SegmentHit>, AppError> {
    if points.is_empty() {
        return Err(AppError::new("predict.noPrompt"));
    }
    let pack = resolve_pack(&pack_id)?;
    let pts = to_points(&points);
    tauri::async_runtime::spawn_blocking(move || {
        segment_worker::segment_points(&pack, &image_path, &pts, simplify)
    })
    .await
    .map_err(|e| {
        AppError::with("inference.workerFailed", serde_json::json!({ "detail": e.to_string() }))
    })?
}
