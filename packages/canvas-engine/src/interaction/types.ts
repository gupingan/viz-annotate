import type { ViewportController } from './ViewportController';
import type { SelectionManager } from './SelectionManager';
import type { Stage } from '../core/Stage';
import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';
import type { HitTestManager } from '../hittest/HitTestManager';
import type { Vector2d, ShapeConfig, GroupConfig } from '../types';

// ============================================================================
// 工具系统类型定义
// ============================================================================

/**
 * 工具公共选项（所有工具构造函数可接收）。
 * 上层应用在实例化工具时传入，工具内部用于默认绘形状。
 *
 * @typeParam T - 形状 Config 类型，约束 shapeConfig 的返回类型。
 *   工具构造函数指定具体类型（如 `ToolOptions<RectConfig>`），
 *   上层调用时可省略，TS 从 shapeConfig 返回值自动推断。
 */
export interface ToolOptions<T extends ShapeConfig = ShapeConfig> {
  /** 形状图层：工具完成后自动添加形状到此图层 */
  shapeLayer?: Container;
  /**
   * 形状配置工厂：每次创建形状时调用，返回样式/属性。
   * 返回类型被约束为对应形状 Config 的子集，提供完整类型提示。
   */
  shapeConfig?: () => Partial<T>;
}

/**
 * 工具事件：工具收到的鼠标/键盘事件信息。
 * 由 InputManager 产生，通过 ToolManager 传递给工具。
 */
export interface ToolEvent {
  /** 原始 DOM 事件 */
  evt: MouseEvent | PointerEvent | WheelEvent;
  /** 鼠标在世界坐标中的位置 */
  worldPos: Vector2d;
  /** 鼠标在 canvas 逻辑坐标中的位置 */
  screenPos: Vector2d;
  /** 指针 ID */
  pointerId: number;
  /** 是否由真实用户交互产生 */
  isTrusted: boolean;
}

/**
 * 工具上下文：提供引擎能力给工具使用。
 * 每次鼠标事件时创建，传递给工具的 onMouseDown/onMouseMove/onMouseUp。
 */
export interface ToolContext {
  /** 当前触发的事件 */
  event: ToolEvent;
  /** 当前活动的工具名称 */
  toolName: string;
  /** 视口控制器 */
  viewport: ViewportController;
  /** 选择管理器 */
  selection: SelectionManager;
  /** 场景图根节点 */
  stage: Stage;
  /** 命中测试管理器 */
  hitTest: HitTestManager;
  /** 事件命中的 Shape（可能为 null） */
  target: Shape | null;
  /** Group 交互配置 */
  groupConfig: GroupConfig;
  /** 请求重绘 */
  requestRender(): void;
  /** 触发场景变化事件（通知上层持久化等） */
  emitSceneEvent(event: import('./SceneEvent').SceneEvent): void;
}

/**
 * 工具配置：上层应用注入的参数（如固定尺寸矩形的宽高、锚点等）。
 * 使用 Record 允许每个工具定义自己的配置结构。
 */
export type ToolConfig = Record<string, unknown>;

/**
 * 交互工具接口。
 *
 * 每个工具实现此接口，通过 ToolManager 注册和切换。
 * 工具方法在 InputManager 派发事件时由 ToolManager 调用。
 */
export interface IInteractionTool {
  /** 工具名称（唯一标识） */
  readonly name: string;

  /**
   * 工具快捷键声明（可选）。
   * 工具激活时自动注册到 KeyboardShortcutManager，失活时自动注销。
   *
   * 值为函数时：直接作为 handler 执行。
   * 值为字符串时：查找内置动作的 handler（如 `'delete'` → 内置删除动作）。
   *
   * @example
   * ```ts
   * keyBindings = {
   *   'delete': (e) => { this.removeSelected(); return true; },  // 函数：直接执行
   *   'ctrl+g': 'group',                                         // 字符串：引用内置 group 动作
   * };
   * ```
   */
  readonly keyBindings?: Record<string, string | ((e: KeyboardEvent) => boolean | void)>;

  /** 工具被激活时调用 */
  onActivate?(): void;
  /** 工具被停用时调用 */
  onDeactivate?(): void;

  /** 鼠标按下 */
  onMouseDown(ctx: ToolContext): void;
  /** 鼠标移动 */
  onMouseMove(ctx: ToolContext): void;
  /** 鼠标抬起 */
  onMouseUp(ctx: ToolContext): void;
  /** 双击 */
  onDblClick?(ctx: ToolContext): void;
  /**
   * 双击被别处吃掉（如在选中多边形边上插顶点）时调用。
   * 双击本身就是两次 mousedown，画图工具已经收下了点，要在这里撤掉。
   */
  onForeignDblClick?(ctx: ToolContext): void;

  /** 键盘按下（canvas 获得焦点时触发） */
  onKeyDown?(e: KeyboardEvent, ctx: ToolContext): void;
  /** 键盘释放 */
  onKeyUp?(e: KeyboardEvent, ctx: ToolContext): void;

  /** 取消当前操作（Escape 触发） */
  cancel?(): void;
  /** 是否正在操作中（如正在拖拽、正在绘制） */
  isActive(): boolean;

  /**
   * 绘制工具预览（每帧调用，在 Stage.draw() 之后）。
   * 直接操作 canvas context 绘制虚线/预览矩形/handle 等，不创建临时 Shape。
   * @param ctx 场景 canvas 的 2D context（已应用 viewport 变换）
   * @param info 视口信息 + stage + selection 引用
   */
  drawPreview?(
    ctx: CanvasRenderingContext2D,
    info: {
      scale: number;
      offsetX: number;
      offsetY: number;
      stage: Stage;
      selection: SelectionManager;
    },
  ): void;

  /** 更新工具配置 */
  setConfig?(config: ToolConfig): void;
}
