import { Vector2 } from '../math/Vector2';
import { Matrix3 } from '../math/Matrix3';
import { nextInstanceId } from '../utils/IdGenerator';
import type { Container } from './Container';
import type { NodeConfig, CanvasEvent, CanvasEventHandler } from '../types';

/**
 * Node — 场景图节点基类
 *
 * 所有场景图对象（Container, Shape, Layer, Group, Stage）都继承自 Node。
 * 职责：属性存储、变换缓存、父子关系、基础事件。
 */
export abstract class Node {
  // ---------------------------------------------------------------------------
  // 实例标识
  // ---------------------------------------------------------------------------

  /** 唯一实例 ID（自增整数，内部使用） */
  readonly _id: number;

  // ---------------------------------------------------------------------------
  // 属性
  // ---------------------------------------------------------------------------

  private _x: number = 0;
  private _y: number = 0;
  private _scaleX: number = 1;
  private _scaleY: number = 1;
  private _rotation: number = 0;
  private _offsetX: number = 0;
  private _offsetY: number = 0;
  private _opacity: number = 1;
  private _visible: boolean = true;
  private _listening: boolean = true;
  private _name: string = '';
  private _idAttr: string = '';
  private _draggable: boolean = false;
  private _customAttrs: Map<string, unknown> = new Map();

  /** 批量 z-index 操作标志：为 true 时 zIndex 方法不触发事件，由外层统一触发。目前无调用方置位 */
  static suppressZEvent = false;

  // ---------------------------------------------------------------------------
  // 父引用
  // ---------------------------------------------------------------------------

  /** 父容器（null 表示未挂载到场景图） */
  parent: Node | null = null;

  // ---------------------------------------------------------------------------
  // 变换缓存
  // ---------------------------------------------------------------------------

  /** 本地变换缓存（dirty 时为 null） */
  private _localTransform: Matrix3 | null = null;
  /** 绝对变换缓存（dirty 时为 null） */
  private _absoluteTransform: Matrix3 | null = null;

  // ---------------------------------------------------------------------------
  // 事件存储
  // ---------------------------------------------------------------------------

  private _eventListeners: Map<string, CanvasEventHandler[]> = new Map();

  // ---------------------------------------------------------------------------
  // 构造
  // ---------------------------------------------------------------------------

  constructor(config?: NodeConfig) {
    this._id = nextInstanceId();
    if (!config) return;
    if (config.x !== undefined) this._x = config.x;
    if (config.y !== undefined) this._y = config.y;
    if (config.scaleX !== undefined) this._scaleX = config.scaleX;
    if (config.scaleY !== undefined) this._scaleY = config.scaleY;
    if (config.rotation !== undefined) this._rotation = config.rotation;
    if (config.offsetX !== undefined) this._offsetX = config.offsetX;
    if (config.offsetY !== undefined) this._offsetY = config.offsetY;
    if (config.opacity !== undefined) this._opacity = config.opacity;
    if (config.visible !== undefined) this._visible = config.visible;
    if (config.listening !== undefined) this._listening = config.listening;
    if (config.name !== undefined) this._name = config.name;
    if (config.id !== undefined) this._idAttr = config.id;
    if (config.draggable !== undefined) this._draggable = config.draggable;
  }

  // ---------------------------------------------------------------------------
  // 属性访问器（getter/setter 模式）
  // ---------------------------------------------------------------------------

  /** 获取或设置节点在父坐标系中的 X 位置 */
  x(): number;
  x(val: number): this;
  x(val?: number): number | this {
    if (val === undefined) return this._x;
    if (val === this._x) return this;
    this._x = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置节点在父坐标系中的 Y 位置 */
  y(): number;
  y(val: number): this;
  y(val?: number): number | this {
    if (val === undefined) return this._y;
    if (val === this._y) return this;
    this._y = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置 X 方向缩放比例（默认 1） */
  scaleX(): number;
  scaleX(val: number): this;
  scaleX(val?: number): number | this {
    if (val === undefined) return this._scaleX;
    if (val === this._scaleX) return this;
    this._scaleX = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置 Y 方向缩放比例（默认 1） */
  scaleY(): number;
  scaleY(val: number): this;
  scaleY(val?: number): number | this {
    if (val === undefined) return this._scaleY;
    if (val === this._scaleY) return this;
    this._scaleY = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置旋转角度（弧度，默认 0） */
  rotation(): number;
  rotation(val: number): this;
  rotation(val?: number): number | this {
    if (val === undefined) return this._rotation;
    if (val === this._rotation) return this;
    this._rotation = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置变换原点 X 偏移量（默认 0） */
  offsetX(): number;
  offsetX(val: number): this;
  offsetX(val?: number): number | this {
    if (val === undefined) return this._offsetX;
    if (val === this._offsetX) return this;
    this._offsetX = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置变换原点 Y 偏移量（默认 0） */
  offsetY(): number;
  offsetY(val: number): this;
  offsetY(val?: number): number | this {
    if (val === undefined) return this._offsetY;
    if (val === this._offsetY) return this;
    this._offsetY = val;
    this._markTransformDirty();
    return this;
  }

  /** 获取或设置透明度（0~1 范围，越界值会被钳制，默认 1） */
  opacity(): number;
  opacity(val: number): this;
  opacity(val?: number): number | this {
    if (val === undefined) return this._opacity;
    this._opacity = Math.max(0, Math.min(1, val));
    return this;
  }

  /** 获取或设置节点是否可见（不可见时跳过渲染，默认 true） */
  visible(): boolean;
  visible(val: boolean): this;
  visible(val?: boolean): boolean | this {
    if (val === undefined) return this._visible;
    this._visible = val;
    return this;
  }

  /** 获取或设置节点是否参与事件命中检测（不监听时跳过 hitCanvas 渲染，默认 true） */
  listening(): boolean;
  listening(val: boolean): this;
  listening(val?: boolean): boolean | this {
    if (val === undefined) return this._listening;
    this._listening = val;
    return this;
  }

  /**
   * 自身与祖先链是否都参与命中检测（可交互）。
   *
   * `listening(false)` 在本引擎里就是画布只读（业务层把 `locked` 投影成它），
   * 所以命中检测、框选、拖动、删除必须共用这一个口径 —— 各处各写一遍迟早漏一处，
   * 漏掉的表现是「先选中再加锁」的形状还能被拖走或删掉。
   *
   * 刻意不含 `visible`：隐藏的形状点不中（命中那一步会因 visible 被跳过），
   * 但已经在选中的隐藏形状仍应可操作，否则「隐藏之后想删」就没有路了。
   */
  isInteractive(): boolean {
    for (let node: Node | null = this; node; node = node.parent) {
      if (!node.listening()) return false;
    }
    return true;
  }

  /** 获取或设置节点名称（可用于按名称查找节点，默认空字符串） */
  name(): string;
  name(val: string): this;
  name(val?: string): string | this {
    if (val === undefined) return this._name;
    this._name = val;
    return this;
  }

  /** 获取或设置节点用户自定义 ID（用于 DOM-style 查询，与内部 _id 不同） */
  id(): string;
  id(val: string): this;
  id(val?: string): string | this {
    if (val === undefined) return this._idAttr;
    this._idAttr = val;
    return this;
  }

  /** 获取自定义属性 */
  getAttr<T = unknown>(key: string): T | undefined {
    return this._customAttrs.get(key) as T | undefined;
  }

  /** 设置自定义属性（返回 this 支持链式调用） */
  setAttr(key: string, value: unknown): this {
    this._customAttrs.set(key, value);
    return this;
  }

  /** 默认 false。引擎和宿主都没有读取方，交互层不看它；toJSON 也不落盘 */
  draggable(): boolean;
  draggable(val: boolean): this;
  draggable(val?: boolean): boolean | this {
    if (val === undefined) return this._draggable;
    this._draggable = val;
    return this;
  }

  // ---------------------------------------------------------------------------
  // 变换
  // ---------------------------------------------------------------------------

  /**
   * 获取本地变换矩阵（相对于父节点）。
   *
   * 变换顺序：translate(x, y) → rotate(rotation) → scale(scaleX, scaleY) → translate(-offsetX, -offsetY)
   * 这与 CanvasRenderingContext2D 的标准变换顺序一致。
   */
  getTransform(): Matrix3 {
    if (this._localTransform) return this._localTransform;
    this._localTransform = Matrix3.identity()
      .translate(this._x, this._y)
      .rotate(this._rotation)
      .scale(this._scaleX, this._scaleY)
      .translate(-this._offsetX, -this._offsetY);
    return this._localTransform;
  }

  /**
   * 获取绝对变换矩阵（从根节点级联计算）。
   * 带缓存，仅在 dirty 时重算。
   */
  getAbsoluteTransform(): Matrix3 {
    if (this._absoluteTransform) return this._absoluteTransform;
    if (!this.parent) {
      this._absoluteTransform = this.getTransform();
    } else {
      this._absoluteTransform = this.parent.getAbsoluteTransform().multiply(this.getTransform());
    }
    return this._absoluteTransform;
  }

  /** 获取绝对位置（考虑父链变换） */
  getAbsolutePosition(): Vector2 {
    return this.getAbsoluteTransform().getTranslation();
  }

  /** 设置绝对位置（反算本地坐标） */
  setAbsolutePosition(pos: Vector2): this {
    if (!this.parent) {
      this.x(pos.x);
      this.y(pos.y);
      return this;
    }
    const parentAbs = this.parent.getAbsoluteTransform().invert();
    const local = parentAbs.transform(pos);
    this.x(local.x);
    this.y(local.y);
    return this;
  }

  /** 标记本地变换需要重算（级联清除子树缓存） */
  _markTransformDirty(): void {
    this._localTransform = null;
    this._absoluteTransform = null;
    // 级联：如果有子节点（Container），清除其绝对变换缓存
    if ('children' in this) {
      const children = (this as unknown as Container).children;
      for (const child of children) {
        child._markTransformDirty();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 场景图操作
  // ---------------------------------------------------------------------------

  /** 获取该节点在父容器中的索引；未挂载返回 -1 */
  zIndex(): number {
    if (!this.parent) return -1;
    const siblings = (this.parent as Container).children;
    return siblings ? siblings.indexOf(this) : -1;
  }

  /** 移到同级最前面（最后绘制，视觉上最前） */
  moveToTop(): void {
    if (!this.parent) return;
    const siblings = (this.parent as Container).children;
    if (!siblings) return;
    const idx = siblings.indexOf(this);
    if (idx < 0) return;
    siblings.splice(idx, 1);
    siblings.push(this);
    if (!Node.suppressZEvent)
      this.fire('zIndexChange', {
        data: { type: 'zIndexChange', detail: { shapeIds: [String(this._id)] } },
      });
  }

  /** 移到同级最后面（最先绘制，视觉上最后） */
  moveToBottom(): void {
    if (!this.parent) return;
    const siblings = (this.parent as Container).children;
    if (!siblings) return;
    const idx = siblings.indexOf(this);
    if (idx < 0) return;
    siblings.splice(idx, 1);
    siblings.unshift(this);
    if (!Node.suppressZEvent)
      this.fire('zIndexChange', {
        data: { type: 'zIndexChange', detail: { shapeIds: [String(this._id)] } },
      });
  }

  /** 上移一层（与下一个兄弟节点交换位置）。已在最顶层时无操作。 */
  moveUp(): void {
    if (!this.parent) return;
    const siblings = (this.parent as Container).children;
    if (!siblings) return;
    const idx = siblings.indexOf(this);
    if (idx < 0 || idx >= siblings.length - 1) return;
    siblings[idx] = siblings[idx + 1]!;
    siblings[idx + 1] = this;
    if (!Node.suppressZEvent)
      this.fire('zIndexChange', {
        data: { type: 'zIndexChange', detail: { shapeIds: [String(this._id)] } },
      });
  }

  /** 下移一层（与上一个兄弟节点交换位置）。已在最底层时无操作。 */
  moveDown(): void {
    if (!this.parent) return;
    const siblings = (this.parent as Container).children;
    if (!siblings) return;
    const idx = siblings.indexOf(this);
    if (idx <= 0) return;
    siblings[idx] = siblings[idx - 1]!;
    siblings[idx - 1] = this;
    if (!Node.suppressZEvent)
      this.fire('zIndexChange', {
        data: { type: 'zIndexChange', detail: { shapeIds: [String(this._id)] } },
      });
  }

  /** 从父容器移除自己 */
  remove(): this {
    if (!this.parent) return this;
    const siblings = (this.parent as Container).children;
    if (siblings) {
      const idx = siblings.indexOf(this);
      if (idx >= 0) siblings.splice(idx, 1);
    }
    this.parent = null;
    this._markTransformDirty();
    return this;
  }

  /** 销毁（从父容器移除 + 清除事件 + 释放资源） */
  destroy(): void {
    this.remove();
    this._eventListeners.clear();
    this._customAttrs.clear();
    // 子类可覆写 _onDestroy() 释放额外资源
  }

  // ---------------------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------------------

  /** 不冒泡的事件类型 */
  private static readonly NON_BUBBLING_EVENTS = new Set([
    'mouseenter',
    'mouseleave',
    'pointerenter',
    'pointerleave',
  ]);

  /** 绑定事件 */
  on(event: string, handler: CanvasEventHandler): this {
    let list = this._eventListeners.get(event);
    if (!list) {
      list = [];
      this._eventListeners.set(event, list);
    }
    list.push(handler);
    return this;
  }

  /** 解绑事件（不传 handler 则清除该事件所有监听） */
  off(event: string, handler?: CanvasEventHandler): this {
    if (!handler) {
      this._eventListeners.delete(event);
      return this;
    }
    const list = this._eventListeners.get(event);
    if (!list) return this;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
    return this;
  }

  /**
   * 触发事件（支持冒泡）。
   *
   * 冒泡路径：target → target.parent → ... → Stage（或根节点）
   * 每一级调用该节点的监听器，evt.currentTarget 更新为当前节点。
   * 监听器可设置 evt.cancelBubble = true 阻止继续冒泡。
   * mouseenter/mouseleave 等事件不冒泡。
   */
  fire(event: string, evt?: Partial<CanvasEvent>): this {
    const shouldBubble = !Node.NON_BUBBLING_EVENTS.has(event);

    const fullEvt: CanvasEvent = {
      type: event,
      target: this,
      currentTarget: this,
      evt: evt?.evt ?? null!,
      pointerId: evt?.pointerId ?? 0,
      cancelBubble: false,
      worldPos: evt?.worldPos ?? { x: 0, y: 0 },
      screenPos: evt?.screenPos ?? { x: 0, y: 0 },
      isTrusted: evt?.isTrusted ?? false,
      data: evt?.data,
    };

    if (shouldBubble) {
      // 沿父链冒泡：同一节点的所有监听器都执行，节点间才检查 cancelBubble
      let node: Node | null = this;
      while (node) {
        fullEvt.currentTarget = node;
        const list = node._eventListeners.get(event);
        if (list) {
          for (const handler of list) {
            handler(fullEvt);
          }
        }
        if (fullEvt.cancelBubble) return this; // 节点间检查
        node = node.parent;
      }
    } else {
      // 不冒泡：同一节点的所有监听器都执行
      const list = this._eventListeners.get(event);
      if (list) {
        for (const handler of list) {
          handler(fullEvt);
        }
      }
    }

    return this;
  }

  /** 获取该节点是否绑定了指定事件的监听器 */
  hasListeners(event: string): boolean {
    const list = this._eventListeners.get(event);
    return !!list && list.length > 0;
  }

  // ---------------------------------------------------------------------------
  // 边界（子类实现）
  // ---------------------------------------------------------------------------

  /**
   * 世界坐标下的包围盒。
   *
   * Line 和 Polygon 把顶点逐个过 getAbsoluteTransform，旋转后的外廓也算进 AABB。
   * 其余实现只取 getAbsolutePosition 加本地尺寸，rotation 不参与，所以带角度的 Rect
   * 返回的是未旋转的框，Point 不乘 scale，BackgroundImage 不含自身偏移。
   * 消费方：框选、吸附、对齐、名称角标定位。
   */
  abstract getClientRect(): { x: number; y: number; width: number; height: number };

  // ---------------------------------------------------------------------------
  // 渲染（子类实现）
  // ---------------------------------------------------------------------------

  /**
   * 渲染到场景画布（用户可见）。
   * @param ctx 画布上下文
   * @param pixelRatio 设备像素比
   * @param viewport 视口状态（Shape 需要将其与绝对变换和 pixelRatio 合并后使用 setTransform）
   */
  abstract renderScene(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number,
    viewport: { scale: number; offsetX: number; offsetY: number },
  ): void;

  /**
   * 渲染到命中画布（颜色编码）。
   * @param ctx 画布上下文
   * @param pixelRatio 设备像素比（hitCanvas 固定为 1）
   * @param viewport 视口状态
   */
  abstract renderHit(
    ctx: CanvasRenderingContext2D,
    pixelRatio?: number,
    viewport?: { scale: number; offsetX: number; offsetY: number },
  ): void;

  // ---------------------------------------------------------------------------
  // 序列化
  // ---------------------------------------------------------------------------

  /** 类名标识（子类覆写，用于反序列化） */
  get className(): string {
    return 'Node';
  }
}
