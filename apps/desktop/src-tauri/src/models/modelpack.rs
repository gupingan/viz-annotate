//! 模型包：一个「权重文件 + 跑它的 Python 解释器」的机器级登记。
//!
//! 与项目无关，存本机：权重体积以 GB 计，不进安装包、不随项目上云，
//! 项目侧的 `predict.json` 只引用包的 `id`，换台机器各自解析各自的路径。

use serde::{Deserialize, Serialize};

/// 模型包的登记项。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelPack {
    /// 稳定标识，项目配置引用的就是它
    pub id: String,
    /// 列表里显示的名字
    pub name: String,
    /// 模型种类。目前只有 `sam3`
    pub kind: String,
    /// 权重文件绝对路径。原样存原样用，不在这里校验
    pub model_path: String,
    /// Python 解释器绝对路径。这个环境要装得下 torch 与 sam3
    pub python_path: String,
}

impl ModelPack {
    /// 新建一个包。`id` 用随机串，改名不影响被引用。
    pub fn new(name: &str, kind: &str, model_path: &str, python_path: &str) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            kind: kind.trim().to_string(),
            model_path: model_path.trim().to_string(),
            python_path: python_path.trim().to_string(),
        }
    }

    /// 配置是否完整到能拉起 worker。
    pub fn is_complete(&self) -> bool {
        !self.kind.trim().is_empty()
            && !self.model_path.trim().is_empty()
            && !self.python_path.trim().is_empty()
    }
}

/// 模型包清单文件的 schema 版本。
pub const CURRENT_MODEL_PACK_VERSION: u32 = 1;

/// `model-packs.json` 的整体结构。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelPackList {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub packs: Vec<ModelPack>,
}

impl Default for ModelPackList {
    fn default() -> Self {
        Self {
            version: CURRENT_MODEL_PACK_VERSION,
            packs: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 三条路径任一为空就算没配完，别等拉起进程才报错
    #[test]
    fn incomplete_pack_is_not_runnable() {
        let mut pack = ModelPack::new("sam3", "sam3", "/w/sam3.pt", "/usr/bin/python3");
        assert!(pack.is_complete());
        pack.model_path = "  ".to_string();
        assert!(!pack.is_complete());
    }

    /// 改名不该换掉 id，否则项目里的引用会断
    #[test]
    fn id_is_stable_across_renames() {
        let pack = ModelPack::new("旧名", "sam3", "/w/a.pt", "/usr/bin/python3");
        let renamed = ModelPack {
            name: "新名".into(),
            ..pack.clone()
        };
        assert_eq!(pack.id, renamed.id);
        assert_ne!(pack.name, renamed.name);
    }

    /// 线上与落盘一律 camelCase，和 settings.json 同口径
    #[test]
    fn pack_serialises_camel_case() {
        let json = serde_json::to_value(ModelPack::new("n", "sam3", "/m", "/p")).unwrap();
        for key in ["id", "name", "kind", "modelPath", "pythonPath"] {
            assert!(json.get(key).is_some(), "{key} 缺失");
        }
        for gone in ["model_path", "python_path"] {
            assert!(json.get(gone).is_none(), "{gone} 不该出现");
        }
    }
}
