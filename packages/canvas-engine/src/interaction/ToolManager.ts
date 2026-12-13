import type { IInteractionTool, ToolContext, ToolConfig, ToolEvent } from './types';
import type { PointerModeConfig, KeyBindings } from '../types';
import type { Stage } from '../core/Stage';
import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';
import type { ViewportController } from './ViewportController';
import type { SelectionManager } from './SelectionManager';
import type { SceneEvent } from './SceneEvent';
import { Vector2 } from '../math/Vector2';
import { ResizeHandleManager } from './ResizeHandleManager';
import { PointerMode } from './PointerMode';
import { KeyboardShortcutManager } from './KeyboardShortcutManager';
import { CursorManager, type CursorMap, type CursorContext } from './CursorManager';
import { AddShapeCommand } from './commands/AddShapeCommand';
import { BatchCommand } from './commands/Command';

/**
 * ToolManager — 工具注册、切换与事件路由
 *
 * 职责：
 * 1. 注册/切换活动工具
 * 2. 将 InputManager 的事件转化为 ToolContext 并派发
 * 3. 根据 pointerMode 配置路由事件（separated / coupled）
 * 4. 管理全局交互状态（hover handle、resize handle 大小等）
 * 5. 快捷键管理（KeyboardShortcutManager）
 */
export class ToolManager {
  private _tools: Map<string, IInteractionTool> = new Map();
  private _activeTool: IInteractionTool | null = null;
  private _stage: Stage;
  private _viewport: ViewportController;
  private _selection: SelectionManager;
  private _resizeHandleManager: ResizeHandleManager;
  private _pointerModeConfig: PointerModeConfig;

  /** 最后一次鼠标世界坐标（十字线定位用） */
  private _lastWorldPos: { x: number; y: number } = { x: 0, y: 0 };
  /** 指针是否在画布上，离开后辅助线/悬浮提示都不该再画 */
  private _pointerInside = false;

  /** mouseDown 时采集的形状 ID 集合（用于 mouseUp 时检测工具新建的形状） */
  private _mouseDownShapeIds: Set<string> | null = null;

  /**
   * 指针交互模块（coupled 模式下作为所有工具的共享指针层）
   * @readonly
   */
  readonly pointerMode: PointerMode;

  /**
   * 快捷键管理器
   * @readonly
   */
  readonly keyManager: KeyboardShortcutManager;

  /**
   * 光标管理器
   * @readonly
   */
  readonly cursorManager: CursorManager;

  /**
   * 创建 ToolManager 实例
   * @param stage 场景图根节点
   * @param viewport 视口控制器
   * @param selection 选择管理器
   * @param pointerModeConfig 指针模式配置，'separated' 或 'coupled'，默认 'separated'
   * @param keyBindings 外部快捷键覆盖（actionName → combo）
   * @param cursorMap 自定义光标映射
   */
  constructor(
    stage: Stage,
    viewport: ViewportController,
    selection: SelectionManager,
    pointerModeConfig?: PointerModeConfig,
    keyBindings?: KeyBindings,
    cursorMap?: CursorMap,
  ) {
    this._stage = stage;
    this._viewport = viewport;
    this._selection = selection;
    this._resizeHandleManager = new ResizeHandleManager();
    this._pointerModeConfig = pointerModeConfig ?? 'separated';
    this.pointerMode = new PointerMode();
    this.keyManager = new KeyboardShortcutManager();
    this.cursorManager = new CursorManager();

    if (cursorMap) this.cursorManager.setCursorMap(cursorMap);

    // 注册内置动作
    this._registerBuiltInActions();

    // 应用外部快捷键覆盖（actionName → combo）
    if (keyBindings) {
      for (const [name, combo] of Object.entries(keyBindings)) {
        if (this.keyManager.hasAction(name)) {
          this.keyManager.setCombo(name, combo as string);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 工具注册
  // ---------------------------------------------------------------------------

  /**
   * 注册工具到管理器
   * @param tool 工具实例，需实现 {@link IInteractionTool} 接口
   */
  register(tool: IInteractionTool): void {
    this._tools.set(tool.name, tool);
  }

  /**
   * 获取已注册的工具实例
   * @param name 工具名称
   * @returns 工具实例，未注册时返回 undefined
   */
  getTool(name: string): IInteractionTool | undefined {
    return this._tools.get(name);
  }

  /**
   * 获取 resize handle 管理器
   * @returns ResizeHandleManager 实例
   */
  get resizeHandleManager(): ResizeHandleManager {
    return this._resizeHandleManager;
  }

  /**
   * 当前指针模式配置（'separated' | 'coupled'）
   */
  get pointerModeConfig(): PointerModeConfig {
    return this._pointerModeConfig;
  }

  // ---------------------------------------------------------------------------
  // 活动工具切换
  // ---------------------------------------------------------------------------

  /** 当前活动工具名称（无活动工具时返回 null） */
  get activeName(): string | null {
    return this._activeTool?.name ?? null;
  }

  /** 当前活动工具实例（无活动工具时返回 null） */
  get activeTool(): IInteractionTool | null {
    return this._activeTool;
  }

  /**
   * 切换活动工具
   * 会依次：停用旧工具 → 注销旧工具快捷键 → 注册新工具快捷键 → 激活新工具
   * @param name 目标工具名称（需已注册）
   * @param config 可选的工具配置，传入时调用 tool.setConfig()
   */
  setActive(name: string, config?: ToolConfig): void {
    const tool = this._tools.get(name);
    if (!tool) {
      console.warn(`ToolManager: tool "${name}" not found`);
      return;
    }

    // 停用当前工具
    if (this._activeTool && this._activeTool !== tool) {
      this._activeTool.cancel?.();
      this._activeTool.onDeactivate?.();
      // 注销旧工具动作
      for (const actionName of this._toolActionNames(this._activeTool)) {
        this.keyManager.unregisterAction(actionName);
      }
      // coupled 模式切换工具时重置指针状态
      if (this._pointerModeConfig === 'coupled') {
        // 带上 ctx：换工具会清掉选中的顶点，不上报的话上层就停在旧值
        this.pointerMode.cancel(this._buildKeyboardContext());
      }
    }

    this._activeTool = tool;

    // 注册新工具动作
    if (tool.keyBindings) {
      for (const [combo, action] of Object.entries(tool.keyBindings)) {
        const actionName = `tool:${tool.name}:${typeof action === 'string' ? action : combo}`;
        let handler: (e: KeyboardEvent) => boolean | void;
        if (typeof action === 'function') {
          handler = action;
        } else {
          // 字符串值：查找内置动作的 handler（如 'delete' → 内置删除动作）
          const builtIn = this.keyManager.getActionHandler(action);
          handler = builtIn ?? (() => false);
        }
        this.keyManager.registerAction({
          name: actionName,
          combo,
          handler,
        });
      }
    }

    // 应用配置
    if (config && tool.setConfig) {
      tool.setConfig(config);
    }

    // 激活新工具
    tool.onActivate?.();
    // 旧工具可能在拖拽中途被取消，那时命中画布是空的
    this._stage.batchDraw();
  }

  // ---------------------------------------------------------------------------
  // 预览渲染
  // ---------------------------------------------------------------------------

  /**
   * 渲染活动工具的预览（每帧由 Stage.draw() 调用）
   * @param ctx Canvas 2D 渲染上下文
   * @param viewport 当前视口状态 { scale, offsetX, offsetY }
   */
  renderPreview(
    ctx: CanvasRenderingContext2D,
    viewport: { scale: number; offsetX: number; offsetY: number },
  ): void {
    ctx.save();
    const pr = this._stage.sceneCanvas.pixelRatio;
    const vs = viewport.scale;
    ctx.setTransform(vs * pr, 0, 0, vs * pr, viewport.offsetX * pr, viewport.offsetY * pr);

    const previewCtx = { ...viewport, stage: this._stage, selection: this._selection };

    // coupled 模式：始终绘制 PointerMode 预览（选中框 + handles + tooltip）
    if (this._pointerModeConfig === 'coupled') {
      this.pointerMode.drawPreview(ctx, previewCtx);
    }

    // 活动工具预览
    this._activeTool?.drawPreview?.(ctx, previewCtx);

    // 辅助十字线（最顶层绘制）
    this._drawAuxiliary(ctx, viewport);

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // 事件派发
  // ---------------------------------------------------------------------------

  /**
   * 处理 mousedown 事件
   * @param event 工具事件（包含屏幕/世界坐标、原始 DOM 事件）
   * @param target 命中检测命中的 Shape（未命中时为 null）
   */
  handleMouseDown(event: ToolEvent, target: Shape | null): void {
    try {
      this._handleMouseDownInner(event, target);
    } catch (e) {
      console.error('[canvas-engine] handleMouseDown error:', e);
    }
    this._applyCursor();
  }

  /**
   * 处理 mousemove 事件
   * @param event 工具事件
   * @param target 命中检测命中的 Shape（未命中时为 null）
   */
  handleMouseMove(event: ToolEvent, target: Shape | null): void {
    try {
      this._handleMouseMoveInner(event, target);
    } catch (e) {
      console.error('[canvas-engine] handleMouseMove error:', e);
    }
    this._applyCursor();
    this._stage.batchDraw();
    this._drawAuxiliaryImmediate();
  }

  /**
   * 指针离开画布。
   *
   * 辅助十字线和悬浮提示都是跟指针走的，指针不在画布上就该消失。
   * 十字线是每次 mousemove 直接补画在场景之上、并不清画布，
   * 所以离开时必须补一次完整重绘，否则最后一帧会一直留在画布边缘。
   */
  handleMouseLeave(): void {
    this._pointerInside = false;
    this.pointerMode.clearHover(this._buildKeyboardContext());
    this.cursorManager.resetContext();
    this._applyCursor();
    this._stage.batchDraw();
  }

  /**
   * 处理 mouseup 事件
   * @param event 工具事件
   * @param target 命中检测命中的 Shape（未命中时为 null）
   */
  handleMouseUp(event: ToolEvent, target: Shape | null): void {
    try {
      this._handleMouseUpInner(event, target);
    } catch (e) {
      console.error('[canvas-engine] handleMouseUp error:', e);
    }
    this._applyCursor();
  }

  /**
   * 处理 dblclick 事件
   * @param event 工具事件
   * @param target 命中检测命中的 Shape（未命中时为 null）
   */
  handleDblClick(event: ToolEvent, target: Shape | null): void {
    try {
      this._handleDblClickInner(event, target);
    } catch (e) {
      console.error('[canvas-engine] handleDblClick error:', e);
    }
    this._applyCursor();
  }

  /**
   * 处理键盘按下事件
   * @param e 原生键盘事件
   * @param scope 事件来源范围，'window' 或 'canvas'
   * @returns true 表示已处理（阻止冒泡）
   */
  handleKeyDown(e: KeyboardEvent, scope?: 'window' | 'canvas'): boolean {
    try {
      if (this.keyManager.handleKeyDown(e, scope ?? 'window')) return true;
      if (this._activeTool?.onKeyDown) {
        const ctx = this._buildKeyboardContext();
        this._activeTool.onKeyDown(e, ctx);
      }
    } catch (err) {
      console.error('[canvas-engine] handleKeyDown error:', err);
    }
    return false;
  }

  /**
   * 处理键盘释放事件
   * @param e 原生键盘事件
   * @param _scope 事件来源范围（保留参数）
   */
  handleKeyUp(e: KeyboardEvent, _scope?: 'window' | 'canvas'): void {
    if (!this._activeTool?.onKeyUp) return;
    try {
      const ctx = this._buildKeyboardContext();
      this._activeTool.onKeyUp(e, ctx);
    } catch (err) {
      console.error('[canvas-engine] handleKeyUp error:', err);
    }
  }

  /**
   * 取消当前工具操作（Escape 触发）
   * 调用活动工具的 cancel() 方法
   */
  cancelActive(): void {
    this._activeTool?.cancel?.();
  }

  // ---------------------------------------------------------------------------
  // 平移（中键拖拽）
  // ---------------------------------------------------------------------------

  private _panning = false;
  private _panStartScreen = { x: 0, y: 0 };

  /** 获取当前生效的 PointerMode（separated → PointerTool 的，coupled → ToolManager 自己的） */
  private get _activePointerMode(): PointerMode {
    if (this._pointerModeConfig === 'separated') {
      const pt = this._tools.get('pointer') as any;
      return pt?.pointerMode ?? this.pointerMode;
    }
    return this.pointerMode;
  }

  /** 指针拖拽或中键平移中。Stage 据此省掉命中画布，角标据此退回按缩放隐藏 */
  get isDragging(): boolean {
    return this._panning || this._activePointerMode.isDragging;
  }

  private _startPan(event: ToolEvent): void {
    this._panning = true;
    this._panStartScreen = { x: event.screenPos.x, y: event.screenPos.y };
    this._activePointerMode.cursorContext = 'panning';
  }

  private _doPan(event: ToolEvent): void {
    const dx = event.screenPos.x - this._panStartScreen.x;
    const dy = event.screenPos.y - this._panStartScreen.y;
    this._viewport.pan(dx, dy);
    this._panStartScreen = { x: event.screenPos.x, y: event.screenPos.y };
    this._stage.draw();
  }

  // ---------------------------------------------------------------------------
  // 内部
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // 事件内部实现（早期 return，由公共方法统一 _applyCursor）
  // ---------------------------------------------------------------------------

  private _handleMouseDownInner(event: ToolEvent, target: Shape | null): void {
    if (!this._activeTool) return;
    const ctx = this._buildContext(event, target);
    const button = (event.evt as MouseEvent).button;

    // ── 中键：平移（两种模式通用）──
    if (button === 1) {
      this._startPan(event);
      return;
    }

    // 记录 mouseDown 前的形状 ID（用于 mouseUp 检测新形状，如 PolygonTool 闭合创建）
    this._mouseDownShapeIds = this._collectShapeIds();

    // ── coupled 模式路由 ──
    if (this._pointerModeConfig === 'coupled') {
      if (button === 2) {
        // 右键：取消当前绘制 + 万能指针
        this._activeTool.cancel?.();
        this.pointerMode.onMouseDown(ctx);
        return;
      }
      if (button === 0) {
        // 左键：handle 优先，否则转工具
        if (this.pointerMode.tryHandleHit(ctx)) return;
        // 点击空白 + 有选中 → 清除选中
        if (!target && this._selection.hasSelection) {
          this.pointerMode.clearSelection(ctx);
        }
        this._activeTool.onMouseDown(ctx);
        return;
      }
    }

    // ── separated 模式：直接转发给工具 ──
    this._activeTool.onMouseDown(ctx);
  }

  private _handleMouseMoveInner(event: ToolEvent, target: Shape | null): void {
    this._lastWorldPos = event.worldPos;
    this._pointerInside = true;
    if (!this._activeTool) return;
    const ctx = this._buildContext(event, target);

    // 平移中（中键拖拽）
    if (this._panning) {
      this._doPan(event);
      return;
    }

    // ── coupled 模式路由 ──
    if (this._pointerModeConfig === 'coupled') {
      if (this.pointerMode.isActive()) {
        this.pointerMode.onMouseMove(ctx);
        return;
      }
      // hover 检测（光标变化 + tooltip）
      this.pointerMode.updateHover(ctx);
    }

    this._activeTool.onMouseMove(ctx);
  }

  private _handleMouseUpInner(event: ToolEvent, target: Shape | null): void {
    // 平移结束
    if (this._panning) {
      this._panning = false;
      this._activePointerMode.cursorContext = 'idle';
      // 平移期间命中画布没画，结束补一帧
      this._stage.batchDraw();
      return;
    }

    if (!this._activeTool) return;
    const ctx = this._buildContext(event, target);

    // ── coupled 模式路由 ──
    if (this._pointerModeConfig === 'coupled' && this.pointerMode.isActive()) {
      this.pointerMode.onMouseUp(ctx);
      return;
    }

    // 使用 mouseDown 时采集的 ID（捕获 PolygonTool 等在 mouseDown 中创建形状的场景）
    const beforeIds = this._mouseDownShapeIds ?? this._collectShapeIds();
    this._mouseDownShapeIds = null;

    this._activeTool.onMouseUp(ctx);

    // 检测工具创建的新形状 → 自动提交 AddShapeCommand
    this._detectAndCommitNewShapes(beforeIds, ctx);
  }

  /** 收集场景图中所有形状的 ID */
  private _collectShapeIds(): Set<string> {
    const ids = new Set<string>();
    this._stage.walk((node: any) => {
      if (node.className && node.className !== 'Layer' && node.className !== 'Stage') {
        ids.add(String(node._id));
      }
    });
    return ids;
  }

  /** 检测新创建的顶层形状并提交撤销命令 */
  private _detectAndCommitNewShapes(beforeIds: Set<string>, ctx: ToolContext): void {
    const newShapes: Array<{ shape: Shape; layer: any }> = [];
    for (const layer of this._stage.getChildren() as Container[]) {
      if (!('getChildren' in layer)) continue;
      for (const child of (layer as Container).getChildren() as Container[]) {
        const id = String(child._id);
        if (!beforeIds.has(id)) {
          newShapes.push({ shape: child as unknown as Shape, layer });
        }
        // 不检查 Group 内部子节点 — Group 内的子节点由各自的工具通过 Command 管理
        // （如 PoseRectTool 的 KeypointCommand、GroupCommand 等）
      }
    }
    if (newShapes.length > 0) {
      const commands = newShapes.map(({ shape, layer }) => new AddShapeCommand(shape, layer));
      const cmd = commands.length === 1 ? commands[0]! : new BatchCommand('create', commands);
      this._stage.undoManager.pushUndo(cmd);
      this._emit({
        type: 'shapeAdd',
        detail: { shapeIds: newShapes.map(s => String(s.shape._id)) },
      });
    }
  }

  private _handleDblClickInner(event: ToolEvent, target: Shape | null): void {
    if (!this._activeTool) return;
    const ctx = this._buildContext(event, target);

    // ── coupled 模式：PointerMode 优先处理双击（Group 穿透编辑、插顶点） ──
    if (this._pointerModeConfig === 'coupled') {
      if (this.pointerMode.onDblClick(ctx)) {
        this._activeTool.onForeignDblClick?.(ctx);
        return;
      }
    }

    this._activeTool.onDblClick?.(ctx);
  }

  /** 注册内置快捷键动作 */
  private _registerBuiltInActions(): void {
    const ctx = () => this._buildKeyboardContext();
    const draw = () => this._stage.draw();
    const km = this.keyManager;

    // cancel — ESC 多级取消
    km.registerAction({
      name: 'cancel',
      combo: 'escape',
      label: '取消 / 退出 / 清除选中',
      // 不吞默认行为：弹窗也在等 Escape，被 preventDefault 的 Escape 关不掉任何 Dialog
      preventDefault: false,
      handler: () => {
        const c = ctx();
        if (this._pointerModeConfig === 'coupled') {
          // 先取消活动工具（如 PoseRectTool 退出关键点放置）
          this._activeTool?.cancel?.();
          // 退出 Group 编辑模式时 handleEsc 会把整组重新选上，收下就走。
          // 再走 clearSelection 会把「退出编辑态」变成「清空选中」。
          if (this._selection.isEditingGroup && this.pointerMode.groupEditor.handleEsc(c)) {
            draw();
            return true;
          }
          this.pointerMode.clearSelection(c);
          draw();
          return true;
        }
        if (this._activeTool?.name === 'pointer') {
          if (this._selection.isEditingGroup) {
            this.pointerMode.groupEditor.handleEsc(c);
            draw();
            return true;
          }
          if (this.pointerMode.vertexEditor.hasSelectedVertex) {
            this.pointerMode.vertexEditor.clearSelection();
            draw();
            return true;
          }
          if (this._selection.hasSelection) {
            this.pointerMode.clearSelection(c);
            return true;
          }
          this.cancelActive();
          draw();
          return true;
        }
        this.cancelActive();
        draw();
        return true;
      },
    });

    // delete — 删除选中形状或顶点
    km.registerAction({
      name: 'delete',
      combo: 'delete',
      label: '删除选中',
      handler: e => {
        const c = ctx();
        if (this._pointerModeConfig === 'coupled') {
          if (this.pointerMode.vertexEditor.hasSelectedVertex) {
            this.pointerMode.vertexEditor.deleteSelectedVertex(e, c);
            return true;
          }
          this.pointerMode.deleteSelected(e, c);
          return true;
        }
        if (this._activeTool?.name === 'pointer') {
          if (this.pointerMode.vertexEditor.deleteSelectedVertex(e, c)) return true;
          this.pointerMode.deleteSelected(e, c);
          return true;
        }
        if (this._activeTool?.onKeyDown) {
          this._activeTool.onKeyDown(e, c);
          return true;
        }
        return false;
      },
    });

    // backspace — 共享 delete 动作
    km.registerAction({
      name: 'backspace',
      combo: 'backspace',
      label: '删除选中（Backspace）',
      handler: e =>
        km.handleKeyDown(
          new KeyboardEvent('keydown', {
            key: 'Delete',
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
          }) as KeyboardEvent,
        ),
    });

    // group — Ctrl+G 组合
    km.registerAction({
      name: 'group',
      combo: 'ctrl+g',
      label: '组合选中形状',
      handler: () => {
        this.pointerMode.groupEditor.tryGroup(ctx());
        return true;
      },
    });

    // ungroup — Ctrl+Shift+G 取消组合
    km.registerAction({
      name: 'ungroup',
      combo: 'ctrl+shift+g',
      label: '取消组合',
      handler: () => {
        this.pointerMode.groupEditor.tryUngroup(ctx());
        return true;
      },
    });

    // undo — Ctrl+Z 撤销
    km.registerAction({
      name: 'undo',
      combo: 'ctrl+z',
      label: '撤销',
      handler: () => {
        if (this._stage.undoManager.undo()) {
          draw();
          return true;
        }
        return false;
      },
    });

    // redo — Ctrl+Shift+Z / Ctrl+Y 重做（注册两个 combo 指向同一动作）
    km.registerAction({
      name: 'redo',
      combo: 'ctrl+shift+z',
      label: '重做',
      handler: () => {
        if (this._stage.undoManager.redo()) {
          draw();
          return true;
        }
        return false;
      },
    });
    // Ctrl+Y 作为 redo 的别名
    km.registerAction({
      name: 'redo-alt',
      combo: 'ctrl+y',
      label: '重做（Ctrl+Y）',
      handler: () => {
        if (this._stage.undoManager.redo()) {
          draw();
          return true;
        }
        return false;
      },
    });

    // copy — Ctrl+C 复制选中形状
    km.registerAction({
      name: 'copy',
      combo: 'ctrl+c',
      label: '复制',
      handler: () => {
        const selected = this._getSelectedShapes();
        if (selected.length === 0) return false;
        this._stage.clipboardManager.copy(selected);
        return true;
      },
    });

    // paste — Ctrl+V 粘贴
    km.registerAction({
      name: 'paste',
      combo: 'ctrl+v',
      label: '粘贴',
      handler: () => {
        const layer = this._getShapeLayer();
        if (!layer) return false;
        const pasted = this._stage.clipboardManager.paste(layer);
        if (pasted.length === 0) return false;
        // 录入撤销栈
        const cmds = pasted.map(s => new AddShapeCommand(s, layer));
        const cmd = cmds.length === 1 ? cmds[0]! : new BatchCommand('paste', cmds);
        this._stage.undoManager.pushUndo(cmd);
        // 选中粘贴的形状
        this._selection.replaceSelection(pasted.map(s => String(s._id)));
        this._emit({ type: 'shapeAdd', detail: { shapeIds: pasted.map(s => String(s._id)) } });
        draw();
        return true;
      },
    });

    // duplicate — Ctrl+D 再制（复制 + 粘贴一步到位）
    km.registerAction({
      name: 'duplicate',
      combo: 'ctrl+d',
      label: '再制',
      handler: () => {
        const selected = this._getSelectedShapes();
        if (selected.length === 0) return false;
        const layer = this._getShapeLayer();
        if (!layer) return false;
        this._stage.clipboardManager.copy(selected);
        const pasted = this._stage.clipboardManager.paste(layer);
        if (pasted.length === 0) return false;
        // 录入撤销栈
        const cmds = pasted.map(s => new AddShapeCommand(s, layer));
        const cmd = cmds.length === 1 ? cmds[0]! : new BatchCommand('duplicate', cmds);
        this._stage.undoManager.pushUndo(cmd);
        // 选中再制的形状
        this._selection.replaceSelection(pasted.map(s => String(s._id)));
        this._emit({ type: 'shapeAdd', detail: { shapeIds: pasted.map(s => String(s._id)) } });
        draw();
        return true;
      },
    });

    // select-all — Ctrl+A 选中所有形状
    km.registerAction({
      name: 'select-all',
      combo: 'ctrl+a',
      label: '全选',
      handler: () => {
        const layer = this._getShapeLayer();
        if (!layer) return false;
        const shapes = (layer as any).getChildren?.() ?? layer.children ?? [];
        if (shapes.length === 0) return false;
        const ids = shapes
          .filter((s: any) => s.className && s.className !== 'Layer')
          .map((s: any) => String(s._id));
        this._selection.replaceSelection(ids);
        draw();
        return true;
      },
    });

    // zoom-in — Ctrl+= / Ctrl+Shift+= 放大
    km.registerAction({
      name: 'zoom-in',
      combo: 'ctrl+=',
      label: '放大',
      handler: () => {
        const canvas = this._stage.sceneCanvas?.element;
        if (!canvas) return false;
        this._viewport.zoom(1.25, canvas.clientWidth, canvas.clientHeight);
        draw();
        return true;
      },
    });

    // zoom-out — Ctrl+- 缩小
    km.registerAction({
      name: 'zoom-out',
      combo: 'ctrl+-',
      label: '缩小',
      handler: () => {
        const canvas = this._stage.sceneCanvas?.element;
        if (!canvas) return false;
        this._viewport.zoom(1 / 1.25, canvas.clientWidth, canvas.clientHeight);
        draw();
        return true;
      },
    });

    // zoom-fit — Ctrl+0 适应全部形状
    km.registerAction({
      name: 'zoom-fit',
      combo: 'ctrl+0',
      label: '适应全部',
      handler: () => {
        const canvas = this._stage.sceneCanvas?.element;
        if (!canvas) return false;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        // 计算所有形状的包围盒
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        let hasShape = false;
        this._stage.walk((node: any) => {
          if (!node.className || node.className === 'Layer' || node.className === 'Stage') return;
          const r = node.getWorldAABB?.();
          if (!r) return;
          hasShape = true;
          if (r.x < minX) minX = r.x;
          if (r.y < minY) minY = r.y;
          if (r.x + r.width > maxX) maxX = r.x + r.width;
          if (r.y + r.height > maxY) maxY = r.y + r.height;
        });
        if (hasShape) {
          this._viewport.fitToRect(
            { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
            w,
            h,
          );
        } else {
          this._viewport.resetToCenter(new Vector2(0, 0), w, h);
        }
        draw();
        return true;
      },
    });
  }

  private _buildContext(event: ToolEvent, target: Shape | null): ToolContext {
    return {
      event,
      toolName: this._activeTool?.name ?? '',
      viewport: this._viewport,
      selection: this._selection,
      stage: this._stage,
      hitTest: this._stage.hitTest,
      target,
      groupConfig: this._stage.groupConfig,
      requestRender: () => this._stage.draw(),
      emitSceneEvent: e => this._emit(e),
    };
  }

  private _buildKeyboardContext(): ToolContext {
    return {
      event: {
        evt: new PointerEvent('pointerdown'),
        worldPos: { x: 0, y: 0 },
        screenPos: { x: 0, y: 0 },
        pointerId: 0,
        isTrusted: false,
      },
      toolName: this._activeTool?.name ?? '',
      viewport: this._viewport,
      selection: this._selection,
      stage: this._stage,
      hitTest: this._stage.hitTest,
      target: null,
      groupConfig: this._stage.groupConfig,
      requestRender: () => this._stage.draw(),
      emitSceneEvent: e => this._emit(e),
    };
  }

  /** 应用光标到 canvas（每次事件后调用） */
  private _applyCursor(): void {
    const canvas = this._stage.sceneCanvas?.element as HTMLCanvasElement | undefined;
    if (!canvas) return;
    this.cursorManager.setPointerContext(this._activePointerMode.cursorContext);
    this.cursorManager.applyToCanvas(canvas);
  }

  /** 绘制辅助十字线 */
  private _drawAuxiliary(
    ctx: CanvasRenderingContext2D,
    viewport: { scale: number; offsetX: number; offsetY: number },
  ): void {
    if (!this._pointerInside) return;
    const ch = this._stage.auxiliary;
    if (!ch.shouldShow(this.cursorManager.activeContext)) return;

    const canvas = this._stage.sceneCanvas?.element;
    if (!canvas) return;
    const pr = this._stage.sceneCanvas.pixelRatio;
    const w = canvas.width / (pr * viewport.scale);
    const h = canvas.height / (pr * viewport.scale);
    const x = -viewport.offsetX / viewport.scale;
    const y = -viewport.offsetY / viewport.scale;

    ch.draw(ctx, this._lastWorldPos, { x, y, width: w, height: h }, viewport.scale);
  }

  /**
   * 立即绘制十字线（不等 rAF）。
   * 在 handleMouseMove 中调用，消除 batchDraw 帧延迟。
   * batchDraw 在下一帧清除画布并重绘（含十字线），不会残留。
   */
  private _drawAuxiliaryImmediate(): void {
    if (!this._pointerInside) return;
    const ch = this._stage.auxiliary;
    if (!ch.shouldShow(this.cursorManager.activeContext)) return;

    const canvasMgr = this._stage.sceneCanvas;
    if (!canvasMgr) return;

    const canvas = canvasMgr.element;
    const ctx = canvasMgr.ctx;
    const pr = canvasMgr.pixelRatio;
    const vp = this._viewport.getState();

    ctx.save();
    ctx.setTransform(pr, 0, 0, pr, 0, 0);
    ctx.translate(vp.offsetX, vp.offsetY);
    ctx.scale(vp.scale, vp.scale);

    const w = canvas.width / (pr * vp.scale);
    const h = canvas.height / (pr * vp.scale);
    const x = -vp.offsetX / vp.scale;
    const y = -vp.offsetY / vp.scale;

    ch.draw(ctx, this._lastWorldPos, { x, y, width: w, height: h }, vp.scale);
    ctx.restore();
  }

  /** 触发场景变化事件（通过 Stage.fire 传递到上层） */
  private _emit(event: SceneEvent): void {
    this._stage.fire('sceneChange', { data: event });
  }

  /** 获取工具注册的动作名列表（用于注销） */
  private _toolActionNames(tool: IInteractionTool): string[] {
    if (!tool.keyBindings) return [];
    return Object.entries(tool.keyBindings).map(
      ([combo, action]) => `tool:${tool.name}:${typeof action === 'string' ? action : combo}`,
    );
  }

  /** 获取选中形状列表 */
  private _getSelectedShapes(): Shape[] {
    const result: Shape[] = [];
    this._stage.walk((node: any) => {
      if (this._selection.has(String(node._id))) result.push(node);
    });
    return result;
  }

  /** 获取第一个形状图层（Layer） */
  private _getShapeLayer(): Container | null {
    const bg = this._stage.getBackgroundLayer();
    for (const child of this._stage.getChildren()) {
      if ((child as Container).className !== 'Layer') continue;
      // 背景层只放 BackgroundImage；形状放进去后业务层重建形状层时清不掉，撤销会残留
      if (child === bg) continue;
      return child as Container;
    }
    return null;
  }
}
