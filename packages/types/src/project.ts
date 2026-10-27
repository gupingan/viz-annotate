export type Task = 'detect' | 'segment' | 'pose' | 'obb' | 'other';

/** 关键点定义（姿态估计用） */
export interface KeypointDef {
  /** 关键点名称（如 "nose", "left_eye"） */
  name: string;
  /** 关键点颜色（十六进制） */
  color: string;
  /** 在骨架编辑画布中的 X 坐标（归一化 0~1） */
  x?: number;
  /** 在骨架编辑画布中的 Y 坐标（归一化 0~1） */
  y?: number;
}

/** 标签定义 */
export interface LabelDef {
  id: string;
  name: string;
  /** 十六进制颜色值 */
  color: string;
  /** 关键点定义列表（仅 pose 任务使用），顺序即标注顺序 */
  keypoint_defs?: KeypointDef[];
  /** 骨架连接（仅 pose 任务使用），每对为 keypoint_defs 的索引 */
  skeleton?: [number, number][];
}

export interface ProjectConfig {
  /** 配置 schema 版本。0 = 版本化之前的老文件；由 Rust 侧维护，前端只读不写，因此构造时可不给 */
  version?: number;
  /** 项目 ID，即目录名。增删改查一律用它，落盘后不再变 */
  id: string;
  /** 项目显示名，允许重名。只是标签，改它不碰目录也不碰云端 */
  name: string;
  task: Task;
  labels: LabelDef[];
  /** 图片源目录路径 */
  image_dir: string;
  created_at: string;
  last_used_at?: string;
  /** 上次激活的标签 ID（用于恢复工作状态） */
  last_active_label_id?: string;
  /** 上次浏览的图片索引（用于恢复工作状态） */
  last_active_image_index?: number;
  /**
   * 上次浏览的图片文件名。
   *
   * 恢复时**以它为准**：索引只在图片列表一成不变时才对得上，外部增删任何一张
   * 都会让它错位到别的图上。文件名没了（被删/改名）才退回索引。
   */
  last_active_image?: string;
  /** 上次使用的绘图工具（用于恢复工作状态） */
  last_active_draw_tool?: string;
  /**
   * 本机是否参与云同步。默认关闭。
   *
   * 只在本机生效，不随配置上云：关闭状态无法通过同步传播。
   */
  cloud_sync: boolean;
  /** predict.json 参不参与云同步。默认关闭，且以 cloud_sync 为前提 */
  sync_predict: boolean;
}
