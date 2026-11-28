/// Ultralytics Cloud API 推理模块。
///
/// 提供三个层次的功能：
/// 1. 项目浏览 — `list_projects` 获取用户的所有项目
/// 2. 模型浏览 — `list_models` 获取项目下的模型列表
/// 3. 推理调用 — `run_ultralytics_inference` 发送图片进行检测/分割
///
/// ## 认证
/// 所有请求需要 `Authorization: Bearer ul_xxxx...`（API Key 从平台 Settings → API Keys 获取）
use crate::models::{AppError, PredictResult};
use serde::{Deserialize, Serialize};

const BASE_URL: &str = "https://platform.ultralytics.com/api";

// ======================== 数据结构 ========================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UlProject {
    #[serde(alias = "_id", default)]
    pub id: String,
    /// 工作区名，也是 API 路径的第一段
    #[serde(default)]
    pub owner: String,
    /// 项目 slug，API 路径的第二段。名字可改可重，slug 才是地址
    #[serde(default)]
    pub project: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UlModel {
    #[serde(alias = "_id", default)]
    pub id: String,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub project: String,
    /// 模型 slug，API 路径的第三段
    #[serde(default)]
    pub model: String,
    pub name: String,
    #[serde(default)]
    pub task: String,
    #[serde(default)]
    pub status: String,
}

#[derive(Deserialize)]
struct AccountSummary {
    username: String,
}

#[derive(Deserialize)]
struct ProjectsResponse {
    projects: Vec<UlProject>,
}

#[derive(Deserialize)]
struct ModelsResponse {
    models: Vec<UlModel>,
}

/// 当前登录者的工作区名，即 `{owner}` 这一段。
///
/// 项目与模型都挂在 owner 下，没有它连列表都拼不出地址。
async fn resolve_owner(client: &reqwest::Client, api_key: &str) -> Result<String, AppError> {
    let resp = client
        .get(format!("{}/account/summary", BASE_URL))
        .header("Authorization", auth_header(api_key))
        .send()
        .await
        .map_err(|e| {
            AppError::with(
                "inference.requestFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| {
        AppError::with(
            "inference.readFailed",
            serde_json::json!({ "detail": e.to_string() }),
        )
    })?;
    if !status.is_success() {
        return Err(AppError::with(
            "inference.apiError",
            serde_json::json!({ "status": status.to_string(), "body": truncate(&text, 300) }),
        ));
    }
    serde_json::from_str::<AccountSummary>(&text)
        .map(|a| a.username)
        .map_err(|e| {
            AppError::with(
                "inference.badResponse",
                serde_json::json!({ "detail": e.to_string(), "body": truncate(&text, 300) }),
            )
        })
}

#[derive(Deserialize)]
struct PredictResponse {
    images: Vec<PredictImage>,
}

#[derive(Deserialize)]
struct PredictImage {
    /// [width, height] of the image
    #[serde(default)]
    shape: Vec<f64>,
    results: Vec<ApiDetection>,
}

#[derive(Deserialize)]
struct ApiDetection {
    #[serde(default)]
    class: u32,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    confidence: f64,
    /// box 字段有两种格式，手动解析：
    /// - 检测：`{"x1","y1","x2","y2"}`
    /// - OBB： `{"x1","y1","x2","y2","x3","y3","x4","y4"}`
    #[serde(default, rename = "box")]
    box_: Option<serde_json::Value>,
    #[serde(default)]
    segments: Option<ApiSegments>,
    #[serde(default)]
    keypoints: Option<ApiKeypoints>,
}

/// 分割轮廓：`{"x": [226,222,...], "y": [525,529,...]}`（像素坐标）
#[derive(Deserialize)]
struct ApiSegments {
    x: Vec<f64>,
    y: Vec<f64>,
}

/// Pose 关键点：`{"x": [...], "y": [...], "visible": [...]}`（归一化坐标 0~1）
#[derive(Deserialize)]
struct ApiKeypoints {
    x: Vec<f64>,
    y: Vec<f64>,
    visible: Vec<f64>,
}

// ======================== HTTP 客户端 ========================

fn build_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| {
            AppError::with(
                "inference.httpClientFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })
}

fn auth_header(api_key: &str) -> String {
    format!("Bearer {}", api_key.trim())
}

// ======================== 项目 API ========================

/// 获取当前用户的项目列表。
pub async fn list_projects(api_key: &str) -> Result<Vec<UlProject>, AppError> {
    let client = build_client()?;
    let owner = resolve_owner(&client, api_key).await?;
    let resp = client
        .get(format!("{}/projects/{}", BASE_URL, owner))
        .header("Authorization", auth_header(api_key))
        .send()
        .await
        .map_err(|e| {
            AppError::with(
                "inference.requestFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let status = resp.status();
    let text = resp.text().await.map_err(|e| {
        AppError::with(
            "inference.readFailed",
            serde_json::json!({ "detail": e.to_string() }),
        )
    })?;

    if !status.is_success() {
        return Err(AppError::with(
            "inference.apiError",
            serde_json::json!({ "status": status.to_string(), "body": truncate(&text, 300) }),
        ));
    }

    // 响应可能是 { "projects": [...] } 或直接 [...]
    if let Ok(data) = serde_json::from_str::<ProjectsResponse>(&text) {
        Ok(data.projects)
    } else if let Ok(projects) = serde_json::from_str::<Vec<UlProject>>(&text) {
        Ok(projects)
    } else {
        Err(AppError::with(
            "inference.badResponse",
            serde_json::json!({ "detail": "", "body": truncate(&text, 300) }),
        ))
    }
}

// ======================== 模型 API ========================

/// 获取指定项目下的模型列表。
///
/// `owner` 与 `project` 都是路径段，取自 [`UlProject`]。
pub async fn list_models(
    api_key: &str,
    owner: &str,
    project: &str,
) -> Result<Vec<UlModel>, AppError> {
    let client = build_client()?;
    let resp = client
        .get(format!("{}/models/{}/{}", BASE_URL, owner, project))
        .header("Authorization", auth_header(api_key))
        .send()
        .await
        .map_err(|e| {
            AppError::with(
                "inference.requestFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let status = resp.status();
    let text = resp.text().await.map_err(|e| {
        AppError::with(
            "inference.readFailed",
            serde_json::json!({ "detail": e.to_string() }),
        )
    })?;

    if !status.is_success() {
        return Err(AppError::with(
            "inference.apiError",
            serde_json::json!({ "status": status.to_string(), "body": truncate(&text, 300) }),
        ));
    }

    if let Ok(data) = serde_json::from_str::<ModelsResponse>(&text) {
        Ok(data.models)
    } else if let Ok(models) = serde_json::from_str::<Vec<UlModel>>(&text) {
        Ok(models)
    } else {
        Err(AppError::with(
            "inference.badResponse",
            serde_json::json!({ "detail": "", "body": truncate(&text, 300) }),
        ))
    }
}

// ======================== 推理 API ========================

/// 调用 Ultralytics Cloud API 进行推理。
///
/// 如实返回模型产出的所有几何数据（bbox / polygon / obb / keypoints），
/// 由前端根据项目任务类型决定绘制哪种几何形状。
pub async fn run_ultralytics_inference(
    image_path: &str,
    api_key: &str,
    model_id: &str,
    conf: f32,
    iou: f32,
    seg_simplify: f32,
) -> Result<Vec<PredictResult>, AppError> {
    let image_bytes = std::fs::read(image_path).map_err(|e| {
        AppError::with(
            "file.readFailed",
            serde_json::json!({ "detail": e.to_string() }),
        )
    })?;

    let filename = std::path::Path::new(image_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "image.jpg".to_string());

    let mime = if filename.ends_with(".png") {
        "image/png"
    } else {
        "image/jpeg"
    };

    let file_part = reqwest::multipart::Part::bytes(image_bytes)
        .file_name(filename)
        .mime_str(mime)
        .map_err(|e| {
            AppError::with(
                "inference.multipartFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let form = reqwest::multipart::Form::new()
        .part("file", file_part)
        .text("conf", conf.to_string())
        .text("iou", iou.to_string())
        .text("imgsz", "640");

    // 剥离 ul:// 前缀
    let clean_id = model_id
        .trim()
        .strip_prefix("ul://")
        .unwrap_or(model_id.trim());

    let url = if clean_id.starts_with("http") {
        format!("{}/predict", clean_id.trim_end_matches('/'))
    } else {
        // model_id 是 owner/project/model 三段，缺一段就拼不出地址
        let seg: Vec<&str> = clean_id.splitn(3, '/').collect();
        if seg.len() != 3 {
            return Err(AppError::with(
                "predict.ultralyticsModelIdInvalid",
                serde_json::json!({ "id": clean_id }),
            ));
        }
        format!(
            "{}/models/{}/{}/{}/predict",
            BASE_URL, seg[0], seg[1], seg[2]
        )
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| {
            AppError::with(
                "inference.httpClientFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let resp = client
        .post(&url)
        .header("Authorization", auth_header(api_key))
        .multipart(form)
        .send()
        .await
        .map_err(|e| {
            AppError::with(
                "inference.requestFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    let status = resp.status();
    let resp_text = resp
        .text()
        .await
        .map_err(|e| {
            AppError::with(
                "inference.readFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;

    if !status.is_success() {
        return Err(AppError::with(
            "inference.apiError",
            serde_json::json!({ "status": status.to_string(), "body": truncate(&resp_text, 500) }),
        ));
    }

    let api_resp: PredictResponse = serde_json::from_str(&resp_text).map_err(|e| {
        AppError::with(
            "inference.badResponse",
            serde_json::json!({ "detail": e.to_string(), "body": truncate(&resp_text, 300) }),
        )
    })?;

    let mut results = Vec::new();
    for image in api_resp.images {
        // 检测坐标是否归一化 (0~1)：所有 box 坐标 ≤ 1.0 时视为归一化，需要乘以图像尺寸
        let is_normalized = !image.results.is_empty()
            && image.results.iter().all(|det| {
                det.box_.as_ref().map_or(false, |b| {
                    b["x1"].as_f64().unwrap_or(2.0) <= 1.0
                        && b["y1"].as_f64().unwrap_or(2.0) <= 1.0
                        && b["x2"].as_f64().unwrap_or(2.0) <= 1.0
                        && b["y2"].as_f64().unwrap_or(2.0) <= 1.0
                })
            });
        // shape 是 [height, width]，反了会把 x 按高度缩放
        let (img_w, img_h) = if is_normalized && image.shape.len() >= 2 {
            (image.shape[1] as f32, image.shape[0] as f32)
        } else {
            (1.0, 1.0)
        };

        for det in image.results {
            let label_name = det.name.unwrap_or_else(|| format!("class_{}", det.class));
            let confidence = det.confidence as f32;

            if let Some(b) = det.box_ {
                // 按字段是否存在区分 OBB（4 角点）和普通检测（2 角点）
                let is_obb = b.get("x3").is_some();
                let x1 = b["x1"].as_f64().unwrap_or(0.0) as f32 * img_w;
                let y1 = b["y1"].as_f64().unwrap_or(0.0) as f32 * img_h;
                let x2 = b["x2"].as_f64().unwrap_or(0.0) as f32 * img_w;
                let y2 = b["y2"].as_f64().unwrap_or(0.0) as f32 * img_h;

                let (bbox, obb) = if is_obb {
                    let x3 = b["x3"].as_f64().unwrap_or(0.0) as f32 * img_w;
                    let y3 = b["y3"].as_f64().unwrap_or(0.0) as f32 * img_h;
                    let x4 = b["x4"].as_f64().unwrap_or(0.0) as f32 * img_w;
                    let y4 = b["y4"].as_f64().unwrap_or(0.0) as f32 * img_h;
                    let xs = [x1, x2, x3, x4];
                    let ys = [y1, y2, y3, y4];
                    let aabb = [
                        xs.iter().copied().fold(f32::INFINITY, f32::min),
                        ys.iter().copied().fold(f32::INFINITY, f32::min),
                        xs.iter().copied().fold(f32::NEG_INFINITY, f32::max),
                        ys.iter().copied().fold(f32::NEG_INFINITY, f32::max),
                    ];
                    let obb = vec![x1, y1, x2, y2, x3, y3, x4, y4];
                    (aabb, obb)
                } else {
                    ([x1, y1, x2, y2], vec![])
                };

                let polygon: Vec<[f32; 2]> = det
                    .segments
                    .map(|seg| {
                        let pts: Vec<[f32; 2]> = seg
                            .x
                            .iter()
                            .zip(seg.y.iter())
                            .map(|(&x, &y)| [x as f32 * img_w, y as f32 * img_h])
                            .collect();
                        if seg_simplify < 0.99 && pts.len() > 10 {
                            let epsilon = 50.0 * (1.0 - seg_simplify).powi(2);
                            douglas_peucker_2d(&pts, epsilon)
                        } else {
                            pts
                        }
                    })
                    .unwrap_or_default();

                // Pose 关键点：归一化坐标 → 像素坐标，visible 保留原始置信度
                let keypoints: Vec<[f32; 3]> = det
                    .keypoints
                    .map(|kps| {
                        let n = kps.x.len().min(kps.y.len()).min(kps.visible.len());
                        (0..n)
                            .map(|i| {
                                [
                                    kps.x[i] as f32 * img_w,
                                    kps.y[i] as f32 * img_h,
                                    kps.visible[i] as f32,
                                ]
                            })
                            .collect()
                    })
                    .unwrap_or_default();

                results.push(PredictResult {
                    label_name,
                    confidence,
                    bbox,
                    polygon,
                    obb,
                    keypoints,
                });
            }
        }
    }

    println!(
        "[ultralytics-api] {} → {} detections (model={})",
        image_path,
        results.len(),
        model_id
    );
    Ok(results)
}

fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        format!("{}...", &s[..max])
    }
}

/// Douglas-Peucker 线简化（[f32; 2] 版本）
fn douglas_peucker_2d(points: &[[f32; 2]], epsilon: f32) -> Vec<[f32; 2]> {
    if points.len() <= 2 {
        return points.to_vec();
    }
    let (first, last) = (points[0], points[points.len() - 1]);
    let mut max_dist = 0.0f32;
    let mut max_idx = 0;
    for (i, &p) in points.iter().enumerate().skip(1).take(points.len() - 2) {
        let d = pt_line_dist(p, first, last);
        if d > max_dist {
            max_dist = d;
            max_idx = i;
        }
    }
    if max_dist > epsilon {
        let mut left = douglas_peucker_2d(&points[..=max_idx], epsilon);
        let right = douglas_peucker_2d(&points[max_idx..], epsilon);
        left.pop();
        left.extend_from_slice(&right);
        left
    } else {
        vec![first, last]
    }
}

fn pt_line_dist(p: [f32; 2], a: [f32; 2], b: [f32; 2]) -> f32 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let len_sq = dx * dx + dy * dy;
    if len_sq < 1e-12 {
        return ((p[0] - a[0]).powi(2) + (p[1] - a[1]).powi(2)).sqrt();
    }
    let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len_sq)
        .max(0.0)
        .min(1.0);
    let px = a[0] + t * dx;
    let py = a[1] + t * dy;
    ((p[0] - px).powi(2) + (p[1] - py).powi(2)).sqrt()
}
