//! 报给模型的工具。
//!
//! 声明在这里，执行在前端：改动要走前端的命令层才能进撤销栈、才能刷新画布。
//! 这一层只管说清楚有哪几件工具、每件要哪条权限，跑完的结果由
//! `commands::agent` 回填。

use serde_json::json;

use crate::llm::wire::ToolSpec;
use crate::models::Permission;

/// 读一张图当前的标注。L0 只读，永远放行
pub const TOOL_ANNOTATION_READ: &str = "annotation_read";
/// 新增标注
pub const TOOL_ANNOTATION_ADD: &str = "annotation_add";
/// 改一条已有标注
pub const TOOL_ANNOTATION_PATCH: &str = "annotation_patch";
/// 删一条标注
pub const TOOL_ANNOTATION_REMOVE: &str = "annotation_remove";
/// 加一个标签
pub const TOOL_LABEL_ADD: &str = "label_add";
/// 改标签的名字或颜色
pub const TOOL_LABEL_RENAME: &str = "label_rename";
/// 删一个标签
pub const TOOL_LABEL_DELETE: &str = "label_delete";
/// 删图片，连它的标注记录一起
pub const TOOL_IMAGE_DELETE: &str = "image_delete";
/// 列出项目里的图片，文件名以这份为准
pub const TOOL_IMAGE_LIST: &str = "image_list";
/// 切到某张图，工作区跟着换
pub const TOOL_IMAGE_OPEN: &str = "image_open";
/// 触发一次云同步推送
pub const TOOL_SYNC_PUSH: &str = "sync_push";
/// 导出标注包
pub const TOOL_EXPORT_DATA: &str = "export_data";
/// 跑一遍辅助标注的推理
pub const TOOL_PREDICT_RUN: &str = "predict_run";
/// 撤掉一个回滚点
pub const TOOL_REVERT_CHANGES: &str = "revert_changes";

/// 一件工具要哪条权限。`None` 表示只读，不用问人。
///
/// 导出不算写操作：它只读标注、把包写进项目自己的 exports/ 目录，
/// 碰不到用户挑的位置，也就没什么要问的。
pub fn permission_of(name: &str) -> Option<Permission> {
    match name {
        TOOL_ANNOTATION_ADD | TOOL_ANNOTATION_PATCH | TOOL_ANNOTATION_REMOVE => {
            Some(Permission::EditAnnotations)
        }
        // 预测落下来的也是标注，与手画的走同一条权限
        TOOL_PREDICT_RUN => Some(Permission::EditAnnotations),
        TOOL_LABEL_ADD | TOOL_LABEL_RENAME | TOOL_LABEL_DELETE => Some(Permission::EditLabels),
        TOOL_IMAGE_DELETE => Some(Permission::DeleteImages),
        TOOL_SYNC_PUSH => Some(Permission::PushSync),
        TOOL_REVERT_CHANGES => Some(Permission::RevertChanges),
        _ => None,
    }
}

/// 界面上列工具用的一份声明。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    pub name: String,
    pub description: String,
    /// 要哪条权限的键。`None` 是只读，永远放行，界面上标 L0
    pub permission: Option<String>,
}

/// 工具清单的界面视图：名字、说明、要哪条权限。
///
/// 不带上线的 JSON Schema：界面只讲「这件工具是干什么的」，参数细节在说明里。
pub fn infos() -> Vec<ToolInfo> {
    specs()
        .into_iter()
        .map(|spec| ToolInfo {
            permission: permission_of(&spec.name).map(|p| p.key().to_string()),
            name: spec.name,
            description: spec.description,
        })
        .collect()
}

/// 动标注的四件工具都要认得 `image`：一次可以带好几张图，
/// 不写清楚就只能猜要动哪张。
fn image_prop() -> serde_json::Value {
    json!({
        "type": "string",
        "description": "图片文件名，逐字符照抄 image_list 查到的那一条。留空就是当前正在看的那张",
    })
}

fn point_schema() -> serde_json::Value {
    json!({
        "type": "object",
        "properties": {
            "x": {"type": "number", "description": "原图像素，左上角为原点，向右为正"},
            "y": {"type": "number", "description": "原图像素，左上角为原点，向下为正"},
        },
        "required": ["x", "y"],
    })
}

fn annotation_schema() -> serde_json::Value {
    json!({
        "type": "object",
        "properties": {
            "annotation_type": {
                "type": "string",
                "enum": ["rectangle", "polygon", "point", "line", "obb", "pose"],
                "description": "rectangle 与 pose 给对角两点，polygon 给顶点列表，point 给单点，line 给两端点，obb 给四个角点。pose 的这两点就是它的 bbox，只给 keypoints 会留下一条没有框的标注；两点横竖都要有跨度，坐标是原图像素不是 0~1",
            },
            "label_id": {"type": "string", "description": "标签 ID，先读项目配置拿到"},
            "points": {
                "type": "array",
                "items": point_schema(),
                "description": "每一项都是 {\"x\": 数字, \"y\": 数字} 对象，不是 [x, y]",
            },
            "keypoints": {
                "type": "array",
                "description": "只有 pose 要。按该标签关键点定义的顺序，没放的槽位填 null",
                "items": {
                    "type": ["object", "null"],
                    "properties": {
                        "x": {"type": "number"},
                        "y": {"type": "number"},
                        "visibility": {"type": "integer", "enum": [0, 1, 2], "description": "0=不可见 1=遮挡 2=可见"},
                    },
                    "required": ["x", "y"],
                },
            },
        },
        "required": ["annotation_type", "label_id", "points"],
    })
}

/// pose 的关键点定义与骨架连线。加标签、改标签都用它
fn pose_defs_props() -> serde_json::Value {
    json!({
        "keypoint_defs": {
            "type": "array",
            "description": "只有 pose 任务要。顺序即标注时 keypoints 的下标顺序。\
                            每个点都要给 x 与 y，照实物形状摆出来，预览画布靠它连出骨架长什么样",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "点名，比如 nose"},
                    "color": {"type": "string", "description": "十六进制颜色"},
                    "x": {
                        "type": "number",
                        "description": "预览里的位置，0~1，左上角是 (0,0)、x 向右。\
                                       照实物摆：人的头在上脚在下，鞋就是鞋帮在后鞋尖在前",
                    },
                    "y": {
                        "type": "number",
                        "description": "0~1，y 向下。跟 x 一起定这个点摆在哪",
                    },
                },
                "required": ["name"],
            },
        },
        "skeleton": {
            "type": "array",
            "description": "骨架连线，每对是 keypoint_defs 的下标",
            "items": {"type": "array", "items": {"type": "integer"}},
        },
    })
}

/// 标签那两件的入参。加标签要 name，改标签要 id，其余字段两件都收
fn label_input_schema() -> serde_json::Value {
    let mut props = serde_json::Map::from_iter([
        ("id".to_string(), json!({"type": "string", "description": "改的时候要，加的时候不用"})),
        ("name".to_string(), json!({"type": "string", "description": "显示名，可以重名"})),
        ("color".to_string(), json!({"type": "string", "description": "十六进制颜色，比如 #ef4444"})),
    ]);
    for (k, v) in pose_defs_props().as_object().unwrap() {
        props.insert(k.clone(), v.clone());
    }
    json!({"type": "object", "properties": props})
}

/// 工具表。顺序即模型看到的顺序。
pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: TOOL_ANNOTATION_READ.into(),
            description: "读一张图当前的全部标注，外加当前图上选中的标注。\
                          改任何东西之前都要先读一次。\
                          选中只活在当前图，切走就没了，所以它只在 image 与 \
                          current_image 是同一张时才算数"
                .into(),
            input_schema: json!({"type": "object", "properties": {"image": image_prop()}}),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_ADD.into(),
            description: "在图上新增标注。id 由系统生成，不要自己编。一次一张图用 annotations，\
                          一张图一套坐标、好几张一起标用 targets"
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(),
                    "annotations": {"type": "array", "items": annotation_schema()},
                    "targets": {
                        "type": "array",
                        "description": "多图各标各的。给了它就不要再给 annotations",
                        "items": {
                            "type": "object",
                            "properties": {
                                "image": image_prop(),
                                "annotations": {"type": "array", "items": annotation_schema()},
                            },
                            "required": ["annotations"],
                        },
                    },
                },
            }),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_PATCH.into(),
            description:
                "改一条标注的部分字段。expect 里填你读到的那份原值，对不上会被拒，那时重新读一次"
                    .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(),
                    "id": {"type": "string"},
                    "expect": {
                        "type": "object",
                        "description": "你读到的这条的原值，逐字段比对。键名照 annotation_read 返回的那份原样抄（label_id、annotation_type 这种 snake_case）。只放你在意的字段就够，例如只放 {\"label_id\": \"x\"}。数字按容差比，坐标不必逐位抄",
                    },
                    "set": {
                        "type": "object",
                        "description": "要改成什么，只写要动的字段。可改 annotation_type、label_id、\
                                        points、keypoints、locked、hidden、group_id，\
                                        键名与 annotation_read 返回的一致，别的写法一概不认",
                    },
                },
                "required": ["id", "expect", "set"],
            }),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_REMOVE.into(),
            description: "删掉一条标注".into(),
            input_schema: json!({
                "type": "object",
                "properties": {"image": image_prop(), "id": {"type": "string"}},
                "required": ["id"],
            }),
        },
        ToolSpec {
            name: TOOL_LABEL_ADD.into(),
            description: "加一个标签。返回新标签的 id，加标注时 label_id 就填它。\
                          pose 任务顺带把关键点定义一起给上"
                .into(),
            input_schema: label_input_schema(),
        },
        ToolSpec {
            name: TOOL_LABEL_RENAME.into(),
            description: "改标签的名字、颜色或关键点定义。只写要动的字段。\
                          要换关键点定义就得整份给，只给一部分会把别的点顶掉"
                .into(),
            input_schema: label_input_schema(),
        },
        ToolSpec {
            name: TOOL_LABEL_DELETE.into(),
            description: "删一个标签。delete_annotations 为真时连它名下的标注一起删，否则那些标注会变成没标签".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "delete_annotations": {"type": "boolean"},
                },
                "required": ["id"],
            }),
        },
        ToolSpec {
            name: TOOL_IMAGE_LIST.into(),
            description:
                "查项目里到底有哪些图片。要写文件名之前先查一次，照着返回的那条原样抄。\
                 要问「哪些图还没标」这类事就带上 with_status，一次问清，别逐张读过来"
                    .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "文件名的一部分。不给就列最前面那些",
                    },
                    "with_status": {
                        "type": "boolean",
                        "description": "带上就每张图多报标注条数与用到的标签 id",
                    },
                },
            }),
        },
        ToolSpec {
            name: TOOL_IMAGE_OPEN.into(),
            description: "把工作区切到某张图。只是换看哪张，不动标注".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(),
                    "index": {"type": "integer", "description": "第几张，从 0 数。给了 image 就不用它"},
                },
            }),
        },
        ToolSpec {
            name: TOOL_IMAGE_DELETE.into(),
            description: "删图片，连它名下的标注记录一起删。删了找不回来，回滚点也救不回图片本身"
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "images": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "要删的图片文件名，逐字符照抄 image_list 查到的那一条。没有默认值，不接受「全部」",
                    },
                },
                "required": ["images"],
            }),
        },
        ToolSpec {
            name: TOOL_SYNC_PUSH.into(),
            description: "把本地改动推到云同步的远端。没开同步时会直接说清楚".into(),
            input_schema: json!({"type": "object", "properties": {}}),
        },
        ToolSpec {
            name: TOOL_EXPORT_DATA.into(),
            description: "把标注导出成一个包，返回写出来的那个包的路径。\
                          不给 path 就落在项目的 exports/ 目录下；给了就得是绝对路径，\
                          已经存在的文件一律不覆盖"
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "format": {
                        "type": "string",
                        "enum": ["yolo", "coco", "voc", "csv", "json"],
                        "description": "导出成哪种格式",
                    },
                    "name": {"type": "string", "description": "包名，不给就叫 export"},
                    "path": {
                        "type": "string",
                        "description": "写到哪个 .zip，绝对路径。不给就落在项目的 exports/ 下",
                    },
                    "train_ratio": {
                        "type": "number",
                        "description": "yolo 独有，训练集占比，不给按 0.8",
                    },
                },
                "required": ["format"],
            }),
        },
        ToolSpec {
            name: TOOL_PREDICT_RUN.into(),
            description: "跑一遍辅助标注的推理，认出来的东西追加到图上。\
                          只追加不覆盖，人工标的原样留着。没配推理模型时会直接说清楚"
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(),
                    "images": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "一次跑好几张，逐字符照抄 image_list 查到的那些",
                    },
                },
            }),
        },
        ToolSpec {
            name: TOOL_REVERT_CHANGES.into(),
            description: "撤掉一个回滚点，把标注退回那一步动手之前的样子。\
                          不给 at 就撤最新的那个。图片本身找不回来，它只退标注"
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "at": {"type": "string", "description": "回滚点的时间，不给就撤最新的"},
                },
            }),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 三件写工具都要能查到权限，只读那件查不到
    #[test]
    fn only_the_writes_ask_for_a_permission() {
        assert_eq!(permission_of(TOOL_ANNOTATION_READ), None);
        for name in [
            TOOL_ANNOTATION_ADD,
            TOOL_ANNOTATION_PATCH,
            TOOL_ANNOTATION_REMOVE,
        ] {
            assert_eq!(
                permission_of(name),
                Some(Permission::EditAnnotations),
                "{name}"
            );
        }
    }

    /// 界面列工具用的那份：每件都有名字、说明，权限键要么没有要么对得上
    #[test]
    fn infos_cover_every_tool() {
        let keys = [
            "editAnnotations",
            "editLabels",
            "revertChanges",
            "deleteImages",
            "pushSync",
        ];
        let list = infos();
        assert_eq!(list.len(), specs().len());
        for info in &list {
            assert!(!info.name.is_empty() && !info.description.is_empty(), "{info:?}");
            if let Some(key) = &info.permission {
                assert!(keys.contains(&key.as_str()), "{} 认不出", key);
            }
        }
        let read = list.iter().find(|i| i.name == TOOL_ANNOTATION_READ).unwrap();
        assert_eq!(read.permission, None, "只读不该要权限");
    }

    /// 每件工具都要有 schema 与描述，缺一样模型就照着猜
    #[test]
    fn every_spec_is_complete() {
        for spec in specs() {
            assert!(!spec.name.is_empty());
            assert!(!spec.description.is_empty());
            assert_eq!(spec.input_schema["type"], "object");
        }
        assert_eq!(specs().len(), 14);
    }

    #[test]
    fn predict_runs_under_edit_annotations() {
        assert_eq!(permission_of(TOOL_PREDICT_RUN), Some(Permission::EditAnnotations));
    }

    /// 回滚走它自己的那条开关，不落到 editAnnotations 上
    #[test]
    fn revert_asks_for_revert_changes() {
        assert_eq!(
            permission_of(TOOL_REVERT_CHANGES),
            Some(Permission::RevertChanges)
        );
    }

    /// 导出只读标注、写进项目自己的 exports/，不用问人；切图更是只是换看哪张
    #[test]
    fn export_and_open_need_no_permission() {
        assert_eq!(permission_of(TOOL_EXPORT_DATA), None);
        assert_eq!(permission_of(TOOL_IMAGE_OPEN), None);
    }

    /// 自选路径是这一件的正事，schema 里得有
    #[test]
    fn export_takes_an_explicit_path() {
        let spec = specs()
            .into_iter()
            .find(|s| s.name == TOOL_EXPORT_DATA)
            .unwrap();
        assert_eq!(spec.input_schema["properties"]["path"]["type"], "string");
    }

    /// 标签那两件都要认得 pose 的关键点定义，不然只能建哑标签
    #[test]
    fn label_tools_carry_the_pose_definitions() {
        for name in [TOOL_LABEL_ADD, TOOL_LABEL_RENAME] {
            let spec = specs().into_iter().find(|s| s.name == name).unwrap();
            assert!(spec.input_schema["properties"]["keypoint_defs"].is_object(), "{name}");
            assert!(spec.input_schema["properties"]["skeleton"].is_object(), "{name}");
        }
    }

    /// 查图片是只读的，不用问人
    #[test]
    fn image_list_needs_no_permission() {
        assert_eq!(permission_of(TOOL_IMAGE_LIST), None);
    }

    /// 动标注的四件都要能按文件名指定，一次带好几张图时不能只认当前那张
    #[test]
    fn annotation_tools_all_take_an_image_name() {
        for name in [
            TOOL_ANNOTATION_READ,
            TOOL_ANNOTATION_ADD,
            TOOL_ANNOTATION_PATCH,
            TOOL_ANNOTATION_REMOVE,
        ] {
            let spec = specs().into_iter().find(|s| s.name == name).unwrap();
            assert_eq!(
                spec.input_schema["properties"]["image"]["type"], "string",
                "{name}"
            );
        }
    }

    /// 删图与推送各有各的权限，不能都落到 editAnnotations 上
    #[test]
    fn image_delete_and_sync_push_ask_for_their_own_permissions() {
        assert_eq!(
            permission_of(TOOL_IMAGE_DELETE),
            Some(Permission::DeleteImages)
        );
        assert_eq!(permission_of(TOOL_SYNC_PUSH), Some(Permission::PushSync));
    }

    /// 删图必须点名，没有默认值
    #[test]
    fn image_delete_requires_an_explicit_list() {
        let spec = specs()
            .into_iter()
            .find(|s| s.name == TOOL_IMAGE_DELETE)
            .unwrap();
        assert_eq!(spec.input_schema["required"][0], "images");
    }

    /// 标签那三件走 editLabels，跟改标注不是一条权限
    #[test]
    fn label_tools_ask_for_edit_labels() {
        for name in [TOOL_LABEL_ADD, TOOL_LABEL_RENAME, TOOL_LABEL_DELETE] {
            assert_eq!(permission_of(name), Some(Permission::EditLabels), "{name}");
        }
    }

    /// patch 必须带 expect：读后再写就靠它比对
    #[test]
    fn patch_requires_an_expect_block() {
        let patch = specs()
            .into_iter()
            .find(|s| s.name == TOOL_ANNOTATION_PATCH)
            .unwrap();
        assert_eq!(patch.input_schema["required"][1], "expect");
    }
}
