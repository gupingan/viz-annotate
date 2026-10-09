import type { Point, Annotation } from './annotation';

/** 可用的绘图工具类型 */
export type DrawTool =
  | 'rectangle' // 矩形标注
  | 'polygon' // 多边形标注
  | 'point' // 点标注
  | 'line' // 线段标注
  | 'fixed_rect' // 固定尺寸矩形
  | 'obb' // 旋转矩形（四边形）
  | 'circle' // 圆形
  | 'ellipse' // 椭圆
  | 'fixed_obb' // 固定尺寸旋转矩形
  | 'line_obb' // 线段旋转矩形
  | 'pose'; // 姿态标注（bbox + 关键点）

/** resize 锚点的位置标识（矩形九宫格方位 / 线段端点 / 多边形顶点） */
export type HandlePosition =
  | 'tl' // top-left
  | 'tc' // top-center
  | 'tr' // top-right
  | 'ml' // middle-left
  | 'mr' // middle-right
  | 'bl' // bottom-left
  | 'bc' // bottom-center
  | 'br' // bottom-right
  | 'start' // line-start-point
  | 'end' // line-end-point
  | 'rotate' // obb rotation handle
  | `p${number}`; // polygon-point

/** 画布的视图变换状态（缩放 + 平移偏移） */
export interface Transform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** 绘图过程中的临时状态 */
export interface DrawState {
  tool: DrawTool;
  isDrawing: boolean;
  startPoint: Point | null;
  currentPoint: Point | null;
  /** 多边形模式下已放置的顶点列表 */
  polygonPoints: Point[];
}

/** 拖拽交互的完整状态 */
export interface DragState {
  active: boolean;
  type: 'move' | 'resize' | 'box-select' | 'pan';
  startMouse: Point;
  /** resize 操作开始时的标注快照 */
  startAnnotation?: Annotation;
  /** move 操作开始时，每个选中标注的点数组快照 */
  startPoints?: Point[][];
  /** resize 操作的锚点位置 */
  handle?: HandlePosition;
  /** 被命中标注的 ID */
  hitId?: string;
  /** 命中时该标注是否已被选中（用于判断 toggle 行为） */
  hitWasSelected?: boolean;
  /** 框选模式的起止坐标（世界坐标） */
  boxStart?: Point;
  boxEnd?: Point;
  /** pan 操作开始时的画布偏移量 */
  panStartOffset?: Point;
}

/** 命中测试结果 */
export interface HitResult {
  annotation: Annotation;
  distance: number;
}
