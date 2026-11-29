/// 项目与标注相关数据模型。
///
/// 包含项目配置（`ProjectConfig`）、标签定义（`LabelDef`）、
/// 标注记录（`AnnotationRecord`）、标注对象（`Annotation`）、
/// 坐标点（`Point`）等类型。
/// 项目配置持久化到 `cfg.json`，标注记录持久化到 `records/` 目录（每张图片一个文件）。
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::versioned::VersionedConfig;

/// cfg.json 的 schema 版本
pub const CURRENT_PROJECT_CONFIG_VERSION: u32 = 4;
/// record/<image>.json 的 schema 版本
pub const CURRENT_RECORD_VERSION: u32 = 1;
/// deleted.json 的 schema 版本
pub const CURRENT_DELETED_VERSION: u32 = 1;

// ======================== 删除墓碑清单 ========================

/// `deleted.json`：哪几张图的标注被删了，什么时候。
///
/// 它是同步事实，跟着项目一起推拉，两台机器因此对「删了什么」有一致看法。
/// 用 [`BTreeMap`] 是为了序列化顺序稳定：内容没变哈希却在变，台账会一直误报。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct DeletedManifest {
    #[serde(default)]
    pub version: u32,
    /// 图片文件名 → 删除时刻（RFC3339）
    pub deleted: BTreeMap<String, String>,
}

impl DeletedManifest {
    /// 与另一份合并，同一条取删除时刻较晚的。
    ///
    /// 删除是幂等的：两台都删了，谁的时间戳赢都是同一个结果，
    /// 所以两台机器的时钟差在这里没有影响。
    pub fn merge(&mut self, other: &Self) {
        for (k, v) in &other.deleted {
            let replace = match self.deleted.get(k) {
                Some(cur) => is_later(v, cur),
                None => true,
            };
            if replace {
                self.deleted.insert(k.clone(), v.clone());
            }
        }
    }
}

/// a 是否比 b 晚。解析不出来就退回字典序，两边格式一致时它等价。
fn is_later(a: &str, b: &str) -> bool {
    match (
        chrono::DateTime::parse_from_rfc3339(a),
        chrono::DateTime::parse_from_rfc3339(b),
    ) {
        (Ok(x), Ok(y)) => x > y,
        _ => a > b,
    }
}

impl VersionedConfig for DeletedManifest {
    const CURRENT: u32 = CURRENT_DELETED_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn fill_defaults(raw: &mut serde_json::Value) {
        let def = serde_json::to_value(DeletedManifest::default()).expect("可序列化");
        crate::versioned::merge_missing_fields(raw, &def);
    }
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {}
}

// ======================== 项目配置 ========================

/// 标注任务类型。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Task {
    /// 目标检测（仅矩形）
    Detect,
    /// 实例分割（仅多边形）
    Segment,
    /// 姿态估计（矩形 + 点）
    Pose,
    /// 旋转目标检测（仅四边形）
    Obb,
    /// 自由模式（所有工具）
    Other,
}

impl Default for Task {
    fn default() -> Self {
        Self::Detect
    }
}

/// 项目配置（持久化到 `project_dir/cfg.json`）。
///
/// 线上与落盘一律 camelCase，与 settings.json / agent.json 同口径。每个多词字段都带一条
/// `alias`：老文件是 snake_case，靠 alias 读进来、下次保存时写成 camelCase。
/// 少了 alias，升级后老项目会整份读成默认值（字段一个都对不上）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    /// 配置 schema 版本
    #[serde(default)]
    pub version: u32,
    /// 项目 ID，即目录名。落盘后不再变，增删改查一律用它
    #[serde(default)]
    pub id: String,
    /// 项目显示名，允许重名。
    ///
    /// 只是标签：改它不碰目录，也不碰云端。身份看 [`Self::id`]。
    #[serde(default)]
    pub name: String,
    /// 标注任务类型
    pub task: Task,
    /// 标签列表
    pub labels: Vec<LabelDef>,
    /// 图片源目录路径
    #[serde(alias = "image_dir")]
    pub image_dir: String,
    /// 创建时间（ISO 8601）
    #[serde(alias = "created_at")]
    pub created_at: String,
    /// 最后使用时间（ISO 8601）
    #[serde(alias = "last_used_at")]
    pub last_used_at: Option<String>,
    /// 上次激活的标签 ID（用于恢复工作状态）
    #[serde(alias = "last_active_label_id")]
    pub last_active_label_id: Option<String>,
    /// 上次浏览的图片索引（用于恢复工作状态）
    #[serde(alias = "last_active_image_index")]
    pub last_active_image_index: Option<u32>,
    /// 上次浏览的图片文件名。外部增删图片会让索引错位，恢复以文件名为准
    #[serde(default, alias = "last_active_image")]
    pub last_active_image: Option<String>,
    /// 上次使用的绘图工具（用于恢复工作状态）
    #[serde(default, alias = "last_active_draw_tool")]
    pub last_active_draw_tool: Option<String>,
    /// 本机是否参与云同步。默认关闭。
    ///
    /// 只在本机生效，不随配置上云：关闭状态无法通过同步传播。
    #[serde(default = "default_cloud_sync", alias = "cloud_sync")]
    pub cloud_sync: bool,
    /// predict.json 参不参与云同步。默认关闭，且以 `cloud_sync` 为前提。
    ///
    /// 同样只在本机生效。
    #[serde(default, alias = "sync_predict")]
    pub sync_predict: bool,
}

fn default_cloud_sync() -> bool {
    false
}

impl VersionedConfig for ProjectConfig {
    const CURRENT: u32 = CURRENT_PROJECT_CONFIG_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn migrate_step(from: u32, raw: &mut serde_json::Value) {
        if from == 1 {
            // v1 没有 cloudSync，补 false
            if let Some(obj) = raw.as_object_mut() {
                obj.entry("cloudSync".to_string())
                    .or_insert(serde_json::json!(false));
            }
        }
        // v2 没有 sync_predict，#[serde(default)] 补 false，无需迁移
    }
}

/// 标签定义。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LabelDef {
    /// 标签唯一 ID
    pub id: String,
    /// 标签显示名称
    pub name: String,
    /// 十六进制颜色值（如 `"#ff0000"`）
    pub color: String,
    /// 关键点定义列表（仅 pose 任务使用），顺序即标注顺序
    #[serde(default, alias = "keypoint_defs")]
    pub keypoint_defs: Option<Vec<KeypointDef>>,
    /// 骨架连接（仅 pose 任务使用），每对为 keypoint_defs 的索引
    #[serde(default)]
    pub skeleton: Option<Vec<[usize; 2]>>,
}

/// 关键点定义（姿态估计用）。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeypointDef {
    /// 关键点名称（如 "nose", "left_eye"）
    pub name: String,
    /// 关键点颜色（十六进制）
    pub color: String,
    /// 在骨架编辑画布中的 X 坐标（归一化 0~1）
    #[serde(default)]
    pub x: Option<f64>,
    /// 在骨架编辑画布中的 Y 坐标（归一化 0~1）
    #[serde(default)]
    pub y: Option<f64>,
}

// ======================== 标注记录 ========================

/// 单张图片的标注记录（持久化到 `project_dir/records/{stem}.json`）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationRecord {
    /// schema 版本号
    #[serde(default)]
    pub version: u32,
    /// 图片文件名（不含路径）
    #[serde(alias = "image_filename")]
    pub image_filename: String,
    /// 图片宽度（像素）
    #[serde(alias = "image_width")]
    pub image_width: u32,
    /// 图片高度（像素）
    #[serde(alias = "image_height")]
    pub image_height: u32,
    /// 该图片上的所有标注
    pub annotations: Vec<Annotation>,
}

impl VersionedConfig for AnnotationRecord {
    const CURRENT: u32 = CURRENT_RECORD_VERSION;
    fn set_version(&mut self, v: u32) {
        self.version = v;
    }
    fn migrate_step(_from: u32, _raw: &mut serde_json::Value) {
        // empty
    }
}

/// 标注对象。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    /// 标注唯一 ID
    pub id: String,
    /// 标注类型：`"rectangle"` | `"polygon"` | `"point"` | `"line"` | `"obb"` | `"pose"`
    #[serde(alias = "annotation_type")]
    pub annotation_type: String,
    /// 关联的标签 ID
    #[serde(alias = "label_id")]
    pub label_id: String,
    /// 控制点数组。
    /// - rectangle/pose：对角两点 `[左上, 右下]`
    /// - polygon：顶点列表
    /// - point：单点
    /// - line：两端点
    pub points: Vec<Point>,
    /// 是否锁定（锁定后不可编辑）
    pub locked: bool,
    /// 是否隐藏（仅 UI 层，不影响导出）
    #[serde(default)]
    pub hidden: bool,
    /// 是否来自模型预测（用于区分人工标注和 AI 辅助标注）
    #[serde(default, alias = "from_predict")]
    pub from_predict: bool,
    /// 姿态关键点列表（仅 pose 类型），**按下标与 keypoint_defs 对齐**：
    /// `keypoints[i]` 就是第 i 个定义的点，还没放的槽位是 `None`（JSON 里是 `null`），
    /// 允许中间有洞。只存「已放的前 N 个」的话，未放置只能表示成尾巴，
    /// 把未放置的定义调到前面就会让别人的坐标整体前移顶到它的槽上。
    #[serde(default)]
    pub keypoints: Option<Vec<Option<KeypointInstance>>>,
    /// 分组路径：从最外层组到最内层组的 ID 链，用 `/` 连接（`G/A` = 组 A 装在组 G 里）。
    /// 多条标注共享同一个值；只有一层组合时值就是那个组的 ID。
    ///
    /// 只用于还原组合关系——标注仍然扁平存储，导出结构（JsonExportAnnotation 等）不带这个字段，
    /// 所以 YOLO/COCO/VOC/CSV/JSON 的输出不变。缺省即「未分组」。
    #[serde(default, skip_serializing_if = "Option::is_none", alias = "group_id")]
    pub group_id: Option<String>,
}

/// 关键点实例（姿态估计用）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KeypointInstance {
    pub x: f64,
    pub y: f64,
    /// 可见性：0=不可见, 1=遮挡, 2=可见
    pub visibility: u8,
}

// ======================== 基础几何 ========================

/// 二维坐标点（像素坐标系）。
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

// ======================== 序列化回归 ========================

#[cfg(test)]
mod tests {
    use super::*;

    const TRIANGLE: &str = r#"[{"x":0.0,"y":0.0},{"x":20.0,"y":0.0},{"x":20.0,"y":20.0}]"#;

    /// `group_id` 必须穿过 serde 往返。
    ///
    /// `save_project_records` 是「解析成结构再序列化」，字段不在 `Annotation` 上就会被
    /// 静默丢掉 —— 画布上刚组好的组合，落盘一次就没了，重开项目全部散架。
    #[test]
    fn group_id_survives_serde_round_trip() {
        let json = format!(
            r#"{{"id":"a1","annotation_type":"polygon","label_id":"l1","locked":false,"points":{TRIANGLE},"group_id":"g1"}}"#
        );

        let ann: Annotation = serde_json::from_str(&json).unwrap();
        assert_eq!(ann.group_id.as_deref(), Some("g1"));

        let out = serde_json::to_string(&ann).unwrap();
        let back: Annotation = serde_json::from_str(&out).unwrap();
        assert_eq!(back.group_id.as_deref(), Some("g1"));
    }

    /// 嵌套组合（组里还有组）的路径同样要穿过往返 —— 只保留一段的话，
    /// 重开项目时内层组会从外层组里掉出来，变成两个平级的组。
    #[test]
    fn nested_group_path_survives_serde_round_trip() {
        let json = format!(
            r#"{{"id":"a1","annotation_type":"polygon","label_id":"l1","locked":false,"points":{TRIANGLE},"group_id":"g2/g1"}}"#
        );

        let ann: Annotation = serde_json::from_str(&json).unwrap();
        assert_eq!(ann.group_id.as_deref(), Some("g2/g1"));

        let out = serde_json::to_string(&ann).unwrap();
        assert!(out.contains("\"g2/g1\""), "嵌套路径应原样写出: {out}");
        let back: Annotation = serde_json::from_str(&out).unwrap();
        assert_eq!(back.group_id.as_deref(), Some("g2/g1"));
    }

    /// 存量记录没有 `group_id`，不能因此解析失败；未分组时也不该写出这个字段，
    /// 否则每份记录的字节都会因为本次改动而变化。
    #[test]
    fn missing_group_id_parses_and_stays_omitted() {
        let json = format!(
            r#"{{"id":"a1","annotation_type":"polygon","label_id":"l1","locked":false,"points":{TRIANGLE}}}"#
        );

        let ann: Annotation = serde_json::from_str(&json).unwrap();
        assert_eq!(ann.group_id, None);

        let out = serde_json::to_string(&ann).unwrap();
        assert!(
            !out.contains("group_id"),
            "未分组时不应写出 group_id: {out}"
        );
    }

    /// 老项目 `cfg.json` 里没有这两个恢复字段，加字段必须带 `serde(default)`，
    /// 否则用户一升级，所有旧项目直接打不开。
    #[test]
    fn cfg_without_the_restore_fields_still_loads() {
        let json = r#"{
            "name": "demo",
            "task": "detect",
            "labels": [],
            "image_dir": "D:/imgs",
            "created_at": "2026-01-01T00:00:00",
            "last_used_at": null,
            "last_active_label_id": null,
            "last_active_image_index": 3
        }"#;

        let cfg: ProjectConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.last_active_image_index, Some(3));
        assert_eq!(cfg.last_active_image, None);
        assert_eq!(cfg.last_active_draw_tool, None);
    }

    /// 上次浏览的图片要按**文件名**恢复：外部增删图片会让索引错位到另一张图上，
    /// 而且还在范围内，连「越界回退」都不会触发。所以文件名必须穿过 serde 往返。
    ///
    /// `save_project_config` 是「解析成结构再序列化」，字段不在 `ProjectConfig` 上就会被
    /// 静默丢掉 —— `last_active_draw_tool` 就这么丢过：前端一直在写，磁盘上从来没有。
    #[test]
    fn restore_fields_survive_serde_round_trip() {
        let json = r#"{
            "name": "demo",
            "task": "detect",
            "labels": [],
            "image_dir": "D:/imgs",
            "created_at": "2026-01-01T00:00:00",
            "last_used_at": "2026-01-02T00:00:00",
            "last_active_label_id": "l1",
            "last_active_image_index": 7,
            "last_active_image": "b.jpg",
            "last_active_draw_tool": "rectangle"
        }"#;

        let cfg: ProjectConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.image_dir, "D:/imgs", "老的 snake_case 文件要能读进来");
        let out = serde_json::to_string(&cfg).unwrap();
        assert!(out.contains("lastActiveImage"), "文件名没写出去: {out}");
        assert!(
            out.contains("lastActiveDrawTool"),
            "绘图工具没写出去: {out}"
        );
        assert!(!out.contains("last_active_image"), "不该再写老拼写: {out}");

        let back: ProjectConfig = serde_json::from_str(&out).unwrap();
        assert_eq!(back.last_active_image.as_deref(), Some("b.jpg"));
        assert_eq!(back.last_active_draw_tool.as_deref(), Some("rectangle"));
    }

    /// 改 camelCase 之前落盘的 cfg.json 必须还能原样读回来。
    ///
    /// 这类文件没有版本号可迁移的余地 —— 用户升级后第一次打开老项目就读它，
    /// alias 少一个，那一格就静默变默认值（图片目录空了、标签定义没了）。
    #[test]
    fn legacy_snake_case_cfg_reads_intact() {
        // `r##"..."##`：颜色值里的 `"#` 会提前结束 `r#"..."#`
        let json = r##"{
            "version": 4,
            "id": "demo",
            "name": "老项目",
            "task": "pose",
            "labels": [{
                "id": "l1", "name": "person", "color": "#f00",
                "keypoint_defs": [{"name": "nose", "color": "#0f0", "x": 0.5, "y": 0.1}],
                "skeleton": [[0, 1]]
            }],
            "image_dir": "D:/imgs",
            "created_at": "2026-01-01T00:00:00",
            "last_used_at": "2026-01-02T00:00:00",
            "last_active_label_id": "l1",
            "last_active_image_index": 3,
            "last_active_image": "c.jpg",
            "last_active_draw_tool": "rectangle",
            "cloud_sync": true,
            "sync_predict": true
        }"##;
        let cfg: ProjectConfig = serde_json::from_str(json).unwrap();

        assert_eq!(cfg.image_dir, "D:/imgs");
        assert_eq!(cfg.last_active_image.as_deref(), Some("c.jpg"));
        assert!(cfg.cloud_sync && cfg.sync_predict);
        let label = &cfg.labels[0];
        let defs = label.keypoint_defs.as_ref().expect("关键点定义不能丢");
        assert_eq!(defs[0].name, "nose");
        assert_eq!(label.skeleton, Some(vec![[0, 1]]));

        // 再写出去就是 camelCase，且不再混老拼写
        let out = serde_json::to_string(&cfg).unwrap();
        assert!(out.contains("\"imageDir\"") && out.contains("\"keypointDefs\""));
        assert!(!out.contains("image_dir") && !out.contains("keypoint_defs"), "{out}");
    }

    /// 老的 records/*.json 同理：标注字段一个都不能读丢。
    #[test]
    fn legacy_snake_case_record_reads_intact() {
        let json = format!(
            r#"{{"version":1,"image_filename":"a.jpg","image_width":640,"image_height":480,
                "annotations":[{{"id":"x1","annotation_type":"pose","label_id":"l1",
                "points":{TRIANGLE},"locked":false,"hidden":true,"from_predict":true,
                "keypoints":[{{"x":1.0,"y":2.0,"visibility":2}},null],
                "group_id":"g2/g1"}}]}}"#
        );
        let rec: AnnotationRecord = serde_json::from_str(&json).unwrap();

        assert_eq!(rec.image_filename, "a.jpg");
        assert_eq!((rec.image_width, rec.image_height), (640, 480));
        let ann = &rec.annotations[0];
        assert_eq!(ann.annotation_type, "pose");
        assert_eq!(ann.label_id, "l1");
        assert!(ann.from_predict && ann.hidden);
        assert_eq!(ann.group_id.as_deref(), Some("g2/g1"));
        let kps = ann.keypoints.as_ref().expect("关键点不能丢");
        assert_eq!(kps.len(), 2, "空洞槽位要留住，否则后面的点整体前移");
        assert_eq!(kps[0].as_ref().unwrap().visibility, 2);
        assert!(kps[1].is_none());

        let out = serde_json::to_string(&rec).unwrap();
        assert!(out.contains("\"imageFilename\"") && out.contains("\"annotationType\""));
        assert!(!out.contains("image_filename") && !out.contains("annotation_type"), "{out}");
    }
}

#[cfg(test)]
mod deleted_tests {
    use super::*;

    /// 同一条取删除时刻较晚的，不同的取并集。合并幂等，来回推拉不会抖
    #[test]
    fn merge_unions_and_keeps_the_later_stamp() {
        let mut a = DeletedManifest::default();
        a.deleted
            .insert("a.jpg".into(), "2026-11-06T10:00:00.000Z".into());
        a.deleted
            .insert("b.jpg".into(), "2026-11-06T10:00:00.000Z".into());
        let mut b = DeletedManifest::default();
        b.deleted
            .insert("a.jpg".into(), "2026-11-06T09:00:00.000Z".into());
        b.deleted
            .insert("c.jpg".into(), "2026-11-06T09:00:00.000Z".into());

        a.merge(&b);
        assert_eq!(a.deleted["a.jpg"], "2026-11-06T10:00:00.000Z", "取较晚的");
        assert_eq!(a.deleted.len(), 3, "不同的各留各的");

        let before = a.deleted.clone();
        a.merge(&b);
        assert_eq!(a.deleted, before, "再合一次不该有变化");
    }

    /// 时间戳解析不出来时退回字典序，别整份合并失败
    #[test]
    fn merge_tolerates_an_unparseable_stamp() {
        let mut a = DeletedManifest::default();
        a.deleted.insert("a.jpg".into(), "later".into());
        let mut b = DeletedManifest::default();
        b.deleted.insert("a.jpg".into(), "earlier".into());

        a.merge(&b);
        assert_eq!(a.deleted["a.jpg"], "later");
    }

    /// 序列化顺序必须稳定：内容没变哈希却在变，台账会一直误报本地改过
    #[test]
    fn manifest_serialises_in_key_order() {
        let mut m = DeletedManifest::default();
        m.deleted.insert("b.jpg".into(), "t".into());
        m.deleted.insert("a.jpg".into(), "t".into());
        let s = serde_json::to_string(&m).unwrap();
        assert!(s.find("a.jpg").unwrap() < s.find("b.jpg").unwrap());
    }
}
