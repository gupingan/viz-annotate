//! 报给模型的工具。
//!
//! 声明在这里，**执行在前端**：改动要走前端的命令层才能进撤销栈、才能刷新画布。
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
/// 列出项目里的图片，用来把文件名问准
pub const TOOL_IMAGE_LIST: &str = "image_list";
/// 触发一次云同步推送
pub const TOOL_SYNC_PUSH: &str = "sync_push";

/// 一件工具要哪条权限。`None` 表示只读，不用问人。
pub fn permission_of(name: &str) -> Option<Permission> {
    match name {
        TOOL_ANNOTATION_ADD | TOOL_ANNOTATION_PATCH | TOOL_ANNOTATION_REMOVE => {
            Some(Permission::EditAnnotations)
        }
        TOOL_LABEL_ADD | TOOL_LABEL_RENAME | TOOL_LABEL_DELETE => Some(Permission::EditLabels),
        TOOL_IMAGE_DELETE => Some(Permission::DeleteImages),
        TOOL_SYNC_PUSH => Some(Permission::PushSync),
        _ => None,
    }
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
                "description": "rectangle 与 pose 给对角两点，polygon 给顶点列表，point 给单点，line 给两端点，obb 给四个角点",
            },
            "label_id": {"type": "string", "description": "标签 ID，先读项目配置拿到"},
            "points": {"type": "array", "items": point_schema()},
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

/// 工具表。顺序即模型看到的顺序。
pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: TOOL_ANNOTATION_READ.into(),
            description: "读一张图当前的全部标注。改任何东西之前都要先读一次".into(),
            input_schema: json!({"type": "object", "properties": {"image": image_prop()}}),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_ADD.into(),
            description: "在一张图上新增标注。id 由系统生成，不要自己编".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(),
                    "annotations": {"type": "array", "items": annotation_schema()},
                },
                "required": ["annotations"],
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
                        "description": "你读到的这条的原值，逐字段比对。只放你在意的字段就够，例如只放 {\"label_id\": \"x\"}。数字按容差比，坐标不必逐位抄",
                    },
                    "set": {"type": "object", "description": "要改成什么，只写要动的字段"},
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
            description: "加一个标签。返回新标签的 id，加标注时 label_id 就填它".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "显示名，可以重名"},
                    "color": {"type": "string", "description": "十六进制颜色，比如 #ef4444"},
                },
                "required": ["name"],
            }),
        },
        ToolSpec {
            name: TOOL_LABEL_RENAME.into(),
            description: "改标签的名字或颜色。只写要动的字段".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "name": {"type": "string"},
                    "color": {"type": "string"},
                },
                "required": ["id"],
            }),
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
                "查项目里到底有哪些图片。要写文件名之前先查一次，照着返回的那条原样抄"
                    .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "文件名的一部分。不给就列最前面那些",
                    },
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

    /// 每件工具都要有 schema 与描述，缺一样模型就照着猜
    #[test]
    fn every_spec_is_complete() {
        for spec in specs() {
            assert!(!spec.name.is_empty());
            assert!(!spec.description.is_empty());
            assert_eq!(spec.input_schema["type"], "object");
        }
        assert_eq!(specs().len(), 10);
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

    /// 删图必须点名，没有默认值，模型不能顺手把整批图一起删了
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
