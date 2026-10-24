//! 云同步：本地与云端之间的形态转换、同步清单、台账和拉取。
//!
//! | 模块      | 职责                 |
//! |---------|--------------------|
//! | `store`   | 远端存储的抽象面，各同步方式实现它  |
//! | `webdav`  | WebDAV 实现          |
//! | `remote`  | 本地结构与云端结构互转         |
//! | `targets` | 同步清单：本地枚举、远端反解析     |
//! | `state`   | 同步台账，记录上次同步的 etag  |
//! | `pull`    | 拉取编排               |
//!
//! 字段同步范围：
//!
//! 1. 密钥（api_key 等）随配置上云，可撤销。
//! 2. 本机路径（image_dir、model_path、python_*）不上云。
//! 3. WebDAV 凭据不上云。
//!
//! `remote`、`targets`、`state` 不含网络代码，可脱离 Tauri 单测。

pub mod conflicts;
pub mod pull;
pub mod push;
pub mod remote;
pub mod state;
pub mod store;
pub mod targets;
pub mod webdav;

pub use pull::PullReport;
pub use store::RemoteStore;
