/// 数据模型模块。
///
/// 按业务领域拆分为三个子模块：
/// - `settings` — 应用全局设置、工作区配置、快捷键、主题、语言
/// - `project`  — 项目配置、标签定义、标注记录、标注对象、坐标点
/// - `predict`  — 辅助标注推理配置、推理结果
///
/// 所有类型通过本模块统一 re-export，外部使用 `crate::models::*` 即可。

mod settings;
mod project;
mod predict;

pub use settings::*;
pub use project::*;
pub use predict::*;
