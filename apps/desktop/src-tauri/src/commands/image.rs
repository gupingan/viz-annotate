use base64::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use crate::models::AppError;

/// 本模块的命令里有大量**阻塞** IO 与整图解码（`fs::read`、`image::open`）。
///
/// 规矩：命令体一律 `async fn`，阻塞活丢进 `tauri::async_runtime::spawn_blocking`。
/// 反过来写（`fn` 里直接干重活）会把执行线程拖住 —— 表现就是窗口「未响应」。

/// 列出目录中所有支持的图片文件（jpg/jpeg/png/bmp/webp/tiff/tif/gif），按文件名排序。
///
/// # Arguments
/// * `dir` - 目标目录路径
#[tauri::command]
pub async fn list_images_in_dir(dir: String) -> Result<Vec<String>, AppError> {
    let path = Path::new(&dir);
    if !path.exists() {
        return Err(AppError::new("image.dirMissing"));
    }
    let extensions = ["jpg", "jpeg", "png", "bmp", "webp", "tiff", "tif", "gif"];
    let mut images = vec![];
    for entry in fs::read_dir(path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })? {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let file_name = entry.file_name().to_string_lossy().to_string();
        if let Some(ext) = Path::new(&file_name).extension() {
            let ext_lower = ext.to_string_lossy().to_lowercase();
            if extensions.contains(&ext_lower.as_str()) {
                images.push(file_name);
            }
        }
    }
    images.sort();
    Ok(images)
}

/// 把阻塞活丢到 Tauri 的阻塞线程池，把它返回的结果带回来。
///
/// 命令体保持 `async fn`，async worker 只负责等 —— 它一旦被占住，
/// 后续所有 IPC 都排不上队，窗口就开始「未响应」。
async fn spawn_blocking<T, F>(f: F) -> Result<T, AppError>
where
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::detail("file.readFailed", e))?
}

/// 读取图片文件并返回原始字节（二进制 IPC，无 base64 开销）。
///
/// 前端收到 `Vec<u8>` 后可直接构造 `Blob` → `URL.createObjectURL`，
/// 省去了 base64 编码/解码的 33% 体积膨胀和 CPU 开销。
///
/// # Arguments
/// * `path` - 图片文件路径
#[tauri::command]
pub async fn read_image_bytes(path: String) -> Result<Vec<u8>, AppError> {
    // 大图几 MB，直接读会占住 async worker
    spawn_blocking(move || {
        fs::read(&path).map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })
    })
    .await
}

/// 读取图片文件并返回 Base64 编码的 data URL（如 `data:image/png;base64,...`）。
///
/// # Arguments
/// * `path` - 图片文件路径
#[tauri::command]
pub async fn read_image_base64(path: String) -> Result<String, AppError> {
    spawn_blocking(move || {
        let data = fs::read(&path).map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let ext = Path::new(&path)
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        let mime = match ext.as_str() {
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            "bmp" => "image/bmp",
            "webp" => "image/webp",
            "tiff" | "tif" => "image/tiff",
            "gif" => "image/gif",
            _ => "image/png",
        };
        let b64 = BASE64_STANDARD.encode(&data);
        Ok(format!("data:{};base64,{}", mime, b64))
    })
    .await
}

/// 获取图片的像素尺寸（宽, 高）。
///
/// # Arguments
/// * `path` - 图片文件路径
#[tauri::command]
pub async fn get_image_dimensions(path: String) -> Result<(u32, u32), AppError> {
    // image::open 会解码整张图，是重活
    spawn_blocking(move || {
        let img = image::open(&path).map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        Ok((img.width(), img.height()))
    })
    .await
}

/// 缩略图结果，一张图一个事件。
///
/// `data_url` 为空字符串表示**生成失败**（文件损坏、格式不支持…）：
/// 前端据此把这一项算作「已完成」，进度条才走得完，但那一行不显示图。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ThumbnailReady {
    file: String,
    data_url: String,
}

/// 后台批量生成缩略图：**命令立即返回**，结果与进度用事件推回前端。
///
/// `image::open` 要解码整张原图（4000×4000 = 1600 万像素）才能缩到 120px，
/// 是实打实的重活。放在命令体里跑，无论落到 async worker 还是主线程，
/// 都会把窗口拖成「未响应」。这里丢进独立线程池，前端只订阅事件、随时可交互。
///
/// 事件：`thumbnail-ready` `{ file, dataUrl }`，一张一个；`dataUrl` 空串 = 生成失败。
/// 进度由前端按「已出结果 / 已请求」自己数，后端不必再发。
///
/// # Arguments
/// * `dir`   - 图片目录
/// * `files` - 文件名列表，**按优先级排序**（视口里最先看到的排前面）
#[tauri::command]
pub fn request_thumbnails(app: AppHandle, dir: String, files: Vec<String>) {
    if files.is_empty() {
        return;
    }
    // 并发压在 **2**：每张要解码整张原图，4 个线程一起跑会把核心占满，
    // 表现就是「缩略图在跑时鼠标掉帧」。生成是一次性的（落了盘），慢几秒换界面顺滑划算。
    let workers = 2;

    // 轮转切分：靠前的（最先要看的）分散到各线程，谁都不用等前面一大批跑完
    let mut buckets: Vec<Vec<String>> = (0..workers).map(|_| Vec::new()).collect();
    for (i, file) in files.into_iter().enumerate() {
        buckets[i % workers].push(file);
    }

    for bucket in buckets {
        let app = app.clone();
        let dir = dir.clone();
        std::thread::spawn(move || {
            for file in bucket {
                let data_url = generate_thumbnail(&Path::new(&dir).join(&file)).unwrap_or_default();
                let _ = app.emit("thumbnail-ready", ThumbnailReady { file, data_url });
            }
        });
    }
}

/// 生成一张 120px 缩略图的 data URL，带磁盘缓存。
///
/// 缓存键 = 源文件的 {字节数}-{mtime}-{路径哈希}：源文件一改就换名字，
/// 不会读到过期缩略图。命中缓存只是读一个小文件，代价可忽略。
fn generate_thumbnail(src: &Path) -> Result<String, AppError> {
    let key = thumb_cache_key(src).ok_or_else(|| {
        AppError::with("image.statFailed", serde_json::json!({ "path": src.display().to_string() }))
    })?;
    let cached = thumb_cache_dir().join(&key);
    if let Ok(bytes) = fs::read(&cached) {
        return Ok(to_data_url(&bytes));
    }

    let img = image::open(src).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    let (w, h) = (img.width(), img.height());
    if w == 0 {
        return Err(AppError::new("image.zeroWidth"));
    }
    let new_w = 120u32;
    let new_h = (h as u64 * new_w as u64 / w as u64).max(1) as u32;

    // Triangle：比 Nearest 好看得多，而且因为有缓存，代价只付一次
    let thumbnail = img.resize_exact(new_w, new_h, image::imageops::FilterType::Triangle);

    let mut buf: Vec<u8> = Vec::new();
    let mut cursor = Cursor::new(&mut buf);
    thumbnail
        .write_to(&mut cursor, image::ImageFormat::Jpeg)
        .map_err(|e| AppError::detail("app.internalError", e))?;

    // 写缓存失败只影响下次速度，不该让这次生成失败
    let dir = thumb_cache_dir();
    if fs::create_dir_all(&dir).is_ok() {
        let _ = fs::write(dir.join(&key), &buf);
    }

    Ok(to_data_url(&buf))
}

/// 缩略图缓存目录：`{data_dir}/viz-annotate/thumbs/`
fn thumb_cache_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("viz-annotate")
        .join("thumbs")
}

/// 缓存键：`{字节数}-{mtime 秒}-{路径 FNV-1a}.jpg`
///
/// 三个一起进文件名，源文件任何变动都会落到不同的名字上，因此**不会读到过期缩略图**。
/// 哈希用的是稳定实现（FNV-1a，不随 Rust 版本变），否则升级工具链会让整个缓存作废。
fn thumb_cache_key(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    let modified = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    let name = path.to_string_lossy();
    Some(format!(
        "{}-{}-{:016x}.jpg",
        meta.len(),
        modified,
        fnv1a64(name.as_bytes())
    ))
}

/// FNV-1a 64 位哈希。标准库的 DefaultHasher 明确不保证跨版本稳定，
/// 用它做缓存键会让每次升级都重新生成全部缩略图。
fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn to_data_url(jpeg: &[u8]) -> String {
    format!("data:image/jpeg;base64,{}", BASE64_STANDARD.encode(jpeg))
}

/// 重名文件处理策略
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DuplicatePolicy {
    /// 覆盖已有文件
    Overwrite,
    /// 跳过已有文件
    Skip,
}

/// 图片导入结果
#[derive(Serialize)]
pub struct ImportResult {
    /// 成功导入的图片数
    pub imported: usize,
    /// 因重名跳过的图片数
    pub skipped: usize,
}

/// 批量导入图片到项目的图片目录
///
/// 将用户选择的图片文件复制到项目的 `image_dir` 中。
/// 根据 `policy` 处理重名文件：覆盖或跳过。
///
/// # Arguments
/// * `sources` - 源文件的绝对路径列表
/// * `dest_dir` - 项目的图片目录路径
/// * `policy` - 重名处理策略
#[tauri::command]
pub async fn import_images(
    sources: Vec<String>,
    dest_dir: String,
    policy: DuplicatePolicy,
) -> Result<ImportResult, AppError> {
    let dest = Path::new(&dest_dir);
    fs::create_dir_all(dest).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;

    let mut imported = 0;
    let mut skipped = 0;

    for src_path in &sources {
        let src = Path::new(src_path);
        let filename = src
            .file_name()
            .ok_or_else(|| AppError::new("image.invalidPath"))?;
        let dest_path = dest.join(filename);

        if dest_path.exists() {
            match policy {
                DuplicatePolicy::Skip => {
                    skipped += 1;
                    continue;
                }
                DuplicatePolicy::Overwrite => {}
            }
        }

        fs::copy(src, &dest_path).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        imported += 1;
    }

    Ok(ImportResult { imported, skipped })
}
