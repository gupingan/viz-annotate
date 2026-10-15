import type { ProjectConfig } from './project';

/** 二维坐标点 */
export interface Point {
  x: number;
  y: number;
}

/** 关键点实例（姿态估计用） */
export interface KeypointInstance {
  x: number;
  y: number;
  /** 可见性：0=不可见, 1=遮挡, 2=可见 */
  visibility: 0 | 1 | 2;
}

/** 标注对象 */
export interface Annotation {
  id: string;
  annotation_type:
    | 'rectangle'
    | 'polygon'
    | 'point'
    | 'line'
    | 'obb'
    | 'circle'
    | 'ellipse'
    | 'fixed_obb'
    | 'line_obb'
    | 'pose';
  label_id: string;
  /** 控制点数组：rectangle/pose 为对角两点，polygon 为顶点列表，point 为单点，line 为两端点 */
  points: Point[];
  /** 锁定/解锁 */
  locked: boolean;
  /** 显示/隐藏 */
  hidden?: boolean;
  /** 是否来自模型预测（辅助标注），用于区分人工标注和 AI 预测 */
  from_predict?: boolean;
  /**
   * 姿态关键点列表（仅 pose 类型），**按下标与 `keypoint_defs` 对齐**：
   * `keypoints[i]` 就是第 i 个定义的点，还没放的槽位是 `null`，可以中间有洞。
   *
   * 不能只存「已放的前 N 个」：那样未放置只能表示成尾巴，一旦把未放置的定义
   * 调到前面，别人的坐标就会整体前移顶到它的槽上（「加回来后 nose 顶掉了第二个点」）。
   * 空洞才是「缺哪个放哪个」的正确表达。
   *
   * 允许比 keypoint_defs 短 —— 尾部缺省与 `null` 同义，早期落盘的记录无需迁移。
   */
  keypoints?: (KeypointInstance | null)[];
  /**
   * 分组路径：从最外层组到最内层组的 ID 链，用 `/` 连接。
   *
   * 多条标注共享同一个值，表示它们在画布上被组合进同一个引擎 Group；值里有几段
   * 就说明嵌套了几层（`G/A` = 组 A 装在组 G 里）。只有一层组合时值就是那个组的 ID，
   * 所以早期落盘的记录无需迁移。ID 由 crypto.randomUUID() 产生，不含 `/`，分隔不撞车。
   *
   * 只用于还原组合关系——标注仍然扁平存储，导出（YOLO/COCO/VOC/CSV/JSON）不受影响。
   * pose 的 Group 是单条标注自身的容器，不是组合，因此不带这个字段。
   */
  group_id?: string;
}

/** 单张图片的标注记录（持久化到 project_dir/records/{stem}.json） */
export interface AnnotationRecord {
  /** 配置 schema 版本。0 = 版本化之前的老文件；由 Rust 侧维护，前端只读不写，因此构造时可不给 */
  version?: number;
  /** 图片文件名（不含路径） */
  image_filename: string;
  image_width: number;
  image_height: number;
  annotations: Annotation[];
}

/** 标签变更操作的返回结果 */
export interface LabelMutationResult {
  config: ProjectConfig;
  /** 受影响的标注数量 */
  affected_annotations: number;
}
