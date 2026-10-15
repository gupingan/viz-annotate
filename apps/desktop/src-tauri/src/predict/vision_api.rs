/// 视觉大模型 API 推理模块。
///
/// 支持 OpenAI 兼容格式的视觉模型（Qwen-VL、Kimi Vision 等），
/// 发送图片 + prompt → 解析返回的 bbox JSON → 输出 PredictResult。
use crate::models::PredictResult;
use base64::Engine;
use serde::{Deserialize, Serialize};

// ======================== 请求/响应结构 ========================

#[derive(Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<Message>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
}

#[derive(Serialize)]
struct Message {
    role: String,
    content: Vec<ContentPart>,
}

#[derive(Serialize)]
#[serde(tag = "type")]
enum ContentPart {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "image_url")]
    ImageUrl { image_url: ImageUrl },
}

#[derive(Serialize)]
struct ImageUrl {
    url: String,
}

#[derive(Deserialize)]
struct ChatResponse {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: ChoiceMessage,
}

#[derive(Deserialize)]
struct ChoiceMessage {
    content: String,
}

/// 模型返回的单个检测结果（兼容 bbox 和 polygon 两种格式）
#[derive(Deserialize)]
struct VisionDetection {
    /// 目标检测格式：[x1, y1, x2, y2]，归一化到 [0, 1000]
    #[serde(default)]
    bbox_2d: Vec<f32>,
    /// 分割格式：[[x1,y1],[x2,y2],...]，归一化到 [0, 1000]
    #[serde(default)]
    polygon: Vec<Vec<f32>>,
    label: Option<String>,
}

// ======================== 推理入口 ========================

/// 调用视觉大模型 API 进行物体检测。
///
/// 流程：
/// 1. 读取图片 → base64 编码
/// 2. 构造 OpenAI 兼容的 chat/completions 请求（图片 + prompt）
/// 3. 解析模型返回的 bbox JSON
/// 4. 转换为 PredictResult（归一化坐标 → 像素坐标，与 YOLO 后端保持一致）
///
/// # 参数
/// - `image_path`：图片文件路径
/// - `endpoint`：API base URL（如 `https://dashscope.aliyuncs.com/compatible-mode/v1`）
/// - `api_key`：API 密钥
/// - `model`：模型名称（如 `qwen3-vl-plus`）
/// - `prompt`：检测 prompt
/// - `conf_threshold`：置信度过滤阈值（视觉模型无 confidence 时设为 1.0）
pub async fn run_vision_inference(
    image_path: &str,
    endpoint: &str,
    api_key: &str,
    model: &str,
    prompt: &str,
    conf_threshold: f32,
) -> Result<Vec<PredictResult>, String> {
    // 1. 读取图片并获取尺寸（用于坐标转换）
    let image_bytes =
        std::fs::read(image_path).map_err(|e| format!("Failed to read image: {e}"))?;
    let (img_w, img_h) = image::image_dimensions(image_path)
        .map_err(|e| format!("Failed to read image dimensions: {e}"))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&image_bytes);
    let mime = if image_path.ends_with(".png") {
        "image/png"
    } else {
        "image/jpeg"
    };
    let data_url = format!("data:{mime};base64,{b64}");

    // 2. 构造请求
    let url = format!("{}/chat/completions", endpoint.trim_end_matches('/'));
    let body = ChatRequest {
        model: model.to_string(),
        messages: vec![Message {
            role: "user".to_string(),
            content: vec![
                ContentPart::ImageUrl {
                    image_url: ImageUrl { url: data_url },
                },
                ContentPart::Text {
                    text: prompt.to_string(),
                },
            ],
        }],
        max_tokens: Some(4096),
    };

    // 3. 发送请求
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Vision API request failed: {e}"))?;

    let status = resp.status();
    let resp_text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {e}"))?;

    if !status.is_success() {
        return Err(format!(
            "Vision API error ({}): {}",
            status,
            truncate(&resp_text, 500)
        ));
    }

    // 4. 解析响应
    let chat_resp: ChatResponse = serde_json::from_str(&resp_text).map_err(|e| {
        format!(
            "Failed to parse API response: {e}. Body: {}",
            truncate(&resp_text, 300)
        )
    })?;

    let content = chat_resp
        .choices
        .first()
        .map(|c| c.message.content.as_str())
        .unwrap_or("");

    // 5. 从模型回复中提取 bbox JSON
    let detections = parse_vision_response(content, img_w, img_h)?;

    // 6. 过滤
    let results: Vec<PredictResult> = detections
        .into_iter()
        .filter(|r| r.confidence >= conf_threshold)
        .collect();

    println!("[vision-api] {} → {} detections", image_path, results.len());
    Ok(results)
}

// ======================== 响应解析 ========================

/// 从模型回复文本中提取检测/分割结果。
///
/// 支持两种格式：
/// - 目标检测：`{"bbox_2d": [x1,y1,x2,y2], "label": "猫"}`
/// - 分割：`{"polygon": [[x1,y1],[x2,y2],...], "label": "猫"}`
///
/// 坐标归一化到 `[0, 1000]`，传入 `img_w` / `img_h` 后转换为像素坐标。
fn parse_vision_response(
    content: &str,
    img_w: u32,
    img_h: u32,
) -> Result<Vec<PredictResult>, String> {
    let json_str = extract_json_array(content);
    let raw: Vec<VisionDetection> = serde_json::from_str(&json_str).map_err(|e| {
        format!(
            "Failed to parse JSON: {e}. Extracted: {}",
            truncate(&json_str, 300)
        )
    })?;

    let results = raw
        .into_iter()
        .filter(|d| d.bbox_2d.len() >= 4 || d.polygon.len() >= 3)
        .map(|d| {
            let label_name = d.label.unwrap_or_else(|| "object".to_string());
            let wf = img_w as f32;
            let hf = img_h as f32;

            if !d.polygon.is_empty() && d.polygon.len() >= 3 {
                // 分割格式：polygon 为主，bbox 从 polygon 推导
                let poly: Vec<[f32; 2]> = d
                    .polygon
                    .iter()
                    .map(|p| [p[0] / 1000.0 * wf, p.get(1).unwrap_or(&0.0) / 1000.0 * hf])
                    .collect();
                let (mut min_x, mut min_y) = (f32::MAX, f32::MAX);
                let (mut max_x, mut max_y) = (f32::MIN, f32::MIN);
                for &[x, y] in &poly {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
                PredictResult {
                    label_name,
                    confidence: 1.0,
                    bbox: [min_x, min_y, max_x, max_y],
                    polygon: poly,
                    obb: vec![],
                    keypoints: vec![],
                }
            } else {
                // 目标检测格式
                let x1 = d.bbox_2d[0] / 1000.0 * wf;
                let y1 = d.bbox_2d[1] / 1000.0 * hf;
                let x2 = d.bbox_2d[2] / 1000.0 * wf;
                let y2 = d.bbox_2d[3] / 1000.0 * hf;
                PredictResult {
                    label_name,
                    confidence: 1.0,
                    bbox: [x1.min(x2), y1.min(y2), x1.max(x2), y1.max(y2)],
                    polygon: vec![],
                    obb: vec![],
                    keypoints: vec![],
                }
            }
        })
        .collect();

    Ok(results)
}

/// 从文本中提取 JSON 数组字符串。
/// 支持 markdown 代码块或内联 JSON。
fn extract_json_array(text: &str) -> String {
    // 尝试 markdown 代码块
    if let Some(start) = text.find("```json") {
        let after = &text[start + 7..];
        if let Some(end) = after.find("```") {
            return after[..end].trim().to_string();
        }
    }
    if let Some(start) = text.find("```") {
        let after = &text[start + 3..];
        // 跳过语言标记行
        let after = after
            .strip_prefix(|c: char| c.is_alphanumeric() || c == '\n')
            .unwrap_or(after);
        if let Some(end) = after.find("```") {
            return after[..end].trim().to_string();
        }
    }
    // 尝试直接找 JSON 数组
    if let Some(start) = text.find('[') {
        if let Some(end) = text.rfind(']') {
            if end > start {
                return text[start..=end].to_string();
            }
        }
    }
    text.trim().to_string()
}

fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        format!("{}...", &s[..max])
    }
}

// ======================== 测试 ========================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_vision_response_json() {
        let content = r#"[{"bbox_2d": [120, 200, 450, 680], "label": "猫"}, {"bbox_2d": [500, 100, 780, 550], "label": "狗"}]"#;
        // 1000x1000 图片：坐标直接除以 1 即像素值
        let results = parse_vision_response(content, 1000, 1000).unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].label_name, "猫");
        assert!((results[0].bbox[0] - 120.0).abs() < 0.1);
        assert!((results[0].bbox[3] - 680.0).abs() < 0.1);
    }

    #[test]
    fn test_parse_vision_response_markdown() {
        let content = "这是检测结果：\n```json\n[{\"bbox_2d\": [100, 100, 200, 200], \"label\": \"人\"}]\n```\n共1个物体。";
        let results = parse_vision_response(content, 640, 480).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].label_name, "人");
        // x: 100/1000*640 = 64, y: 100/1000*480 = 48
        assert!((results[0].bbox[0] - 64.0).abs() < 0.1);
        assert!((results[0].bbox[1] - 48.0).abs() < 0.1);
    }
}
