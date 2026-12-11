/// Agent 配置与本机会话命令
pub mod agent;
/// 导出命令（YOLO/COCO/VOC/CSV/JSON 与工程包）
pub mod export;
/// 删除文件
pub mod file;
/// 图片命令（列表、读取、尺寸、缩略图、导入）
pub mod image;
/// 模型包登记命令（增删改查、环境检查、载入与卸载）
pub mod modelpack;
/// 辅助标注推理命令（ONNX、Python 脚本、Ultralytics 云、分割模型）
pub mod predict;
/// 项目命令（CRUD、标注记录、标签）
pub mod project;
/// 交互式分割命令（魔法棒、Agent 取点）
pub mod segment;
/// 应用设置命令（读取、保存、迁移数据目录）
pub mod settings;
/// 云同步命令
pub mod sync;
