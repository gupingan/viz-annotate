/// 分割常驻进程：与 `assets/viz_segment_worker.py` 对话。
///
/// 模型只载入一次，图像 embedding 留在 worker 里，之后每次提示只做解码。
/// 走 stdio 的 JSON 行协议，不占端口：没有防火墙、没有本机鉴权面。
///
/// 后端之间不互调，公共的掩码→多边形换算在 [`crate::inference::geometry`]。

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use crate::inference::geometry::{douglas_peucker, polygon_area, rle_to_mask, trace_contour};
use crate::models::{AppError, ModelPack};

/// worker 源码（编译时嵌入，运行时落到临时目录交给 Python 跑）。
const WORKER_SOURCE: &str = include_str!("../../assets/viz_segment_worker.py");

const WORKER_FILENAME: &str = "viz_segment_worker.py";

/// 点提示一次给几个候选，与 worker 侧保持一致。
/// 概念短语那条路不设上限：掩码在截断之前就已经算出来了，砍掉只会让标注凭空少。
pub const POINT_CANDIDATES: u64 = 3;

/// 分割结果。多边形已经过轮廓追踪与简化，坐标是原图像素。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentHit {
    pub score: f32,
    pub polygon: Vec<[f32; 2]>,
    pub bbox: [f32; 4],
}

/// 一次概念分割的完整回答。
///
/// 一条提示只认一个概念短语。`total` 是实例总数，`hits` 是带掩码的那些，
/// 要掩码时两者等长；只要个数时掩码不摊开，`hits` 为空而 `total` 照旧。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentResult {
    pub total: usize,
    pub hits: Vec<SegmentHit>,
}

/// 环境检查结果。不载模型，只回答「这台机器跑得起来吗」。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvReport {
    pub python: String,
    pub torch: Option<String>,
    pub cuda: bool,
    pub devices: Vec<String>,
    pub sam3: Option<String>,
    pub model_exists: bool,
    pub model_bytes: u64,
    /// 导入失败的原始原因。缺没缺看上面那几个字段，这里只放「为什么」
    pub problems: Vec<String>,
}

/// 载入结果。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadReport {
    pub loaded: bool,
    pub seconds: f32,
    pub device: String,
    pub reused: bool,
}

fn worker_dir() -> PathBuf {
    std::env::temp_dir().join("viz-annotate-seg")
}

/// worker 源码落盘。写入幂等，内容不变就直接用。
fn write_worker() -> Result<PathBuf, AppError> {
    let dir = worker_dir();
    std::fs::create_dir_all(&dir).map_err(|e| launch_failed(&dir, &e.to_string()))?;
    let path = dir.join(WORKER_FILENAME);
    let need_write = std::fs::read_to_string(&path).map_or(true, |old| old != WORKER_SOURCE);
    if need_write {
        std::fs::write(&path, WORKER_SOURCE).map_err(|e| launch_failed(&path, &e.to_string()))?;
    }
    Ok(path)
}

fn launch_failed(path: &std::path::Path, detail: &str) -> AppError {
    AppError::with(
        "inference.workerLaunchFailed",
        serde_json::json!({ "path": path.display().to_string(), "detail": detail }),
    )
}

/// 读一行。返回 None 表示流已结束。
///
/// 解不开的字节替换成占位符：一条坏行只作废它自己，不能掐断整条流。
fn read_line<R: std::io::Read>(reader: &mut BufReader<R>, buf: &mut Vec<u8>) -> Option<String> {
    buf.clear();
    match reader.read_until(b'\n', buf) {
        Ok(0) | Err(_) => None,
        Ok(_) => {
            while matches!(buf.last(), Some(b'\n') | Some(b'\r')) {
                buf.pop();
            }
            Some(String::from_utf8_lossy(buf).into_owned())
        }
    }
}

/// 一个常驻的 worker 进程。
struct Worker {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    /// stderr 尾部。进程死掉时要把这段话给人看，光报「退出了」没用
    stderr: Receiver<String>,
    next_id: u64,
}

impl Worker {
    fn spawn(python: &str) -> Result<Self, AppError> {
        let script = write_worker()?;
        let mut child = Command::new(python)
            .arg(&script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| launch_failed(std::path::Path::new(python), &e.to_string()))?;

        let stdin = child.stdin.take().expect("stdin was piped");
        let stdout = child.stdout.take().expect("stdout was piped");
        let stderr = child.stderr.take().expect("stderr was piped");

        let (line_tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            while let Some(line) = read_line(&mut reader, &mut buf) {
                if line_tx.send(line).is_err() {
                    break;
                }
            }
        });

        let (err_tx, err_lines) = mpsc::channel();
        std::thread::spawn(move || {
            // 只留尾部：错误要看最后一句，前面的日志没人翻
            let mut reader = BufReader::new(stderr);
            let mut buf = Vec::new();
            let mut tail: Vec<String> = Vec::new();
            while let Some(line) = read_line(&mut reader, &mut buf) {
                tail.push(line);
                if tail.len() > 40 {
                    tail.remove(0);
                }
                if err_tx.send(tail.join("\n")).is_err() {
                    break;
                }
            }
        });

        Ok(Self {
            child,
            stdin,
            lines,
            stderr: err_lines,
            next_id: 0,
        })
    }

    /// 发一条请求等一条响应。`timeout` 只管等待，不管进程存活时间。
    fn request(
        &mut self,
        body: &serde_json::Value,
        timeout: Duration,
    ) -> Result<serde_json::Value, AppError> {
        self.next_id += 1;
        let id = self.next_id;
        let mut payload = body.clone();
        payload["id"] = serde_json::Value::from(id);

        let line = serde_json::to_string(&payload).map_err(|e| {
            AppError::with(
                "inference.workerFailed",
                serde_json::json!({ "detail": e.to_string() }),
            )
        })?;
        writeln!(self.stdin, "{line}").map_err(|e| self.dead("write", &e.to_string()))?;
        self.stdin.flush().map_err(|e| self.dead("flush", &e.to_string()))?;

        let deadline = std::time::Instant::now() + timeout;
        loop {
            let wait = deadline
                .checked_duration_since(std::time::Instant::now())
                .unwrap_or_default();
            let text = match self.lines.recv_timeout(wait) {
                Ok(text) => text,
                Err(RecvTimeoutError::Timeout) => {
                    return Err(AppError::with(
                        "inference.workerTimeout",
                        serde_json::json!({ "secs": timeout.as_secs() }),
                    ));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    // 退出码能区分「进程没了」与「流断了」，报错时别混成一句
                    let detail = match self.child.try_wait().ok().flatten() {
                        Some(status) => format!("worker closed stdout, {status}"),
                        None => "worker closed stdout".to_string(),
                    };
                    return Err(self.dead("read", &detail));
                }
            };
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue; // 非协议输出一律跳过，stdout 上只该有协议行
            };
            if value.get("id").and_then(|v| v.as_u64()) != Some(id) {
                continue;
            }
            return Ok(value);
        }
    }

    /// 进程已经不行了。把 stderr 尾巴带上，别只报一句「失败」。
    fn dead(&mut self, stage: &str, detail: &str) -> AppError {
        let mut tail = String::new();
        while let Ok(text) = self.stderr.try_recv() {
            tail = text;
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        // 只有一个 detail 参数，阶段与 stderr 就地拼成人能读的一段
        let detail = if tail.is_empty() {
            format!("{stage}: {detail}")
        } else {
            format!("{stage}: {detail}\n{tail}")
        };
        AppError::with(
            "inference.workerFailed",
            serde_json::json!({ "detail": detail }),
        )
    }
}

fn registry() -> &'static Mutex<HashMap<String, Worker>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Worker>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 取或建一个常驻 worker，跑完 `run` 就把它放回去。
///
/// 一个包对应一个进程：换包不会互相污染权重。
fn with_worker<T>(
    pack: &ModelPack,
    run: impl FnOnce(&mut Worker) -> Result<T, AppError>,
) -> Result<T, AppError> {
    let python = pack.python_path.trim();
    if python.is_empty() {
        return Err(AppError::new("predict.pythonNotConfigured"));
    }
    let mut map = registry().lock().unwrap();
    let need_new = match map.get_mut(&pack.id) {
        Some(worker) => worker.child.try_wait().ok().flatten().is_some(),
        None => true,
    };
    if need_new {
        map.remove(&pack.id);
        map.insert(pack.id.clone(), Worker::spawn(python)?);
    }
    let worker = map.get_mut(&pack.id).expect("just inserted");
    run(worker)
}

/// 把响应里的 RLE 掩码换成标注用的多边形。
fn to_hits(
    value: &serde_json::Value,
    simplify: f32,
) -> Result<Vec<SegmentHit>, AppError> {
    let raw = value
        .get("hits")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut hits = Vec::new();
    for item in raw {
        let score = item.get("score").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
        let bbox = match item.get("bbox").and_then(|v| v.as_array()) {
            Some(arr) if arr.len() == 4 => [
                arr[0].as_f64().unwrap_or(0.0) as f32,
                arr[1].as_f64().unwrap_or(0.0) as f32,
                arr[2].as_f64().unwrap_or(0.0) as f32,
                arr[3].as_f64().unwrap_or(0.0) as f32,
            ],
            _ => [0.0, 0.0, 0.0, 0.0],
        };

        let mut polygon = Vec::new();
        if let Some(mask) = item.get("mask") {
            let counts: Vec<u32> = mask
                .get("counts")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_u64()).map(|x| x as u32).collect())
                .unwrap_or_default();
            let size = mask.get("size").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let h = size.first().and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let w = size.get(1).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            if w > 0 && h > 0 {
                let bits = rle_to_mask(&counts, w, h).map_err(|detail| {
                    AppError::with(
                        "inference.workerFailed",
                        serde_json::json!({ "detail": format!("bad mask rle: {detail}") }),
                    )
                })?;
                let contour = trace_contour(&bits, w, h);
                let pts = if simplify < 0.99 {
                    douglas_peucker(&contour, 50.0 * (1.0 - simplify).powi(2))
                } else {
                    contour
                };
                if pts.len() >= 3 && polygon_area(&pts) > 0.5 {
                    polygon = pts.iter().map(|&(x, y)| [x, y]).collect();
                }
            }
        }

        // 轮廓追不出来时退回外接矩形：模型找到了东西，不该因为多边形失败而空手而归
        if polygon.is_empty() && bbox[2] > bbox[0] && bbox[3] > bbox[1] {
            polygon = vec![
                [bbox[0], bbox[1]],
                [bbox[2], bbox[1]],
                [bbox[2], bbox[3]],
                [bbox[0], bbox[3]],
            ];
        }
        if !polygon.is_empty() {
            hits.push(SegmentHit {
                score,
                polygon,
                bbox,
            });
        }
    }
    Ok(hits)
}

fn unpack(value: serde_json::Value) -> Result<serde_json::Value, AppError> {
    if value.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        return Ok(value.get("result").cloned().unwrap_or(serde_json::Value::Null));
    }
    let err = value.get("error").cloned().unwrap_or(serde_json::Value::Null);
    let message = err
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("worker error")
        .to_string();
    let code = err.get("code").and_then(|v| v.as_str()).unwrap_or("");
    let detail = if code.is_empty() {
        message
    } else {
        format!("{code}: {message}")
    };
    Err(AppError::with(
        "inference.workerRejected",
        serde_json::json!({ "detail": detail }),
    ))
}

/// 环境检查：解释器、torch、sam3、权重文件都在不在。不载模型。
pub fn check_pack(pack: &ModelPack) -> Result<EnvReport, AppError> {
    let body = serde_json::json!({
        "cmd": "check",
        "kind": pack.kind,
        "modelPath": pack.model_path,
    });
    let raw = with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(60))?)
    })?;

    let text = |key: &str| raw.get(key).and_then(|v| v.as_str()).map(|s| s.to_string());
    // 缺没缺由字段自己说，这里只留导入失败的原始原因
    let problems: Vec<String> = ["torchError", "sam3Error"]
        .iter()
        .filter_map(|k| text(k))
        .collect();

    Ok(EnvReport {
        python: raw.get("python").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        torch: text("torch"),
        cuda: raw.get("cuda").and_then(|v| v.as_bool()).unwrap_or(false),
        devices: raw
            .get("devices")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        sam3: text("sam3"),
        model_exists: raw.get("modelExists").and_then(|v| v.as_bool()).unwrap_or(false),
        model_bytes: raw.get("modelBytes").and_then(|v| v.as_u64()).unwrap_or(0),
        problems,
    })
}

/// 载入模型。3.5GB 权重要读盘，超时给足。
pub fn load_pack(pack: &ModelPack) -> Result<LoadReport, AppError> {
    if !pack.is_complete() {
        return Err(AppError::new("predict.packIncomplete"));
    }
    let body = serde_json::json!({ "cmd": "load", "kind": pack.kind, "modelPath": pack.model_path });
    let raw = with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(900))?)
    })?;
    Ok(LoadReport {
        loaded: raw.get("loaded").and_then(|v| v.as_bool()).unwrap_or(false),
        seconds: raw.get("seconds").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32,
        device: raw
            .get("device")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        reused: raw.get("reused").and_then(|v| v.as_bool()).unwrap_or(false),
    })
}

/// 预热一张图：算好图像 embedding 留在 worker 里，之后每次提示只做解码。
pub fn embed_image(pack: &ModelPack, image_path: &str) -> Result<(), AppError> {
    let body = serde_json::json!({
        "cmd": "embed",
        "kind": pack.kind,
        "modelPath": pack.model_path,
        "imageId": image_path,
        "imagePath": image_path,
    });
    with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(300))?)
    })?;
    Ok(())
}

/// 卸载某个包的权重并丢掉进程。
pub fn unload_pack(pack_id: &str) {
    if let Some(mut worker) = registry().lock().unwrap().remove(pack_id) {
        let _ = worker.request(
            &serde_json::json!({ "cmd": "quit" }),
            Duration::from_secs(5),
        );
        let _ = worker.child.kill();
        let _ = worker.child.wait();
    }
}

/// 文本提示的请求体。`need_mask` 为假时 worker 不摊掩码、不编码，只回分数与外接框
fn text_request(
    pack: &ModelPack,
    image_path: &str,
    text: &str,
    threshold: f32,
    need_mask: bool,
) -> serde_json::Value {
    serde_json::json!({
        "cmd": "segment-text",
        "kind": pack.kind,
        "modelPath": pack.model_path,
        "imageId": image_path,
        "imagePath": image_path,
        "text": text,
        "threshold": threshold,
        "needMask": need_mask,
    })
}

/// 文本提示 → 该概念的全部实例。
pub fn segment_text(
    pack: &ModelPack,
    image_path: &str,
    text: &str,
    threshold: f32,
    simplify: f32,
) -> Result<SegmentResult, AppError> {
    let body = text_request(pack, image_path, text, threshold, true);
    let raw = with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(300))?)
    })?;
    Ok(SegmentResult {
        total: raw.get("total").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
        hits: to_hits(&raw, simplify)?,
    })
}

/// 文本提示 → 该概念的实例个数。不摊掩码，数个数用不上它
pub fn segment_count(
    pack: &ModelPack,
    image_path: &str,
    text: &str,
    threshold: f32,
) -> Result<usize, AppError> {
    let body = text_request(pack, image_path, text, threshold, false);
    let raw = with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(300))?)
    })?;
    Ok(raw.get("total").and_then(|v| v.as_u64()).unwrap_or(0) as usize)
}

/// 点提示 → 单个实例。`points` 是 `[x, y, positive]`，像素坐标。
pub fn segment_points(
    pack: &ModelPack,
    image_path: &str,
    points: &[(f32, f32, bool)],
    simplify: f32,
) -> Result<Vec<SegmentHit>, AppError> {
    if points.is_empty() {
        return Err(AppError::new("predict.noPrompt"));
    }
    let pts: Vec<serde_json::Value> = points
        .iter()
        .map(|&(x, y, positive)| serde_json::json!([x, y, positive]))
        .collect();
    let body = serde_json::json!({
        "cmd": "segment-points",
        "kind": pack.kind,
        "modelPath": pack.model_path,
        "imageId": image_path,
        "imagePath": image_path,
        "points": pts,
        "multimask": true,
        "maxInstances": POINT_CANDIDATES,
    });
    let raw = with_worker(pack, |w| {
        unpack(w.request(&body, Duration::from_secs(300))?)
    })?;
    to_hits(&raw, simplify)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 轮廓追不出来时退回外接矩形，模型找到了东西不该空手而归
    #[test]
    fn missing_mask_falls_back_to_bbox() {
        let raw = serde_json::json!({
            "hits": [{ "score": 0.9, "bbox": [10.0, 20.0, 30.0, 50.0] }]
        });
        let hits = to_hits(&raw, 1.0).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].polygon, vec![[10.0, 20.0], [30.0, 20.0], [30.0, 50.0], [10.0, 50.0]]);
    }

    /// 掩码与外接矩形都没有的那条丢掉，不留半截标注
    #[test]
    fn zero_bbox_and_no_mask_drops_the_hit() {
        let raw = serde_json::json!({ "hits": [{ "score": 0.9, "bbox": [0.0, 0.0, 0.0, 0.0] }] });
        assert!(to_hits(&raw, 1.0).unwrap().is_empty());
    }

    /// 5x5 图正中一个 3x3 实心块。行列游程是 `6 3 2 3 2 3 6`，前面 6 个是背景
    #[test]
    fn rle_mask_becomes_a_polygon() {
        let raw = serde_json::json!({
            "hits": [{
                "score": 1.0,
                "bbox": [1.0, 1.0, 4.0, 4.0],
                "mask": { "size": [5, 5], "counts": [6, 3, 2, 3, 2, 3, 6] },
            }]
        });
        let hits = to_hits(&raw, 1.0).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].polygon.len() >= 3, "{:?}", hits[0].polygon);
        let xs: Vec<f32> = hits[0].polygon.iter().map(|p| p[0]).collect();
        let ys: Vec<f32> = hits[0].polygon.iter().map(|p| p[1]).collect();
        let lo = |v: &[f32]| v.iter().cloned().fold(f32::MAX, f32::min);
        let hi = |v: &[f32]| v.iter().cloned().fold(f32::MIN, f32::max);
        // 轮廓点落在像素下标上，3x3 块的边界就是 1 到 3
        assert_eq!((lo(&xs), hi(&xs), lo(&ys), hi(&ys)), (1.0, 3.0, 1.0, 3.0));
    }

    /// 概念短语那条路不截断：请求里不带 maxInstances，只带掩码开关。
    /// 截断拿不到任何好处——掩码在截断之前就已经算出来了
    #[test]
    fn text_request_has_no_cap_and_spells_out_the_mask_switch() {
        let pack = ModelPack::new("SAM3", "sam3", "w.pt", "python.exe");
        let full = text_request(&pack, "a.jpg", "person", 0.25, true);
        assert_eq!(full["needMask"], true);
        assert!(full.get("maxInstances").is_none(), "概念短语那条路不该再截断");

        // 只要个数时连掩码都不摊开
        let count = text_request(&pack, "a.jpg", "person", 0.25, false);
        assert_eq!(count["needMask"], false);
    }

    /// worker 回 ok=false 时把码与原话一起带回，别只说一句「失败」
    #[test]
    fn failed_reply_carries_the_reason() {
        let err = unpack(serde_json::json!({
            "ok": false,
            "error": {"code": "noModel", "message": "weights missing"}
        }))
        .unwrap_err();
        assert_eq!(err.code, "inference.workerRejected");
        assert_eq!(err.params["detail"], "noModel: weights missing");
    }

    /// 只要 result 那一段，外壳与 id 不外泄
    #[test]
    fn ok_reply_unwraps_the_result() {
        let raw = unpack(serde_json::json!({
            "id": 7,
            "ok": true,
            "result": { "total": 3, "hits": [] }
        }))
        .unwrap();
        assert_eq!(raw["total"], 3);
        assert!(raw.get("ok").is_none());
    }
}
