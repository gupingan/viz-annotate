//! 报给模型的工具。
//!
//! 声明在这里，执行在前端：改动要走前端的命令层才能进撤销栈、才能刷新画布。
//! 这一层只管说清楚有哪几件工具、每件要哪条权限，跑完的结果由
//! `commands::agent` 回填。

use serde_json::json;

use crate::llm::wire::ToolSpec;
use crate::models::{Locale, Permission};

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
/// 按概念切出图里的实例，逐条落成标注
pub const TOOL_SEGMENT_IMAGE: &str = "segment_image";
/// 数一数图里有几个某个概念的实例
pub const TOOL_COUNT_INSTANCES: &str = "count_instances";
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
        TOOL_PREDICT_RUN | TOOL_SEGMENT_IMAGE => Some(Permission::EditAnnotations),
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

/// 界面语言决定说明取哪一份，与模型收到的那条同源。
fn zh_locale() -> bool {
    matches!(crate::persist::load_settings().locale, Locale::ZhCn)
}

/// 当前界面语言下的工具清单。
///
/// 不带上线的 JSON Schema：界面只讲「这件工具是干什么的」，参数细节在说明里。
pub fn infos() -> Vec<ToolInfo> {
    infos_for(zh_locale())
}

/// 指定语言的那份清单。
pub fn infos_for(zh: bool) -> Vec<ToolInfo> {
    specs_for(zh)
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
fn image_prop(zh: bool) -> serde_json::Value {
    json!({
        "type": "string",
        "description": (if zh {
            "图片文件名，逐字符照抄 image_list 查到的那一条。留空就是当前正在看的那张"
        } else {
            "Image file name, copied character by character from the image_list entry. Empty means the image on screen"
        }),
    })
}

/// 分割那两件工具要的概念短语。
fn prompt_prop(zh: bool) -> serde_json::Value {
    json!({
        "type": "string",
        "description": (if zh {
            "一次只写一个概念短语，例如 person / 红细胞。多个概念要分开各调一次：person and bus 这种写法只会匹配到其中一个"
        } else {
            "One concept phrase per call, e.g. person / red blood cell. Ask once per concept — something like \"person and bus\" only matches one of them"
        }),
    })
}

/// 新标注用哪个标签。留空就是拿概念短语当标签名。
fn label_prop(zh: bool) -> serde_json::Value {
    json!({
        "type": "string",
        "description": (if zh {
            "新标注用的标签名。留空就拿概念短语当标签名，标签不存在会新建；pose 项目建出来的标签没有关键点槽，要在这些框上放关键点就先用 label_add 带着关键点定义建好"
        } else {
            "Label name for the new annotations. Empty uses the concept prompt, and an unknown name creates the label. In a pose project the new label comes with no keypoint slots, so create it with label_add and keypoint definitions first when you want to place keypoints on these boxes"
        }),
    })
}

fn images_prop(zh: bool) -> serde_json::Value {
    json!({
        "type": "array",
        "items": {"type": "string"},
        "description": (if zh {
            "一次跑好几张，逐字符照抄 image_list 查到的那些"
        } else {
            "Several images in one run, copied character by character from the image_list entries"
        }),
    })
}

fn point_schema(zh: bool) -> serde_json::Value {
    json!({
        "type": "object",
        "properties": {
            "x": {"type": "number", "description": (if zh {
                "原图像素，左上角为原点，向右为正"
            } else {
                "Pixel in the original image, origin at the top-left, growing right"
            })},
            "y": {"type": "number", "description": (if zh {
                "原图像素，左上角为原点，向下为正"
            } else {
                "Pixel in the original image, origin at the top-left, growing down"
            })},
        },
        "required": ["x", "y"],
    })
}

fn annotation_schema(zh: bool) -> serde_json::Value {
    json!({
        "type": "object",
        "properties": {
            "annotation_type": {
                "type": "string",
                "enum": ["rectangle", "polygon", "point", "line", "obb", "pose"],
                "description": (if zh {
                    "rectangle 与 pose 给对角两点，polygon 给顶点列表，point 给单点，line 给两端点，obb 给四个角点。pose 的这两点就是它的 bbox，只给 keypoints 会留下一条没有框的标注；两点横竖都要有跨度，坐标是原图像素不是 0~1"
                } else {
                    "rectangle and pose take the two diagonal corners, polygon its vertex list, point a single point, line both ends, obb the four corners. For pose those two points are its bbox: keypoints alone leave an annotation with no box. The corners must span both axes, and coordinates are original-image pixels, not 0~1"
                }),
            },
            "label_id": {"type": "string", "description": (if zh {
                "标签 ID，先读项目配置拿到"
            } else {
                "Label id, taken from the label table of this project"
            })},
            "points": {
                "type": "array",
                "items": point_schema(zh),
                "description": (if zh {
                    "每一项都是 {\"x\": 数字, \"y\": 数字} 对象，不是 [x, y]"
                } else {
                    "Every item is a {\"x\": number, \"y\": number} object, not [x, y]"
                }),
            },
            "keypoints": {
                "type": "array",
                "description": (if zh {
                    "只有 pose 要。按该标签关键点定义的顺序，没放的槽位填 null"
                } else {
                    "Only pose needs it. Ordered as that label's keypoint definitions, with null in the slots you did not place"
                }),
                "items": {
                    "type": ["object", "null"],
                    "properties": {
                        "x": {"type": "number"},
                        "y": {"type": "number"},
                        "visibility": {"type": "integer", "enum": [0, 1, 2], "description": (if zh {
                            "0=不可见 1=遮挡 2=可见"
                        } else {
                            "0=absent 1=occluded 2=visible"
                        })},
                    },
                    "required": ["x", "y"],
                },
            },
        },
        "required": ["annotation_type", "label_id", "points"],
    })
}

/// pose 的关键点定义与骨架连线。加标签、改标签都用它
fn pose_defs_props(zh: bool) -> serde_json::Value {
    json!({
        "keypoint_defs": {
            "type": "array",
            "description": (if zh {
                "只有 pose 任务要。顺序即标注时 keypoints 的下标顺序。每个点都要给 x 与 y，照实物形状摆出来，预览画布靠它连出骨架长什么样"
            } else {
                "Only pose tasks need it. The order is the index order of keypoints when annotating. Each point takes an x and a y placed like the real object, and the preview canvas draws the skeleton from them"
            }),
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": (if zh {
                        "点名，比如 nose"
                    } else {
                        "Point name, such as nose"
                    })},
                    "color": {"type": "string", "description": (if zh {
                        "十六进制颜色"
                    } else {
                        "Hex color"
                    })},
                    "x": {
                        "type": "number",
                        "description": (if zh {
                            "预览里的位置，0~1，左上角是 (0,0)、x 向右。照实物摆：人的头在上脚在下，鞋就是鞋帮在后鞋尖在前"
                        } else {
                            "Where it sits in the preview, 0~1, origin at (0,0) with x growing right. Place it like the real object: a head above the feet, a shoe with the heel behind the toe"
                        }),
                    },
                    "y": {
                        "type": "number",
                        "description": (if zh {
                            "0~1，y 向下。跟 x 一起定这个点摆在哪"
                        } else {
                            "0~1, growing down. With x it fixes where the point sits"
                        }),
                    },
                },
                "required": ["name"],
            },
        },
        "skeleton": {
            "type": "array",
            "description": (if zh {
                "骨架连线，每对是 keypoint_defs 的下标"
            } else {
                "Skeleton edges. Each pair holds indexes into keypoint_defs"
            }),
            "items": {"type": "array", "items": {"type": "integer"}},
        },
    })
}

/// 标签那两件的入参。加标签要 name，改标签要 id，其余字段两件都收
fn label_input_schema(zh: bool) -> serde_json::Value {
    let mut props = serde_json::Map::from_iter([
        ("id".to_string(), json!({"type": "string", "description": (if zh {
            "改的时候要，加的时候不用"
        } else {
            "Needed to change an existing label, not to add one"
        })})),
        ("name".to_string(), json!({"type": "string", "description": (if zh {
            "显示名，可以重名"
        } else {
            "Display name. Duplicates are allowed"
        })})),
        ("color".to_string(), json!({"type": "string", "description": (if zh {
            "十六进制颜色，比如 #ef4444"
        } else {
            "Hex color, such as #ef4444"
        })})),
    ]);
    for (k, v) in pose_defs_props(zh).as_object().unwrap() {
        props.insert(k.clone(), v.clone());
    }
    json!({"type": "object", "properties": props})
}

/// 当前界面语言下的工具表。
pub fn specs() -> Vec<ToolSpec> {
    specs_for(zh_locale())
}

/// 指定语言的工具表，顺序即模型看到的顺序。
///
/// 说明有两份：`zh` 取中文，否则英文。界面列的与模型收的是同一次取到的那一份，
/// 切语言两边一起变，不会出现界面翻好了而模型还读旧文案。
pub fn specs_for(zh: bool) -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: TOOL_ANNOTATION_READ.into(),
            description: (if zh {
                "读一张图当前的全部标注，外加当前图上选中的标注。改任何东西之前都要先读一次。选中只活在当前图，切走就没了，所以它只在 image 与 current_image 是同一张时才算数"
            } else {
                "Read every annotation on an image, plus what is selected on the current one. Read once before changing anything. The selection lives only on the current image and is gone after you switch, so it counts only when image and current_image are the same image"
            })
                .into(),
            input_schema: json!({"type": "object", "properties": {"image": image_prop(zh)}}),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_ADD.into(),
            description: (if zh {
                "在图上新增标注。id 由系统生成，不要自己编。一次一张图用 annotations，一张图一套坐标、好几张一起标用 targets"
            } else {
                "Add annotations to an image. The system generates the id, never invent one. Use annotations for one image, and targets when several images each carry their own coordinates"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(zh),
                    "annotations": {"type": "array", "items": annotation_schema(zh)},
                    "targets": {
                        "type": "array",
                        "description": (if zh {
                            "多图各标各的。给了它就不要再给 annotations"
                        } else {
                            "Each image annotated on its own. When you give this, do not give annotations as well"
                        }),
                        "items": {
                            "type": "object",
                            "properties": {
                                "image": image_prop(zh),
                                "annotations": {"type": "array", "items": annotation_schema(zh)},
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
                (if zh {
                    "改一条标注的部分字段。expect 里填你读到的那份原值，对不上会被拒，那时重新读一次。标注锁着时只有 locked 和 hidden 能改"
                } else {
                    "Change some fields of one annotation. Put the values you read into expect: a mismatch is refused, and then you read again. While an annotation is locked only locked and hidden can change"
                })
                    .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(zh),
                    "id": {"type": "string"},
                    "expect": {
                        "type": "object",
                        "description": (if zh {
                            "你读到的这条的原值，逐字段比对。键名照 annotation_read 返回的那份原样抄（label_id、annotation_type 这种 snake_case）。只放你在意的字段就够，例如只放 {\"label_id\": \"x\"}。数字按容差比，坐标不必逐位抄"
                        } else {
                            "The original values you read for this annotation, compared field by field. Copy key names straight from what annotation_read returned (snake_case such as label_id, annotation_type). Only the fields you care about need to be there, for instance just {\"label_id\": \"x\"}. Numbers compare with a tolerance, so coordinates need not be copied digit for digit"
                        }),
                    },
                    "set": {
                        "type": "object",
                        "description": (if zh {
                            "要改成什么，只写要动的字段。可改 annotation_type、label_id、points、keypoints、locked、hidden、group_id，键名与 annotation_read 返回的一致，别的写法一概不认"
                        } else {
                            "What to change, listing only the fields that move. Accepted: annotation_type, label_id, points, keypoints, locked, hidden, group_id. Key names match what annotation_read returns, and nothing else is recognized"
                        }),
                    },
                },
                "required": ["id", "expect", "set"],
            }),
        },
        ToolSpec {
            name: TOOL_ANNOTATION_REMOVE.into(),
            description: (if zh {
                "删掉一条标注"
            } else {
                "Delete one annotation"
            }).into(),
            input_schema: json!({
                "type": "object",
                "properties": {"image": image_prop(zh), "id": {"type": "string"}},
                "required": ["id"],
            }),
        },
        ToolSpec {
            name: TOOL_LABEL_ADD.into(),
            description: (if zh {
                "加一个标签。返回新标签的 id，加标注时 label_id 就填它。pose 任务顺带把关键点定义一起给上"
            } else {
                "Add a label. Returns the new label id, which is what label_id takes when you add annotations. For pose tasks, hand over the keypoint definitions in the same call"
            })
                .into(),
            input_schema: label_input_schema(zh),
        },
        ToolSpec {
            name: TOOL_LABEL_RENAME.into(),
            description: (if zh {
                "改标签的名字、颜色或关键点定义。只写要动的字段。要换关键点定义就得整份给，只给一部分会把别的点顶掉"
            } else {
                "Change a label's name, color or keypoint definitions. List only the fields you change. Replacing keypoint definitions takes the whole list: a partial one drops the points you left out"
            })
                .into(),
            input_schema: label_input_schema(zh),
        },
        ToolSpec {
            name: TOOL_LABEL_DELETE.into(),
            description: (if zh {
                "删一个标签。delete_annotations 为真时连它名下的标注一起删，否则那些标注会变成没标签"
            } else {
                "Delete a label. With delete_annotations true the annotations under it go too, otherwise they are left without a label"
            }).into(),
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
                (if zh {
                    "查项目里到底有哪些图片。要写文件名之前先查一次，照着返回的那条原样抄。要问「哪些图还没标」这类事就带上 with_status，一次问清，别逐张读过来"
                } else {
                    "List which images the project actually has. Look once before writing a file name, and copy the entry it returns. For questions such as which images are still unannotated, pass with_status and settle it in one call instead of reading image by image"
                })
                    .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": (if zh {
                            "文件名的一部分。不给就列最前面那些"
                        } else {
                            "A part of the file name. Without it the first entries are listed"
                        }),
                    },
                    "with_status": {
                        "type": "boolean",
                        "description": (if zh {
                            "带上就每张图多报标注条数与用到的标签 id"
                        } else {
                            "When set, every image also reports its annotation count and the label ids it uses"
                        }),
                    },
                },
            }),
        },
        ToolSpec {
            name: TOOL_IMAGE_OPEN.into(),
            description: (if zh {
                "把工作区切到某张图。只是换看哪张，不动标注"
            } else {
                "Switch the workspace to an image. Only changes which one is on screen, no annotation is touched"
            }).into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(zh),
                    "index": {"type": "integer", "description": (if zh {
                        "第几张，从 0 数。给了 image 就不用它"
                    } else {
                        "Which image, counted from 0. Ignored once image is given"
                    })},
                },
            }),
        },
        ToolSpec {
            name: TOOL_IMAGE_DELETE.into(),
            description: (if zh {
                "删图片，连它名下的标注记录一起删。删了找不回来，回滚点也救不回图片本身"
            } else {
                "Delete images along with the annotation records under them. Deleted images do not come back, and a rollback point cannot restore the image itself"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "images": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (if zh {
                            "要删的图片文件名，逐字符照抄 image_list 查到的那一条。没有默认值，不接受「全部」"
                        } else {
                            "File names of the images to delete, copied character by character from the image_list entries. There is no default and no all"
                        }),
                    },
                },
                "required": ["images"],
            }),
        },
        ToolSpec {
            name: TOOL_SYNC_PUSH.into(),
            description: (if zh {
                "把本地改动推到云同步的远端。没开同步时会直接说清楚"
            } else {
                "Push local changes to the cloud sync remote. When syncing is off the result says so plainly"
            }).into(),
            input_schema: json!({"type": "object", "properties": {}}),
        },
        ToolSpec {
            name: TOOL_EXPORT_DATA.into(),
            description: (if zh {
                "把标注导出成一个包，返回写出来的那个包的路径。不给 path 就落在项目的 exports/ 目录下；给了就得是绝对路径，已经存在的文件一律不覆盖"
            } else {
                "Export the annotations as a package and return the path it was written to. Without path it lands in the project's exports/ directory; with one it must be absolute, and an existing file is never overwritten"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "format": {
                        "type": "string",
                        "enum": ["yolo", "coco", "voc", "csv", "json"],
                        "description": (if zh {
                            "导出成哪种格式"
                        } else {
                            "Which format to export as"
                        }),
                    },
                    "name": {"type": "string", "description": (if zh {
                        "包名，不给就叫 export"
                    } else {
                        "Package name, export when omitted"
                    })},
                    "path": {
                        "type": "string",
                        "description": (if zh {
                            "写到哪个 .zip，绝对路径。不给就落在项目的 exports/ 下"
                        } else {
                            "Which .zip to write, as an absolute path. Without it the package lands in the project's exports/"
                        }),
                    },
                    "train_ratio": {
                        "type": "number",
                        "description": (if zh {
                            "yolo 独有，训练集占比，不给按 0.8"
                        } else {
                            "Yolo only: the training share, 0.8 when omitted"
                        }),
                    },
                },
                "required": ["format"],
            }),
        },
        ToolSpec {
            name: TOOL_PREDICT_RUN.into(),
            description: (if zh {
                "跑一遍辅助标注的推理，认出来的东西追加到图上。只追加不覆盖，人工标的原样留着。没配推理模型时会直接说清楚"
            } else {
                "Run assisted annotation inference and append what it recognizes to the image. It appends instead of overwriting, so hand-made annotations stay as they are. With no inference model configured the result says so"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "image": image_prop(zh),
                    "images": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (if zh {
                            "一次跑好几张，逐字符照抄 image_list 查到的那些"
                        } else {
                            "Several images in one run, copied character by character from the image_list entries"
                        }),
                    },
                },
            }),
        },
        ToolSpec {
            name: TOOL_SEGMENT_IMAGE.into(),
            description: (if zh {
                "按概念短语找出图里的所有实例，逐条落成该任务类型的标注：detect 落外接矩形、segment 落轮廓、obb 落最小外接旋转矩形、pose 落外接框当人体框。只追加不覆盖，人工标的原样留着。它同时是定位手段：pose 项目先用它拿准框，再用 annotation_add 在框里放关键点；obb 折出来的四个角就是旋转框本身。没配分割模型不会中断会话，改用 predict_run 或自己读坐标走 annotation_add"
            } else {
                "Find every instance of a concept and append each one in this project's annotation type: detect gets the bounding box, segment the outline, obb the tight rotated box, pose the bounding box as the body box. It appends instead of overwriting, so hand-made annotations stay as they are. It doubles as a locator: in a pose project take the tight box first, then place keypoints inside it with annotation_add; for obb the four folded corners are the rotated box itself. Without a segmentation model the session is not interrupted, so fall back to predict_run or read coordinates yourself and use annotation_add"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "prompt": prompt_prop(zh),
                    "label": label_prop(zh),
                    "image": image_prop(zh),
                    "images": images_prop(zh),
                },
                "required": ["prompt"],
            }),
        },
        ToolSpec {
            name: TOOL_COUNT_INSTANCES.into(),
            description: (if zh {
                "数一数图里有几个这个概念的实例，不动任何标注。想知道要不要动手，先用这件问一遍。没配分割模型时会直接说清楚"
            } else {
                "Count how many instances of a concept the image contains, without touching any annotation. Ask this one first when deciding whether to act. With no segmentation model configured the result says so"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "prompt": prompt_prop(zh),
                    "image": image_prop(zh),
                    "images": images_prop(zh),
                },
                "required": ["prompt"],
            }),
        },
        ToolSpec {
            name: TOOL_REVERT_CHANGES.into(),
            description: (if zh {
                "撤掉一个回滚点，把标注退回那一步动手之前的样子。不给 at 就撤最新的那个。图片本身找不回来，它只退标注"
            } else {
                "Undo one rollback point, returning the annotations to how they looked before that step. Without at it undoes the newest one. It rolls back annotations only, deleted images do not come back"
            })
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "at": {"type": "string", "description": (if zh {
                        "回滚点的时间，不给就撤最新的"
                    } else {
                        "The rollback point's timestamp, the newest one is undone without it"
                    })},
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
        let list = infos_for(false);
        assert_eq!(list.len(), specs_for(false).len());
        for info in &list {
            assert!(!info.name.is_empty() && !info.description.is_empty(), "{info:?}");
            if let Some(key) = &info.permission {
                assert!(keys.contains(&key.as_str()), "{} 认不出", key);
            }
        }
        let read = list.iter().find(|i| i.name == TOOL_ANNOTATION_READ).unwrap();
        assert_eq!(read.permission, None, "只读不该要权限");
    }

    /// 界面工具页列的就是这一串，改工具清单先改这里，别让新工具悄悄缺席
    #[test]
    fn tool_names_are_pinned() {
        let mut names: Vec<String> = infos_for(true).into_iter().map(|i| i.name).collect();
        names.sort();
        assert_eq!(
            names,
            [
                "annotation_add",
                "annotation_patch",
                "annotation_read",
                "annotation_remove",
                "count_instances",
                "export_data",
                "image_delete",
                "image_list",
                "image_open",
                "label_add",
                "label_delete",
                "label_rename",
                "predict_run",
                "revert_changes",
                "segment_image",
                "sync_push",
            ]
        );
    }

    /// 每件工具都要有 schema 与描述，缺一样模型就照着猜
    #[test]
    fn every_spec_is_complete() {
        for spec in specs_for(false) {
            assert!(!spec.name.is_empty());
            assert!(!spec.description.is_empty());
            assert_eq!(spec.input_schema["type"], "object");
        }
        assert_eq!(specs_for(false).len(), 16);
    }

    #[test]
    fn predict_runs_under_edit_annotations() {
        assert_eq!(permission_of(TOOL_PREDICT_RUN), Some(Permission::EditAnnotations));
    }

    /// 切掩码落标注要问人，只数个数不用
    #[test]
    fn segment_edits_but_counting_is_readonly() {
        assert_eq!(
            permission_of(TOOL_SEGMENT_IMAGE),
            Some(Permission::EditAnnotations)
        );
        assert_eq!(permission_of(TOOL_COUNT_INSTANCES), None);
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
        let spec = specs_for(false)
            .into_iter()
            .find(|s| s.name == TOOL_EXPORT_DATA)
            .unwrap();
        assert_eq!(spec.input_schema["properties"]["path"]["type"], "string");
    }

    /// 标签那两件都要认得 pose 的关键点定义，不然只能建哑标签
    #[test]
    fn label_tools_carry_the_pose_definitions() {
        for name in [TOOL_LABEL_ADD, TOOL_LABEL_RENAME] {
            let spec = specs_for(false).into_iter().find(|s| s.name == name).unwrap();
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
            let spec = specs_for(false).into_iter().find(|s| s.name == name).unwrap();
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
        let spec = specs_for(false)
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
        let patch = specs_for(false)
            .into_iter()
            .find(|s| s.name == TOOL_ANNOTATION_PATCH)
            .unwrap();
        assert_eq!(patch.input_schema["required"][1], "expect");
    }

    /// 说明有两份。漏一种语言会让那半边界面读到另一种，或读到空
    #[test]
    fn both_locales_carry_their_own_descriptions() {
        let of = |zh: bool| {
            specs_for(zh)
                .into_iter()
                .map(|s| (s.name, s.description))
                .collect::<Vec<_>>()
        };
        let zh = of(true);
        let en = of(false);
        assert_eq!(zh.len(), 16);
        assert_eq!(en.len(), 16);
        for ((zname, z), (ename, e)) in zh.iter().zip(&en) {
            assert_eq!(zname, ename);
            assert!(!z.is_empty() && !e.is_empty(), "{zname}");
            assert_ne!(z, e, "{zname} 两份文案一模一样");
        }
    }

    /// schema 里的字段说明也分两种语言，模型与界面读同一份
    #[test]
    fn schemas_carry_the_locale_descriptions() {
        for zh in [true, false] {
            let read = specs_for(zh)
                .into_iter()
                .find(|s| s.name == TOOL_ANNOTATION_READ)
                .unwrap();
            let text = read.input_schema["properties"]["image"]["description"]
                .as_str()
                .unwrap();
            assert!(!text.is_empty());
            assert_eq!(text.chars().next().unwrap().is_ascii(), !zh, "{text}");
        }
    }
}
