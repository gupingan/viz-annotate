//! 同步清单：判定文件是否参与同步，以及本地路径与远端路径互推。

use std::fs;
use std::path::{Path, PathBuf};

use crate::persist::{
    CFG_FILE, PREDICT_CONFIG_FILE, RECORDS_DIR, project_cfg_path, project_predict_path,
    project_records_dir, read_project_config, record_filename,
};

/// 一个同步目标对应的文件类型。
#[derive(Debug, Clone, PartialEq)]
pub enum SyncKind {
    /// cfg.json
    Config,
    /// predict.json
    Predict,
    /// records/<image_filename>.json
    Record { image_filename: String },
}

/// 参与同步的一个文件：本地路径、远端路径和它的类型。
#[derive(Debug, Clone)]
pub struct SyncTarget {
    /// 本地绝对路径
    pub local: PathBuf,
    /// 远端相对路径，恒用 `/` 分隔
    pub remote: String,
    pub kind: SyncKind,
}

/// 项目在本机是否参与云同步。推送与拉取共用这一处判断。
///
/// 两种情况放行：配置读不出来时（便于抢救单个文件），本地还没有该项目时（导入路径）。
pub fn is_sync_enabled(projects_dir: &Path, project: &str) -> bool {
    read_project_config(&project_cfg_path(projects_dir, project))
        .map(|c| c.cloud_sync)
        .unwrap_or(true)
}

/// 枚举本地参与同步的文件。
///
/// 逐个确认而非递归遍历目录，因此 `.sync-state.json` 与冲突副本
/// `*.json.conflict-*` 天然不在清单内。P4 推送用它取清单。
#[allow(dead_code)]
pub fn sync_targets(
    projects_dir: &Path,
    project: &str,
    include_predict: bool,
) -> Result<Vec<SyncTarget>, String> {
    if !is_sync_enabled(projects_dir, project) {
        return Ok(vec![]);
    }

    let mut out = vec![];

    let cfg = project_cfg_path(projects_dir, project);
    if cfg.exists() {
        out.push(SyncTarget {
            local: cfg,
            remote: format!("{project}/{CFG_FILE}"),
            kind: SyncKind::Config,
        });
    }

    if include_predict {
        let predict = project_predict_path(projects_dir, project);
        if predict.exists() {
            out.push(SyncTarget {
                local: predict,
                remote: format!("{project}/{PREDICT_CONFIG_FILE}"),
                kind: SyncKind::Predict,
            });
        }
    }

    let records_dir = project_records_dir(projects_dir, project);
    if records_dir.exists() {
        for entry in fs::read_dir(&records_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            // 冲突副本的扩展名是 conflict-<ts>，在这一步过滤掉
            if !path.extension().map_or(false, |ext| ext == "json") {
                continue;
            }
            let file_name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let Some(image_filename) = file_name.strip_suffix(".json").map(str::to_string) else {
                continue;
            };
            // record_filename 是单射的，回得来的才是本项目的记录
            if record_filename(&image_filename) != file_name {
                continue;
            }
            out.push(SyncTarget {
                local: path,
                remote: format!("{project}/{RECORDS_DIR}/{file_name}"),
                kind: SyncKind::Record { image_filename },
            });
        }
    }

    Ok(out)
}

/// 把远端相对路径解析回同步目标，是 [`sync_targets`] 的逆运算。
///
/// 只认 cfg.json、predict.json、records/<image>.json 三种写法，其余返回 `None`，
/// 台账与冲突副本因此被排除。两者的对应关系由单测比对。
pub fn remote_target(projects_dir: &Path, remote: &str) -> Option<SyncTarget> {
    let (project, rest) = remote.split_once('/')?;
    if project.is_empty() {
        return None;
    }

    if rest == CFG_FILE {
        return Some(SyncTarget {
            local: project_cfg_path(projects_dir, project),
            remote: remote.to_string(),
            kind: SyncKind::Config,
        });
    }
    if rest == PREDICT_CONFIG_FILE {
        return Some(SyncTarget {
            local: project_predict_path(projects_dir, project),
            remote: remote.to_string(),
            kind: SyncKind::Predict,
        });
    }

    let file_name = rest.strip_prefix(&format!("{RECORDS_DIR}/"))?;
    let image_filename = file_name.strip_suffix(".json")?.to_string();
    if record_filename(&image_filename) != file_name {
        return None;
    }
    Some(SyncTarget {
        local: project_records_dir(projects_dir, project).join(file_name),
        remote: remote.to_string(),
        kind: SyncKind::Record { image_filename },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CURRENT_PROJECT_CONFIG_VERSION, ProjectConfig, Task};
    use crate::persist::write_project_config;

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-sync-test-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    /// 写一份能解析的最小 cfg。cloud_sync 决定项目是否参与同步
    fn write_test_cfg(dir: &Path, project: &str, cloud_sync: bool) {
        let cfg = ProjectConfig {
            version: CURRENT_PROJECT_CONFIG_VERSION,
            name: project.to_string(),
            task: Task::Detect,
            labels: vec![],
            image_dir: String::new(),
            created_at: "2026-01-01T00:00:00".into(),
            last_used_at: None,
            last_active_label_id: None,
            last_active_image_index: None,
            last_active_image: None,
            last_active_draw_tool: None,
            cloud_sync,
        };
        write_project_config(&project_cfg_path(dir, project), cfg).unwrap();
    }

    #[test]
    fn sync_targets_skips_conflict_copies() {
        let dir = scratch_dir("conflict");
        let records = project_records_dir(&dir, "demo");
        fs::create_dir_all(&records).unwrap();
        write_test_cfg(&dir, "demo", true);
        fs::write(records.join("a.jpg.json"), "{}").unwrap();
        fs::write(records.join("a.jpg.json.conflict-1"), "{}").unwrap();
        fs::write(dir.join(".sync-state.json"), "{}").unwrap();

        let t = sync_targets(&dir, "demo", false).unwrap();
        let remotes: Vec<_> = t.iter().map(|x| x.remote.as_str()).collect();
        assert_eq!(remotes, vec!["demo/cfg.json", "demo/records/a.jpg.json"]);

        let cfg = t
            .iter()
            .find(|x| matches!(x.kind, SyncKind::Config))
            .expect("应有 cfg 目标");
        assert_eq!(cfg.local, project_cfg_path(&dir, "demo"));

        let rec = t
            .iter()
            .find(|x| matches!(x.kind, SyncKind::Record { .. }))
            .expect("应有记录目标");
        match &rec.kind {
            SyncKind::Record { image_filename } => assert_eq!(image_filename, "a.jpg"),
            _ => unreachable!(),
        }
        assert_eq!(rec.local, records.join("a.jpg.json"));
    }

    #[test]
    fn sync_targets_skips_missing_files() {
        let dir = scratch_dir("missing");
        let records = project_records_dir(&dir, "demo");
        fs::create_dir_all(&records).unwrap();
        fs::write(records.join("a.jpg.json"), "{}").unwrap();

        let t = sync_targets(&dir, "demo", true).unwrap();
        let remotes: Vec<_> = t.iter().map(|x| x.remote.as_str()).collect();
        assert_eq!(remotes, vec!["demo/records/a.jpg.json"]);
    }

    /// 未开云同步时一个文件都不进清单
    #[test]
    fn sync_targets_skips_project_with_cloud_sync_off() {
        let dir = scratch_dir("cloudoff");
        let records = project_records_dir(&dir, "demo");
        fs::create_dir_all(&records).unwrap();
        write_test_cfg(&dir, "demo", false);
        fs::write(records.join("a.jpg.json"), "{}").unwrap();

        let t = sync_targets(&dir, "demo", true).unwrap();
        assert!(t.is_empty(), "{t:?}");
    }

    /// 开关的四种取值。本地没有项目、配置损坏都放行，见 [`is_sync_enabled`]
    #[test]
    fn is_sync_enabled_reads_the_local_switch() {
        let dir = scratch_dir("gate");
        let project = "demo";

        assert!(is_sync_enabled(&dir, project));

        write_test_cfg(&dir, project, false);
        assert!(!is_sync_enabled(&dir, project));

        write_test_cfg(&dir, project, true);
        assert!(is_sync_enabled(&dir, project));

        fs::write(project_cfg_path(&dir, project), "{").unwrap();
        assert!(is_sync_enabled(&dir, project));
    }

    #[test]
    fn remote_target_is_inverse_of_sync_targets() {
        let dir = scratch_dir("inverse");
        let project = "demo";
        let records = project_records_dir(&dir, project);
        fs::create_dir_all(&records).unwrap();
        write_test_cfg(&dir, project, true);
        fs::write(project_predict_path(&dir, project), "{}").unwrap();
        // 文件名带空格，同时覆盖 percent 解码
        fs::write(records.join(record_filename("a b.png")), "{}").unwrap();

        for t in sync_targets(&dir, project, true).unwrap() {
            let back =
                remote_target(&dir, &t.remote).unwrap_or_else(|| panic!("{} 反解析失败", t.remote));
            assert_eq!(back.kind, t.kind, "remote = {}", t.remote);
            assert_eq!(back.local, t.local, "remote = {}", t.remote);
        }
    }

    #[test]
    fn remote_target_rejects_non_targets() {
        let dir = scratch_dir("reject");
        for bad in [
            "demo/.sync-state.json",
            "demo/cfg.json.conflict-1719000000",
            "demo/records/a.png.json.conflict-1",
            "demo/records/not-a-record",
            "demo/other/thing.json",
            "cfg.json",
        ] {
            assert!(remote_target(&dir, bad).is_none(), "{bad} 不是同步目标");
        }
    }
}
