//! 项目目录下的 cfg.json、records/ 与 deleted.json 的读写。
//!
//! 目录名是项目 ID，不是项目名。名字只是显示标签，可以重名、可以随时改；
//! 身份一律看 `id`，本地目录与云端目录都由它派生。

use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{
    Annotation,
    AnnotationRecord,
    AppError,
    CURRENT_PROJECT_CONFIG_VERSION,
    CURRENT_RECORD_VERSION,
    DeletedManifest,
    ProjectConfig,
};
use crate::versioned::adopt;

use super::write_atomic;

pub const CFG_FILE: &str = "cfg.json";
pub const RECORDS_DIR: &str = "records";
/// 单条记录没有固定文件名，报错时用它指代整类
pub const RECORD_FILE_LABEL: &str = "records/*.json";
/// 删除墓碑清单，与 cfg.json 平级。
pub const DELETED_FILE: &str = "deleted.json";

/// 项目目录，即 `projects/<id>/`。
pub fn project_dir(projects_dir: &Path, id: &str) -> PathBuf {
    projects_dir.join(id)
}

pub fn project_cfg_path(projects_dir: &Path, id: &str) -> PathBuf {
    project_dir(projects_dir, id).join(CFG_FILE)
}

/// 项目删除墓碑清单的绝对路径。
pub fn project_deleted_path(projects_dir: &Path, id: &str) -> PathBuf {
    project_dir(projects_dir, id).join(DELETED_FILE)
}

pub fn project_records_dir(projects_dir: &Path, id: &str) -> PathBuf {
    project_dir(projects_dir, id).join(RECORDS_DIR)
}

/// 新项目的 ID。目录名与云端目录名都用它，写下之后不再变。
pub fn new_project_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// 把 cfg.json 的文本解析成 `ProjectConfig`，走 `adopt` 补默认值和迁移。
pub fn parse_project_config(content: &str) -> Result<ProjectConfig, AppError> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": "cfg.json", "detail": e.to_string() }),
            )
        })?;
    adopt::<ProjectConfig>(raw)
}

/// 从路径读 cfg.json。已有文本时用 [`parse_project_config`]。
///
/// `id` 与 `name` 一律以文件为准，不由目录补：老布局那两个字段都不落盘，
/// 补出来的值会被下次写盘固化，把该迁的项目固定在旧名字上。
pub fn read_project_config(cfg_path: &Path) -> Result<ProjectConfig, AppError> {
    let content = fs::read_to_string(cfg_path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    parse_project_config(&content)
}

/// 写 cfg.json，版本号在这里盖章。
pub fn write_project_config(cfg_path: &Path, config: &ProjectConfig) -> Result<(), AppError> {
    let mut raw = serde_json::to_value(config).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    if let Some(obj) = raw.as_object_mut() {
        obj.insert(
            "version".to_string(),
            serde_json::json!(CURRENT_PROJECT_CONFIG_VERSION),
        );
    }
    let content = serde_json::to_string_pretty(&raw).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(cfg_path, &content)
}

/// 把还没按 ID 建目录的项目迁过来，返回迁了几个。
///
/// 老布局是 `projects/<名字>/`，名字即目录名，因此不能重名。新布局目录名是 ID，
/// 名字只住在 cfg.json 里。判断依据是文件里的 `id` 与目录名是否一致，所以已经
/// 迁过的会原样跳过，重跑没有副作用。
pub fn migrate_projects_to_ids(projects_dir: &Path) -> Result<usize, AppError> {
    if !projects_dir.is_dir() {
        return Ok(0);
    }
    let mut migrated = 0;
    for entry in fs::read_dir(projects_dir).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })? {
        let entry = entry.map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let cfg_path = dir.join(CFG_FILE);
        let Ok(content) = fs::read_to_string(&cfg_path) else {
            continue;
        };
        // 读原始 JSON 而不是 `read_project_config`：后者不补 id，这里要知道
        // 文件里到底写没写过
        let in_file = serde_json::from_str::<serde_json::Value>(&content)
            .ok()
            .and_then(|raw| raw.get("id").and_then(|v| v.as_str()).map(str::to_string))
            .unwrap_or_default();
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        if in_file == dir_name && !in_file.is_empty() {
            continue;
        }

        let mut config = parse_project_config(&content)?;
        config.name = if config.name.is_empty() {
            dir_name.clone()
        } else {
            config.name
        };
        config.id = if in_file.is_empty() {
            new_project_id()
        } else {
            in_file
        };

        // ID 撞车就不迁也不动：那多半是拷进来的一份，并进去会让两个项目共用身份。
        // 先改目录再写 cfg，反过来一旦改名失败，这份 cfg 就指向一个不存在的目录。
        let target = projects_dir.join(&config.id);
        if target.exists() {
            eprintln!(
                "[projects] skip {}: id {} 已经被别的目录占了",
                dir_name, config.id
            );
            continue;
        }
        fs::rename(&dir, &target).map_err(|e| {
            AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
        })?;
        write_project_config(&target.join(CFG_FILE), &config)?;
        migrated += 1;
    }
    Ok(migrated)
}

/// 图片文件名 → 记录文件名。
///
/// 直接拼 `.json`，因此是单射的：能从记录文件名精确还原出图片文件名，
/// 同步层据此判断一个 `.json` 是否属于本项目。
pub fn record_filename(image_filename: &str) -> String {
    format!("{image_filename}.json")
}

/// 读删除墓碑清单。
pub fn read_deleted(path: &Path) -> Result<DeletedManifest, AppError> {
    let raw: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(path).map_err(|e| {
            AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
        })?)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": "deleted.json", "detail": e.to_string() }),
            )
        })?;
    adopt::<DeletedManifest>(raw)
}

/// 写删除墓碑清单。
pub fn write_deleted(path: &Path, manifest: &DeletedManifest) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(manifest).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(path, &json)
}

/// 记下一张图的标注被删了。
pub fn add_deleted(path: &Path, image_filename: &str) -> Result<(), AppError> {
    let mut m = read_deleted(path).unwrap_or_default();
    let at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    m.deleted.insert(image_filename.to_string(), at);
    write_deleted(path, &m)
}

/// 把远端那份并进本地的清单并落盘，返回合并结果。
///
/// 推送与拉取都走它：两台机器各删各的，取并集才不会互相盖掉。
/// 远端读不出来就当空的，本地的删除照样成立。
pub fn merge_deleted(path: &Path, remote_body: Option<&str>) -> Result<DeletedManifest, AppError> {
    let mut local = read_deleted(path).unwrap_or_default();
    if let Some(body) = remote_body {
        if let Ok(raw) = serde_json::from_str::<serde_json::Value>(body) {
            if let Ok(other) = adopt::<DeletedManifest>(raw) {
                local.merge(&other);
            }
        }
    }
    if local.deleted.is_empty() && !path.exists() {
        return Ok(local);
    }
    write_deleted(path, &local)?;
    Ok(local)
}

/// 把一条 records/*.json 的文本解析成 `AnnotationRecord`，走 `adopt`。
pub fn parse_record(content: &str) -> Result<AnnotationRecord, AppError> {
    let raw = serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": RECORD_FILE_LABEL, "detail": e.to_string() }),
            )
        })?;
    adopt::<AnnotationRecord>(raw)
}

/// 从路径读一条记录。已有文本时用 [`parse_record`]。
pub fn read_record(path: &Path) -> Result<AnnotationRecord, AppError> {
    let content = fs::read_to_string(path).map_err(|e| {
        AppError::with("file.readFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    parse_record(&content)
}

/// 写一条记录，版本号在这里盖章。
pub fn write_record(path: &Path, mut record: AnnotationRecord) -> Result<(), AppError> {
    record.version = CURRENT_RECORD_VERSION;
    let content = serde_json::to_string_pretty(&record).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(path, &content)
}

/// 把一批图的标注整份换掉，图片尺寸不动。
///
/// 先把要改的记录全部读出来，有一条读不到就整批不动，否则只回滚了一半。
/// 记录还没有、且要写的是空标注的图跳过：那张图本来就没有标注，
/// 造一份空记录只是在 records/ 里多一个空壳。
pub fn restore_records(
    records_dir: &Path,
    changes: &[(String, Vec<Annotation>)],
) -> Result<(), AppError> {
    let mut staged = Vec::with_capacity(changes.len());
    for (image_filename, before) in changes {
        let path = records_dir.join(record_filename(image_filename));
        if !path.exists() {
            if before.is_empty() {
                continue;
            }
            return Err(AppError::with(
                "project.recordMissing",
                serde_json::json!({ "name": image_filename }),
            ));
        }
        let mut record = read_record(&path)?;
        record.annotations = before.clone();
        staged.push((path, record));
    }
    for (path, record) in staged {
        write_record(&path, record)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Task;

    fn sample_cfg(id: &str, name: &str) -> ProjectConfig {
        ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            id: id.into(),
            name: name.into(),
            task: Task::Detect,
            labels: vec![],
            image_dir: r"D:\pics".into(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync: true,
            sync_predict: false,
        }
    }

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-cfg-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_annotation(i: usize) -> Annotation {
        serde_json::from_value(serde_json::json!({
            "id": format!("a{i}"),
            "annotationType": "point",
            "labelId": "l1",
            "points": [],
            "locked": false,
        }))
        .unwrap()
    }

    fn sample_record(image: &str, n: usize) -> AnnotationRecord {
        AnnotationRecord {
            version: CURRENT_RECORD_VERSION,
            image_filename: image.into(),
            image_width: 100,
            image_height: 80,
            annotations: (0..n).map(sample_annotation).collect(),
        }
    }

    /// 整批回滚先读全再写全：中途读不到就一条都不动
    #[test]
    fn restore_records_is_all_or_nothing() {
        let dir = scratch("restore");
        let records = dir.join(RECORDS_DIR);
        fs::create_dir_all(&records).unwrap();
        write_record(
            &records.join(record_filename("a.png")),
            sample_record("a.png", 3),
        )
        .unwrap();

        let before = read_record(&records.join(record_filename("a.png"))).unwrap();
        let changes = vec![
            ("a.png".to_string(), vec![]),
            // 这条记录不存在，而它又要恢复出标注，整批要退掉
            ("ghost.png".to_string(), vec![sample_annotation(9)]),
        ];
        assert!(restore_records(&records, &changes).is_err());
        let after = read_record(&records.join(record_filename("a.png"))).unwrap();
        assert_eq!(after.annotations.len(), 3, "失败的批次不许留下半截改动");
        assert_eq!(before.image_width, after.image_width);

        // 整批都读得到时要真的落盘
        restore_records(&records, &[("a.png".to_string(), vec![])]).unwrap();
        let done = read_record(&records.join(record_filename("a.png"))).unwrap();
        assert!(done.annotations.is_empty());
        assert_eq!(done.image_width, 100, "尺寸不许跟着标注一起换掉");

        let _ = fs::remove_dir_all(&dir);
    }

    /// 记录不存在、要写的是空标注时跳过，不留空壳
    #[test]
    fn restore_records_skips_a_missing_record_for_an_empty_before() {
        let dir = scratch("restore-skip");
        let records = dir.join(RECORDS_DIR);
        fs::create_dir_all(&records).unwrap();

        restore_records(&records, &[("gone.png".to_string(), vec![])]).unwrap();
        assert!(fs::read_dir(&records).unwrap().next().is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    /// id 与 name 都归文件管：目录名只是地址，读写都不许拿它覆盖字段
    #[test]
    fn id_and_name_live_in_the_file() {
        let dir = scratch("identity");
        let project = dir.join("8f3c1a24");
        fs::create_dir_all(&project).unwrap();
        let cfg_path = project.join(CFG_FILE);

        write_project_config(&cfg_path, &sample_cfg("8f3c1a24", "demo")).unwrap();
        let text = fs::read_to_string(&cfg_path).unwrap();
        assert!(text.contains("\"id\""), "id 要落盘: {text}");
        assert!(text.contains("\"name\""), "name 要落盘: {text}");

        let cfg = read_project_config(&cfg_path).unwrap();
        assert_eq!(cfg.id, "8f3c1a24");
        assert_eq!(cfg.name, "demo");

        let _ = fs::remove_dir_all(&dir);
    }

    /// 老布局的项目要能迁过来：目录名换成 ID，名字进 cfg.json
    #[test]
    fn migrate_moves_the_legacy_directory_to_its_id() {
        let dir = scratch("migrate");
        fs::create_dir_all(dir.join("demo")).unwrap();
        let legacy = r#"{"name":"demo","task":"detect","labels":[],"imageDir":"D:/imgs","createdAt":"2026-01-01T00:00:00","lastUsedAt":null,"lastActiveLabelId":null,"lastActiveImageIndex":null}"#;
        fs::write(dir.join("demo").join(CFG_FILE), legacy).unwrap();

        assert_eq!(migrate_projects_to_ids(&dir).unwrap(), 1);

        assert!(!dir.join("demo").exists(), "旧目录要改名");
        let migrated = read_project_config(&project_cfg_path(&dir, &find_only_id(&dir))).unwrap();
        assert_eq!(migrated.name, "demo", "名字要跟着搬进 cfg.json");
        assert_ne!(migrated.id, "demo", "id 要是新生成的，不是旧名字");
        assert_eq!(migrated.id, find_only_id(&dir), "目录名要等于 id");

        // 再跑一次不该动任何东西
        assert_eq!(migrate_projects_to_ids(&dir).unwrap(), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    /// 两个项目重名是允许的，迁移后各得各的 ID
    #[test]
    fn migrate_keeps_duplicate_names_apart() {
        let dir = scratch("dup");
        for suffix in ["a", "b"] {
            let old = dir.join(format!("demo-{suffix}"));
            fs::create_dir_all(&old).unwrap();
            let legacy = format!(
                r#"{{"name":"demo","task":"detect","labels":[],"imageDir":"","createdAt":"2026-01-01T00:00:00","lastUsedAt":null,"lastActiveLabelId":null,"lastActiveImageIndex":null,"{suffix}":"x"}}"#
            );
            fs::write(old.join(CFG_FILE), legacy).unwrap();
        }

        assert_eq!(migrate_projects_to_ids(&dir).unwrap(), 2);

        let ids: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1], "同名项目要各得各的目录");
        for id in &ids {
            let cfg = read_project_config(&project_cfg_path(&dir, id)).unwrap();
            assert_eq!(cfg.name, "demo", "两个都叫 demo");
            assert_eq!(&cfg.id, id);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    /// ID 撞车的目录不迁也不动：并进去会让两个项目共用身份，
    /// 列出来还会把同 ID 的原项目顶掉
    #[test]
    fn migrate_leaves_a_colliding_directory_alone() {
        let dir = scratch("collide");
        fs::create_dir_all(dir.join("aaa")).unwrap();
        write_project_config(&project_cfg_path(&dir, "aaa"), &sample_cfg("aaa", "demo")).unwrap();

        // 拷进来的一份，cfg 里的 id 是别人的
        let intruder = dir.join("123");
        fs::create_dir_all(&intruder).unwrap();
        fs::write(
            intruder.join(CFG_FILE),
            r#"{"id":"aaa","name":"demo-test","task":"detect","labels":[],"imageDir":"","createdAt":"2026-01-01T00:00:00","lastUsedAt":null,"lastActiveLabelId":null,"lastActiveImageIndex":null}"#,
        )
        .unwrap();

        assert_eq!(migrate_projects_to_ids(&dir).unwrap(), 0, "撞车的不该迁");
        assert!(intruder.exists(), "目录要原样留着");
        assert!(dir.join("aaa").exists(), "正主不能被动");
    }

    fn find_only_id(dir: &Path) -> String {
        fs::read_dir(dir)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .file_name()
            .to_string_lossy()
            .into_owned()
    }
}
