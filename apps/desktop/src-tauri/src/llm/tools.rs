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

/// 一件工具要哪条权限。`None` 表示只读，不用问人。
pub fn permission_of(name: &str) -> Option<Permission> {
    match name {
        TOOL_ANNOTATION_ADD | TOOL_ANNOTATION_PATCH | TOOL_ANNOTATION_REMOVE => {
            Some(Permission::EditAnnotations)
        }
        _ => None,
    }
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
        },
        "required": ["annotation_type", "label_id", "points"],
    })
}

/// 工具表。顺序即模型看到的顺序。
pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: TOOL_ANNOTATION_READ.into(),
            description: "读这张图当前的全部标注。改任何东西之前都要先读一次".into(),
            input_schema: json!({"type": "object", "properties": {}}),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_ADD.into(),
            description: "在这张图上新增标注。id 由系统生成，不要自己编".into(),
            input_schema: json!({
                "type": "object",
                "properties": {"annotations": {"type": "array", "items": annotation_schema()}},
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
                    "id": {"type": "string"},
                    "expect": {
                        "type": "object",
                        "description": "你读到的这条的原值，逐字段比对。例如 {\"label_id\": \"x\", \"points\": [...]}",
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
                "properties": {"id": {"type": "string"}},
                "required": ["id"],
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

    /// 每件工具都要有 schema 与描述，缺一样模型就照着猜
    #[test]
    fn every_spec_is_complete() {
        for spec in specs() {
            assert!(!spec.name.is_empty());
            assert!(!spec.description.is_empty());
            assert_eq!(spec.input_schema["type"], "object");
        }
        assert_eq!(specs().len(), 4);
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
