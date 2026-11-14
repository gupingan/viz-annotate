/// Agent 配置与本机会话命令
pub mod agent;
/// 导出命令（YOLO/COCO/VOC/CSV/JSON，逻辑委托给 export/ 子模块）
pub mod export;
/// 文件操作命令（删除）
pub mod file;
/// 图片文件操作命令（列表、读取）
pub mod image;
/// 辅助标注推理命令（ONNX 模型加载、推理）
pub mod predict;
/// 项目管理命令（CRUD、标注记录、标签管理）
pub mod project;
/// 应用设置命令（读取、保存、迁移）
pub mod settings;
/// 云同步命令
pub mod sync;
