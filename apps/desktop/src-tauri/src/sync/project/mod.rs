//! 项目内容的同步：cfg.json、predict.json 与 records/ 的推拉。
//!
//! | 模块       | 职责                 |
//! |----------|--------------------|
//! | `push`     | 推送编排               |
//! | `pull`     | 拉取编排               |
//! | `targets`  | 同步清单：本地枚举、远端反解析     |
//! | `state`    | 同步台账，记录上次同步的 etag  |
//! | `conflicts` | 覆盖前留下的副本           |
//!
//! 项目身份看目录名，云端目录名必须等于 cfg 里的 id，核验在 [`crate::sync::check_remote_id`]。

pub mod conflicts;
pub mod deletes;
pub mod pull;
pub mod push;
pub mod state;
pub mod targets;

pub use pull::{PullReport, RemoteProject, list_remote_projects, pull_project};
pub use push::{PushReport, auto_push_project, push_project};
