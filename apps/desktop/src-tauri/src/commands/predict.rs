//! 辅助标注推理命令。推理逻辑在 `inference/`，此层只做参数转换、State 管理和按 backend 分发。
use ort::session::Session;
use std::path::PathBuf;
use tauri::State;

use crate::inference::yolo_onnx::{self, InferenceState};
use crate::models::{AppError, PredictConfig, PredictResult};
use crate::persist::{
    get_projects_dir, project_cfg_path, project_predict_path, read_predict_config,
    write_predict_config,
};

// ===================== 模型生命周期 =====================

/// 加载 ONNX 模型。
///
/// - 传入 `model_path` 时直接加载该文件
/// - 否则在 `project_dir` 中按策略查找（优先 model.onnx）
#[tauri::command]
pub async fn load_predict_model(
    project_dir: String,
    model_path: Option<String>,
    state: State<'_, InferenceState>,
) -> Result<String, AppError> {
    let search_path = match model_path {
        Some(p) if !p.is_empty() => PathBuf::from(&p),
        _ => PathBuf::from(&project_dir),
    };
    let resolved = yolo_onnx::resolve_onnx_path(&search_path)?;
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let session = Session::builder()
        .map_err(|e| {
            AppError::with(
                "predict.sessionBuilderFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .commit_from_file(&resolved)
        .map_err(|e| {
            AppError::with(
                "predict.modelLoadFailed",
                serde_json::json!({
                    "path": resolved.display().to_string(),
                    "detail": e.to_string()
                }),
            )
        })?;

    let names = yolo_onnx::extract_class_names(&session);
    *state.class_names.lock().unwrap() = names;
    *state.session.lock().unwrap() = Some(session);
    *state.model_dir.lock().unwrap() = Some(search_path);
    Ok(name)
}

/// 释放当前加载的模型（切换项目时调用）。
#[tauri::command]
pub async fn unload_predict_model(state: State<'_, InferenceState>) -> Result<(), AppError> {
    *state.session.lock().unwrap() = None;
    *state.model_dir.lock().unwrap() = None;
    state.class_names.lock().unwrap().clear();
    Ok(())
}

// ===================== 推理 =====================

/// 确保模型已加载（首次调用时自动加载，模型路径变更时重新加载）。
fn ensure_model_loaded(
    state: &State<'_, InferenceState>,
    project_dir: &str,
    model_path: Option<&str>,
) -> Result<(), AppError> {
    let search_path = match model_path {
        Some(p) if !p.is_empty() => PathBuf::from(p),
        _ => PathBuf::from(project_dir),
    };

    // 检查是否需要重新加载：session 不存在，或模型路径变了
    let needs_reload = {
        let session = state.session.lock().unwrap();
        let model_dir = state.model_dir.lock().unwrap();
        session.is_none() || model_dir.as_ref().map_or(true, |d| d != &search_path)
    };

    if !needs_reload {
        return Ok(());
    }

    let resolved = yolo_onnx::resolve_onnx_path(&search_path)?;
    let session = Session::builder()
        .map_err(|e| {
            AppError::with(
                "predict.sessionBuilderFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .commit_from_file(&resolved)
        .map_err(|e| {
            AppError::with(
                "predict.modelLoadFailed",
                serde_json::json!({
                    "path": resolved.display().to_string(),
                    "detail": e.to_string()
                }),
            )
        })?;
    let names = yolo_onnx::extract_class_names(&session);
    *state.class_names.lock().unwrap() = names;
    *state.session.lock().unwrap() = Some(session);
    *state.model_dir.lock().unwrap() = Some(search_path);
    Ok(())
}

/// 过筛 + 标签映射，四条产线共用出口。
///
/// `mapped` 认的是左边那列的模型类别名，目标列设没设不影响。分割只有概念提示，
/// 既没类别表可筛也没有可映射的对象，整段跳过。
fn filter_and_map(config: &PredictConfig, mut results: Vec<PredictResult>) -> Vec<PredictResult> {
    if config.backend == "segment" {
        return results;
    }
    if config.common.result_filter == "mapped" {
        results.retain(|r| config.common.label_mapping.contains_key(&r.label_name));
    }
    for r in &mut results {
        // 目标列空着等于没写：照原名落，不改写成空标签名
        if let Some(mapped) = config.common.label_mapping.get(&r.label_name) {
            if !mapped.is_empty() {
                r.label_name = mapped.clone();
            }
        }
    }
    results
}

/// 配置化推理（支持阈值和标签映射）。
///
/// 根据 `config.backend` 分发：
/// - `yolo-onnx` → 本地 ONNX 推理（task_type=segment 时走分割后处理）
#[tauri::command]
pub async fn run_predict_with_config(
    image_path: String,
    project_dir: String,
    config: PredictConfig,
    task_type: Option<String>,
    state: State<'_, InferenceState>,
) -> Result<Vec<PredictResult>, AppError> {
    // ---- python-script：执行 Python 脚本 ----
    if config.backend == "python-script" {
        let results = {
            let cfg = config.clone();
            let img = image_path.clone();
            let dir = project_dir.clone();
            tauri::async_runtime::spawn_blocking(move || {
                crate::inference::python_script::run_python_script(&img, &dir, &cfg)
            })
            .await
            .map_err(|e| {
                AppError::with(
                    "predict.pythonRunFailed",
                    serde_json::json!({ "detail": e.to_string() }),
                )
            })??
        };

        return Ok(filter_and_map(&config, results));
    }

    // ---- ultralytics-api：Ultralytics Cloud API 推理 ----
    if config.backend == "ultralytics-api" {
        let api_key = config.ultralytics_api.api_key.trim();
        let model_id = if config.ultralytics_api.mode == "dedicated" {
            config.ultralytics_api.endpoint_url.trim()
        } else {
            config.ultralytics_api.model_id.trim()
        };

        if api_key.is_empty() || model_id.is_empty() {
            return Err(AppError::new("predict.ultralyticsConfigIncomplete"));
        }

        let results = crate::inference::ultralytics_api::run_ultralytics_inference(
            &image_path,
            api_key,
            model_id,
            config.common.conf_threshold,
            config.common.iou_threshold,
            config.common.seg_simplify,
        )
        .await?;

        return Ok(filter_and_map(&config, results));
    }

    // ---- segment：本地分割模型（SAM 系）----
    if config.backend == "segment" {
        let pack = crate::commands::modelpack::resolve_pack(&config.segment.pack_id)?;
        let threshold = config.common.conf_threshold;
        let simplify = config.common.seg_simplify;
        // 落标签就一个来源：这一行选的那个，没选才拿概念提示当标签名。
        // 分割模型没有类别表，label_mapping 对它没有对象可映
        let prompts: Vec<(String, String)> = config
            .segment
            .prompts
            .iter()
            .filter(|p| !p.text.trim().is_empty())
            .map(|p| {
                let text = p.text.trim();
                let label = p.label.trim();
                let label = if label.is_empty() { text } else { label };
                (text.to_string(), label.to_string())
            })
            .collect();
        if prompts.is_empty() {
            return Err(AppError::new("predict.noPrompt"));
        }
        let prompt_count = prompts.len();

        // 一次推理里逐个概念问，同一张图的 embedding 留在 worker 里，换概念只是再解码
        let mut results: Vec<PredictResult> = Vec::new();
        for (prompt, label) in prompts {
            let pack = pack.clone();
            let img = image_path.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                crate::inference::segment_worker::segment_text(&pack, &img, &prompt, threshold, simplify)
            })
            .await
            .map_err(|e| {
                AppError::with(
                    "inference.workerFailed",
                    serde_json::json!({ "detail": e.to_string() }),
                )
            })??;
            results.extend(result.hits.into_iter().map(|h| PredictResult {
                label_name: label.clone(),
                confidence: h.score,
                bbox: h.bbox,
                polygon: h.polygon,
                obb: vec![],
                keypoints: vec![],
            }));
        }
        println!(
            "[predict:segment] {} → {} instances ({} prompts, conf={:.2})",
            image_path,
            results.len(),
            prompt_count,
            threshold
        );
        return Ok(filter_and_map(&config, results));
    }

    // ---- yolo-onnx：本地 ONNX 推理 ----
    ensure_model_loaded(&state, &project_dir, Some(&config.yolo_onnx.model_path))?;

    let is_seg = task_type.as_deref() == Some("segment");
    let is_obb = task_type.as_deref() == Some("obb");
    let is_pose = task_type.as_deref() == Some("pose");
    let mut guard = state.session.lock().unwrap();
    let session = guard
        .as_mut()
        .ok_or_else(|| AppError::new("inference.modelNotLoaded"))?;
    let state_names = state.class_names.lock().unwrap().clone();

    // 只出模型给的类别名，过筛与标签映射在 filter_and_map 里统一做
    let resolve_label = |class_id: usize| -> String {
        let id_key = class_id.to_string();
        config
            .common
            .class_names
            .get(&id_key)
            .or_else(|| state_names.get(&class_id))
            .cloned()
            .unwrap_or_else(|| format!("class_{}", class_id))
    };

    if is_obb {
        // OBB 推理：单输出 tensor + obb 后处理
        let (output, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_forward(session, &image_path, config.yolo_onnx.input_size)?;

        let obb_dets = yolo_onnx::yolo_obb_postprocess(
            &output,
            config.common.conf_threshold,
            config.common.iou_threshold,
            orig_w,
            orig_h,
            scale,
            pad_x,
            pad_y,
        );

        let det_count = obb_dets.len();
        let results: Vec<PredictResult> = obb_dets
            .into_iter()
            .map(|d| {
                let label_name = resolve_label(d.class_id);
                PredictResult {
                    label_name,
                    confidence: d.confidence,
                    bbox: d.bbox,
                    polygon: vec![],
                    obb: vec![
                        d.corners[0].0,
                        d.corners[0].1,
                        d.corners[1].0,
                        d.corners[1].1,
                        d.corners[2].0,
                        d.corners[2].1,
                        d.corners[3].0,
                        d.corners[3].1,
                    ],
                    keypoints: vec![],
                }
            })
            .collect();

        println!("[predict:obb] {} → {} detections", image_path, det_count);
        return Ok(filter_and_map(&config, results));
    }

    if is_pose {
        // Pose 推理：单输出 tensor + pose 后处理
        let (output, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_forward(session, &image_path, config.yolo_onnx.input_size)?;

        // 从 class_names 推断关键点数量：features = 4 + 1 + nk*3
        let features = if output.shape.len() == 3 {
            output.shape[1].min(output.shape[2]) // 取较小维度作为特征数
        } else {
            0
        };
        let nk = if features > 5 { (features - 5) / 3 } else { 0 };

        let pose_dets = yolo_onnx::yolo_pose_postprocess(
            &output,
            config.common.conf_threshold,
            config.common.iou_threshold,
            orig_w,
            orig_h,
            scale,
            pad_x,
            pad_y,
            nk,
        );

        let det_count = pose_dets.len();
        let results: Vec<PredictResult> = pose_dets
            .into_iter()
            .map(|d| {
                let label_name = resolve_label(d.class_id);
                PredictResult {
                    label_name,
                    confidence: d.confidence,
                    bbox: [d.x1, d.y1, d.x2, d.y2],
                    polygon: vec![],
                    obb: vec![],
                    keypoints: d.keypoints,
                }
            })
            .collect();

        println!(
            "[predict:pose] {} → {} detections (nk={})",
            image_path, det_count, nk
        );
        return Ok(filter_and_map(&config, results));
    }

    if is_seg {
        // 分割推理
        let (det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_seg_forward(session, &image_path, config.yolo_onnx.input_size)?;

        let seg_dets = yolo_onnx::yolo_seg_postprocess(
            &det_out,
            &proto_out,
            config.common.conf_threshold,
            config.common.iou_threshold,
            orig_w,
            orig_h,
            scale,
            pad_x,
            pad_y,
            config.yolo_onnx.input_size,
            config.common.seg_simplify,
        );

        let det_count = seg_dets.len();
        let results: Vec<PredictResult> = seg_dets
            .into_iter()
            .map(|d| {
                let label_name = resolve_label(d.class_id);
                let polygon: Vec<[f32; 2]> = d.polygon.iter().map(|p| [p.0, p.1]).collect();
                PredictResult {
                    label_name,
                    confidence: d.confidence,
                    bbox: [d.x1, d.y1, d.x2, d.y2],
                    polygon,
                    obb: vec![],
                    keypoints: vec![],
                }
            })
            .collect();

        println!(
            "[predict:seg] {} → {} segments (conf={:.2}, input={})",
            image_path, det_count, config.common.conf_threshold, config.yolo_onnx.input_size
        );
        Ok(filter_and_map(&config, results))
    } else {
        // 检测推理：优先尝试 seg 推理（2 输出模型可正确跳过 mask 系数）
        match yolo_onnx::run_seg_forward(session, &image_path, config.yolo_onnx.input_size) {
            Ok((det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y)) => {
                // 分割模型用于检测：用 seg 后处理，只取 bbox
                let seg_dets = yolo_onnx::yolo_seg_postprocess(
                    &det_out,
                    &proto_out,
                    config.common.conf_threshold,
                    config.common.iou_threshold,
                    orig_w,
                    orig_h,
                    scale,
                    pad_x,
                    pad_y,
                    config.yolo_onnx.input_size,
                    1.0,
                );
                let results: Vec<PredictResult> = seg_dets
                    .into_iter()
                    .map(|d| {
                        let label_name = resolve_label(d.class_id);
                        let polygon: Vec<[f32; 2]> = d.polygon.iter().map(|p| [p.0, p.1]).collect();
                        PredictResult {
                            label_name,
                            confidence: d.confidence,
                            bbox: [d.x1, d.y1, d.x2, d.y2],
                            polygon,
                            obb: vec![],
                            keypoints: vec![],
                        }
                    })
                    .collect();
                println!(
                    "[predict] {} → {} detections (seg model, conf={:.2})",
                    image_path,
                    results.len(),
                    config.common.conf_threshold
                );
                Ok(filter_and_map(&config, results))
            }
            Err(_) => {
                // 标准检测模型（单输出）
                let (output, orig_w, orig_h, scale, pad_x, pad_y) =
                    yolo_onnx::run_forward(session, &image_path, config.yolo_onnx.input_size)?;
                let detections = yolo_onnx::yolo_postprocess(
                    &output,
                    config.common.conf_threshold,
                    config.common.iou_threshold,
                );
                let results: Vec<PredictResult> = detections
                    .into_iter()
                    .map(|d| {
                        let (x1, y1) = yolo_onnx::unletterbox(
                            d.x1,
                            d.y1,
                            scale,
                            pad_x,
                            pad_y,
                            orig_w as f32,
                            orig_h as f32,
                        );
                        let (x2, y2) = yolo_onnx::unletterbox(
                            d.x2,
                            d.y2,
                            scale,
                            pad_x,
                            pad_y,
                            orig_w as f32,
                            orig_h as f32,
                        );
                        let label_name = resolve_label(d.class_id);
                        PredictResult {
                            label_name,
                            confidence: d.confidence,
                            bbox: [
                                x1.clamp(0.0, orig_w as f32),
                                y1.clamp(0.0, orig_h as f32),
                                x2.clamp(0.0, orig_w as f32),
                                y2.clamp(0.0, orig_h as f32),
                            ],
                            polygon: vec![],
                            obb: vec![],
                            keypoints: vec![],
                        }
                    })
                    .collect();
                println!(
                    "[predict] {} → {} detections (conf={:.2}, input={})",
                    image_path,
                    results.len(),
                    config.common.conf_threshold,
                    config.yolo_onnx.input_size
                );
                Ok(filter_and_map(&config, results))
            }
        }
    }
}

// ===================== 类别名提取 =====================

/// 从 ONNX 模型文件提取类别名（不修改推理状态，仅读取元数据）。
///
/// 用于前端「加载类别名」按钮，结果由用户确认后写入 predict.json。
#[tauri::command]
pub async fn load_class_names_from_model(
    model_path: String,
) -> Result<std::collections::HashMap<String, String>, AppError> {
    let path = PathBuf::from(&model_path);
    let resolved = yolo_onnx::resolve_onnx_path(&path)?;
    let session = Session::builder()
        .map_err(|e| {
            AppError::with(
                "predict.sessionBuilderFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?
        .commit_from_file(&resolved)
        .map_err(|e| {
            AppError::with(
                "predict.modelLoadFailed",
                serde_json::json!({
                    "path": resolved.display().to_string(),
                    "detail": e.to_string()
                }),
            )
        })?;
    let names = yolo_onnx::extract_class_names(&session);
    // 转换 key: usize → String（JSON 序列化需要字符串 key）
    Ok(names.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

// ===================== Python 环境检测 =====================

/// 检测系统中可用的 Python 可执行文件路径。
/// 前端在加载配置时调用，用于填充 `python_executable` 的默认值。
#[tauri::command]
pub async fn get_default_python() -> Result<String, AppError> {
    Ok(crate::inference::python_script::get_default_python())
}

// ===================== Ultralytics API 浏览 =====================

/// 获取 Ultralytics 平台的项目列表。
#[tauri::command]
pub async fn ultralytics_list_projects(
    api_key: String,
) -> Result<Vec<crate::inference::ultralytics_api::UlProject>, AppError> {
    crate::inference::ultralytics_api::list_projects(&api_key).await
}

/// 获取 Ultralytics 平台指定项目下的模型列表。
#[tauri::command]
pub async fn ultralytics_list_models(
    api_key: String,
    owner: String,
    project: String,
) -> Result<Vec<crate::inference::ultralytics_api::UlModel>, AppError> {
    crate::inference::ultralytics_api::list_models(&api_key, &owner, &project).await
}

// ===================== 配置持久化 =====================

/// 加载项目的预测配置（predict.json）。文件不存在时返回默认值。
/// 加载后自动填充缺失的默认值（如 Python 路径检测）。
#[tauri::command]
pub async fn load_predict_config(project_id: String) -> Result<PredictConfig, AppError> {
    let projects_dir = get_projects_dir();
    let path = project_predict_path(&projects_dir, &project_id);
    let mut config: PredictConfig = if path.exists() {
        read_predict_config(&path)?
    } else {
        PredictConfig::default()
    };

    // 自动检测 Python 路径（仅为空时）
    if config.python_script.python_executable.is_empty() {
        config.python_script.python_executable =
            crate::inference::python_script::get_default_python();
    }

    Ok(config)
}

/// 保存项目的预测配置（predict.json）。
#[tauri::command]
pub async fn save_predict_config(project_id: String, config: PredictConfig) -> Result<(), AppError> {
    let projects_dir = get_projects_dir();
    // 只认真正的项目目录：传错名字时写下去会在 projects/ 下造出一个没有 cfg.json 的空壳，
    // list_projects 不认它，配置也就再也找不回来
    if !project_cfg_path(&projects_dir, &project_id).exists() {
        return Err(AppError::with(
            "predict.projectNotFound",
            serde_json::json!({ "projectId": project_id }),
        ));
    }
    let path = project_predict_path(&projects_dir, &project_id);
    crate::sync::autopush::mark_project(&project_id);
    write_predict_config(&path, config)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(label: &str) -> PredictResult {
        PredictResult {
            label_name: label.to_string(),
            confidence: 0.9,
            bbox: [0.0, 0.0, 10.0, 10.0],
            polygon: vec![],
            obb: vec![],
            keypoints: vec![],
        }
    }

    fn config(backend: &str, filter: &str, mapping: &[(&str, &str)]) -> PredictConfig {
        let mut cfg = PredictConfig::default();
        cfg.backend = backend.to_string();
        cfg.common.result_filter = filter.to_string();
        for (k, v) in mapping {
            cfg.common
                .label_mapping
                .insert((*k).to_string(), (*v).to_string());
        }
        cfg
    }

    fn names(results: &[PredictResult]) -> Vec<&str> {
        results.iter().map(|r| r.label_name.as_str()).collect()
    }

    #[test]
    fn mapped_keeps_only_the_left_column() {
        let cfg = config("yolo-onnx", "mapped", &[("person", "人"), ("bus", "")]);
        let out = filter_and_map(&cfg, vec![hit("person"), hit("car"), hit("bus")]);
        assert_eq!(names(&out), ["人", "bus"]);
    }

    #[test]
    fn mapped_with_blank_target_keeps_the_class_name() {
        let cfg = config("yolo-onnx", "mapped", &[("person", "")]);
        let out = filter_and_map(&cfg, vec![hit("person"), hit("car")]);
        assert_eq!(names(&out), ["person"]);
    }

    #[test]
    fn no_filter_still_maps() {
        let cfg = config("yolo-onnx", "all", &[("person", "人")]);
        let out = filter_and_map(&cfg, vec![hit("person"), hit("car")]);
        assert_eq!(names(&out), ["人", "car"]);
    }

    #[test]
    fn segment_is_never_filtered_or_mapped() {
        let cfg = config("segment", "mapped", &[("person", "人")]);
        let out = filter_and_map(&cfg, vec![hit("person"), hit("car")]);
        assert_eq!(names(&out), ["person", "car"]);
    }
}
