//! 云端项目图片的粗活：列目录、改名、删除，以及与本地图盘的比对。
//!
//! 逐个字节的搬运在 `transfer`，这里只看整个目录。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::Serialize;

use super::project::targets::remote_images_dir;
use super::store::{PutProgress, RemoteStore, TransferOutcome};
use crate::models::AppError;

/// 认作图片的扩展名，与本地图片列表同一份判据。
pub const IMAGE_EXTENSIONS: [&str; 8] = [
    "jpg", "jpeg", "png", "bmp", "webp", "tiff", "tif", "gif",
];

/// 文件名按扩展名算不算图片。
pub fn is_image_filename(name: &str) -> bool {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .is_some_and(|e| IMAGE_EXTENSIONS.contains(&e.as_str()))
}

/// 本地图盘的一个文件。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImage {
    pub name: String,
    pub size: u64,
}

/// 本地图盘的状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageDir {
    /// 项目还没选图片目录
    pub unset: bool,
    pub path: String,
    /// 选了但目录不在
    pub exists: bool,
}

/// 本地图盘扫出来的东西。
#[derive(Debug, Clone)]
pub struct LocalScan {
    pub dir: LocalImageDir,
    /// 文件名 → 字节数
    pub files: HashMap<String, u64>,
}

/// 云管理列表的一行：云端那个文件，外加本地那份的状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudImage {
    pub name: String,
    pub size: u64,
    /// 云端最后修改时间，秒级时间戳
    pub modified: Option<u64>,
    /// 扩展名认得出是图片。杂物也列出来，否则永远清不掉
    pub is_image: bool,
    /// 本地图盘那份的字节数，没有就为空
    pub local_size: Option<u64>,
}

/// 云管理弹窗一次要的全部现状。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudImageList {
    /// 云端 images 目录还不存在。第一次用云管理时它必然不在，不算错误
    pub dir_missing: bool,
    pub images: Vec<CloudImage>,
    /// 本地有、云端没有的文件，「上传本地缺失」按它来
    pub local_only: Vec<LocalImage>,
    pub local_dir: LocalImageDir,
}

/// 扫本地图盘。阻塞 IO，调用方丢进 `spawn_blocking`。
pub fn scan_local(image_dir: &str) -> LocalScan {
    let dir = LocalImageDir {
        unset: image_dir.trim().is_empty(),
        path: image_dir.to_string(),
        exists: Path::new(image_dir).is_dir(),
    };
    let mut files = HashMap::new();
    let Ok(entries) = fs::read_dir(image_dir) else {
        return LocalScan { dir, files };
    };
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        // 传输中的半成品不该出现在列表里
        if name.ends_with(PART_SUFFIX) {
            continue;
        }
        files.insert(name, meta.len());
    }
    LocalScan { dir, files }
}

/// 下载落盘前的临时后缀，改名成功后才是正式文件。
pub const PART_SUFFIX: &str = ".part";

/// 列出云端图片，并与本地图盘比对。
///
/// 远端目录还没建出来时给空列表，`dir_missing` 置位。列不出来才报错。
pub async fn list_images(
    client: &dyn RemoteStore,
    project_id: &str,
    local: &LocalScan,
) -> Result<CloudImageList, AppError> {
    let dir = remote_images_dir(project_id);
    let mut images = Vec::new();
    let mut dir_missing = false;

    if client.exists(&dir).await? {
        let mut entries = client.list(&dir).await?;
        entries.retain(|e| !e.is_dir);
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        for e in entries {
            let Some(name) = e.path.rsplit('/').next() else {
                continue;
            };
            images.push(CloudImage {
                name: name.to_string(),
                size: e.content_length.unwrap_or(0),
                modified: e.modified,
                is_image: is_image_filename(name),
                local_size: local.files.get(name).copied(),
            });
        }
    } else {
        dir_missing = true;
    }

    let mut local_only: Vec<LocalImage> = local
        .files
        .iter()
        .filter(|(name, _)| !images.iter().any(|i| &i.name == *name))
        .map(|(name, size)| LocalImage {
            name: name.clone(),
            size: *size,
        })
        .collect();
    local_only.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(CloudImageList {
        dir_missing,
        images,
        local_only,
        local_dir: local.dir.clone(),
    })
}

/// 这批名字里本地已有的，文件名 → 字节数。
///
/// 同名判定直接决定要不要覆盖，判据取盘上现状，不取界面上那份可能已经陈旧的列表。
/// 本地只读盘、云端才走网络，所以两侧各有一个入口，不需要的一侧一次请求都不发。
pub fn local_presence(local: &LocalScan, names: &[String]) -> HashMap<String, u64> {
    names
        .iter()
        .filter_map(|name| local.files.get(name).map(|size| (name.clone(), *size)))
        .collect()
}

/// 这批名字里云端已有的，按名字排序。目录还没建出来时是空的。
pub async fn remote_presence(
    client: &dyn RemoteStore,
    project_id: &str,
    names: &[String],
) -> Result<Vec<String>, AppError> {
    let want: HashSet<&str> = names.iter().map(String::as_str).collect();

    let mut out = Vec::new();
    let dir = remote_images_dir(project_id);
    if client.exists(&dir).await? {
        for e in client.list(&dir).await? {
            if e.is_dir {
                continue;
            }
            if let Some(name) = e.path.rsplit('/').next() {
                if want.contains(name) {
                    out.push(name.to_string());
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// 改一个云端图片的名字。目标已存在时由调用方决定要不要覆盖。
pub async fn rename_image(
    client: &dyn RemoteStore,
    project_id: &str,
    from: &str,
    to: &str,
) -> Result<(), AppError> {
    let dir = remote_images_dir(project_id);
    let (bytes, _) = read_bytes(client, &format!("{dir}/{from}")).await?;
    let quiet: PutProgress = Arc::new(|_, _| true);
    client
        .put_bytes(&format!("{dir}/{to}"), &bytes, quiet)
        .await?;
    if from != to {
        client.remove(&format!("{dir}/{from}")).await?;
    }
    Ok(())
}

/// 读一个文件的全部字节。只给改名这种一次性的小活用。
async fn read_bytes(
    client: &dyn RemoteStore,
    path: &str,
) -> Result<(Vec<u8>, Option<String>), AppError> {
    let out = Mutex::new(Vec::new());
    let etag = match client
        .get_into(path, &|chunk| {
            out.lock().unwrap().extend_from_slice(chunk);
            true
        })
        .await?
    {
        TransferOutcome::Done(e) => e,
        TransferOutcome::Aborted => return Err(AppError::new("sync.readAborted")),
    };
    Ok((out.into_inner().unwrap(), etag))
}

/// 删掉若干云端图片，返回实际删掉的条数。
pub async fn remove_images(
    client: &dyn RemoteStore,
    project_id: &str,
    names: &[String],
) -> Result<usize, AppError> {
    let dir = remote_images_dir(project_id);
    for name in names {
        client.remove(&format!("{dir}/{name}")).await?;
    }
    Ok(names.len())
}

/// 清空云端图片，返回清掉的条数。
///
/// 整个集合一条 DELETE 删完：上千个文件逐个删要上千次请求。
/// 目录本身随它一起没了，下次上传会再建。
pub async fn clear_images(client: &dyn RemoteStore, project_id: &str) -> Result<usize, AppError> {
    let dir = remote_images_dir(project_id);
    let mut known = 0;
    if client.exists(&dir).await? {
        known = client.list(&dir).await?.iter().filter(|e| !e.is_dir).count();
    }
    client.remove(&dir).await?;
    Ok(known)
}

/// 文件名里不许出现的字符，Windows 与各家网盘都不认。
const FORBIDDEN_NAME_CHARS: [char; 9] = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];

/// 校验用户输入的文件名。只有改名会让名字来自键盘。
pub fn validate_image_name(name: &str) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::new("sync.imageNameEmpty"));
    }
    if name == "." || name == ".." {
        return Err(AppError::new("sync.imageNameReserved"));
    }
    if let Some(c) = name.chars().find(|c| FORBIDDEN_NAME_CHARS.contains(c)) {
        return Err(AppError::with(
            "sync.imageNameForbiddenChar",
            serde_json::json!({ "char": c.to_string() }),
        ));
    }
    if name.ends_with(PART_SUFFIX) {
        return Err(AppError::new("sync.imageNamePartSuffix"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use futures_util::future::BoxFuture;

    use super::*;
    use crate::sync::store::{ERR_MISSING, GetSink, PutOutcome, RemoteEntry, TransferOutcome};

    /// 只会列目录的假远端，够 `presence` 用
    struct ListOnly(Vec<RemoteEntry>);

    impl RemoteStore for ListOnly {
        fn identity(&self) -> String {
            "fake".to_string()
        }

        fn provider(&self) -> String {
            "fake".to_string()
        }

        fn concurrency(&self) -> usize {
            1
        }

        fn list<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<Vec<RemoteEntry>, AppError>> {
            Box::pin(async move { Ok(self.0.clone()) })
        }

        fn get<'a>(
            &'a self,
            _path: &'a str,
        ) -> BoxFuture<'a, Result<(String, Option<String>), AppError>> {
            Box::pin(async move { Err(AppError::new(ERR_MISSING)) })
        }

        fn get_into<'a>(
            &'a self,
            _path: &'a str,
            _sink: GetSink<'a>,
        ) -> BoxFuture<'a, Result<TransferOutcome<Option<String>>, AppError>> {
            Box::pin(async move { Err(AppError::new(ERR_MISSING)) })
        }

        fn put<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a str,
            _expected: Option<&'a str>,
        ) -> BoxFuture<'a, Result<PutOutcome, AppError>> {
            Box::pin(async move { Err("ListOnly 只读".into()) })
        }

        fn put_bytes<'a>(
            &'a self,
            _path: &'a str,
            _body: &'a [u8],
            _progress: PutProgress,
        ) -> BoxFuture<'a, Result<TransferOutcome<PutOutcome>, AppError>> {
            Box::pin(async move { Err("ListOnly 只读".into()) })
        }

        fn ensure_dir<'a>(&'a self, _dir: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { Ok(()) })
        }

        fn exists<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Result<bool, AppError>> {
            Box::pin(async move { Ok(true) })
        }

        fn remove<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Result<(), AppError>> {
            Box::pin(async move { Ok(()) })
        }

    }

    fn entry(name: &str) -> RemoteEntry {
        RemoteEntry {
            path: format!("projects/demo/images/{name}"),
            is_dir: false,
            etag: None,
            content_length: Some(1),
            modified: None,
        }
    }

    /// 本地图片列表的判据要与云端一致，两头都按扩展名认
    #[test]
    fn image_extensions_match_the_local_list() {
        assert!(is_image_filename("a.JPG"));
        assert!(is_image_filename("b.png"));
        assert!(is_image_filename("dir/c.webp"));
        assert!(!is_image_filename("a.jpg.json"));
        assert!(!is_image_filename("noext"));
    }

    /// 同名判定按盘上的现状算，本地已有的要报出字节数
    #[test]
    fn local_presence_reads_the_disk_snapshot() {
        let mut files = HashMap::new();
        files.insert("a.txt".to_string(), 7u64);
        files.insert("b.png".to_string(), 9u64);
        let local = LocalScan {
            dir: LocalImageDir {
                unset: false,
                path: r"D:\pics".into(),
                exists: true,
            },
            files,
        };
        let names = vec![
            "a.txt".to_string(),
            "b.png".to_string(),
            "c.png".to_string(),
        ];

        let got = local_presence(&local, &names);

        assert_eq!(got.get("a.txt"), Some(&7), "本地盘上有就该报");
        assert_eq!(got.get("b.png"), Some(&9));
        assert!(got.get("c.png").is_none(), "本地没有就不该报");
    }

    /// 云端侧只报远端真有的那些，不掺本地的名单
    #[test]
    fn remote_presence_reads_the_remote_listing() {
        let store = ListOnly(vec![entry("a.txt"), entry("c.png")]);
        let names = vec![
            "a.txt".to_string(),
            "b.png".to_string(),
            "c.png".to_string(),
            "d.png".to_string(),
        ];

        let got = tauri::async_runtime::block_on(remote_presence(&store, "demo", &names)).unwrap();

        assert_eq!(got, vec!["a.txt", "c.png"], "云端只报它有的那些");
    }

    /// 传输中的半成品不能混进列表
    #[test]
    fn scan_local_skips_partial_files() {
        let dir = std::env::temp_dir().join(format!("viz-scan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.jpg"), b"12345").unwrap();
        fs::write(dir.join("b.jpg.part"), b"x").unwrap();
        fs::create_dir_all(dir.join("sub")).unwrap();

        let scan = scan_local(&dir.to_string_lossy());
        assert!(scan.dir.exists);
        assert!(!scan.dir.unset);
        assert_eq!(scan.files.get("a.jpg"), Some(&5));
        assert!(scan.files.get("b.jpg.part").is_none(), "半成品不该出现");
        assert!(scan.files.get("sub").is_none(), "子目录不是图片");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_local_reports_unset_and_missing_dir() {
        let scan = scan_local("");
        assert!(scan.dir.unset);
        assert!(!scan.dir.exists);

        let scan = scan_local(r"X:\definitely-not-here");
        assert!(!scan.dir.unset);
        assert!(!scan.dir.exists);
    }

    /// 只有改名会让名字来自键盘，这里挡掉路径穿越与各家网盘不认的字符
    #[test]
    fn validate_image_name_rejects_hostile_names() {
        assert!(validate_image_name("a.jpg").is_ok());
        assert!(validate_image_name("图 片.png").is_ok());
        assert!(validate_image_name("").is_err());
        assert!(validate_image_name("  ").is_err());
        assert!(validate_image_name(".").is_err());
        assert!(validate_image_name("..").is_err());
        assert!(validate_image_name("a/b.jpg").is_err());
        assert!(validate_image_name(r"a\b.jpg").is_err());
        assert!(validate_image_name("a:b.jpg").is_err());
        assert!(validate_image_name("a.jpg.part").is_err());
    }
}
