//! 图片传输任务：上传与下载。
//!
//! 任务在后台跑，命令立刻返回任务号；进度与逐条结果走事件推回前端。
//! 关掉云管理弹窗不影响在跑的任务，同一项目同一时刻只跑一个任务。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::models::{AppError, ReportError};
use crate::persist::{get_projects_dir, load_settings, project_cfg_path, read_project_config};

use super::images::{PART_SUFFIX, scan_local};
use super::project::targets::remote_images_dir;
use super::store::{PutOutcome, PutProgress, RemoteStore, TransferOutcome};

/// 进度事件的最小间隔。段很小的时候每段都发会把 IPC 刷爆
const EMIT_INTERVAL: Duration = Duration::from_millis(200);

pub const EVENT_PROGRESS: &str = "transfer-progress";
pub const EVENT_ITEM: &str = "transfer-item";
pub const EVENT_DONE: &str = "transfer-done";

/// 传输方向。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Upload,
    Download,
}

/// 同名文件怎么处理。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DuplicatePolicy {
    /// 同名的不写
    Skip,
    /// 同名的照写
    Overwrite,
}

/// 一条的下场。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "message")]
pub enum ItemState {
    Pending,
    Running,
    Done,
    /// 同名被跳过
    Skipped,
    /// 用户中止
    Cancelled,
    Failed(AppError),
}

/// 一条要传的文件。
struct Item {
    /// 云端文件名
    name: String,
    /// 上传时的本地绝对路径
    source: Option<PathBuf>,
    size: u64,
    /// 开跑前目标位置就有它。中止时据此判断半截文件能不能删
    existed_before: bool,
    done: AtomicU64,
    state: Mutex<ItemState>,
}

impl Item {
    fn state(&self) -> ItemState {
        self.state.lock().unwrap().clone()
    }

    fn set_state(&self, state: ItemState) {
        *self.state.lock().unwrap() = state;
    }
}

/// 一个传输任务。
struct Job {
    id: String,
    project_id: String,
    direction: Direction,
    remote_dir: String,
    /// 任务启动时的图片目录快照，中途改设置不影响在跑的任务
    image_dir: PathBuf,
    items: Vec<Arc<Item>>,
    total: u64,
    cancel: AtomicBool,
    finished: AtomicBool,
    started: Instant,
    /// 进度事件的上次发出时刻，用它节流
    last_emit: Mutex<Instant>,
}

impl Job {
    fn done_bytes(&self) -> u64 {
        self.items
            .iter()
            .map(|i| i.done.load(Ordering::Relaxed))
            .sum()
    }

    fn count_done(&self) -> usize {
        self.items.iter().filter(|i| i.state() == ItemState::Done).count()
    }

    fn count_skipped(&self) -> usize {
        self.items
            .iter()
            .filter(|i| i.state() == ItemState::Skipped)
            .count()
    }

    fn failures(&self) -> Vec<ReportError> {
        let mut out: Vec<ReportError> = self
            .items
            .iter()
            .filter_map(|i| match i.state() {
                ItemState::Failed(e) => Some(ReportError { path: i.name.clone(), error: e }),
                _ => None,
            })
            .collect();
        out.sort_by(|a, b| a.path.cmp(&b.path));
        out
    }

    fn current_name(&self) -> String {
        self.items
            .iter()
            .find(|i| matches!(i.state(), ItemState::Running))
            .map(|i| i.name.clone())
            .unwrap_or_default()
    }

    fn summary(&self) -> JobSummary {
        JobSummary {
            id: self.id.clone(),
            project_id: self.project_id.clone(),
            direction: self.direction,
            files: self.count_done(),
            files_total: self.items.len(),
            bytes: self.done_bytes(),
            bytes_total: self.total,
            current: self.current_name(),
            cancelled: self.cancel.load(Ordering::Relaxed),
            finished: self.finished.load(Ordering::Relaxed),
        }
    }
}

/// 在跑与刚跑完的任务，按任务号索引。
static JOBS: LazyLock<Mutex<HashMap<String, Arc<Job>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 进度事件。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    job_id: String,
    project_id: String,
    direction: Direction,
    files: usize,
    files_total: usize,
    bytes: u64,
    bytes_total: u64,
    /// 正在传的文件名，没有就为空
    current: String,
    /// 平均每秒字节
    speed: u64,
    /// 剩余秒数，估不出来就为空
    eta: Option<u64>,
}

/// 一条的下场变了。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ItemEvent {
    job_id: String,
    name: String,
    state: ItemState,
}

/// 整个任务跑完了。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DoneEvent {
    job_id: String,
    project_id: String,
    direction: Direction,
    done: usize,
    skipped: usize,
    /// 每项是出错的文件名与原因
    failed: Vec<ReportError>,
    cancelled: bool,
}

/// 任务概况。弹窗重开时用它把进度条补回原样。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSummary {
    pub id: String,
    pub project_id: String,
    pub direction: Direction,
    pub files: usize,
    pub files_total: usize,
    pub bytes: u64,
    pub bytes_total: u64,
    pub current: String,
    pub cancelled: bool,
    pub finished: bool,
}

/// 一个项目的在跑任务，最多一个。收尾的不再报出去。
pub fn jobs_of(project_id: &str) -> Vec<JobSummary> {
    JOBS
        .lock()
        .unwrap()
        .values()
        .filter(|j| j.project_id == project_id && !j.finished.load(Ordering::Relaxed))
        .map(|j| j.summary())
        .collect()
}

/// 让一个任务停下。跑着的那条传完当前这段就收手，排队的直接丢掉。
pub fn cancel(job_id: &str) -> bool {
    let Some(job) = JOBS.lock().unwrap().get(job_id).cloned() else {
        return false;
    };
    job.cancel.store(true, Ordering::Relaxed);
    true
}

/// 让所有任务停下。退出应用前调它。
pub fn cancel_all() {
    for job in JOBS.lock().unwrap().values() {
        job.cancel.store(true, Ordering::Relaxed);
    }
}

/// 退出前收尾：先让在跑的传输散掉句柄，再把半成品扫掉。
///
/// Windows 上句柄没散掉就删不掉 `.part`，所以先等任务自己收尾。
/// 等不到的不动：应用只在退出时清自己的半成品，不主动动用户的目录。
pub fn shutdown() {
    cancel_all();
    for _ in 0..100 {
        if JOBS.lock().unwrap().is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    cleanup_partials(&get_projects_dir());
}

/// 清掉图片目录里没走完的半成品，返回删除条数。退出时调一次。
///
/// 进程被强杀时这一步跑不到，那种留下的 `.part` 归人自己收拾。
pub fn cleanup_partials(projects_dir: &Path) -> usize {
    let mut removed = 0;
    let Ok(entries) = fs::read_dir(projects_dir) else {
        return 0;
    };
    for entry in entries.flatten() {
        let cfg = project_cfg_path(projects_dir, &entry.file_name().to_string_lossy());
        let Ok(config) = read_project_config(&cfg) else {
            continue;
        };
        if config.image_dir.trim().is_empty() {
            continue;
        }
        let Ok(files) = fs::read_dir(&config.image_dir) else {
            continue;
        };
        for file in files.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            if name.ends_with(PART_SUFFIX) && fs::remove_file(file.path()).is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

/// 开一个上传任务。`sources` 是本地绝对路径，云端名取文件名。
pub async fn start_upload(
    app: AppHandle,
    project_id: &str,
    sources: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, AppError> {
    let settings = load_settings();
    let client: Arc<dyn RemoteStore> = super::providers::client_for(&settings)?.into();
    let existing = remote_names(client.as_ref(), project_id).await?;

    let mut items: Vec<Arc<Item>> = Vec::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    for src in sources {
        let path = PathBuf::from(&src);
        let Some(name) = path.file_name().map(|n| n.to_string_lossy().into_owned()) else {
            continue;
        };
        // 云端名就是文件名，两个来源同名时后者没有位置可写
        if let Some(first) = seen.get(&name) {
            items[*first].set_state(ItemState::Failed(AppError::new("transfer.duplicateName")));
            continue;
        }
        seen.insert(name.clone(), items.len());
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        items.push(Arc::new(Item {
            existed_before: existing.contains(&name),
            name,
            source: Some(path),
            size,
            done: AtomicU64::new(0),
            state: Mutex::new(ItemState::Pending),
        }));
    }

    if policy == DuplicatePolicy::Skip {
        for item in &items {
            if item.existed_before {
                item.set_state(ItemState::Skipped);
            }
        }
    }

    let job = register(project_id, Direction::Upload, PathBuf::new(), items)?;
    let id = job.id.clone();
    spawn_job(app, job, client);
    Ok(id)
}

/// 开一个下载任务。`names` 是云端文件名，落到项目的图片目录。
pub async fn start_download(
    app: AppHandle,
    project_id: &str,
    names: Vec<String>,
    policy: DuplicatePolicy,
) -> Result<String, AppError> {
    let image_dir = image_dir_of(project_id)?;
    let local = scan_local(&image_dir.to_string_lossy());

    let settings = load_settings();
    let client: Arc<dyn RemoteStore> = super::providers::client_for(&settings)?.into();
    let remote_size = remote_sizes(client.as_ref(), project_id).await?;

    let mut items: Vec<Arc<Item>> = Vec::new();
    for name in names {
        items.push(Arc::new(Item {
            existed_before: local.files.contains_key(&name),
            size: remote_size.get(&name).copied().unwrap_or(0),
            name,
            source: None,
            done: AtomicU64::new(0),
            state: Mutex::new(ItemState::Pending),
        }));
    }

    if policy == DuplicatePolicy::Skip {
        for item in &items {
            if item.existed_before {
                item.set_state(ItemState::Skipped);
            }
        }
    }

    let job = register(project_id, Direction::Download, image_dir, items)?;
    let id = job.id.clone();
    spawn_job(app, job, client);
    Ok(id)
}

/// 项目的图片目录。没选就是不能下，选了但目录没了就建一个。
fn image_dir_of(project_id: &str) -> Result<PathBuf, AppError> {
    let config = read_project_config(&project_cfg_path(&get_projects_dir(), project_id))?;
    if config.image_dir.trim().is_empty() {
        return Err(AppError::new("sync.imageDirNotSet"));
    }
    let dir = PathBuf::from(&config.image_dir);
    if !dir.is_dir() {
        fs::create_dir_all(&dir).map_err(|e| {
            AppError::with("sync.imageDirCreateFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
    }
    Ok(dir)
}

/// 登记一个任务。同一项目同一时刻只留一个，避免两批互相踩。
fn register(
    project_id: &str,
    direction: Direction,
    image_dir: PathBuf,
    items: Vec<Arc<Item>>,
) -> Result<Arc<Job>, AppError> {
    let mut jobs = JOBS.lock().unwrap();
    jobs.retain(|_, j| !j.finished.load(Ordering::Relaxed));
    if jobs.values().any(|j| j.project_id == project_id) {
        return Err(AppError::new("sync.transferAlreadyRunning"));
    }
    let total = items.iter().map(|i| i.size).sum();
    let job = Arc::new(Job {
        id: new_job_id(),
        project_id: project_id.to_string(),
        direction,
        remote_dir: remote_images_dir(project_id),
        image_dir,
        items,
        total,
        cancel: AtomicBool::new(false),
        finished: AtomicBool::new(false),
        started: Instant::now(),
        last_emit: Mutex::new(Instant::now()),
    });
    jobs.insert(job.id.clone(), job.clone());
    Ok(job)
}

/// 任务号。毫秒时间戳加自增序号，同一次调用内不重复。
fn new_job_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}",
        chrono::Utc::now().timestamp_millis(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

fn spawn_job(app: AppHandle, job: Arc<Job>, client: Arc<dyn RemoteStore>) {
    tauri::async_runtime::spawn(async move {
        run(app, job, client).await;
    });
}

async fn run(app: AppHandle, job: Arc<Job>, client: Arc<dyn RemoteStore>) {
    // 中途 panic 或任务被丢掉时也要收尾，否则这个项目再也开不了新任务
    let mut guard = FinishGuard {
        app,
        job,
        finished: false,
    };

    // 目录由写入产生，缺的从 base 一层层补下来；建不出来整个任务就别跑了
    if guard.job.direction == Direction::Upload {
        if let Err(e) = client.ensure_dir(&guard.job.remote_dir).await {
            guard.settle(Some(ReportError { path: String::new(), error: e }));
            return;
        }
    }

    let app = guard.app.clone();
    let job = guard.job.clone();
    let pending: Vec<Arc<Item>> = job
        .items
        .iter()
        .filter(|i| matches!(i.state(), ItemState::Pending))
        .cloned()
        .collect();

    let mut stream = futures_util::stream::iter(pending.into_iter().map(|item| {
        let app = app.clone();
        let job = job.clone();
        let client = client.clone();
        async move {
            if job.cancel.load(Ordering::Relaxed) {
                item.set_state(ItemState::Cancelled);
            } else {
                item.set_state(ItemState::Running);
                let state = transfer_one(&app, &*client, &job, &item).await;
                item.set_state(state);
            }
            emit_item(&app, &job, &item);
        }
    }))
    .buffer_unordered(client.concurrency());

    while stream.next().await.is_some() {}

    drop(stream);
    guard.settle(None);
}

/// 任务跑完后替它收尾。见 [`run`]。
struct FinishGuard {
    app: AppHandle,
    job: Arc<Job>,
    finished: bool,
}

impl FinishGuard {
    fn settle(&mut self, fatal: Option<ReportError>) {
        self.finished = true;
        finish(&self.app, &self.job, fatal);
    }
}

impl Drop for FinishGuard {
    fn drop(&mut self) {
        if !self.finished {
            // 不挂在某个文件上：整条任务没跑完就散了
            let fatal = ReportError { path: String::new(), error: AppError::new("transfer.aborted") };
            finish(&self.app, &self.job, Some(fatal));
        }
    }
}

async fn transfer_one(
    app: &AppHandle,
    client: &dyn RemoteStore,
    job: &Arc<Job>,
    item: &Arc<Item>,
) -> ItemState {
    match job.direction {
        Direction::Upload => upload_one(app, client, job, item).await,
        Direction::Download => download_one(app, client, job, item).await,
    }
}

async fn upload_one(
    app: &AppHandle,
    client: &dyn RemoteStore,
    job: &Arc<Job>,
    item: &Arc<Item>,
) -> ItemState {
    let Some(source) = item.source.clone() else {
        return ItemState::Failed(AppError::new("transfer.noSource"));
    };
    let body = match fs::read(&source) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return ItemState::Failed(AppError::new("transfer.sourceGone"));
        }
        Err(e) => {
            return ItemState::Failed(AppError::with(
                "file.readFailed",
                serde_json::json!({ "detail": e.to_string() }),
            ))
        }
    };

    let progress = upload_progress(app.clone(), job.clone(), item.clone());
    let path = format!("{}/{}", job.remote_dir, item.name);
    match client.put_bytes(&path, &body, progress).await {
        Ok(TransferOutcome::Done(PutOutcome::Written { .. })) => ItemState::Done,
        Ok(TransferOutcome::Done(PutOutcome::Conflict)) => {
            ItemState::Failed(AppError::new("transfer.writeRefused"))
        }
        Ok(TransferOutcome::Aborted) => {
            // 半截文件是这次造出来的就删掉；覆盖别人的那份不能删，让它留着由人判断
            if !item.existed_before {
                let _ = client.remove(&path).await;
            }
            ItemState::Cancelled
        }
        Err(e) => ItemState::Failed(e),
    }
}

/// 建一个下载中的半成品。
///
/// Windows 上 Rust 的句柄默认连删除一起放开，外面随手就能把 `.part` 删了。
/// 这里只放读写，下载期间谁都动不了它。
#[cfg(windows)]
fn create_part(path: &Path) -> std::io::Result<fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        // FILE_SHARE_READ | FILE_SHARE_WRITE，不放开 FILE_SHARE_DELETE
        .share_mode(0x3)
        .open(path)
}

/// Unix 没有共享模式，删除权在文件属主手里，只能照常建。
#[cfg(not(windows))]
fn create_part(path: &Path) -> std::io::Result<fs::File> {
    fs::File::create(path)
}

async fn download_one(
    app: &AppHandle,
    client: &dyn RemoteStore,
    job: &Arc<Job>,
    item: &Arc<Item>,
) -> ItemState {
    let target = job.image_dir.join(&item.name);
    let part = PathBuf::from(format!("{}{PART_SUFFIX}", target.display()));
    let Ok(file) = create_part(&part) else {
        return ItemState::Failed(AppError::with(
            "transfer.writeFailed",
            serde_json::json!({ "detail": target.display().to_string() }),
        ));
    };
    let file = Mutex::new(file);
    let write_err = Arc::new(Mutex::new(None::<AppError>));

    let app2 = app.clone();
    let job2 = job.clone();
    let item2 = item.clone();
    let err2 = write_err.clone();
    let sink = move |chunk: &[u8]| -> bool {
        if job2.cancel.load(Ordering::Relaxed) {
            return false;
        }
        let mut f = file.lock().unwrap();
        if let Err(e) = f.write_all(chunk) {
            *err2.lock().unwrap() = Some(AppError::with(
                "transfer.writeFailed",
                serde_json::json!({ "detail": e.to_string() }),
            ));
            return false;
        }
        item2.done.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        emit_progress(&app2, &job2, &item2);
        true
    };

    let path = format!("{}/{}", job.remote_dir, item.name);
    let outcome = client.get_into(&path, &sink).await;

    // 句柄随 sink 一起散掉才改得了名，Windows 上开着重命名会失败
    drop(sink);

    let state = match outcome {
        Ok(TransferOutcome::Done(_)) => {
            if fs::rename(&part, &target).is_ok() {
                ItemState::Done
            } else {
                let _ = fs::remove_file(&part);
                ItemState::Failed(AppError::new("transfer.notPersisted"))
            }
        }
        Ok(TransferOutcome::Aborted) => {
            let _ = fs::remove_file(&part);
            ItemState::Cancelled
        }
        Err(e) => {
            let _ = fs::remove_file(&part);
            ItemState::Failed(e)
        }
    };

    // sink 里写盘失败也表现为「中止」，这里把真正的原因换回来
    match write_err.lock().unwrap().take() {
        Some(e) => ItemState::Failed(e),
        None => state,
    }
}

/// 上传的进度钩子。返回 false 即中止。
fn upload_progress(app: AppHandle, job: Arc<Job>, item: Arc<Item>) -> PutProgress {
    Arc::new(move |done, _total| {
        item.done.store(done, Ordering::Relaxed);
        if job.cancel.load(Ordering::Relaxed) {
            return false;
        }
        emit_progress(&app, &job, &item);
        true
    })
}

fn emit_item(app: &AppHandle, job: &Job, item: &Item) {
    let _ = app.emit(
        EVENT_ITEM,
        ItemEvent {
            job_id: job.id.clone(),
            name: item.name.clone(),
            state: item.state(),
        },
    );
}

fn emit_progress(app: &AppHandle, job: &Job, item: &Item) {
    {
        let mut last = job.last_emit.lock().unwrap();
        if last.elapsed() < EMIT_INTERVAL {
            return;
        }
        *last = Instant::now();
    }

    let bytes = job.done_bytes();
    let secs = job.started.elapsed().as_secs().max(1);
    let speed = bytes / secs;
    let eta = (speed > 0).then(|| job.total.saturating_sub(bytes) / speed);
    let _ = app.emit(
        EVENT_PROGRESS,
        ProgressEvent {
            job_id: job.id.clone(),
            project_id: job.project_id.clone(),
            direction: job.direction,
            files: job.count_done(),
            files_total: job.items.len(),
            bytes,
            bytes_total: job.total,
            current: item.name.clone(),
            speed,
            eta,
        },
    );
}

fn finish(app: &AppHandle, job: &Job, fatal: Option<ReportError>) {
    // 收尾可能被跑两次：正常路径一次，守卫 Drop 时再一次
    if job.finished.swap(true, Ordering::Relaxed) {
        return;
    }
    // 留在表里就会被下一次 jobs_of 报成在跑，前端的进度条因此收不回去
    JOBS.lock().unwrap().remove(&job.id);

    let mut failed = job.failures();
    if let Some(e) = fatal {
        failed.push(e);
    }

    let _ = app.emit(
        EVENT_DONE,
        DoneEvent {
            job_id: job.id.clone(),
            project_id: job.project_id.clone(),
            direction: job.direction,
            done: job.count_done(),
            skipped: job.count_skipped(),
            failed,
            cancelled: job.cancel.load(Ordering::Relaxed),
        },
    );
}

/// 云端某个项目的文件名集合。目录还没建出来时是空的。
async fn remote_names(client: &dyn RemoteStore, project_id: &str) -> Result<HashSet<String>, AppError> {
    Ok(remote_sizes(client, project_id).await?.into_keys().collect())
}

/// 云端某个项目的 `文件名 → 字节数`。目录还没建出来时是空的。
async fn remote_sizes(client: &dyn RemoteStore, project_id: &str) -> Result<HashMap<String, u64>, AppError> {
    let dir = remote_images_dir(project_id);
    let mut out = HashMap::new();
    if !client.exists(&dir).await? {
        return Ok(out);
    }
    for e in client.list(&dir).await? {
        if e.is_dir {
            continue;
        }
        if let Some(name) = e.path.rsplit('/').next() {
            out.insert(name.to_string(), e.content_length.unwrap_or(0));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig, Task};
    use crate::persist::write_project_config;

    fn item(name: &str, existed_before: bool) -> Arc<Item> {
        Arc::new(Item {
            name: name.to_string(),
            source: None,
            size: 1,
            existed_before,
            done: AtomicU64::new(0),
            state: Mutex::new(ItemState::Pending),
        })
    }

    /// 两批同时往一个项目里传会互相踩，只能有一个在跑。
    /// 项目名每条测试各一份：测试并行跑，共用一个名字会互相判失败
    #[test]
    fn register_keeps_one_job_per_project() {
        let first = register(
            "viz-reg",
            Direction::Upload,
            PathBuf::new(),
            vec![item("a", false)],
        )
        .expect("第一个该登记得上");
        assert!(
            register("viz-reg", Direction::Download, PathBuf::new(), vec![item("b", false)]).is_err(),
            "同一个项目不该有两个任务"
        );
        assert!(
            register("viz-reg-other", Direction::Upload, PathBuf::new(), vec![item("c", false)]).is_ok(),
            "别的项目不受影响"
        );

        first.finished.store(true, Ordering::Relaxed);
        assert!(
            register("viz-reg", Direction::Upload, PathBuf::new(), vec![item("d", false)]).is_ok(),
            "收尾的任务要让位"
        );
    }

    #[test]
    fn cancel_stops_the_job_it_names() {
        let job =
            register("viz-cancel", Direction::Upload, PathBuf::new(), vec![item("a", false)]).unwrap();
        assert!(!job.cancel.load(Ordering::Relaxed));
        assert!(cancel(&job.id));
        assert!(job.cancel.load(Ordering::Relaxed));
        assert!(!cancel("no-such-job"));
    }

    /// 收尾的任务不能再被报成在跑，否则前端进度条收不回去
    #[test]
    fn finished_jobs_are_not_reported() {
        let job = register(
            "viz-finished",
            Direction::Upload,
            PathBuf::new(),
            vec![item("a", false)],
        )
        .unwrap();
        assert_eq!(jobs_of("viz-finished").len(), 1, "在跑的要报出去");

        job.finished.store(true, Ordering::Relaxed);
        assert!(jobs_of("viz-finished").is_empty(), "收尾的不该再报");
    }

    /// 强行杀掉进程留下的半成品，下次起来清掉
    #[test]
    fn cleanup_partials_removes_only_the_leftovers() {
        let dir = std::env::temp_dir().join(format!("viz-transfer-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let pics = dir.join("pics");
        fs::create_dir_all(&pics).unwrap();
        fs::create_dir_all(dir.join("demo")).unwrap();
        fs::write(pics.join("a.jpg.part"), b"x").unwrap();
        fs::write(pics.join("b.jpg"), b"y").unwrap();

        let cfg = ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            id: "demo".into(),
            name: "demo".into(),
            task: Task::Detect,
            labels: vec![],
            image_dir: pics.to_string_lossy().into_owned(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync: true,
            sync_predict: false,
        };
        write_project_config(&dir.join("demo").join("cfg.json"), &cfg).unwrap();

        assert_eq!(cleanup_partials(&dir), 1);
        assert!(!pics.join("a.jpg.part").exists(), "半成品要清掉");
        assert!(pics.join("b.jpg").exists(), "正式文件不能动");

        let _ = fs::remove_dir_all(&dir);
    }
}
