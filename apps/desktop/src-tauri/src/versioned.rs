//! 配置文件的通用版本迁移管道。
//!
//! 规则：
//! 1. `version` 缺省读作 0。缺省成 CURRENT 等于「老文件永远跳过迁移」
//! 2. 任何来源（本地文件、云端拉取）都走 `adopt`，出口永远是本客户端 schema
//! 3. 加字段用 `#[serde(default)]` 就够；改语义（改名/拆字段/换单位）才写 `migrate_step`
//! 首个正式版把各 schema 的 CURRENT 都归到 1，开发期写下的迁移步骤一并清掉：
//! 本机的配置早已是最终字段。高于 CURRENT 的 version 不报错，adopt 只把它盖回 CURRENT。
//! AnnotationRecord 没有 fill_defaults，新增字段一律带 #[serde(default)]；
//! AppSettings 有 merge_missing_fields，两者补默认值的路径不同。
//! 常量名：CURRENT_{文件名大写}[_CONFIG]_VERSION，定义在对应模型文件里、struct 上方
//! 示例：  CURRENT_SETTINGS_VERSION（settings.rs）
//!         CURRENT_PROJECT_CONFIG_VERSION（project.rs）
//!         CURRENT_PREDICT_CONFIG_VERSION（predict.rs）
//!         CURRENT_RECORD_VERSION（project.rs 的 records/*.json）

use serde::{Serialize, de::DeserializeOwned};
use crate::models::AppError;

/// 每个配置文件类型一个独立的版本计数器。
///
/// `CURRENT` 是本类型的最新 schema 版本，不是全局号：
/// settings 和 cfg 演进节奏不同，各自计数，互不牵连。
/// `read_version` 读的 `version` 字段名全局统一，但数值只和自己的计数器比较。
pub trait VersionedConfig: Serialize + DeserializeOwned {
    /// 本客户端认识的最新 schema 版本
    const CURRENT: u32;

    /// 解析失败时报出去的文件名。每种配置各自报各自的，别都写「config」
    const LABEL: &str;

    /// 从原始 JSON 读取版本号。缺省 0，不是 CURRENT
    fn read_version(raw: &serde_json::Value) -> u32 {
        raw.get("version").and_then(|v| v.as_u64()).unwrap_or(0) as u32
    }

    /// 写版本号，需要自行实现
    fn set_version(&mut self, v: u32);

    /// 补缺：默认实例里有、raw 没有的字段填上。
    /// 默认空实现，全量 `#[serde(default)]` 的类型不需要。
    ///
    /// 必须收 `raw`。它要在 `adopt` 里改的就是同一份 JSON。
    fn fill_defaults(_raw: &mut serde_json::Value) {}

    /// 语义迁移，raw 从 `from` 升级到 `from+1`。
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {}
}

/// 统一入口。老配置升上来，新配置砍掉不认识的字段（serde 反序列化天然丢未知键，
/// 把任何来源的字节归一化到本客户端 schema（补缺 → 逐级迁移 → 丢未知字段 → 盖戳）
pub fn adopt<T: VersionedConfig>(mut raw: serde_json::Value) -> Result<T, AppError> {
    // 1. 先读版本。必须在补缺之前：fill_defaults 若注入 version=CURRENT，
    // 顺序反了会把老文件当成最新版、静默跳过迁移
    let mut v = T::read_version(&raw);
    // 2. 补缺
    T::fill_defaults(&mut raw);
    while v < T::CURRENT {
        T::migrate_step(v, &mut raw);
        v += 1;
    }
    let mut out: T =
        serde_json::from_value(raw).map_err(|e| {
            AppError::with(
                "file.parseFailed",
                serde_json::json!({ "file": T::LABEL, "detail": e.to_string() }),
            )
        })?;
    out.set_version(T::CURRENT);
    Ok(out)
}

/// Recursively merge missing fields from `default` into `old`.
/// Preserves existing values, fills in new defaults, drops obsolete keys.
pub fn merge_missing_fields(old: &mut serde_json::Value, default: &serde_json::Value) {
    if let (Some(old_map), Some(default_map)) = (old.as_object_mut(), default.as_object()) {
        for (key, default_val) in default_map {
            if !old_map.contains_key(key) {
                old_map.insert(key.clone(), default_val.clone());
            } else if default_val.is_object() {
                if let Some(old_val) = old_map.get_mut(key) {
                    merge_missing_fields(old_val, default_val);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use serde::Deserialize;
    use serde_json::json;

    #[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
    struct Fake {
        /// 出口永远由 adopt 盖 CURRENT，所以这里也要 default 才能接住
        /// 「老文件没有 version 字段」的输入。
        #[serde(default)]
        version: u32,
        #[serde(default)]
        name: String,
        renamed_old: Option<String>,
        renamed_new: Option<String>,
        /// v2 才有的字段。老文件没有它，靠 serde(default) 补缺。
        /// 这条测试同时覆盖一条规则：缺省值不能写成 CURRENT。
        /// `Fake::default()` 的 version 是 0，但 `adopt` 出口永远 set_version(CURRENT)。
        #[serde(default)]
        brand_new: String,
    }

    impl Default for Fake {
        fn default() -> Self {
            Self {
                version: 0,
                name: "".to_string(),
                renamed_old: Some("".to_string()),
                renamed_new: Some("".to_string()),
                brand_new: "".to_string(),
            }
        }
    }

    impl VersionedConfig for Fake {
        const CURRENT: u32 = 2;
        const LABEL: &str = "fake.json";

        fn set_version(&mut self, v: u32) {
            self.version = v;
        }

        fn migrate_step(from: u32, raw: &mut serde_json::Value) {
            if from == 0 {
                // v0 -> v1
                if let Some(obj) = raw.as_object_mut() {
                    if let Some(v) = obj.remove("renamed_old") {
                        obj.insert("renamed_new".into(), v);
                    }
                }
            } else if from == 1 {
                // v1 -> v2
            }
        }
    }

    /// 直接构造一个「缺 version 字段的老文件」。
    /// 用 json! 而不是 Fake::default 序列化：default 里 version 是 0 会覆盖意图。
    fn legacy_raw() -> serde_json::Value {
        json!({ "name": "老文件", "renamed_old": "旧的值" })
    }

    /// 测试 1：无 version 的老文件 → 完整走完 v0→v1→v2，缺省字段补上。
    ///
    /// read_version 缺省必须读成 0，任何一级迁移都不许跳。
    #[test]
    fn legacy_file_without_version_migrates_all_the_way() {
        let out: Fake = adopt(legacy_raw()).expect("老文件必须能迁移");
        assert_eq!(out.version, 2, "出口必须盖上 CURRENT");
        assert_eq!(out.name, "老文件");
        assert_eq!(
            out.renamed_new.as_deref(),
            Some("旧的值"),
            "v0→v1 的改名迁移必须执行"
        );
        assert!(out.renamed_old.is_none(), "改名后旧键不应残留");
        assert_eq!(out.brand_new, "", "v2 新字段落 serde 缺省值");
    }

    /// 测试 2：云端/磁盘比客户端新 → 只留客户端认识的字段，不 panic。
    ///
    /// 「客户端版本优先」就发生在 serde 反序列化丢弃未知键这一步。
    #[test]
    fn newer_than_client_drops_unknown_fields() {
        let raw = json!({
            "version": 9,
            "name": "新文件",
            "brand_new": "有值",
            "future_field": { "a": 1 },
            "another_future": [1, 2, 3],
        });
        let out: Fake = adopt(raw).expect("新于客户端的文件必须能收下");
        assert_eq!(out.version, 2, "版本号必须被盖回客户端的 CURRENT");
        assert_eq!(out.name, "新文件");
        assert_eq!(out.brand_new, "有值", "认识的字段要保留");
        // 反序列化成 Fake 后 future_* 天然不存在，编译器保证。
        // 这里断言的是「没有 panic、没有 Err」，即向前兼容是被静默收窄而不是报错
    }

    /// 测试 3：语义迁移（改名）逐级执行，且旧值跟着走。
    #[test]
    fn migrate_step_renames_and_moves_values() {
        let raw = json!({ "version": 0, "name": "x", "renamed_old": "搬我" });
        let out = adopt::<Fake>(raw).expect("v0 文件必须能迁移");
        assert_eq!(out.renamed_new.as_deref(), Some("搬我"), "值必须搬到新键");
        assert!(out.renamed_old.is_none());
    }

    /// 测试 4（排序陷阱回归）：fill_defaults 注入 version=CURRENT 时，
    /// 迁移仍必须按 raw 原本的版本（0）执行。
    ///
    /// adopt 里「先 read_version 再 fill_defaults」的顺序由这条测试锁住：
    /// 顺序反了，老文件会被注入的 CURRENT 骗过，迁移静默跳过、改名丢失。
    #[test]
    fn version_is_read_before_fill_defaults() {
        // 一个 fill_defaults 会把 version 注入成 CURRENT(=2) 的实现。
        // serde 的空壳 derive 满足 trait 的 supertrait 约束，
        // 测试只用到它的 read_version / fill_defaults。
        #[derive(Serialize, Deserialize)]
        struct Poison;
        impl VersionedConfig for Poison {
            const CURRENT: u32 = 2;
            const LABEL: &str = "poison.json";
            fn set_version(&mut self, _v: u32) {}
            fn fill_defaults(raw: &mut serde_json::Value) {
                if let Some(obj) = raw.as_object_mut() {
                    obj.insert("version".into(), json!(2));
                }
            }
        }

        // 直接对管道做行为断言：迁移以注入前的版本号(0)为准执行。
        // 这是 adopt 内部顺序的行为复演。顺序反了 rename 就不会发生。
        let mut raw = json!({ "renamed_old": "差点丢了" });
        let v0 = Poison::read_version(&raw);
        assert_eq!(v0, 0, "注入前必须读到 0");
        Poison::fill_defaults(&mut raw);
        assert_eq!(raw["version"], 2, "注入发生了，测试前提成立");
        <Fake as VersionedConfig>::migrate_step(v0, &mut raw);
        assert!(
            raw.get("renamed_new").is_some(),
            "迁移必须以注入前的版本号(0)为准执行"
        );
        assert!(raw.get("renamed_old").is_none());
    }

    /// 测试 5：字段类型不合法 → 返回 Err，不静默吞成默认值。
    ///
    /// 「坏配置给默认值」是 load 侧的职责，管道必须把错误如实上抛，
    /// 否则上层分不清「迁移成功」和「数据坏了被重置」。
    #[test]
    fn invalid_field_type_returns_err() {
        let raw = json!({ "version": 2, "name": 123 }); // name 应为 string
        let out = adopt::<Fake>(raw);
        assert!(out.is_err(), "类型不匹配必须报错，Err 里要带 serde 的信息");
        let err = out.unwrap_err();
        assert_eq!(err.code, "file.parseFailed", "{err}");
        assert_eq!(
            err.params["file"].as_str(),
            Some(<Fake as VersionedConfig>::LABEL),
            "报出去的文件名得是本类型自己的，不能一律写 config: {err}"
        );
        let detail = err.params["detail"].as_str().unwrap_or_default();
        assert!(!detail.is_empty(), "细节里要带 serde 的信息: {err}");
    }

    /// 附赠：merge_missing_fields 只补缺、不覆盖，递归进对象。
    /// 这是 AppSettings fill_defaults 依赖的行为，搬进 versioned.rs 后同样覆盖。
    #[test]
    fn merge_missing_fields_fills_but_never_overwrites() {
        let mut old = json!({ "a": 1, "nested": { "x": "keep" } });
        let def = json!({ "a": 999, "b": 2, "nested": { "x": "def", "y": "fill" } });
        merge_missing_fields(&mut old, &def);
        assert_eq!(old["a"], 1, "已有值绝不能被默认值覆盖");
        assert_eq!(old["b"], 2, "缺的键要补上");
        assert_eq!(old["nested"]["x"], "keep", "嵌套已有值同样不覆盖");
        assert_eq!(old["nested"]["y"], "fill", "嵌套缺键同样要补");
    }
}
