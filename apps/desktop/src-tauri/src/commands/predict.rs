/// 辅助标注推理命令 —— Tauri IPC 接口层。
///
/// 所有推理逻辑委托给 `predict/` 子模块，本模块只负责：
/// 1. Tauri State 管理
/// 2. 参数转换
/// 3. 按 provider 分发到对应推理模块
/// 4. 配置文件读写（predict.json）
use ort::session::Session;
use std::path::PathBuf;
use tauri::State;

use crate::inference::yolo_onnx::{self, InferenceState};
use crate::models::{PredictConfig, PredictResult};
use crate::persist::{
    CFG_FILE, get_projects_dir, project_cfg_path, project_predict_path, read_predict_config,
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
) -> Result<String, String> {
    let search_path = match model_path {
        Some(p) if !p.is_empty() => PathBuf::from(&p),
        _ => PathBuf::from(&project_dir),
    };
    let resolved = yolo_onnx::load_model_from_path(&search_path)?;
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let session = Session::builder()
        .map_err(|e| format!("Failed to create session builder: {e}"))?
        .commit_from_file(&resolved)
        .map_err(|e| format!("Failed to load model {}: {e}", resolved.display()))?;

    let names = yolo_onnx::extract_class_names(&session);
    *state.class_names.lock().unwrap() = names;
    *state.session.lock().unwrap() = Some(session);
    *state.model_dir.lock().unwrap() = Some(search_path);
    Ok(name)
}

/// 释放当前加载的模型（切换项目时调用）。
#[tauri::command]
pub async fn unload_predict_model(state: State<'_, InferenceState>) -> Result<(), String> {
    *state.session.lock().unwrap() = None;
    *state.model_dir.lock().unwrap() = None;
    state.class_names.lock().unwrap().clear();
    Ok(())
}

// ===================== 推理 =====================

/// 确保模型已加载（首次调用时自动加载，模型路径变更时重新加载）。
fn ensure_loaded(
    state: &State<'_, InferenceState>,
    project_dir: &str,
    model_path: Option<&str>,
) -> Result<(), String> {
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

    let resolved = yolo_onnx::load_model_from_path(&search_path)?;
    let session = Session::builder()
        .map_err(|e| format!("Failed to create session builder: {e}"))?
        .commit_from_file(&resolved)
        .map_err(|e| format!("Failed to load model {}: {e}", resolved.display()))?;
    let names = yolo_onnx::extract_class_names(&session);
    *state.class_names.lock().unwrap() = names;
    *state.session.lock().unwrap() = Some(session);
    *state.model_dir.lock().unwrap() = Some(search_path);
    Ok(())
}

/// 配置化推理（支持阈值和标签映射）。
///
/// 根据 `config.provider` 分发：
/// - `yolo-onnx` → 本地 ONNX 推理（task_type=segment 时走分割后处理）
/// - `vision-api` → 远程视觉大模型 API 推理
#[tauri::command]
pub async fn run_predict_with_config(
    image_path: String,
    project_dir: String,
    config: PredictConfig,
    task_type: Option<String>,
    prompt: Option<String>,
    state: State<'_, InferenceState>,
) -> Result<Vec<PredictResult>, String> {
    // ---- vision-api：调用远程视觉大模型 ----
    if config.provider == "vision-api" {
        let endpoint = config.api_endpoint.trim();
        let api_key = config.api_key.trim();
        let model = config.vision_model.trim();
        if endpoint.is_empty() || api_key.is_empty() || model.is_empty() {
            return Err("Vision API 配置不完整：需要 endpoint、api_key、model".to_string());
        }

        // 构造最终 prompt：根据 targets 是否为空选择不同策略
        let has_targets = !config.vision_targets.trim().is_empty();
        let targets = config.vision_targets.trim();
        let tpl = prompt.unwrap_or_default();
        let final_prompt = if has_targets {
            // 有 targets：替换占位符 + 追加 label 约束
            let p = tpl
                .replace("{targets}", targets)
                .replace("检测图片中", "仅检测图片中");
            if p.contains("必须来自") {
                p
            } else {
                format!("{p}label必须来自[{targets}]。")
            }
        } else {
            // 无 targets：替换为"所有物体"，移除"仅"限定
            tpl.replace("{targets}", "所有物体")
                .replace("仅检测", "检测")
        };

        let mut results = crate::inference::vision_api::run_vision_inference(
            &image_path,
            endpoint,
            api_key,
            model,
            &final_prompt,
            config.conf_threshold,
        )
        .await?;

        // 应用标签映射（视觉模型返回的 label → 项目标签名）
        for r in &mut results {
            if let Some(mapped) = config.label_mapping.get(&r.label_name) {
                r.label_name = mapped.clone();
            }
        }
        return Ok(results);
    }

    // ---- python-script：执行 Python 脚本 ----
    if config.provider == "python-script" {
        let mut results = {
            let cfg = config.clone();
            let img = image_path.clone();
            let dir = project_dir.clone();
            tauri::async_runtime::spawn_blocking(move || {
                crate::inference::python_script::run_python_script(&img, &dir, &cfg)
            })
            .await
            .map_err(|e| format!("Python 脚本执行失败: {e}"))??
        };

        // 应用标签映射
        for r in &mut results {
            if let Some(mapped) = config.label_mapping.get(&r.label_name) {
                r.label_name = mapped.clone();
            }
        }
        return Ok(results);
    }

    // ---- ultralytics-api：Ultralytics Cloud API 推理 ----
    if config.provider == "ultralytics-api" {
        let api_key = config.ultralytics_api_key.trim();
        let model_id = if config.ultralytics_mode == "dedicated" {
            config.ultralytics_endpoint_url.trim()
        } else {
            config.ultralytics_model_id.trim()
        };

        if api_key.is_empty() || model_id.is_empty() {
            return Err("Ultralytics API 配置不完整：需要 api_key 和 model_id".to_string());
        }

        let mut results = crate::inference::ultralytics_api::run_ultralytics_inference(
            &image_path,
            api_key,
            model_id,
            config.conf_threshold,
            config.iou_threshold,
            config.seg_simplify,
        )
        .await?;

        // 应用标签映射
        for r in &mut results {
            if let Some(mapped) = config.label_mapping.get(&r.label_name) {
                r.label_name = mapped.clone();
            }
        }
        return Ok(results);
    }

    // ---- yolo-onnx：本地 ONNX 推理 ----
    ensure_loaded(&state, &project_dir, Some(&config.model_path))?;

    let is_seg = task_type.as_deref() == Some("segment");
    let is_obb = task_type.as_deref() == Some("obb");
    let is_pose = task_type.as_deref() == Some("pose");
    let mut guard = state.session.lock().unwrap();
    let session = guard.as_mut().ok_or("Model not loaded")?;
    let state_names = state.class_names.lock().unwrap().clone();

    let resolve_label = |class_id: usize| -> String {
        let id_key = class_id.to_string();
        let raw_label = config
            .class_names
            .get(&id_key)
            .or_else(|| state_names.get(&class_id))
            .cloned()
            .unwrap_or_else(|| format!("class_{}", class_id));
        config
            .label_mapping
            .get(&raw_label)
            .cloned()
            .unwrap_or(raw_label)
    };

    if is_obb {
        // OBB 推理：单输出 tensor + obb 后处理
        let (output, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_inference(session, &image_path, config.input_size)?;

        let obb_dets = yolo_onnx::yolo_obb_postprocess(
            &output,
            config.conf_threshold,
            config.iou_threshold,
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
        return Ok(results);
    }

    if is_pose {
        // Pose 推理：单输出 tensor + pose 后处理
        let (output, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_inference(session, &image_path, config.input_size)?;

        // 从 class_names 推断关键点数量：features = 4 + 1 + nk*3
        let features = if output.shape.len() == 3 {
            output.shape[1].min(output.shape[2]) // 取较小维度作为特征数
        } else {
            0
        };
        let nk = if features > 5 { (features - 5) / 3 } else { 0 };

        let pose_dets = yolo_onnx::yolo_pose_postprocess(
            &output,
            config.conf_threshold,
            config.iou_threshold,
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
        return Ok(results);
    }

    if is_seg {
        // 分割推理
        let (det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y) =
            yolo_onnx::run_seg_inference(session, &image_path, config.input_size)?;

        let seg_dets = yolo_onnx::yolo_seg_postprocess(
            &det_out,
            &proto_out,
            config.conf_threshold,
            config.iou_threshold,
            orig_w,
            orig_h,
            scale,
            pad_x,
            pad_y,
            config.input_size,
            config.seg_simplify,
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
            image_path, det_count, config.conf_threshold, config.input_size
        );
        Ok(results)
    } else {
        // 检测推理：优先尝试 seg 推理（2 输出模型可正确跳过 mask 系数）
        match yolo_onnx::run_seg_inference(session, &image_path, config.input_size) {
            Ok((det_out, proto_out, orig_w, orig_h, scale, pad_x, pad_y)) => {
                // 分割模型用于检测：用 seg 后处理，只取 bbox
                let seg_dets = yolo_onnx::yolo_seg_postprocess(
                    &det_out,
                    &proto_out,
                    config.conf_threshold,
                    config.iou_threshold,
                    orig_w,
                    orig_h,
                    scale,
                    pad_x,
                    pad_y,
                    config.input_size,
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
                    config.conf_threshold
                );
                Ok(results)
            }
            Err(_) => {
                // 标准检测模型（单输出）
                let (output, orig_w, orig_h, scale, pad_x, pad_y) =
                    yolo_onnx::run_inference(session, &image_path, config.input_size)?;
                let detections = yolo_onnx::yolo_postprocess(
                    &output,
                    config.conf_threshold,
                    config.iou_threshold,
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
                    config.conf_threshold,
                    config.input_size
                );
                Ok(results)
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
) -> Result<std::collections::HashMap<String, String>, String> {
    let path = PathBuf::from(&model_path);
    let resolved = yolo_onnx::load_model_from_path(&path)?;
    let session = Session::builder()
        .map_err(|e| format!("Failed to create session builder: {e}"))?
        .commit_from_file(&resolved)
        .map_err(|e| format!("Failed to load model {}: {e}", resolved.display()))?;
    let names = yolo_onnx::extract_class_names(&session);
    // 转换 key: usize → String（JSON 序列化需要字符串 key）
    Ok(names.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

// ===================== Python 环境检测 =====================

/// 检测系统中可用的 Python 可执行文件路径。
/// 前端在加载配置时调用，用于填充 `python_executable` 的默认值。
#[tauri::command]
pub async fn get_default_python() -> Result<String, String> {
    Ok(crate::inference::python_script::get_default_python())
}

// ===================== Ultralytics API 浏览 =====================

/// 获取 Ultralytics 平台的项目列表。
#[tauri::command]
pub async fn ultralytics_list_projects(
    api_key: String,
) -> Result<Vec<crate::inference::ultralytics_api::UlProject>, String> {
    crate::inference::ultralytics_api::list_projects(&api_key).await
}

/// 获取 Ultralytics 平台指定项目下的模型列表。
#[tauri::command]
pub async fn ultralytics_list_models(
    api_key: String,
    project_id: String,
) -> Result<Vec<crate::inference::ultralytics_api::UlModel>, String> {
    crate::inference::ultralytics_api::list_models(&api_key, &project_id).await
}

/// 获取 Ultralytics 平台所有已完成的模型列表（跨项目）。
#[tauri::command]
pub async fn ultralytics_list_completed_models(
    api_key: String,
) -> Result<Vec<crate::inference::ultralytics_api::UlModel>, String> {
    crate::inference::ultralytics_api::list_completed_models(&api_key).await
}

// ===================== 配置持久化 =====================

/// 加载项目的预测配置（predict.json）。文件不存在时返回默认值。
/// 加载后自动填充缺失的默认值（如 Python 路径检测）。
#[tauri::command]
pub async fn load_predict_config(project_id: String) -> Result<PredictConfig, String> {
    let projects_dir = get_projects_dir();
    let path = project_predict_path(&projects_dir, &project_id);
    let mut config: PredictConfig = if path.exists() {
        read_predict_config(&path)?
    } else {
        PredictConfig::default()
    };

    // 自动检测 Python 路径（仅为空时）
    if config.python_executable.is_empty() {
        config.python_executable = crate::inference::python_script::get_default_python();
    }

    Ok(config)
}

/// 保存项目的预测配置（predict.json）。
#[tauri::command]
pub async fn save_predict_config(
    project_id: String,
    config: PredictConfig,
) -> Result<(), String> {
    let projects_dir = get_projects_dir();
    // 只认真正的项目目录：传错名字时写下去会在 projects/ 下造出一个没有 cfg.json 的空壳，
    // list_projects 不认它，配置也就再也找不回来
    if !project_cfg_path(&projects_dir, &project_id).exists() {
        return Err(format!("项目「{project_id}」不存在"));
    }
    let path = project_predict_path(&projects_dir, &project_id);
    crate::sync::autopush::mark_project(&project_id);
    write_predict_config(&path, config)
}
