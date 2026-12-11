//! 磁盘持久化：项目布局、配置与标注记录的读写。
//!
//! | 模块       | 管什么                      |
//! |----------|--------------------------|
//! | `settings` | settings.json，以及数据根目录      |
//! | `project`  | 项目目录下的 cfg.json 与 records/ |
//! | `predict`  | 项目目录下的 predict.json        |
//! | `agent`    | config/agent.json 与本机会话记录   |
//!
//! 两条约定：
//!
//! 1. 读一律经 `adopt`，缺字段补默认值、旧版本自动迁移（见 [`crate::versioned`]）；
//! 2. 写一律经 [`write_atomic`]，版本号在各 `write_*` 里盖章。
//!
//! 磁盘布局只在这里拼路径，其他地方不重复 `cfg.json`、`records` 这类字面量。

pub mod agent;
pub mod modelpack;
pub mod predict;
pub mod project;
pub mod settings;

use std::fs;
use std::path::Path;

pub use agent::*;
pub use modelpack::*;
pub use predict::*;
pub use project::*;
pub use settings::*;
use crate::models::AppError;

/// 原子写一个 JSON 文件：先写同目录下的临时文件，再 rename 覆盖。
///
/// 中途崩溃只留下 `.json.tmp`，目标文件不会是半截内容。父目录不存在时自动创建。
///
/// 限制：临时文件名由目标路径派生，同一目标的并发写会互相覆盖。
pub fn write_atomic(path: &Path, content: &str) -> Result<(), AppError> {
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() {
            fs::create_dir_all(dir).map_err(|e| {
                AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
            })?;
        }
    }

    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    // rename 在 Windows 上同样能覆盖已存在的目标
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::with(
            "file.writeFailed",
            serde_json::json!({ "detail": e.to_string() }),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    /// 每条测试独立目录，测试并行跑会互相删文件
    fn scratch_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viz-persist-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    /// 父目录不存在时也要能写出来
    #[test]
    fn write_atomic_creates_missing_parents() {
        let dir = scratch_dir("parents");
        let path = dir.join("demo").join("records").join("a.jpg.json");

        write_atomic(&path, "{}").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{}");
    }

    /// 覆盖已有文件，且不留临时文件
    #[test]
    fn write_atomic_replaces_and_leaves_no_tmp() {
        let dir = scratch_dir("replace");
        let path = dir.join("cfg.json");

        write_atomic(&path, "old").unwrap();
        write_atomic(&path, "new").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        assert!(!path.with_extension("json.tmp").exists());
    }
}
