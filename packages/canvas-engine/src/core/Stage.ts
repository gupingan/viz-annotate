import { Container } from './Container';
import { CanvasManager } from '../canvas/CanvasManager';
import { Layer } from './Layer';
import { InputManager } from '../input/InputManager';
import { ViewportController } from '../interaction/ViewportController';
import { HitTestManager } from '../hittest/HitTestManager';
import { SelectionManager } from '../interaction/SelectionManager';
import { ToolManager } from '../interaction/ToolManager';
import { AnimationManager } from '../animation/AnimationManager';
import { UndoRedoManager } from '../interaction/UndoRedoManager';
import { ClipboardManager } from '../interaction/ClipboardManager';
import { Auxiliary } from '../interaction/Auxiliary';
import { SnapManager } from '../interaction/SnapManager';
import type { CursorMap } from '../interaction/CursorManager';
import type {
  StageConfig,
  SizeValue,
  IRect,
  GroupConfig,
  PointerModeConfig,
  PostRenderFn,
} from '../types';
import type { ToolEvent } from '../interaction/types';
import type { Shape } from '../shapes/Shape';
import { BackgroundImage } from '../shapes/BackgroundImage';

// ---------------------------------------------------------------------------
// 尺寸解析工具
// ---------------------------------------------------------------------------

/**
 * 解析 SizeValue → 像素值。
 * - number → 直接返回
 * - "100%" → containerSize * 1
 * - "50%" → containerSize * 0.5
 */
function resolveSize(value: SizeValue, containerSize: number, fallback: number): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.endsWith('%')) {
      const pct = parseFloat(trimmed) / 100;
      if (!isNaN(pct) && pct >= 0) return Math.floor(containerSize * pct);
    }
  }
  return fallback;
}

/**
 * Stage — 场景图根容器
 *
 * Stage 是整个引擎的入口：
 * 1. 持有 sceneCanvas（用户可见）和 hitCanvas（命中检测用，离屏）
 * 2. 管理 DOM 容器的挂载和尺寸
 * 3. 只接受 Layer 作为直接子节点
 * 4. 提供 batchDraw()/draw() 渲染入口
 * 5. 命中查询委托 HitTestManager
 * 6. 支持百分比尺寸 + ResizeObserver 响应式
 *
 * 与 Konva 的区别：
 * - Konva 每个 Layer 拥有独立 canvas；我们简化为 Stage 拥有一对 canvas。
 *   对于单图标注场景足够，更节省 DOM 资源。
 */
export class Stage extends Container {
  /** 场景画布（用户可见） */
  readonly sceneCanvas: CanvasManager;
  /** 命中画布（离屏，颜色编码命中检测） */
  readonly hitCanvas: CanvasManager;
  /** 视口控制器（管理 pan/zoom 状态） */
  readonly viewport: ViewportController;
  /** 命中测试管理器 */
  readonly hitTest: HitTestManager;
  /** Group 交互配置 */
  readonly groupConfig: GroupConfig;
  /** 动画管理器 */
  readonly animation: AnimationManager;
  /** 撤销重做管理器（可用 {@link Stage.setUndoManager} 换成宿主自己的栈） */
  private _undoManager: UndoRedoManager;
  /** 剪贴板管理器 */
  readonly clipboardManager: ClipboardManager;
  /** 辅助十字线 */
  readonly auxiliary: Auxiliary;
  /** 吸附管理器 */
  readonly snapManager: import('../interaction/SnapManager').SnapManager;

  /**
   * 后渲染回调（在工具预览之后调用）。
   * 用于绘制网格、参考线等不影响场景图的叠加层。
   *
   * 单钩子写法，只装得下一个用途：再赋一次值就换掉了上一个，
   * 表现是「先那个叠加层莫名其妙消失」。要叠多层（网格 + 骨架线 + 光晕）请用
   * {@link Stage.addPostRender}，各自注册、互不覆盖。
   *
   * @example
   * ```ts
   * stage.postRender = (ctx, vp) => {
   *   drawGrid(ctx, vp, stage.width(), stage.height(), 20);
   * };
   * ```
   */
  postRender: PostRenderFn | null = null;

  /** addPostRender 注册的叠加层，按注册顺序执行 */
  private _postRenders: PostRenderFn[] = [];

  private _width: number;
  private _height: number;
  private _container: HTMLElement | null = null;
  private _rafId: number = 0;
  private _inputManager: InputManager | null = null;
  private _selectionManager: SelectionManager | null = null;
  private _toolManager: ToolManager | null = null;
  private _pointerModeConfig: PointerModeConfig;
  private _keyBindings?: Record<string, string>;
  private _cursorMap?: CursorMap;
  private _resizeHandleSize: number;
  private _labelFontSize: number;
  private _bgLayer: Layer | null = null;
  private _bgImage: BackgroundImage | null = null;

  // ── 响应式尺寸 ──
  private _widthConfig: SizeValue;
  private _heightConfig: SizeValue;
  private _resizeObserver: ResizeObserver | null = null;

  /**
   * 创建 Stage 实例。
   *
   * @param config - 场景配置，包含容器元素、尺寸（支持百分比）、像素比、交互模式等
   */
  constructor(config: StageConfig) {
    super();
    this._widthConfig = config.width;
    this._heightConfig = config.height;
    this._pointerModeConfig = config.pointerMode ?? 'separated';
    this._keyBindings = config.keyBindings;
    this._cursorMap = config.cursorMap;
    this._resizeHandleSize = config.resizeHandleSize ?? 6;
    this._labelFontSize = config.labelFontSize ?? 12;

    const pr = config.pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);

    // 挂载到 DOM 容器（需要先挂载才能获取容器尺寸）
    const container =
      typeof config.container === 'string'
        ? (document.querySelector(config.container) as HTMLElement)
        : config.container;
    if (container) {
      this._container = container;
    }

    // 解析尺寸
    const cw = container?.clientWidth ?? 800;
    const ch = container?.clientHeight ?? 600;
    this._width = resolveSize(config.width, cw, 800);
    this._height = resolveSize(config.height, ch, 600);

    // 创建画布
    // sceneCanvas 使用设备像素比（高分屏清晰）
    // hitCanvas 固定 pixelRatio=1 + willReadFrequently（命中检测频繁读取像素）
    this.sceneCanvas = new CanvasManager(false, pr);
    this.hitCanvas = new CanvasManager(true, 1, true);

    // 设置尺寸
    this.sceneCanvas.setSize(this._width, this._height);
    this.hitCanvas.setSize(this._width, this._height);

    // 初始化视口和命中测试
    this.viewport = new ViewportController();
    this.hitTest = new HitTestManager(this);
    this.groupConfig = config.groupConfig ?? { enabled: true };
    this.animation = new AnimationManager();
    this._undoManager = new UndoRedoManager(config.undoStackSize);
    this.clipboardManager = new ClipboardManager();
    this.auxiliary = new Auxiliary(config.auxiliary);
    this.snapManager = new SnapManager();
    // 转发 UndoRedoManager 的 undo/redo 事件到 Stage
    this._bindUndoManager(this._undoManager);
    // 转发 Node 的 zIndexChange 冒泡事件到 sceneChange
    this.on('zIndexChange', (e: any) => {
      if (e.data) this.fire('sceneChange', { data: e.data });
    });
    this.animation.onFrame = () => this.draw();

    // 挂载 canvas 到 DOM
    if (container) {
      container.appendChild(this.sceneCanvas.element);
      // hitCanvas 是离屏的，不挂载到 DOM

      // 百分比尺寸 → 监听容器变化
      if (this._isResponsive) {
        this._observeResize();
      }
    }
  }

  get className(): string {
    return 'Stage';
  }

  // ---------------------------------------------------------------------------
  // 尺寸
  // ---------------------------------------------------------------------------

  /**
   * 获取或设置画布宽度。
   * - 无参调用：返回当前宽度（像素）
   * - 传入数值：设置宽度并同步更新场景画布和命中画布
   */
  width(): number;
  width(val: number): this;
  width(val?: number): number | this {
    if (val === undefined) return this._width;
    this._width = val;
    this.sceneCanvas.setSize(val, this._height);
    this.hitCanvas.setSize(val, this._height);
    return this;
  }

  /**
   * 获取或设置画布高度。
   * - 无参调用：返回当前高度（像素）
   * - 传入数值：设置高度并同步更新场景画布和命中画布
   */
  height(): number;
  height(val: number): this;
  height(val?: number): number | this {
    if (val === undefined) return this._height;
    this._height = val;
    this.sceneCanvas.setSize(this._width, val);
    this.hitCanvas.setSize(this._width, val);
    return this;
  }

  /**
   * 设置画布尺寸，同步更新场景画布和命中画布的逻辑尺寸与物理尺寸。
   *
   * @param width - 画布宽度（像素）
   * @param height - 画布高度（像素）
   */
  setSize(width: number, height: number): this {
    this._width = width;
    this._height = height;
    this.sceneCanvas.setSize(width, height);
    this.hitCanvas.setSize(width, height);
    return this;
  }

  // ---------------------------------------------------------------------------
  // 子节点（仅接受 Layer）
  // ---------------------------------------------------------------------------

  /**
   * 添加子图层到 Stage。
   * Stage 只接受 Layer 作为直接子节点。
   *
   * @param layers - 要添加的 Layer 实例
   */
  add(...layers: Layer[]): this {
    return super.add(...layers);
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------

  /**
   * 调度一次完整渲染（下一帧 rAF 执行）。
   * 多次调用只执行一次（去重）。
   */
  batchDraw(): void {
    if (this._rafId) return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      this.draw();
    });
  }

  /**
   * 立即执行一帧完整渲染。
   * 清空场景画布和命中画布，遍历所有 Layer 进行递归渲染，
   * 最后绘制工具预览层。
   */
  draw(): void {
    const sceneCtx = this.sceneCanvas.ctx;
    const hitCtx = this.hitCanvas.ctx;
    const scenePr = this.sceneCanvas.pixelRatio;
    const hitPr = this.hitCanvas.pixelRatio;

    // 清空两个画布（各自使用自己的像素比）
    sceneCtx.setTransform(scenePr, 0, 0, scenePr, 0, 0);
    hitCtx.setTransform(hitPr, 0, 0, hitPr, 0, 0);
    sceneCtx.clearRect(0, 0, this._width, this._height);
    hitCtx.clearRect(0, 0, this._width, this._height);

    // 视口状态传递给 Shape，由 Shape 在 setTransform 中合并
    const vpState = this.viewport.getState();

    // 遍历 Layer 渲染。拖拽期间不画命中画布：移动用的是按下时的快照、框选是纯几何，
    // 都不读它；松手那一帧 isDragging 已为 false，会补回来
    const skipHit = this.isDragging;
    for (const layer of this.children) {
      if (!layer.visible()) continue;
      layer.renderScene(sceneCtx, scenePr, vpState);
      if (!skipHit) layer.renderHit(hitCtx, hitPr, vpState);
    }

    // 工具预览绘制（在场景图渲染之后，直接画到 sceneCanvas）
    this._toolManager?.renderPreview(sceneCtx, vpState);

    // 后渲染叠加层：postRender 单钩子 + addPostRender 注册的多层，按注册顺序
    this.postRender?.(sceneCtx, vpState);
    for (const hook of this._postRenders) hook(sceneCtx, vpState);
  }

  /**
   * 注册一个后渲染叠加层（网格、骨架线、悬浮光晕…）。
   *
   * 与 {@link Stage.postRender} 的区别：这里是列表，多个用途各注册各的，
   * 不会互相覆盖。返回的函数用于注销，组件卸载时务必调用。
   *
   * @param fn 叠加层绘制函数
   * @returns 注销函数
   *
   * @example
   * ```ts
   * const off = stage.addPostRender((ctx, vp) => drawGrid(ctx, vp, w, h, opts));
   * // ...
   * off();
   * ```
   */
  addPostRender(fn: PostRenderFn): () => void {
    this._postRenders.push(fn);
    return () => {
      const i = this._postRenders.indexOf(fn);
      if (i >= 0) this._postRenders.splice(i, 1);
    };
  }

  // ---------------------------------------------------------------------------
  // 背景图片
  // ---------------------------------------------------------------------------

  /**
   * 设置背景图片。自动创建底层 Layer 并放入 BackgroundImage 形状。
   * 图片以原始尺寸绘制（不拉伸），走标准渲染管线（viewport 变换自动应用）。
   * 设为 null 可清除背景。
   */
  setBackgroundImage(img: HTMLImageElement | null): void {
    if (!img) {
      // 清除背景
      if (this._bgLayer) {
        this._bgLayer.remove();
        this._bgLayer = null;
        this._bgImage = null;
      }
      return;
    }

    if (!this._bgLayer) {
      this._bgLayer = new Layer({ name: '__background__' });
      // 插入到最底层（index 0）
      this.children.unshift(this._bgLayer);
    }

    if (!this._bgImage) {
      this._bgImage = new BackgroundImage(img);
      this._bgLayer.add(this._bgImage);
    } else {
      this._bgImage.setImage(img);
    }
  }

  /** 获取当前背景图片形状 */
  getBackgroundImage(): BackgroundImage | null {
    return this._bgImage;
  }

  /**
   * 获取背景层（`setBackgroundImage` 自动创建，固定在最底层）。
   *
   * 调用方要挑「形状该放哪一层」时必须跳过它：背景层只放 BackgroundImage，
   * 往里放形状会让业务层重建形状层时清不掉，撤销后残留在画布上。
   */
  getBackgroundLayer(): Layer | null {
    return this._bgLayer;
  }

  /**
   * 将视口自适应到背景图片（或指定尺寸），保留 padding 边距比例。
   */
  fitBackground(imgWidth?: number, imgHeight?: number, padding = 0.05): void {
    const w = imgWidth ?? this._bgImage?.naturalWidth;
    const h = imgHeight ?? this._bgImage?.naturalHeight;
    if (w && h) {
      this.viewport.fitToRect(
        { x: 0, y: 0, width: w, height: h },
        this._width,
        this._height,
        padding,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 导出
  // ---------------------------------------------------------------------------

  /**
   * 导出当前场景为 data URL（base64 编码）。
   *
   * 自动处理 HiDPI：导出图片尺寸 = 逻辑尺寸（width × height），不含 pixelRatio 放大。
   * 可选导出指定区域。不包含工具预览和后渲染叠加层（仅场景图）。
   *
   * @param options - 导出选项
   * @returns data URL 字符串（如 `data:image/png;base64,...`）
   *
   * @example
   * ```ts
   * const url = stage.toDataURL();
   * const link = document.createElement('a');
   * link.href = url;
   * link.download = 'annotation.png';
   * link.click();
   * ```
   */
  toDataURL(options?: { type?: string; quality?: number; region?: IRect }): string {
    const { type = 'image/png', quality, region } = options ?? {};
    const pr = this.sceneCanvas.pixelRatio;

    const exportW = region ? region.width : this._width;
    const exportH = region ? region.height : this._height;

    // 创建临时 canvas（1:1 逻辑像素）
    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = exportW;
    tmpCanvas.height = exportH;
    const tmpCtx = tmpCanvas.getContext('2d')!;

    if (region) {
      // 裁剪区域：从源 canvas 的 HiDPI 像素区域拷贝
      tmpCtx.drawImage(
        this.sceneCanvas.element as HTMLCanvasElement,
        region.x * pr,
        region.y * pr,
        region.width * pr,
        region.height * pr,
        0,
        0,
        exportW,
        exportH,
      );
    } else {
      // 全画布：缩放 HiDPI → 逻辑像素
      tmpCtx.drawImage(
        this.sceneCanvas.element as HTMLCanvasElement,
        0,
        0,
        this._width * pr,
        this._height * pr,
        0,
        0,
        exportW,
        exportH,
      );
    }

    return tmpCanvas.toDataURL(type, quality);
  }

  /**
   * 导出当前场景为 Blob（比 toDataURL 内存效率更高）。
   *
   * @param options - 导出选项
   * @returns Promise<Blob>
   *
   * @example
   * ```ts
   * const blob = await stage.toBlob();
   * navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
   * ```
   */
  async toBlob(options?: { type?: string; quality?: number; region?: IRect }): Promise<Blob> {
    const { type = 'image/png', quality, region } = options ?? {};
    const pr = this.sceneCanvas.pixelRatio;

    const exportW = region ? region.width : this._width;
    const exportH = region ? region.height : this._height;

    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = exportW;
    tmpCanvas.height = exportH;
    const tmpCtx = tmpCanvas.getContext('2d')!;

    if (region) {
      tmpCtx.drawImage(
        this.sceneCanvas.element as HTMLCanvasElement,
        region.x * pr,
        region.y * pr,
        region.width * pr,
        region.height * pr,
        0,
        0,
        exportW,
        exportH,
      );
    } else {
      tmpCtx.drawImage(
        this.sceneCanvas.element as HTMLCanvasElement,
        0,
        0,
        this._width * pr,
        this._height * pr,
        0,
        0,
        exportW,
        exportH,
      );
    }

    return new Promise<Blob>((resolve, reject) => {
      tmpCanvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
        type,
        quality,
      );
    });
  }

  // ---------------------------------------------------------------------------
  // 命中查询
  // ---------------------------------------------------------------------------

  /**
   * 通过 HitCanvas 颜色编码查找指定位置的 Shape。
   * @param screenPos 屏幕坐标
   * @returns 命中的节点 ID（颜色编码），0 表示未命中
   */
  getIntersectionId(screenX: number, screenY: number): number {
    const pr = this.hitCanvas.pixelRatio;
    const px = Math.floor(screenX * pr);
    const py = Math.floor(screenY * pr);
    const data = this.hitCanvas.ctx.getImageData(px, py, 1, 1).data;
    // 颜色编码：R*65536 + G*256 + B
    return (data[0]! << 16) | (data[1]! << 8) | data[2]!;
  }

  // ---------------------------------------------------------------------------
  // 输入管理
  // ---------------------------------------------------------------------------

  /**
   * 获取 InputManager 实例（懒创建）。
   * InputManager 负责将 DOM 事件转换为场景图事件并路由到 ToolManager。
   */
  getInputManager(): InputManager {
    if (!this._inputManager) {
      this._inputManager = new InputManager(this);
    }
    return this._inputManager;
  }

  /** 当前挂载的撤销重做管理器 */
  get undoManager(): UndoRedoManager {
    return this._undoManager;
  }

  /**
   * 换掉撤销重做栈。
   *
   * 多文档宿主（例如「每张图一份历史」）需要让当前文档的栈跟着 Stage 走：
   * 工具一律从 `stage.undoManager` 取栈，换掉它之后画布操作就落到新栈上，
   * 不必为每个文档各建一个 Stage。`onSceneEvent` 会从旧栈搬到新栈，
   * undo/redo 的 sceneChange 转发因此不断。
   *
   * 生命周期归调用方：旧栈不会被销毁，由宿主自行回收（切图时通常把它存回池子）。
   * {@link Stage.destroy} 只销毁当前挂着的这一个。
   *
   * @param mgr 新的撤销重做管理器
   */
  setUndoManager(mgr: UndoRedoManager): void {
    if (mgr === this._undoManager) return;
    this._undoManager.onSceneEvent = null;
    this._undoManager = mgr;
    this._bindUndoManager(mgr);
  }

  /**
   * 把一条撤销栈接到 Stage 上。
   *
   * 除了把 undo/redo 的场景事件转发出去，还必须补一次重绘：命令直接改场景图，
   * 没有工具那层的 `requestRender`，不补的话画布会停在改动前那一帧，
   * 要等下一次鼠标移动才刷新。
   *
   * @param mgr 待接管的撤销重做管理器
   */
  private _bindUndoManager(mgr: UndoRedoManager): void {
    mgr.onSceneEvent = event => {
      this.fire('sceneChange', { data: event });
      if (event.type === 'undo' || event.type === 'redo') this.draw();
    };
  }

  /** 指针拖拽或中键平移中（见 ToolManager.isDragging） */
  get isDragging(): boolean {
    return this._toolManager?.isDragging ?? false;
  }

  /**
   * 获取 SelectionManager 实例（懒创建）。
   * SelectionManager 负责管理当前选中的节点集合。
   */
  getSelectionManager(): SelectionManager {
    if (!this._selectionManager) {
      this._selectionManager = new SelectionManager();
      // 转发 SelectionManager 的 change 事件到 Stage 的 selectionChange 事件
      this._selectionManager.on('change', (changeData: any) => {
        this.fire('selectionChange', { data: changeData });
      });
    }
    return this._selectionManager;
  }

  /**
   * 获取 ToolManager 实例（懒创建）。
   * ToolManager 负责管理绘图工具（选择、矩形、多边形等）的切换和事件分发。
   */
  /**
   * 类名角标基准字号（屏幕像素）。
   * 形状小到托不住角标时会自动缩到读得清为止，小到读不清则不画。
   */
  labelFontSize(): number;
  labelFontSize(val: number): this;
  labelFontSize(val?: number): number | this {
    if (val === undefined) return this._labelFontSize;
    this._labelFontSize = val;
    return this;
  }

  /**
   * resize 锚点尺寸（屏幕像素）。
   *
   * 写入时同步到已创建的 ToolManager / PointerMode：这两个是懒加载的，
   * 首次取用时才拿一次尺寸，不回写的话改完设置要重开项目才生效。
   */
  resizeHandleSize(): number;
  resizeHandleSize(val: number): this;
  resizeHandleSize(val?: number): number | this {
    if (val === undefined) return this._resizeHandleSize;
    this._resizeHandleSize = val;
    if (this._toolManager) {
      this._toolManager.pointerMode.handleSize = val;
    }
    return this;
  }

  getToolManager(): ToolManager {
    if (!this._toolManager) {
      this._toolManager = new ToolManager(
        this,
        this.viewport,
        this.getSelectionManager(),
        this._pointerModeConfig,
        this._keyBindings,
        this._cursorMap,
      );
      this._toolManager.pointerMode.handleSize = this._resizeHandleSize;
    }
    return this._toolManager;
  }

  /**
   * 绑定 DOM 输入事件。
   * 绑定后，场景图中的 Shape 和活动工具都会收到事件。
   */
  bindInput(): this {
    const input = this.getInputManager();
    const toolMgr = this.getToolManager();

    // 将 InputManager 的事件路由到 ToolManager
    input.onToolEvent = (type, event, target, scope) => {
      const shape = target && 'colorKeyNumber' in target ? (target as Shape) : null;
      switch (type) {
        case 'mousedown':
          toolMgr.handleMouseDown(event as ToolEvent, shape);
          break;
        case 'mousemove':
          toolMgr.handleMouseMove(event as ToolEvent, shape);
          break;
        case 'mouseup':
          toolMgr.handleMouseUp(event as ToolEvent, shape);
          break;
        case 'dblclick':
          toolMgr.handleDblClick(event as ToolEvent, shape);
          break;
        case 'mouseleave':
          toolMgr.handleMouseLeave();
          break;
        case 'keydown':
          return toolMgr.handleKeyDown(event as KeyboardEvent, scope);
        case 'keyup':
          toolMgr.handleKeyUp(event as KeyboardEvent, scope);
          break;
      }
    };

    input.bind();
    return this;
  }

  /**
   * 解绑 DOM 输入事件，停止接收鼠标和键盘事件。
   * 可通过 {@link bindInput} 重新绑定。
   */
  unbindInput(): this {
    this._inputManager?.unbind();
    return this;
  }

  // ---------------------------------------------------------------------------
  // 生命周期
  // ---------------------------------------------------------------------------

  /**
   * 销毁 Stage 及其所有资源。
   * 取消待执行的渲染帧、停止动画、解绑输入事件、断开 ResizeObserver、
   * 从 DOM 移除画布元素，并级联销毁所有子节点。
   */
  destroy(): void {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this.animation.destroy();
    this.unbindInput();
    this._inputManager = null;
    this.undoManager.destroy();
    this._selectionManager?.destroy?.();
    this._selectionManager = null;
    this._toolManager = null;
    this._bgLayer = null;
    this._bgImage = null;
    this._disconnectResize();
    // 从 DOM 移除
    if (this._container && this.sceneCanvas.element.parentNode === this._container) {
      this._container.removeChild(this.sceneCanvas.element);
    }
    this._container = null;
    super.destroy();
  }

  // ---------------------------------------------------------------------------
  // 响应式尺寸（百分比 + ResizeObserver）
  // ---------------------------------------------------------------------------

  /** 当前尺寸配置是否使用百分比 */
  private get _isResponsive(): boolean {
    return typeof this._widthConfig === 'string' || typeof this._heightConfig === 'string';
  }

  /** 监听容器尺寸变化 */
  private _observeResize(): void {
    if (!this._container || typeof ResizeObserver === 'undefined') return;
    this._resizeObserver = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      const { width: cw, height: ch } = entry.contentRect;
      const newW = resolveSize(this._widthConfig, cw, this._width);
      const newH = resolveSize(this._heightConfig, ch, this._height);
      if (newW !== this._width || newH !== this._height) {
        this.setSize(newW, newH);
        // 有背景图时自动重新适配视口
        if (this._bgImage) this.fitBackground();
        this.draw();
      }
    });
    this._resizeObserver.observe(this._container);
  }

  /** 断开 ResizeObserver */
  private _disconnectResize(): void {
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Node 抽象方法实现（Stage 本身不渲染，仅调度子 Layer）
  // ---------------------------------------------------------------------------

  /**
   * 画布矩形：始终从原点起，宽高为画布尺寸。节点的世界包围盒见 Node.getWorldAABB。
   */
  getCanvasRect(): IRect {
    return { x: 0, y: 0, width: this._width, height: this._height };
  }

  /**
   * Stage 不直接渲染场景，由 {@link draw} 统一调度子 Layer 渲染。
   * 此方法为空实现，满足 Node 抽象接口要求。
   */
  renderScene(
    _ctx: CanvasRenderingContext2D,
    _pixelRatio?: number,
    _viewport?: { scale: number; offsetX: number; offsetY: number },
  ): void {
    // Stage 不直接渲染，由 draw() 调度子 Layer
  }

  /**
   * Stage 不直接渲染命中画布，由 {@link draw} 统一调度子 Layer 渲染。
   * 此方法为空实现，满足 Node 抽象接口要求。
   */
  renderHit(
    _ctx: CanvasRenderingContext2D,
    _pixelRatio?: number,
    _viewport?: { scale: number; offsetX: number; offsetY: number },
  ): void {
    // Stage 不直接渲染，由 draw() 调度子 Layer
  }
}
