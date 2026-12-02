//! 冲突副本的管理：列出、恢复、删除。
//!
//! 副本由推送覆盖前留底产生，命名 `<原名>.conflict-<来源>-<秒级时间戳>`，
//! 与原文件同目录。它被 `sync_targets` 排除，不会被同步。

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::models::AppError;
use crate::persist::{
    CFG_FILE, DELETED_FILE, PREDICT_CONFIG_FILE, RECORDS_DIR, parse_record, read_predict_config,
    read_project_config, write_predict_config, write_project_config, write_record,
};
use crate::sync::remote::{PredictConfigRemote, ProjectConfigRemote};
use crate::sync::{CONFLICT_MARK, ConflictName, split_conflict_name};

/// 副本对应的对象。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ConflictKind {
    /// 项目配置
    Config,
    /// 预测配置
    Predict,
    /// 某张图的标注记录
    Record,
}

/// 一个冲突副本。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
    /// 相对项目目录的副本路径，如 `records/a.jpg.json.conflict-1719000000`
    pub relative_path: String,
    /// 它对应的原文件相对路径
    pub original_path: String,
    /// 副本产生时间，秒级时间戳
    pub created_at_sec: i64,
    /// 留下副本的是哪台同步方式。旧格式的副本没这一段
    pub provider: Option<String>,
    /// 副本对应的对象
    pub kind: ConflictKind,
    /// 标注记录副本所属的图片文件名，其余两类为 `None`
    pub image_filename: Option<String>,
}

/// 把调用方给的相对路径解析成绝对路径，只接受项目目录下的单个副本文件。
fn resolve(project_dir: &Path, relative_path: &str) -> Result<PathBuf, AppError> {
    let (dir, file_name) = match relative_path.split_once('/') {
        None => (project_dir.to_path_buf(), relative_path),
        Some((d, name)) if d == RECORDS_DIR => (project_dir.join(RECORDS_DIR), name),
        Some(_) => return Err(AppError::new("sync.invalidConflictPath")),
    };
    if file_name.is_empty()
        || file_name.contains(['/', '\\'])
        || file_name.contains("..")
        || split_conflict_name(file_name).is_none()
    {
        return Err(AppError::new("sync.invalidConflictPath"));
    }
    Ok(dir.join(file_name))
}

/// 列出项目里的冲突副本，按产生时间倒序。
pub fn list_conflicts(project_dir: &Path) -> Result<Vec<ConflictItem>, AppError> {
    let mut out = vec![];
    collect(project_dir, "", &mut out)?;
    let records = project_dir.join(RECORDS_DIR);
    if records.is_dir() {
        collect(&records, RECORDS_DIR, &mut out)?;
    }
    out.sort_by(|a, b| b.created_at_sec.cmp(&a.created_at_sec));
    Ok(out)
}

fn collect(dir: &Path, prefix: &str, out: &mut Vec<ConflictItem>) -> Result<(), AppError> {
    for entry in fs::read_dir(dir).map_err(|e| AppError::detail("file.readFailed", e))? {
        let entry = entry.map_err(|e| AppError::detail("file.readFailed", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(ConflictName {
            original,
            provider,
            created_at_sec,
        }) = split_conflict_name(&name)
        else {
            continue;
        };
        let join = |file: &str| {
            if prefix.is_empty() {
                file.to_string()
            } else {
                format!("{prefix}/{file}")
            }
        };
        let (kind, image_filename) = classify(&original, prefix);
        out.push(ConflictItem {
            relative_path: join(&name),
            original_path: join(&original),
            created_at_sec,
            provider,
            kind,
            image_filename,
        });
    }
    Ok(())
}

/// 副本属于哪一类。与 `restore` 的分派保持一致：不是 cfg 与 predict 的都当标注记录。
fn classify(original: &str, prefix: &str) -> (ConflictKind, Option<String>) {
    match original {
        CFG_FILE => (ConflictKind::Config, None),
        PREDICT_CONFIG_FILE => (ConflictKind::Predict, None),
        _ => (
            ConflictKind::Record,
            (prefix == RECORDS_DIR)
                .then(|| original.strip_suffix(".json"))
                .flatten()
                .map(str::to_string),
        ),
    }
}

/// 把副本写回原文件，成功后删除副本。
///
/// cfg 与 predict 经 `into_local` 合并，本机字段保持不变；记录没有本机字段。
pub fn restore(project_dir: &Path, relative_path: &str) -> Result<(), AppError> {
    let copy = resolve(project_dir, relative_path)?;
    let file_name = copy
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::new("sync.invalidConflictPath"))?;
    let ConflictName { original, .. } =
        split_conflict_name(file_name).ok_or_else(|| AppError::new("sync.invalidConflictPath"))?;
    let target = copy.parent().unwrap_or(project_dir).join(&original);
    let body = fs::read_to_string(&copy).map_err(|e| AppError::detail("file.readFailed", e))?;

    match original.as_str() {
        CFG_FILE => {
            let remote: ProjectConfigRemote = serde_json::from_str(&body).map_err(|e| {
                AppError::with(
                    "file.parseFailed",
                    serde_json::json!({ "file": file_name, "detail": e.to_string() }),
                )
            })?;
            let local = read_project_config(&target).ok();
            write_project_config(&target, &remote.into_local(local.as_ref()))?;
        }
        PREDICT_CONFIG_FILE => {
            let remote: PredictConfigRemote = serde_json::from_str(&body).map_err(|e| {
                AppError::with(
                    "file.parseFailed",
                    serde_json::json!({ "file": file_name, "detail": e.to_string() }),
                )
            })?;
            let local = read_predict_config(&target).ok();
            write_predict_config(&target, remote.into_local(local.as_ref()))?;
        }
        // 清单没有本机字段，原样写回
        DELETED_FILE => fs::write(&target, &body).map_err(|e| AppError::detail("file.writeFailed", e))?,
        _ => write_record(&target, parse_record(&body)?)?,
    }

    fs::remove_file(&copy).map_err(|e| AppError::detail("file.removeFailed", e))
}

/// 删掉一个副本。
pub fn delete(project_dir: &Path, relative_path: &str) -> Result<(), AppError> {
    fs::remove_file(resolve(project_dir, relative_path)?)
        .map_err(|e| AppError::detail("file.removeFailed", e))
}

/// 删掉某个原文件的全部副本，返回删除条数。
///
/// 原文件没了副本无处可回，留着只会一直挂在冲突列表里。
pub fn remove_copies_of(original: &Path) -> Result<usize, AppError> {
    let dir = original
        .parent()
        .ok_or_else(|| AppError::new("sync.copyBesideOriginal"))?;
    let name = original
        .file_name()
        .ok_or_else(|| AppError::new("sync.copyBesideOriginal"))?
        .to_string_lossy()
        .into_owned();
    let prefix = format!("{name}{CONFLICT_MARK}");
    let mut removed = 0;
    for entry in fs::read_dir(dir).map_err(|e| AppError::detail("file.readFailed", e))?.flatten() {
        if entry.file_name().to_string_lossy().starts_with(&prefix) {
            fs::remove_file(entry.path()).map_err(|e| AppError::detail("file.removeFailed", e))?;
            removed += 1;
        }
    }
    Ok(removed)
}

/// 删掉项目里的全部副本，返回删除条数。
pub fn clear(project_dir: &Path) -> Result<usize, AppError> {
    let items = list_conflicts(project_dir)?;
    for item in &items {
        delete(project_dir, &item.relative_path)?;
    }
    Ok(items.len())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::*;
    use crate::models::{CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig, Task};
    use crate::persist::write_project_config;

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-conflict-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    /// 往项目目录里写一份本机形态的 cfg
    fn write_local_cfg(project_dir: &Path, name: &str, image_dir: &str) {
        let cfg = ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            id: name.to_string(),
            name: name.to_string(),
            task: Task::Detect,
            labels: vec![],
            image_dir: image_dir.into(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync: true,
            sync_predict: false,
        };
        write_project_config(&project_dir.join(CFG_FILE), &cfg).unwrap();
    }

    fn write_copy(project_dir: &Path, name: &str, body: &str) {
        fs::write(project_dir.join(name), body).unwrap();
    }

    /// 建项目目录，所有测试都对着它操作
    fn new_project(tag: &str) -> PathBuf {
        let dir = scratch_dir(tag).join("demo");
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn list_finds_copies_in_root_and_records() {
        let project_id = new_project("list");
        let records = project_id.join(RECORDS_DIR);
        fs::create_dir_all(&records).unwrap();
        write_copy(&project_id, "cfg.json.conflict-20", "{}");
        write_copy(&project_id, "predict.json.conflict-10", "{}");
        write_copy(&records, "a.jpg.json.conflict-30", "{}");
        // 正牌文件与无关文件都不算副本
        write_copy(&project_id, "cfg.json", "{}");
        write_copy(&project_id, "notes.txt", "");

        let items = list_conflicts(&project_id).unwrap();
        let paths: Vec<_> = items.iter().map(|i| i.relative_path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "records/a.jpg.json.conflict-30",
                "cfg.json.conflict-20",
                "predict.json.conflict-10"
            ]
        );
        assert_eq!(items[1].original_path, "cfg.json");
        assert_eq!(items[1].kind, ConflictKind::Config);
        assert_eq!(items[0].kind, ConflictKind::Record);
        assert_eq!(items[0].image_filename.as_deref(), Some("a.jpg"));
        assert_eq!(items[2].kind, ConflictKind::Predict);
        assert_eq!(items[2].image_filename, None);
    }

    /// 恢复要把云端那份写回原文件，且本机字段不能被带走
    #[test]
    fn restore_keeps_machine_fields_and_deletes_the_copy() {
        let project_id = new_project("restore");
        write_local_cfg(&project_id, "demo", r"D:\pics");
        write_copy(
            &project_id,
            "cfg.json.conflict-20",
            r#"{"name":"demo","task":"detect","labels":[],"createdAt":"2026-01-01"}"#,
        );

        restore(&project_id, "cfg.json.conflict-20").unwrap();

        let back = read_project_config(&project_id.join(CFG_FILE)).unwrap();
        assert_eq!(back.image_dir, r"D:\pics", "本机路径不能被副本带走");
        assert!(back.cloud_sync);
        assert!(
            !project_id.join("cfg.json.conflict-20").exists(),
            "副本要删掉"
        );
    }

    #[test]
    fn delete_and_clear_remove_copies() {
        let project_id = new_project("clear");
        let records = project_id.join(RECORDS_DIR);
        fs::create_dir_all(&records).unwrap();
        write_copy(&project_id, "cfg.json.conflict-20", "{}");
        write_copy(&records, "a.jpg.json.conflict-30", "{}");

        delete(&project_id, "cfg.json.conflict-20").unwrap();
        assert_eq!(list_conflicts(&project_id).unwrap().len(), 1);

        assert_eq!(clear(&project_id).unwrap(), 1);
        assert!(list_conflicts(&project_id).unwrap().is_empty());
    }

    /// 调用方给的路径只允许项目目录下的单个副本文件
    #[test]
    fn resolve_rejects_path_traversal() {
        let dir = scratch_dir("safe");
        for bad in [
            "../../etc/passwd",
            "records/../../cfg.json",
            "other/x.json.conflict-1",
            "cfg.json",
            "records/",
        ] {
            assert!(resolve(&dir, bad).is_err(), "{bad} 不该被接受");
        }
        assert!(resolve(&dir, "cfg.json.conflict-1").is_ok());
        assert!(resolve(&dir, "records/a.jpg.json.conflict-1").is_ok());
    }

    /// 原文件删掉时它的副本同时删掉，其余副本不动
    #[test]
    fn remove_copies_of_takes_only_its_own_copies() {
        let dir = scratch_dir("purge");
        let records = dir.join(RECORDS_DIR);
        fs::create_dir_all(&records).unwrap();
        let original = records.join("a.jpg.json");
        fs::write(&original, "{}").unwrap();
        fs::write(records.join("a.jpg.json.conflict-1"), "{}").unwrap();
        fs::write(records.join("a.jpg.json.conflict-2"), "{}").unwrap();
        fs::write(records.join("b.jpg.json.conflict-1"), "{}").unwrap();

        let removed = remove_copies_of(&original).unwrap();

        assert_eq!(removed, 2);
        assert!(!records.join("a.jpg.json.conflict-1").exists());
        assert!(!records.join("a.jpg.json.conflict-2").exists());
        assert!(
            records.join("b.jpg.json.conflict-1").exists(),
            "别人的副本不该动"
        );
        assert!(original.exists(), "正主自己不受影响");
    }
}
