import type { Stage } from '../core/Stage';
import type { Node } from '../core/Node';
import { Vector2 } from '../math/Vector2';
import type { CanvasEvent } from '../types';
import type { ToolEvent } from '../interaction/types';

/** 内部事件数据，传递给 Node.fire()。与 ToolEvent 结构一致。 */
type EventData = ToolEvent;

/**
 * InputManager — DOM 事件 → 场景图事件
 *
 * 职责：
 * 1. 监听 Stage canvas 上的 DOM 事件（PointerEvent / WheelEvent）
 * 2. 通过 HitCanvas 命中检测找到目标 Shape
 * 3. 派发场景图事件（click, mousedown, mousemove, mouseup, mouseenter, mouseleave, wheel, dblclick）
 * 4. rAF 节流 mousemove
 * 5. click 检测（mousedown + mouseup 在同一目标上）
 * 6. mouseenter/mouseleave 跟踪（记录上一帧的 hover 目标）
 *
 * 使用方式：
 * ```ts
 * const input = new InputManager(stage);
 * input.bind();   // 开始监听
 * input.unbind(); // 停止监听
 * ```
 */
export class InputManager {
  private _stage: Stage;
  private _canvas: HTMLCanvasElement;

  // 状态跟踪
  private _hoverTarget: Node | null = null; // 当前鼠标悬停的节点
  private _mouseDownTarget: Node | null = null; // mousedown 时的目标节点
  private _mouseDownButton: number = -1; // mousedown 时的按钮
  private _mouseDownPos: Vector2 = Vector2.ZERO; // mousedown 时的世界坐标

  // 鼠标当前位置
  private _worldPos: Vector2 = Vector2.ZERO;
  private _screenPos: Vector2 = Vector2.ZERO;

  // rAF 节流
  private _moveRafId: number = 0;
  private _pendingMoveEvent: PointerEvent | null = null;

  // 绑定的处理器引用（用于 unbind）
  private _handlers: Record<string, (e: any) => void> = {};

  // double-click 检测
  private _lastClickTime: number = 0;
  private _lastClickTarget: Node | null = null;
  private _dblClickThreshold: number = 320; // ms

  // click/dblclick 冲突解决
  private _resolveClickConflict: boolean = false;
  private _pendingClickTimer: number = 0;
  private _pendingClickData: EventData | null = null;
  private _pendingClickTarget: Node | null = null;

  /** 工具事件回调（由 Stage 设置）。
   * 当 InputManager 处理完 DOM 事件并找到 hitTarget 后，
   * 调用此回调将事件和目标传递给 ToolManager。
   * scope 参数标识键盘事件来源：'window'（全局）或 'canvas'（canvas 聚焦）。
   */
  onToolEvent:
    | ((
        type:
          'mousedown' | 'mousemove' | 'mouseup' | 'dblclick' | 'mouseleave' | 'keydown' | 'keyup',
        event: EventData | KeyboardEvent | null,
        target: Node | null,
        scope?: 'window' | 'canvas',
      ) => boolean | void)
    | null = null;

  /**
   * 创建 InputManager 实例。
   *
   * @param stage - 所属的 Stage 实例，用于访问场景画布和命中测试
   */
  constructor(stage: Stage) {
    this._stage = stage;
    this._canvas = stage.sceneCanvas.element;
  }

  // ---------------------------------------------------------------------------
  // 配置
  // ---------------------------------------------------------------------------

  /**
   * 双击判定阈值（毫秒），两次点击间隔小于此值视为双击。默认 320ms。
   */
  get dblClickThreshold(): number {
    return this._dblClickThreshold;
  }
  set dblClickThreshold(value: number) {
    this._dblClickThreshold = value;
  }

  /**
   * 是否启用 click/dblclick 冲突解决。
   *
   * false（默认）：click 立即触发，dblclick 前会伴随两次 click（与浏览器行为一致）。
   * true：click 延迟触发，期间收到第二次 click 则取消并改为 dblclick。
   *        上层不会收到冲突的 click 事件，适合「单击选中、双击编辑」等场景。
   */
  get resolveClickConflict(): boolean {
    return this._resolveClickConflict;
  }
  set resolveClickConflict(value: boolean) {
    this._resolveClickConflict = value;
    if (!value) this._cancelPendingClick();
  }

  // ---------------------------------------------------------------------------
  // 绑定/解绑
  // ---------------------------------------------------------------------------

  /** 是否已绑定（防止重复绑定导致事件监听器叠加） */
  private _bound = false;

  /**
   * 绑定 DOM 事件监听器到场景画布。
   * 开始接收 PointerEvent、WheelEvent 和键盘事件，并将事件路由到场景图和 ToolManager。
   * 重复调用安全——自动先 unbind 再重新绑定。
   */
  bind(): void {
    if (this._bound) this.unbind();
    this._bound = true;
    const canvas = this._canvas;

    this._handlers = {
      pointerdown: (e: PointerEvent) => {
        this._handlePointerDown(e);
        // 点击 canvas 时确保获得焦点（canvas scope 快捷键需要）
        if (e.target === canvas) canvas.focus();
      },
      pointermove: (e: PointerEvent) => this._handlePointerMove(e),
      pointerup: (e: PointerEvent) => this._handlePointerUp(e),
      // 指针离开画布：悬浮提示和辅助十字线都该消失，别停在最后一次的位置上
      pointerleave: () => this.onToolEvent?.('mouseleave', null, null),
      wheel: (e: WheelEvent) => this._handleWheel(e),
      contextmenu: (e: MouseEvent) => e.preventDefault(),
      keydown: (e: KeyboardEvent) => this._handleKeyDown(e),
      keyup: (e: KeyboardEvent) => this._handleKeyUp(e),
    };

    canvas.addEventListener('pointerdown', this._handlers.pointerdown!);
    canvas.addEventListener('pointermove', this._handlers.pointermove!);
    canvas.addEventListener('pointerup', this._handlers.pointerup!);
    canvas.addEventListener('pointerleave', this._handlers.pointerleave!);
    canvas.addEventListener('wheel', this._handlers.wheel!, { passive: false });
    canvas.addEventListener('contextmenu', this._handlers.contextmenu!);
    // 键盘事件只监听 window，通过 document.activeElement 判断 canvas 是否聚焦
    // canvas 聚焦时：先尝试 canvas scope action，再尝试 window scope action
    // canvas 未聚焦时：仅 window scope action（过滤 input/textarea/select）
    window.addEventListener('keydown', this._handlers.keydown!);
    window.addEventListener('keyup', this._handlers.keyup!);
    // tabindex 使 canvas 可聚焦（点击时自动获得焦点）
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');
  }

  /**
   * 解绑所有 DOM 事件监听器，停止接收输入事件。
   * 清除悬停目标和待执行的延迟 click 定时器。
   */
  unbind(): void {
    const canvas = this._canvas;
    canvas.removeEventListener('pointerdown', this._handlers.pointerdown!);
    canvas.removeEventListener('pointermove', this._handlers.pointermove!);
    canvas.removeEventListener('pointerup', this._handlers.pointerup!);
    canvas.removeEventListener('pointerleave', this._handlers.pointerleave!);
    canvas.removeEventListener('wheel', this._handlers.wheel!);
    canvas.removeEventListener('contextmenu', this._handlers.contextmenu!);
    window.removeEventListener('keydown', this._handlers.keydown!);
    window.removeEventListener('keyup', this._handlers.keyup!);
    if (this._handlers.canvasKeydown)
      canvas.removeEventListener('keydown', this._handlers.canvasKeydown);
    if (this._handlers.canvasKeyup) canvas.removeEventListener('keyup', this._handlers.canvasKeyup);
    this._handlers = {};
    this._cancelPendingClick();
    // 取消待执行的 mousemove rAF + 清理引用
    if (this._moveRafId) {
      cancelAnimationFrame(this._moveRafId);
      this._moveRafId = 0;
    }
    this._pendingMoveEvent = null;
    this._hoverTarget = null;
    this.onToolEvent = null;
    this._bound = false;
  }

  // ---------------------------------------------------------------------------
  // 坐标查询
  // ---------------------------------------------------------------------------

  /**
   * 获取当前鼠标的世界坐标（经视口变换后的坐标）。
   * @returns 世界坐标向量
   */
  getMouseWorldPos(): Vector2 {
    return this._worldPos;
  }

  /**
   * 获取当前鼠标在画布上的屏幕坐标（未经过视口变换的 canvas 逻辑坐标）。
   * @returns 屏幕坐标向量
   */
  getMouseScreenPos(): Vector2 {
    return this._screenPos;
  }

  // ---------------------------------------------------------------------------
  // 事件处理
  // ---------------------------------------------------------------------------

  private _handlePointerDown(e: PointerEvent): void {
    // 捕获指针（确保后续 move/up 事件即使离开 canvas 也能收到）
    this._canvas.setPointerCapture(e.pointerId);

    const { worldPos, screenPos } = this._calcPositions(e);
    this._worldPos = worldPos;
    this._screenPos = screenPos;

    const target = this._hitTest(screenPos);
    const data: EventData = {
      evt: e,
      worldPos,
      screenPos,
      pointerId: e.pointerId,
      isTrusted: true,
    };

    // 记录 mousedown 状态
    this._mouseDownTarget = target;
    this._mouseDownButton = e.button;
    this._mouseDownPos = worldPos.clone();

    // 派发 mousedown 事件
    const node = target ?? this._stage;
    node.fire('mousedown', data);

    // 通知 ToolManager
    this.onToolEvent?.('mousedown', data, target);
  }

  private _handlePointerMove(e: PointerEvent): void {
    // rAF 节流：只处理最后一次 move
    this._pendingMoveEvent = e;
    if (this._moveRafId) return;
    this._moveRafId = requestAnimationFrame(() => {
      this._moveRafId = 0;
      if (!this._pendingMoveEvent) return;
      this._processMove(this._pendingMoveEvent);
      this._pendingMoveEvent = null;
    });
  }

  private _processMove(e: PointerEvent): void {
    const { worldPos, screenPos } = this._calcPositions(e);
    this._worldPos = worldPos;
    this._screenPos = screenPos;

    const target = this._hitTest(screenPos);
    const data: EventData = {
      evt: e,
      worldPos,
      screenPos,
      pointerId: e.pointerId,
      isTrusted: true,
    };

    // mouseenter / mouseleave 检测
    if (target !== this._hoverTarget) {
      // 离开旧目标
      if (this._hoverTarget) {
        this._hoverTarget.fire('mouseleave', data);
      }
      // 进入新目标
      if (target) {
        target.fire('mouseenter', data);
      }
      this._hoverTarget = target;
    }

    // 派发 mousemove 事件
    const node = target ?? this._stage;
    node.fire('mousemove', data);

    // 通知 ToolManager
    this.onToolEvent?.('mousemove', data, target);
  }

  private _handlePointerUp(e: PointerEvent): void {
    const { worldPos, screenPos } = this._calcPositions(e);
    this._worldPos = worldPos;
    this._screenPos = screenPos;

    const target = this._hitTest(screenPos);
    const data: EventData = {
      evt: e,
      worldPos,
      screenPos,
      pointerId: e.pointerId,
      isTrusted: true,
    };

    // 派发 mouseup 事件
    const node = target ?? this._stage;
    node.fire('mouseup', data);

    // 通知 ToolManager
    this.onToolEvent?.('mouseup', data, target);

    // click 检测：同一目标 + 同一按钮 + 未移动（距离 < 5px）
    if (target && target === this._mouseDownTarget && e.button === this._mouseDownButton) {
      const movedDist = worldPos.distanceTo(this._mouseDownPos);
      if (movedDist < 5) {
        if (this._resolveClickConflict) {
          this._handleClickWithConflictResolution(target, data);
        } else {
          this._handleClickDefault(target, data);
        }
      }
    }

    // 清理 mousedown 状态
    this._mouseDownTarget = null;
    this._mouseDownButton = -1;

    // 释放指针捕获
    try {
      this._canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* 已释放则忽略 */
    }
  }

  // ---------------------------------------------------------------------------
  // click / dblclick 处理
  // ---------------------------------------------------------------------------

  /** 默认模式：click 立即触发，dblclick 前伴随两次 click */
  private _handleClickDefault(target: Node, data: EventData): void {
    target.fire('click', data);

    const now = performance.now();
    if (target === this._lastClickTarget && now - this._lastClickTime < this._dblClickThreshold) {
      target.fire('dblclick', data);
      this.onToolEvent?.('dblclick', data, target); // 通知 ToolManager
      this._lastClickTime = 0;
      this._lastClickTarget = null;
    } else {
      this._lastClickTime = now;
      this._lastClickTarget = target;
    }
  }

  /** 冲突解决模式：click 延迟触发，期间收到第二次 click 则改为 dblclick */
  private _handleClickWithConflictResolution(target: Node, data: EventData): void {
    const now = performance.now();

    if (
      this._pendingClickTimer &&
      target === this._pendingClickTarget &&
      now - this._lastClickTime < this._dblClickThreshold
    ) {
      // 第二次 click 在阈值内 + 同一目标 → 取消 pending click，触发 dblclick
      this._cancelPendingClick();
      target.fire('dblclick', data);
      this._lastClickTime = 0;
      this._pendingClickTarget = null;
    } else {
      // 第一次 click → 延迟触发
      this._cancelPendingClick(); // 清除之前的 pending（如果有）
      this._lastClickTime = now;
      this._pendingClickTarget = target;
      this._pendingClickData = data;
      this._pendingClickTimer = window.setTimeout(() => {
        // 超时未收到第二次 click → 确认是单击
        this._pendingClickTimer = 0;
        const pendingTarget = this._pendingClickTarget;
        const pendingData = this._pendingClickData;
        this._pendingClickTarget = null;
        this._pendingClickData = null;
        if (pendingTarget && pendingData) {
          pendingTarget.fire('click', pendingData);
        }
      }, this._dblClickThreshold);
    }
  }

  /** 取消待执行的延迟 click */
  private _cancelPendingClick(): void {
    if (this._pendingClickTimer) {
      clearTimeout(this._pendingClickTimer);
      this._pendingClickTimer = 0;
      this._pendingClickTarget = null;
      this._pendingClickData = null;
    }
  }

  private _handleWheel(e: WheelEvent): void {
    e.preventDefault(); // 阻止页面滚动

    const { worldPos, screenPos } = this._calcPositions(e);
    const data: EventData = { evt: e, worldPos, screenPos, pointerId: 0, isTrusted: true };

    // 视口缩放
    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    this._stage.viewport.zoomAt(screenPos, factor);
    this._stage.draw();

    // 同时派发 wheel 事件到场景图（上层可监听）
    const target = this._hitTest(screenPos);
    const node = target ?? this._stage;
    node.fire('wheel', data);
  }

  // ---------------------------------------------------------------------------
  // 键盘事件
  // ---------------------------------------------------------------------------

  private _handleKeyDown(e: KeyboardEvent): void {
    // 忽略 input/textarea/select 中的事件（避免干扰用户输入）
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const canvasFocused = document.activeElement === this._canvas;
    if (canvasFocused) {
      // canvas 聚焦：先尝试 canvas scope，已处理则不再尝试 window scope
      const handled = this.onToolEvent?.('keydown', e, null, 'canvas');
      if (!handled) this.onToolEvent?.('keydown', e, null, 'window');
    } else {
      // canvas 未聚焦：仅 window scope
      this.onToolEvent?.('keydown', e, null, 'window');
    }
  }

  private _handleKeyUp(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const canvasFocused = document.activeElement === this._canvas;
    this.onToolEvent?.('keyup', e, null, canvasFocused ? 'canvas' : 'window');
  }

  // ---------------------------------------------------------------------------
  // 坐标计算
  // ---------------------------------------------------------------------------

  private _calcPositions(e: PointerEvent | MouseEvent): { worldPos: Vector2; screenPos: Vector2 } {
    const rect = this._canvas.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // canvas 逻辑坐标（用于 HitCanvas 像素查找）
    const canvasW = this._stage.sceneCanvas.width;
    const canvasH = this._stage.sceneCanvas.height;
    const canvasX = screenX * (canvasW / rect.width);
    const canvasY = screenY * (canvasH / rect.height);

    // 世界坐标（考虑视口 pan/zoom）
    const worldPos = this._stage.viewport.screenToWorld(canvasX, canvasY);

    return {
      worldPos,
      screenPos: new Vector2(canvasX, canvasY),
    };
  }

  /** 通过 HitCanvas 命中检测找到目标 Shape（pos 为 canvas 逻辑坐标） */
  private _hitTest(canvasPos: Vector2): Node | null {
    // 形状渲染时已在 setTransform 中合并了 viewport 变换，
    // 所以 HitCanvas 上形状的像素位置 = canvas 逻辑坐标（无需再次变换）
    return this._stage.hitTest.hitTestByColor(canvasPos.x, canvasPos.y);
  }
}
