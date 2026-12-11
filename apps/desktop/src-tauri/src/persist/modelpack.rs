//! `model-packs.json` 的读写。
//!
//! 清单与 settings.json 同目录：它是机器级配置，不随数据目录迁移，也不上云。
//! 权重文件本身在用户自己选的地方，这里只留路径。

use std::fs;

use crate::models::{AppError, ModelPack, ModelPackList, CURRENT_MODEL_PACK_VERSION};
use crate::versioned::{VersionedConfig, adopt};

use super::{get_settings_dir, write_atomic};

pub const MODEL_PACK_FILE: &str = "model-packs.json";

/// 清单文件路径。
pub fn model_pack_path() -> std::path::PathBuf {
    get_settings_dir().join(MODEL_PACK_FILE)
}

/// 读全部模型包。文件不存在或损坏都当作一份空清单，不阻塞启动。
pub fn load_model_packs() -> ModelPackList {
    let path = model_pack_path();
    let content = fs::read_to_string(&path).unwrap_or_default();
    let Ok(raw) = serde_json::from_str::<serde_json::Value>(&content) else {
        return ModelPackList::default();
    };
    match adopt::<ModelPackList>(raw) {
        Ok(list) => list,
        Err(e) => {
            eprintln!("[model-pack] 读取失败，按空清单处理：{e}");
            ModelPackList::default()
        }
    }
}

/// 覆盖写回整份清单。
pub fn save_model_packs(list: &ModelPackList) -> Result<(), AppError> {
    let mut out = list.clone();
    out.version = CURRENT_MODEL_PACK_VERSION;
    let text = serde_json::to_string_pretty(&out).map_err(|e| {
        AppError::with("file.writeFailed", serde_json::json!({ "detail": e.to_string() }))
    })?;
    write_atomic(&model_pack_path(), &text)
}

/// 取一个包。查不到返回 None，调用方自己决定报哪个错。
pub fn find_model_pack(id: &str) -> Option<ModelPack> {
    load_model_packs().packs.into_iter().find(|p| p.id == id)
}

impl VersionedConfig for ModelPackList {
    const CURRENT: u32 = CURRENT_MODEL_PACK_VERSION;
    const LABEL: &str = MODEL_PACK_FILE;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 空文件与非对象文件都不该让启动失败，退回空清单
    #[test]
    fn missing_or_broken_file_reads_as_empty() {
        assert!(serde_json::from_str::<serde_json::Value>("").is_err());
        assert!(serde_json::from_str::<serde_json::Value>("[1,2]").is_ok());
        // 未知字段被丢掉，packs 走默认空表
        let list: ModelPackList =
            serde_json::from_value(serde_json::json!({"nope": 1})).unwrap();
        assert!(list.packs.is_empty());
    }

    /// 老文件没有 version 时按 0 走迁移管道，出口照样盖成 CURRENT
    #[test]
    fn adopt_stamps_current_version() {
        let raw = serde_json::json!({"packs": [{"id": "a", "name": "n", "kind": "sam3", "modelPath": "/m", "pythonPath": "/p"}]});
        let list = adopt::<ModelPackList>(raw).unwrap();
        assert_eq!(list.version, CURRENT_MODEL_PACK_VERSION);
        assert_eq!(list.packs.len(), 1);
    }
}
