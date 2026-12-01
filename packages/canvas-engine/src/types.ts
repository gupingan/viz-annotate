/**
 * @viz-annotate/canvas-engine — 公共类型定义
 */

// ---------------------------------------------------------------------------
// 几何基础类型
// ---------------------------------------------------------------------------

/** 二维向量（坐标/方向） */
export interface Vector2d {
  x: number;
  y: number;
}

/** 轴对齐矩形 */
export interface IRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 有向包围盒（OBB） */
export interface IOBB {
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** 旋转角度（弧度） */
  angle: number;
}

// ---------------------------------------------------------------------------
// 视口/变换
// ---------------------------------------------------------------------------

/** 视口变换状态 */
export interface ViewportState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

// ---------------------------------------------------------------------------
// 场景图节点配置
// ---------------------------------------------------------------------------

/** 节点公共配置 */
export interface NodeConfig {
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  /** 旋转角度（弧度） */
  rotation?: number;
  /** 变换原点偏移 */
  offsetX?: number;
  offsetY?: number;
  opacity?: number;
  visible?: boolean;
  /** 是否参与事件检测 */
  listening?: boolean;
  name?: string;
  id?: string;
  draggable?: boolean;
}

/** 容器配置（继承 Node 配置） */
export interface ContainerConfig extends NodeConfig {
  clipX?: number;
  clipY?: number;
  clipWidth?: number;
  clipHeight?: number;
}

/** Group 交互配置 */
export interface GroupConfig {
  /** 是否启用组合/取消组合快捷键（默认 true） */
  enabled?: boolean;
}

/**
 * 指针模式配置。
 * - 'separated'（默认）：PointerTool 独立处理指针交互，其他工具只管绘制
 * - 'coupled'：所有工具共享 PointerMode，右键=万能指针，左键=handle优先
 */
export type PointerModeConfig = 'separated' | 'coupled';

/** 快捷键覆盖：动作名 → 键组合字符串（覆盖内置默认值） */
export type KeyBindings = Record<string, string>;

/**
 * 尺寸值：数值 = 固定像素，字符串 = 百分比（如 "100%" 表示容器的 100%）
 * 仅在提供 container 时支持百分比。
 */
export type SizeValue = number | string;

/**
 * 后渲染钩子：场景图画完之后在最上层叠加一层，不改场景图（网格、骨架线、悬浮光晕…）。
 *
 * `ctx` 已重置为单位矩阵，要按世界坐标画就自己 `setTransform` 合并视口变换
 * （见 {@link drawGrid}）。
 */
export type PostRenderFn = (
  ctx: CanvasRenderingContext2D,
  vp: { scale: number; offsetX: number; offsetY: number },
) => void;

/** Stage 配置 */
export interface StageConfig extends ContainerConfig {
  /** 挂载的 DOM 容器或 CSS 选择器 */
  container: HTMLElement | string;
  /** 画布宽度：数值 = 固定像素，字符串如 "100%" = 容器百分比 */
  width: SizeValue;
  /** 画布高度：数值 = 固定像素，字符串如 "100%" = 容器百分比 */
  height: SizeValue;
  /** 像素比（默认取 window.devicePixelRatio） */
  pixelRatio?: number;
  /** Group 交互配置 */
  groupConfig?: GroupConfig;
  /** 指针模式（默认 'separated'） */
  pointerMode?: PointerModeConfig;
  /** 快捷键覆盖（actionName → combo） */
  keyBindings?: KeyBindings;
  /** 光标映射（覆盖默认上下文光标） */
  cursorMap?: import('./interaction/CursorManager').CursorMap;
  /** 辅助十字线配置 */
  auxiliary?: import('./interaction/Auxiliary').AuxiliaryConfig;
  /** 撤销重做最大步数（默认 100） */
  undoStackSize?: number;
  /** resize 锚点尺寸（像素，默认 6） */
  resizeHandleSize?: number;
  /** 类名角标基准字号（屏幕像素，默认 12）。形状小到托不住时角标会自动缩小 */
  labelFontSize?: number;
}

/** Layer 配置 */
export interface LayerConfig extends ContainerConfig {
  /** 绘制前是否清空画布 */
  clearBeforeDraw?: boolean;
}

/** 形状公共配置 */
export interface ShapeConfig extends NodeConfig {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  dash?: number[];
  dashOffset?: number;
  /** hover 时是否显示名称 tooltip（默认 false） */
  showTooltip?: boolean;
  /** 常驻名称标签（客户端矩形左上角，默认 false）。文字取 name()，标签区域同属形状命中区 */
  showLabel?: boolean;
  /** 自定义场景渲染函数（完全控制渲染逻辑时使用） */
  sceneFunc?: (ctx: CanvasRenderingContext2D, shape: unknown) => void;
  /** 自定义命中渲染函数 */
  hitFunc?: (ctx: CanvasRenderingContext2D, shape: unknown) => void;
}

/** Rect 形状配置 */
export interface RectConfig extends ShapeConfig {
  width: number;
  height: number;
  cornerRadius?: number;
}

/** Polygon 形状配置 */
export interface PolygonConfig extends ShapeConfig {
  points: Vector2d[];
  /** 是否闭合（默认 true） */
  closed?: boolean;
}

/** Line 形状配置 */
export interface LineConfig extends ShapeConfig {
  points: Vector2d[];
}

/** Point 形状配置（单点标记） */
export interface PointConfig extends ShapeConfig {
  /** 标记半径（默认 5） */
  radius?: number;
  /** 可见性：0=隐藏（空心环）、1=遮挡（半透明）、2=可见（实心，默认） */
  visibility?: 0 | 1 | 2;
}

/** Circle 形状配置 */
export interface CircleConfig extends ShapeConfig {
  radius: number;
}

/** NumberBadge 形状配置（序号标记：圆形 + 数字） */
export interface NumberBadgeConfig extends CircleConfig {
  /** 序号数字 */
  number: number;
  /** 文字颜色（默认 '#ffffff'） */
  textColor?: string;
  /** 字体大小（默认自动：max(8, radius * 0.85)） */
  fontSize?: number;
}

/** Ellipse 形状配置 */
export interface EllipseConfig extends ShapeConfig {
  radiusX: number;
  radiusY: number;
}

/** Text 形状配置 */
export interface TextConfig extends ShapeConfig {
  text: string;
  fontSize?: number;
  fontFamily?: string;
  /** 内边距（AABB 扩展，默认 2） */
  padding?: number;
}

// ---------------------------------------------------------------------------
// Resize 策略接口
// ---------------------------------------------------------------------------

/** resize handle 光标方向（8 向，与 CSS resize 光标关键字一一对应） */
export type HandleCursorDir = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/** resize handle 信息 */
export interface ResizeHandleInfo {
  pos: HandlePosition;
  x: number;
  y: number;
  /**
   * handle 的 resize 轴指向哪个方位，用于挑选方向性光标。
   *
   * 只有方向随几何旋转而变的 handle（如 OBB 的四个角）才需要提供：
   * 提供后光标按它选，否则按 pos 查方向表，查不到时取无方向的回退上下文。
   * 轴是双向的，`se` 和 `nw` 表示同一条对角线，可任选其一。
   */
  dir?: HandleCursorDir;
}

/** resize 快照（拖拽开始时的几何状态） */
export interface ResizeSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  radiusX: number;
  radiusY: number;
  fontSize: number;
  points: Vector2d[];
}

/**
 * Resize 策略接口 — 形状自声明 resize 行为。
 *
 * 每个形状通过 `getResizeStrategy()` 返回自己的策略实现。
 * ResizeHandleManager 只做调度，不感知具体形状类型。
 *
 * `shape` 参数运行时是具体 Shape 实例（Circle、Rect 等），
 * 此处声明为 `any` 是因为策略由形状自身实现，天然知道自己的类型，
 * 内部访问私有属性无需额外转换。外部调用方（ResizeHandleManager）
 * 传入的始终是 Shape 实例，类型安全由调用链保证。
 */
export interface ResizeStrategy {
  /** 获取 resize handle 的世界坐标列表 */
  getHandles(shape: any): ResizeHandleInfo[];
  /** 创建几何快照 */
  createSnapshot(shape: any): ResizeSnapshot;
  /** 应用 resize（修改 shape 的几何属性） */
  applyResize(
    shape: any,
    handle: HandlePosition,
    startMouse: Vector2d,
    currentMouse: Vector2d,
    snap: ResizeSnapshot,
  ): void;
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

/** 引擎事件对象 */
export interface CanvasEvent<TTarget = unknown> {
  type: string;
  target: TTarget;
  currentTarget: TTarget;
  /** 原始 DOM 事件 */
  evt: MouseEvent | PointerEvent | WheelEvent;
  pointerId: number;
  cancelBubble: boolean;
  /** 鼠标在世界坐标中的位置 */
  worldPos: Vector2d;
  /** 鼠标在屏幕坐标中的位置 */
  screenPos: Vector2d;
  /**
   * 事件是否由真实用户交互产生。
   * InputManager 触发的事件为 true，程序调用 node.fire() 为 false。
   */
  isTrusted: boolean;
  /** 自定义事件数据（如 SelectionChangeEvent，非 DOM 事件时使用） */
  data?: unknown;
}

/** 事件处理器 */
export type CanvasEventHandler<T = unknown> = (evt: CanvasEvent<T>) => void;

// ---------------------------------------------------------------------------
// 交互工具
// ---------------------------------------------------------------------------

/** 交互工具名称 */
export type ToolName =
  | 'pointer'
  | 'rectangle'
  | 'polygon'
  | 'point'
  | 'line'
  | 'fixed_rect'
  | 'fixed_obb'
  | 'line_obb'
  | 'obb'
  | 'pose'
  | 'order'
  | 'text'
  | 'circle'
  | 'ellipse';

/** resize handle 位置标识 */
export type HandlePosition =
  'tl' | 'tc' | 'tr' | 'ml' | 'mr' | 'bl' | 'bc' | 'br' | 'start' | 'end' | 'rotate' | `p${number}`;

// ---------------------------------------------------------------------------
// 动画
// ---------------------------------------------------------------------------

/** 缓动函数 */
export type EasingFunction = (t: number) => number;

/** 动画配置 */
export interface AnimationConfig {
  /** 时长（毫秒） */
  duration: number;
  /** 缓动函数（默认 linear） */
  easing?: EasingFunction;
  /** 每帧回调，progress ∈ [0, 1] */
  onUpdate: (progress: number) => void;
  /** 完成回调 */
  onComplete?: () => void;
}
