import { Vector2 } from '../math/Vector2';
import type { ToolContext } from './types';
import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';
import { ResizeHandleManager, type ShapeSnapshot } from './ResizeHandleManager';
import type { HandlePosition, ResizeHandleInfo, Vector2d } from '../types';
import { GroupEditor } from './tools/GroupEditor';
import { VertexEditor } from './tools/VertexEditor';
import type { CursorContext } from './CursorManager';
import { handleCursorContext } from './CursorManager';
import { MoveShapeCommand } from './commands/MoveShapeCommand';
import { ResizeShapeCommand } from './commands/ResizeShapeCommand';
import { RotateShapeCommand } from './commands/RotateShapeCommand';
import { EditVertexCommand } from './commands/EditVertexCommand';
import { RemoveShapeCommand } from './commands/RemoveShapeCommand';
import { BatchCommand } from './commands/Command';
import { BULK_SELECTION } from './SelectionManager';

/**
 * PointerMode — 纯指针交互模块
 *
 * 从 PointerTool 提取的指针交互逻辑，可被 ToolManager 在 coupled 模式下
 * 作为所有工具的共享指针交互层使用。
 *
 * 职责：
 * 1. tryHandleHit — 左键检测 resize/rotate/vertex handle 命中（coupled 模式优先）
 * 2. onMouseDown/Move/Up — 右键万能指针（选择/移动/resize/旋转/顶点编辑/框选）
 * 3. updateHover — hover 检测 + 光标样式
 * 4. drawPreview — 渲染选中框、resize handles、顶点 handles、旋转 handle、tooltip
 */

type DragMode = 'none' | 'move' | 'resize' | 'rotate' | 'vertex-drag' | 'box-select';

export class PointerMode {
  private _dragMode: DragMode = 'none';
  private _dragStartWorld: Vector2 = Vector2.ZERO;
  /** 按下时点中的多选成员；mouseup 确认没拖动才收回到它，拖动了就保留多选 */
  private _pendingClickUnit: string | null = null;

  /** 是否正处在拖拽中（move/resize/rotate/vertex/box-select）。渲染据此省掉命中画布 */
  get isDragging(): boolean {
    return this._dragMode !== 'none';
  }
  /** 当前吸附参考线（移动时由 SnapManager 填充，renderPreview 绘制） */
  private _snapGuides: Array<{ axis: 'h' | 'v'; position: number }> = [];
  private _shapeSnapshots: Map<string, ShapeSnapshot> = new Map();
  private _resizeHandle: HandlePosition | null = null;
  private _resizeTarget: Shape | null = null;
  private _boxSelectStart: Vector2 = Vector2.ZERO;
  private _boxSelectEnd: Vector2 = Vector2.ZERO;
  /** 按下时是否带 Ctrl，决定 mouseup 时算不算「单纯点空白」（见 _finishBoxSelect） */
  private _boxSelectCtrl = false;
  private _rotateTarget: Shape | null = null;
  private _rotateStartAngle: number = 0;

  private _hoverHandle: HandlePosition | null = null;
  private _hoverShape: Shape | null = null;
  private _cursorContext: CursorContext = 'idle';

  // hoverChange 事件去重（避免每帧重复触发）
  private _lastHoverShapeId: string | null = null;
  private _lastHoverVertexIndex: number = -2;
  private _lastHoverHandle: string | null = null;

  /** Group 穿透编辑策略 */
  readonly groupEditor = new GroupEditor();
  /** 顶点编辑策略 */
  readonly vertexEditor = new VertexEditor();

  /** resize handle 检测大小（屏幕像素） */
  handleSize = 6;
  /** 顶点 handle 检测大小（屏幕像素） */
  vertexHandleSize = 5;

  /** 当前 hover 的 resize handle 位置（未 hover 时为 null） */
  get hoverHandle(): HandlePosition | null {
    return this._hoverHandle;
  }
  /** 当前 hover 的 Shape（未 hover 时为 null） */
  get hoverShape(): Shape | null {
    return this._hoverShape;
  }
  /** 当前光标上下文（由 CursorManager 读取） */
  get cursorContext(): CursorContext {
    return this._cursorContext;
  }
  /** 设置光标上下文 */
  set cursorContext(ctx: CursorContext) {
    this._cursorContext = ctx;
  }

  /**
   * 当前是否处于拖拽激活状态
   * @returns true 表示正在执行 move/resize/rotate/vertex-drag/box-select 之一
   */
  isActive(): boolean {
    return this._dragMode !== 'none';
  }

  // ===========================================================================
  // 公共 API
  // ===========================================================================

  /**
   * 左键 handle 命中检测（coupled 模式下，工具收到左键事件前调用）。
   * 仅检测 resize/rotate/vertex handle，不选中不移动形状。
   * @param ctx 工具上下文
   * @returns true = 命中了 handle，调用方应拦截此事件。
   */
  tryHandleHit(ctx: ToolContext): boolean {
    const worldPos = Vector2.from(ctx.event.worldPos);
    return this._tryHandle(ctx, worldPos);
  }

  /**
   * 指针鼠标按下事件处理
   * 按优先级依次尝试：handle 命中 → 选中目标 → 线段包围盒命中 → 框选
   * @param ctx 工具上下文
   */
  onMouseDown(ctx: ToolContext): void {
    const evt = ctx.event;
    const worldPos = Vector2.from(evt.worldPos);
    const button = (evt.evt as MouseEvent).button;
    const ctrl = (evt.evt as MouseEvent).ctrlKey || (evt.evt as MouseEvent).metaKey;

    // coupled 模式下，右键进入指针交互
    // separated 模式下（PointerTool），左键进入指针交互
    if (this._tryHandle(ctx, worldPos)) return;
    if (this._trySelectTarget(ctx, worldPos, ctrl)) return;
    if (!ctrl && this._tryLineBboxHit(ctx, worldPos)) return;
    this._startBoxSelect(ctx, worldPos, ctrl);
  }

  /**
   * 指针鼠标移动事件处理
   * 根据当前拖拽模式分发到对应的移动逻辑（move/resize/rotate/vertex-drag/box-select）
   * @param ctx 工具上下文
   */
  onMouseMove(ctx: ToolContext): void {
    const worldPos = Vector2.from(ctx.event.worldPos);

    switch (this._dragMode) {
      case 'move':
        this._doMove(ctx, worldPos);
        break;
      case 'resize':
        this._doResize(ctx, worldPos);
        break;
      case 'rotate':
        this._doRotate(ctx, worldPos);
        break;
      case 'vertex-drag':
        this._doVertexDrag(ctx, worldPos);
        break;
      case 'box-select':
        this._doBoxSelect(ctx, worldPos);
        break;
      case 'none':
        // 空闲态：更新 hover 状态（resize handle 方向检测、光标变化）
        this.updateHover(ctx);
        break;
    }
  }

  /**
   * 指针鼠标释放事件处理
   * 完成框选、提交移动/resize/旋转/顶点编辑的撤销命令、处理顶点选中
   * @param ctx 工具上下文
   */
  onMouseUp(ctx: ToolContext): void {
    if (this._dragMode === 'box-select') {
      this._finishBoxSelect(ctx);
    }

    // 移动结束 → 提交撤销命令
    if (this._dragMode === 'move') {
      const moved = this._commitMoveUndo(ctx);
      // 纯单击（没拖动）点在多选成员上：收回到点中的那个单位。
      // 按下时保留多选是为了整批拖，拖没拖要到这一刻才知道
      if (!moved && this._pendingClickUnit) {
        ctx.selection.replaceSelection([this._pendingClickUnit]);
      }
    }

    // resize 结束 → 提交撤销命令
    if (this._dragMode === 'resize') {
      this._commitResizeUndo(ctx);
    }

    // rotate 结束 → 提交撤销命令
    if (this._dragMode === 'rotate') {
      this._commitRotateUndo(ctx);
    }

    // vertex-drag 结束 → 提交撤销命令
    if (this._dragMode === 'vertex-drag') {
      this._commitVertexEditUndo(ctx);
    }

    // 顶点选中判定
    if (this.vertexEditor.pendingSelect) {
      const worldPos = Vector2.from(ctx.event.worldPos);
      const dist = worldPos.distanceTo(this._dragStartWorld);
      if (dist < 3) {
        const { shape, index } = this.vertexEditor.pendingSelect;
        if (
          shape === this.vertexEditor.selectedShape &&
          index === this.vertexEditor.selectedIndex
        ) {
          this.vertexEditor.selectedShape = null;
          this.vertexEditor.selectedIndex = -1;
        } else {
          this.vertexEditor.selectedShape = shape;
          this.vertexEditor.selectedIndex = index;
        }
      }
      this.vertexEditor.pendingSelect = null;
      this.vertexEditor.notifySelection(ctx);
    }

    this._resetDragState();
    ctx.requestRender();
  }

  /**
   * 取消当前指针交互状态
   * 重置拖拽模式、清除顶点编辑状态
   *
   * @param ctx 传了才发 vertexSelect：换工具同样会清掉选中顶点，
   *   不上报的话上层就停在旧的选中值上
   */
  cancel(ctx?: ToolContext): void {
    const wasDragging = this.isDragging;
    this._resetDragState();
    this.vertexEditor.selectedShape = null;
    this.vertexEditor.selectedIndex = -1;
    this.vertexEditor.hoverShape = null;
    this.vertexEditor.hoverIndex = -1;
    if (ctx) this.vertexEditor.notifySelection(ctx);
    // 拖拽期间命中画布是空的，中途结束必须补一帧把它画回来
    if (wasDragging) ctx?.requestRender();
  }

  /**
   * 清空所有悬浮状态（指针离开画布时调用）。
   *
   * 不清的话 hover 的手柄、顶点和名字气泡会停在最后一次 mousemove 的位置上，
   * 看起来像卡在画布边缘。
   * @param ctx 工具上下文
   */
  clearHover(ctx: ToolContext): void {
    this._hoverHandle = null;
    this._hoverShape = null;
    this.vertexEditor.resetHover();
    this._cursorContext = 'idle';
    this._emitHoverChange(ctx);
  }

  /**
   * 清除所有选中状态（ESC 调用）
   * 同时退出 Group 编辑模式和顶点编辑状态
   * @param ctx 工具上下文
   */
  clearSelection(ctx: ToolContext): void {
    ctx.selection.clearSelection();
    if (ctx.selection.isEditingGroup) ctx.selection.exitEditMode();
    this.vertexEditor.selectedShape = null;
    this.vertexEditor.selectedIndex = -1;
    this.vertexEditor.notifySelection(ctx);
    ctx.requestRender();
  }

  /**
   * 删除所有选中形状（Delete 键调用）
   * 创建 RemoveShapeCommand 并提交到撤销栈
   * @param e 原生键盘事件
   * @param ctx 工具上下文
   */
  deleteSelected(e: KeyboardEvent, ctx: ToolContext): void {
    // 含「画布只读」成员的组不是一个可删除单位，与面板侧「锁定 id 不进画布选中集」
    // 是同一条规则。删一半留一半比整组拒删更难解释，宁可让用户先解锁。
    const selected = this.getSelectedShapes(ctx).filter(s => !this._hasReadOnlyDescendant(s));
    if (selected.length === 0) return;
    e.preventDefault();
    const commands: RemoveShapeCommand[] = [];
    const removedIds: string[] = [];
    for (const shape of selected) {
      const layer = shape.parent as Container;
      if (!layer) continue;
      const snap = shape.getResizeStrategy?.().createSnapshot(shape);
      commands.push(new RemoveShapeCommand(shape, layer, snap));
      removedIds.push(String(shape._id));
    }
    if (commands.length === 0) return;
    // 一次换集：逐条 deselect 发 n 个事件，接收方每个事件都要重建索引再解析一遍剩余选中
    const removed = new Set(removedIds);
    ctx.selection.replaceSelection(
      [...ctx.selection.selectedIds].filter(id => !removed.has(id)),
    );
    const cmd = commands.length === 1 ? commands[0]! : new BatchCommand('delete', commands);
    // 先发事件（形状还在场景图中），再执行删除
    ctx.emitSceneEvent({
      type: 'shapeRemove',
      detail: { shapeIds: selected.map(s => String(s._id)) },
    });
    ctx.stage.undoManager.execute(cmd);
    ctx.requestRender();
  }

  /**
   * 双击事件处理
   * 优先由 GroupEditor 处理（进入 Group 编辑模式），否则触发顶点编辑
   * @param ctx 工具上下文
   * @returns true 表示 GroupEditor 已处理
   */
  onDblClick(ctx: ToolContext): boolean {
    if (this.groupEditor.handleDblClick(ctx)) return true;
    this.vertexEditor.handleDblClick(ctx, this.getSelectedShapes(ctx));
    return false;
  }

  /**
   * hover 检测（分离模式 idle mouseMove + 耦合模式 mouseMove 时调用）
   * 依次检测旋转 handle、顶点 handle、resize handle，更新光标上下文
   * @param ctx 工具上下文
   */
  updateHover(ctx: ToolContext): void {
    const worldPos = Vector2.from(ctx.event.worldPos);
    const rm = ctx.stage.getToolManager().resizeHandleManager;
    const hs = this.handleSize / ctx.viewport.scale;
    const selectedShapes = this.getSelectedShapes(ctx);

    this.vertexEditor.hoverShape = null;
    this.vertexEditor.hoverIndex = -1;
    // 与 drawPreview 同一口径：手柄不画就不认它的 hover
    if (selectedShapes.length <= BULK_SELECTION) {
      for (const shape of selectedShapes) {
        if (this._hoverRotationHandle(shape, worldPos, ctx.viewport.scale, hs)) {
          this._emitHoverChange(ctx);
          return;
        }
        if (this._hoverVertexHandle(shape, worldPos, hs)) {
          this._emitHoverChange(ctx);
          return;
        }
        const handleCtx = this._hoverResizeHandle(shape, worldPos, hs, rm);
        if (handleCtx) {
          this._cursorContext = handleCtx;
          this._emitHoverChange(ctx);
          return;
        }
      }
    }

    this._hoverHandle = null;
    this._hoverShape = ctx.target;
    this._cursorContext = ctx.target ? 'hover-shape' : 'idle';
    this._emitHoverChange(ctx);
  }

  /**
   * 触发 hoverChange 事件（仅在 hover 状态实际变化时触发，避免每帧重复）
   * @param ctx 工具上下文
   */
  private _emitHoverChange(ctx: ToolContext): void {
    const shapeId = this._hoverShape ? String(this._hoverShape._id) : null;
    const vertexIndex = this.vertexEditor.hoverIndex;
    const handleDir = this._hoverHandle;

    // 去重：仅在状态变化时触发
    if (
      shapeId === this._lastHoverShapeId &&
      vertexIndex === this._lastHoverVertexIndex &&
      handleDir === this._lastHoverHandle
    )
      return;

    this._lastHoverShapeId = shapeId;
    this._lastHoverVertexIndex = vertexIndex;
    this._lastHoverHandle = handleDir;

    ctx.emitSceneEvent({
      type: 'hoverChange',
      detail: {
        shapeId,
        handleDirection: handleDir,
        rotateHandle: this._cursorContext === 'hover-rotate',
        vertexIndex,
      },
    });
  }

  // ===========================================================================
  // 预览渲染
  // ===========================================================================

  /**
   * 绘制指针模式的预览叠加层
   * 包括：框选矩形、选中框、resize/顶点/旋转 handle、hover tooltip
   * @param ctx Canvas 2D 渲染上下文
   * @param info 渲染信息 { scale, stage, selection }
   */
  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; stage: any; selection: any },
  ): void {
    const hs = this.handleSize / info.scale;
    const vhs = this.vertexHandleSize / info.scale;

    this._drawBoxSelect(ctx, info);

    const selectedShapes = this._getSelectedShapesFromStage(info.stage, info.selection);

    // 编辑模式指示器
    let editingGroup: Shape | null = null;
    if (info.selection.isEditingGroup) {
      const gid = info.selection.editingGroupId;
      editingGroup = this.groupEditor.findNodeById(info.stage, gid);
      if (editingGroup) {
        this.groupEditor.drawEditModeIndicator(ctx, editingGroup, info);
      }
    }

    // 几百条选中时逐形状手柄是几千个绘制调用，每帧付一遍拖拽就追不上鼠标；
    // 这个密度下手柄也读不出信息，只留选中框
    const bulk = selectedShapes.length > BULK_SELECTION;
    for (const shape of selectedShapes) {
      // 编辑态里这个组只是「占住右侧面板上下文」才留在选中集里（见 GroupEditor.handleDblClick），
      // 并不是当前操作单位。它的边界已经由上面的绿色指示器画了，两个矩形 pad 相同，
      // 再画一层蓝色选中框会把它盖掉，看起来像还选着整组。
      if (editingGroup && shape === editingGroup) continue;
      this._drawShapeSelection(ctx, shape, info, hs);
      if (bulk) continue;
      if (
        shape.className === 'Polygon' ||
        shape.className === 'OBB' ||
        shape.className === 'Line'
      ) {
        this._drawPolygonHandles(ctx, shape, info, hs, vhs);
      } else if (shape.className !== 'Point' && shape.className !== 'Group') {
        this._drawResizeHandles(ctx, shape, info, hs);
      }
    }

    this._drawHoverTooltip(ctx, info);

    // 吸附参考线
    if (this._snapGuides.length > 0) {
      this._drawSnapGuides(ctx, info);
    }
  }

  // ===========================================================================
  // 拖拽检测
  // ===========================================================================

  private _tryHandle(ctx: ToolContext, worldPos: Vector2): boolean {
    const hs = this.handleSize / ctx.viewport.scale;
    const selectedShapes = this.getSelectedShapes(ctx);
    // 这个密度下手柄不画（见 drawPreview），不画的东西不能拦点击
    if (selectedShapes.length > BULK_SELECTION) return false;
    const resizeMgr = ctx.stage.getToolManager().resizeHandleManager;

    for (const shape of selectedShapes) {
      if (shape.className === 'OBB' && shape.points().length === 4) {
        if (this._hitRotationHandle(shape, worldPos, ctx.viewport.scale, hs)) {
          this._startRotate(shape, worldPos);
          return true;
        }
      }
      if (shape.className === 'Polygon' || shape.className === 'Line') {
        const idx = this._hitVertexHandle(shape, worldPos, hs);
        if (idx >= 0) {
          this.vertexEditor.pendingSelect =
            shape.className === 'Polygon' ? { shape, index: idx } : null;
          this._startVertexDrag(shape, idx, worldPos);
          return true;
        }
      }
      if (shape.className === 'Point' || shape.className === 'Group') continue;
      const handleInfo = resizeMgr.getHoveredHandle(shape, worldPos, hs);
      if (handleInfo) {
        this._startResize(ctx, shape, handleInfo, worldPos);
        return true;
      }
    }
    return false;
  }

  private _trySelectTarget(ctx: ToolContext, worldPos: Vector2, ctrl: boolean): boolean {
    const target = ctx.target;
    if (!target) return false;

    this.vertexEditor.selectedShape = null;
    this.vertexEditor.selectedIndex = -1;
    // 清了就要上报：否则上层留着旧的选中顶点，回头再选中同一形状时它又「成立」了
    this.vertexEditor.notifySelection(ctx);

    // 选中单位的粒度规则统一收在 GroupEditor.handleSelect 里，不要在这里再写一份：
    // 两份逻辑各自演化，正是「点 b 选整组、点组 A 内部却只选 A」的来源。
    const unitId = this.groupEditor.handleSelect(ctx, target, ctrl);
    // mousedown 保留多选是为了能整批拖；没拖动的单击在 mouseup 收回到点中的单位
    this._pendingClickUnit =
      !ctrl && ctx.selection.has(unitId) && ctx.selection.count > 1 ? unitId : null;

    this._startMove(ctx, worldPos);
    return true;
  }

  private _tryLineBboxHit(ctx: ToolContext, worldPos: Vector2): boolean {
    for (const shape of this.getSelectedShapes(ctx)) {
      if (shape.className === 'Line') {
        const rect = shape.getWorldAABB();
        if (
          worldPos.x >= rect.x &&
          worldPos.x <= rect.x + rect.width &&
          worldPos.y >= rect.y &&
          worldPos.y <= rect.y + rect.height
        ) {
          this._startMove(ctx, worldPos);
          return true;
        }
      }
    }
    return false;
  }

  private _startBoxSelect(ctx: ToolContext, worldPos: Vector2, ctrl: boolean): void {
    if (!ctrl) ctx.selection.clearSelection();
    // 这里不能退出编辑态：编辑态下的框选本来就挑组内子节点，
    // 一进来就退掉，_finishBoxSelect 的归并就只剩「折回整组」一条路。
    // 框到被编辑组之外时由 normalizeSelection 负责退出，与单击行为一致。
    //
    // 「单纯点空白」则要退出编辑态，但那是 mouseup 才知道的事（拖出框就不算点击），
    // 所以把修饰键记下来交给 _finishBoxSelect 判定。
    this._boxSelectCtrl = ctrl;
    this.vertexEditor.selectedShape = null;
    this.vertexEditor.selectedIndex = -1;
    // 点空白也会走到这里，同样要上报，否则红点没了、上层却还认着
    this.vertexEditor.notifySelection(ctx);
    this._dragMode = 'box-select';
    this._cursorContext = 'box-selecting';
    this._boxSelectStart = worldPos;
    this._boxSelectEnd = worldPos;
    ctx.requestRender();
  }

  // ===========================================================================
  // 拖拽执行
  // ===========================================================================

  private _doMove(ctx: ToolContext, worldPos: Vector2): void {
    const dx = worldPos.x - this._dragStartWorld.x;
    const dy = worldPos.y - this._dragStartWorld.y;
    // 一次遍历取选中形状，吸附和位移共用；每帧两次全场景 walk 在几百条时是白付的
    const shapes = this.getSelectedShapes(ctx);

    // 吸附：以第一个选中形状的目标位置为基准
    let snapDx = dx;
    let snapDy = dy;
    const snapMgr = (ctx.stage as any).snapManager;
    if (snapMgr?.enabled) {
      if (shapes.length > 0) {
        const firstSnap = this._shapeSnapshots.get(String(shapes[0]!._id));
        if (firstSnap) {
          const targetX = firstSnap.x + dx;
          const targetY = firstSnap.y + dy;
          const allShapes = ctx.stage
            .getChildren()
            .flatMap((c: any) => ('getChildren' in c ? c.getChildren() : [c]));
          const excludeIds = new Set(shapes.map(s => String(s._id)));
          const result = snapMgr.snapPosition(
            targetX,
            targetY,
            allShapes,
            ctx.viewport.scale,
            excludeIds,
          );
          snapDx = result.x - firstSnap.x;
          snapDy = result.y - firstSnap.y;
          this._snapGuides = result.guides;
        }
      }
    }

    for (const shape of shapes) {
      const snap = this._shapeSnapshots.get(String(shape._id));
      if (!snap) continue;
      if ('points' in shape && snap.points.length > 0) {
        const pts = (shape as Shape).points();
        if (pts.length > 0) {
          for (let i = 0; i < pts.length && i < snap.points.length; i++) {
            pts[i]!.x = snap.points[i]!.x + snapDx;
            pts[i]!.y = snap.points[i]!.y + snapDy;
          }
          continue;
        }
      }
      shape.x(snap.x + snapDx);
      shape.y(snap.y + snapDy);
    }
    ctx.requestRender();
  }

  private _doResize(ctx: ToolContext, worldPos: Vector2): void {
    if (!this._resizeTarget || !this._resizeHandle) return;
    const snapshot = this._shapeSnapshots.get(String(this._resizeTarget._id));
    if (!snapshot) return;

    let startMouse = this._dragStartWorld;
    let currentMouse = worldPos;
    const group = this.groupEditor.findParentGroup(this._resizeTarget);
    if (group) {
      const inv = group.getAbsoluteTransform().clone().invert();
      startMouse = inv.transform(this._dragStartWorld);
      currentMouse = inv.transform(worldPos);
    }

    ctx.stage
      .getToolManager()
      .resizeHandleManager.applyResize(
        this._resizeTarget,
        this._resizeHandle,
        startMouse,
        currentMouse,
        snapshot,
      );
    ctx.requestRender();
  }

  private _doRotate(ctx: ToolContext, worldPos: Vector2): void {
    if (!this._rotateTarget) return;
    const snap = this._shapeSnapshots.get(String(this._rotateTarget._id));
    if (!snap?.points || snap.points.length !== 4) return;

    const center = Vector2.centroid(snap.points);
    const currentAngle = center.angleTo(worldPos);
    const deltaAngle = currentAngle - this._rotateStartAngle;
    const cos = Math.cos(deltaAngle);
    const sin = Math.sin(deltaAngle);

    const points: Array<Vector2d> = this._rotateTarget.points();
    for (let i = 0; i < points.length; i++) {
      const sp = snap.points[i]!;
      const rx = sp.x - center.x;
      const ry = sp.y - center.y;
      points[i]!.x = center.x + rx * cos - ry * sin;
      points[i]!.y = center.y + rx * sin + ry * cos;
    }
    ctx.requestRender();
  }

  private _doVertexDrag(ctx: ToolContext, worldPos: Vector2): void {
    this.vertexEditor.doDrag(worldPos, this._shapeSnapshots);
    ctx.requestRender();
  }

  private _doBoxSelect(ctx: ToolContext, worldPos: Vector2): void {
    this._boxSelectEnd = worldPos;
    ctx.requestRender();
  }

  // ===========================================================================
  // 拖拽启动
  // ===========================================================================

  private _startMove(ctx: ToolContext, worldPos: Vector2): void {
    this._dragMode = 'move';
    this._cursorContext = 'dragging';
    this._dragStartWorld = worldPos;
    this._shapeSnapshots.clear();
    for (const shape of this.getSelectedShapes(ctx)) {
      if (shape.className === 'Group') {
        this._shapeSnapshots.set(String(shape._id), {
          x: shape.x(),
          y: shape.y(),
          width: 0,
          height: 0,
          radius: 0,
          radiusX: 0,
          radiusY: 0,
          fontSize: 0,
          points: [],
        });
      } else {
        this._shapeSnapshots.set(String(shape._id), ResizeHandleManager.createSnapshot(shape));
      }
    }
    ctx.requestRender();
  }

  private _startResize(
    _ctx: ToolContext,
    shape: Shape,
    handle: ResizeHandleInfo,
    worldPos: Vector2,
  ): void {
    this._dragMode = 'resize';
    this._cursorContext = handleCursorContext('resizing', handle.pos, handle.dir);
    this._resizeHandle = handle.pos;
    this._resizeTarget = shape;
    this._dragStartWorld = worldPos;
    this._shapeSnapshots.clear();
    this._shapeSnapshots.set(String(shape._id), ResizeHandleManager.createSnapshot(shape));
  }

  private _startRotate(shape: Shape, worldPos: Vector2): void {
    this._dragMode = 'rotate';
    this._cursorContext = 'rotating';
    this._rotateTarget = shape;
    this._shapeSnapshots.clear();
    this._shapeSnapshots.set(String(shape._id), ResizeHandleManager.createSnapshot(shape));
    const snap = this._shapeSnapshots.get(String(shape._id))!;
    const center = Vector2.centroid(snap.points);
    this._rotateStartAngle = center.angleTo(worldPos);
  }

  private _startVertexDrag(shape: Shape, index: number, worldPos: Vector2): void {
    this._dragMode = 'vertex-drag';
    this._cursorContext = 'dragging';
    this.vertexEditor.startDrag(shape, index, worldPos, this._shapeSnapshots);
    this._dragStartWorld = worldPos;
  }

  // ===========================================================================
  // drawPreview 子方法
  // ===========================================================================

  private _drawBoxSelect(ctx: CanvasRenderingContext2D, info: { scale: number }): void {
    if (this._dragMode !== 'box-select') return;
    const x = Math.min(this._boxSelectStart.x, this._boxSelectEnd.x);
    const y = Math.min(this._boxSelectStart.y, this._boxSelectEnd.y);
    const w = Math.abs(this._boxSelectEnd.x - this._boxSelectStart.x);
    const h = Math.abs(this._boxSelectEnd.y - this._boxSelectStart.y);
    ctx.fillStyle = 'rgba(99, 102, 241, 0.1)';
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.8)';
    ctx.lineWidth = 1 / info.scale;
    ctx.setLineDash([4 / info.scale, 3 / info.scale]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }

  private _drawSnapGuides(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; stage: any },
  ): void {
    const stageW = info.stage?.width?.() ?? 2000;
    const stageH = info.stage?.height?.() ?? 2000;
    ctx.save();
    ctx.strokeStyle = '#f38ba8';
    ctx.lineWidth = 1 / info.scale;
    ctx.setLineDash([4 / info.scale, 4 / info.scale]);
    for (const guide of this._snapGuides) {
      ctx.beginPath();
      if (guide.axis === 'v') {
        ctx.moveTo(guide.position, 0);
        ctx.lineTo(guide.position, stageH);
      } else {
        ctx.moveTo(0, guide.position);
        ctx.lineTo(stageW, guide.position);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private _drawShapeSelection(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    info: { scale: number },
    _hs: number,
  ): void {
    const rect = shape.getWorldAABB();
    const lw = 1.5 / info.scale;

    if (shape.className === 'Group') {
      const pad = 6 / info.scale;
      ctx.strokeStyle = '#4f8ef7';
      ctx.lineWidth = lw;
      ctx.setLineDash([6 / info.scale, 4 / info.scale]);
      ctx.fillStyle = 'rgba(79, 142, 247, 0.04)';
      ctx.fillRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
      ctx.strokeRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
      ctx.setLineDash([]);
      return;
    }

    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = lw;
    ctx.setLineDash([4 / info.scale, 3 / info.scale]);
    if (shape.className === 'Line') {
      ctx.fillStyle = 'rgba(79, 142, 247, 0.06)';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.setLineDash([]);
  }

  private _drawPolygonHandles(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    info: { scale: number },
    hs: number,
    vhs: number,
  ): void {
    // 世界坐标：画在只有视口变换的画布上，父级平移过的形状不能用局部顶点
    const points: Array<Vector2d> = shape.worldPoints();
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      const isSelected =
        shape === this.vertexEditor.selectedShape && i === this.vertexEditor.selectedIndex;
      const isHovered =
        shape === this.vertexEditor.hoverShape && i === this.vertexEditor.hoverIndex;

      let fillColor = '#ffffff';
      let strokeColor = '#4f8ef7';
      let radius = vhs;
      if (isSelected) {
        fillColor = '#f38ba8';
        strokeColor = '#e64553';
        radius = vhs * 1.4;
      } else if (isHovered) {
        fillColor = '#89b4fa';
        strokeColor = '#4f8ef7';
        radius = vhs * 1.2;
      }

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.5 / info.scale;
      ctx.stroke();
    }
    if (shape.className === 'OBB' && points.length === 4) {
      this._drawRotationHandle(ctx, points, info, hs);
    }
  }

  private _drawRotationHandle(
    ctx: CanvasRenderingContext2D,
    points: Array<Vector2d>,
    info: { scale: number },
    hs: number,
  ): void {
    const topCenter = Vector2.from(points[0]!).lerp(Vector2.from(points[1]!), 0.5);
    const center = Vector2.centroid(points);
    const up = topCenter.sub(center);
    if (up.length() < 0.01) return;

    const rotHandle = topCenter.add(up.normalize().scale(hs * 2.5));
    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = 1 / info.scale;
    ctx.beginPath();
    ctx.moveTo(topCenter.x, topCenter.y);
    ctx.lineTo(rotHandle.x, rotHandle.y);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(rotHandle.x, rotHandle.y, hs, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = 1.5 / info.scale;
    ctx.stroke();
  }

  private _drawResizeHandles(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    info: { scale: number },
    hs: number,
  ): void {
    const rm = new ResizeHandleManager();
    const handles = rm.getHandlePositions(shape);
    for (const h of handles) {
      ctx.beginPath();
      ctx.rect(h.x - hs / 2, h.y - hs / 2, hs, hs);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#4f8ef7';
      ctx.lineWidth = 1.5 / info.scale;
      ctx.stroke();
    }
  }

  private _drawHoverTooltip(ctx: CanvasRenderingContext2D, info: { scale: number }): void {
    if (this._dragMode !== 'none') return;
    if (this._hoverHandle) return;
    const shape = this._hoverShape;
    if (!shape || !shape.name()) return;
    // 常驻角标读得全时不再叠一层同名气泡：同一个名字画两遍只是噪音。
    // 角标被截断、或小到根本没画出来，才用气泡把全名补上。
    const labelNeedsName = shape.showLabel() && shape.labelNeedsTooltip(ctx, info.scale);
    if (!shape.showTooltip() && !labelNeedsName) return;

    const label = shape.name();
    const rect = shape.getWorldAABB();
    const cx = rect.x + rect.width / 2;
    const cy = rect.y;

    ctx.save();
    const fs = 11 / info.scale;
    ctx.font = `bold ${fs}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const tw = ctx.measureText(label).width;
    const pad = 4 / info.scale;
    const lx = cx;
    const ly = cy - 6 / info.scale;
    const rx = lx - tw / 2 - pad;
    const ry = ly - fs - pad;
    const rw = tw + pad * 2;
    const rh = fs + pad * 2;
    const cr = 3 / info.scale;

    ctx.fillStyle = 'rgba(30, 30, 46, 0.85)';
    ctx.beginPath();
    ctx.moveTo(rx + cr, ry);
    ctx.lineTo(rx + rw - cr, ry);
    ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + cr);
    ctx.lineTo(rx + rw, ry + rh - cr);
    ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - cr, ry + rh);
    ctx.lineTo(rx + cr, ry + rh);
    ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - cr);
    ctx.lineTo(rx, ry + cr);
    ctx.quadraticCurveTo(rx, ry, rx + cr, ry);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, lx, ly);
    ctx.restore();
  }

  // ===========================================================================
  // hover 子方法
  // ===========================================================================

  private _hoverRotationHandle(
    shape: Shape,
    worldPos: Vector2,
    viewportScale: number,
    hs: number,
  ): boolean {
    if (shape.className !== 'OBB' || shape.points().length !== 4) return false;
    const rotPos = this._getRotationHandlePos(shape, viewportScale);
    if (!rotPos || worldPos.distanceTo(rotPos) >= hs * 1.5) return false;
    this._hoverHandle = 'rotate';
    this._hoverShape = null;
    this._cursorContext = 'hover-rotate';
    return true;
  }

  private _hoverVertexHandle(shape: Shape, worldPos: Vector2, hs: number): boolean {
    if (shape.className !== 'Polygon' && shape.className !== 'Line') return false;
    const idx = this._hitVertexHandle(shape, worldPos, hs);
    if (idx < 0) return false;
    this._hoverHandle = 'p0';
    this._hoverShape = null;
    this._cursorContext = 'hover-vertex';
    this.vertexEditor.hoverShape = shape;
    this.vertexEditor.hoverIndex = idx;
    return true;
  }

  /** 检测 resize handle hover，返回方向性光标上下文或 false */
  private _hoverResizeHandle(
    shape: Shape,
    worldPos: Vector2,
    hs: number,
    rm: ResizeHandleManager,
  ): CursorContext | false {
    if (shape.className === 'Point' || shape.className === 'Polygon' || shape.className === 'Group')
      return false;
    const handle = rm.getHoveredHandle(shape, worldPos, hs);
    if (!handle) return false;
    this._hoverHandle = handle.pos;
    this._hoverShape = null;
    return handleCursorContext('hover', handle.pos, handle.dir);
  }

  // ===========================================================================
  // 命中检测辅助
  // ===========================================================================

  private _hitRotationHandle(
    shape: Shape,
    worldPos: Vector2,
    viewportScale: number,
    hs: number,
  ): boolean {
    const rotHandle = this._getRotationHandlePos(shape, viewportScale);
    return !!rotHandle && worldPos.distanceTo(rotHandle) < hs * 1.5;
  }

  private _hitVertexHandle(shape: Shape, worldPos: Vector2, hs: number): number {
    const points: Array<Vector2d> = shape.points();
    for (let i = 0; i < points.length; i++) {
      if (worldPos.distanceTo(Vector2.from(points[i]!)) < hs) return i;
    }
    return -1;
  }

  // ===========================================================================
  // 通用辅助
  // ===========================================================================

  private _resetDragState(): void {
    this._dragMode = 'none';
    this._cursorContext = 'idle';
    this._pendingClickUnit = null;
    this._resizeHandle = null;
    this._resizeTarget = null;
    this._rotateTarget = null;
    this.vertexEditor.dragTarget = null;
    this.vertexEditor.dragIndex = -1;
    this._shapeSnapshots.clear();
    this._snapGuides = [];
  }

  /** 移动结束：对比快照创建撤销命令。返回是否真的动了（没动 = 纯单击） */
  private _commitMoveUndo(ctx: ToolContext): boolean {
    const shapes = this.getSelectedShapes(ctx);
    const commands: MoveShapeCommand[] = [];
    for (const shape of shapes) {
      const snap = this._shapeSnapshots.get(String(shape._id));
      if (!snap) continue;
      const newX = shape.x();
      const newY = shape.y();
      // Polygon/Line: 移动只更新 points，不改 x/y，需额外检查 points 变化
      let moved = Math.abs(newX - snap.x) > 0.01 || Math.abs(newY - snap.y) > 0.01;
      if (!moved && 'points' in shape && snap.points.length > 0) {
        const pts = (shape as any).points?.();
        if (pts && pts.length > 0) {
          moved =
            Math.abs(pts[0].x - snap.points[0]!.x) > 0.01 ||
            Math.abs(pts[0].y - snap.points[0]!.y) > 0.01;
        }
      }
      if (moved) {
        const cmd = new MoveShapeCommand(shape, snap.x, snap.y, newX, newY, snap.points);
        cmd.captureAfter();
        commands.push(cmd);
      }
    }
    if (commands.length > 0) {
      const cmd = commands.length === 1 ? commands[0]! : new BatchCommand('move', commands);
      ctx.stage.undoManager.execute(cmd);
      ctx.emitSceneEvent({
        type: 'shapeChange',
        detail: { shapeIds: shapes.map(s => String(s._id)), changeType: 'move' },
      });
    }
    return commands.length > 0;
  }

  /** resize 结束：创建 ResizeShapeCommand */
  private _commitResizeUndo(ctx: ToolContext): void {
    if (!this._resizeTarget) return;
    const snap = this._shapeSnapshots.get(String(this._resizeTarget._id));
    if (!snap) return;
    const cmd = ResizeShapeCommand.fromSnapshots(this._resizeTarget, snap);
    ctx.stage.undoManager.execute(cmd);
    ctx.emitSceneEvent({
      type: 'shapeChange',
      detail: { shapeIds: [String(this._resizeTarget._id)], changeType: 'resize' },
    });
  }

  /** rotate 结束：创建 RotateShapeCommand */
  private _commitRotateUndo(ctx: ToolContext): void {
    if (!this._rotateTarget) return;
    const snap = this._shapeSnapshots.get(String(this._rotateTarget._id));
    if (!snap?.points || snap.points.length < 2) return;
    const cmd = RotateShapeCommand.create(this._rotateTarget, snap.points);
    ctx.stage.undoManager.execute(cmd);
    ctx.emitSceneEvent({
      type: 'shapeChange',
      detail: { shapeIds: [String(this._rotateTarget._id)], changeType: 'rotate' },
    });
  }

  /** vertex-drag 结束：创建 EditVertexCommand */
  private _commitVertexEditUndo(ctx: ToolContext): void {
    const shape = this.vertexEditor.dragTarget;
    const index = this.vertexEditor.dragIndex;
    if (!shape || index < 0) return;
    const snap = this._shapeSnapshots.get(String(shape._id));
    if (!snap?.points || index >= snap.points.length) return;
    const oldPt = snap.points[index]!;
    const cmd = EditVertexCommand.create(shape, index, oldPt);
    ctx.stage.undoManager.execute(cmd);
    ctx.emitSceneEvent({
      type: 'shapeChange',
      detail: { shapeIds: [String(shape._id)], changeType: 'vertexEdit' },
    });
  }

  private _finishBoxSelect(ctx: ToolContext): void {
    const minX = Math.min(this._boxSelectStart.x, this._boxSelectEnd.x);
    const minY = Math.min(this._boxSelectStart.y, this._boxSelectEnd.y);
    const w = Math.abs(this._boxSelectEnd.x - this._boxSelectStart.x);
    const h = Math.abs(this._boxSelectEnd.y - this._boxSelectStart.y);

    if (w > 2 && h > 2) {
      const ctrl = (ctx.event.evt as MouseEvent).ctrlKey || (ctx.event.evt as MouseEvent).metaKey;
      ctx.selection.boxSelect({ x: minX, y: minY, width: w, height: h }, ctx.stage, ctrl);
      // boxSelect 的命中结果是叶子形状，选中单位可能是它的某个组，归一到同一种粒度
      this.groupEditor.normalizeSelection(ctx);
      return;
    }

    // 两个方向都没拖开 = 单纯点空白（「外部」）。这是 Esc 之外退出编辑态的第二条路径：
    // 上面刻意不在按下时退出，进组后就只剩 Esc 或点中另一个形状才出得来。
    // 带 Ctrl 的点空白是「保持多选」的手势，不算单纯点击，原样什么都不做。
    if (!this._boxSelectCtrl && w <= 2 && h <= 2) {
      this.groupEditor.exitEditModeIfNeeded(ctx);
    }
  }

  // ===========================================================================
  // 形状查询
  // ===========================================================================

  /**
   * 获取当前选中的 Shape 列表
   * @param ctx 工具上下文
   * @returns 选中的 Shape 数组
   */
  getSelectedShapes(ctx: ToolContext): Shape[] {
    return this._getSelectedShapesFromStage(ctx.stage, ctx.selection);
  }

  /** 获取选中形状列表（从 stage + selection） */
  /**
   * 子树里是否含有「画布只读」的节点（业务层把 `locked` 投影成 `listening(false)`）。
   *
   * 只认 listening、不认 visible：隐藏的成员不该拦住整组删除。
   * 命中检测对祖先链用的是同一个判断（见 `Node.isInteractive`）。
   */
  private _hasReadOnlyDescendant(node: any): boolean {
    for (const child of (node.getChildren?.() ?? []) as Shape[]) {
      if (!child.isInteractive()) return true;
      if (this._hasReadOnlyDescendant(child)) return true;
    }
    return false;
  }

  private _getSelectedShapesFromStage(stage: any, selection: any): Shape[] {
    const result: Shape[] = [];
    stage.walk((node: any) => {
      // 只取「可交互」的节点（与命中检测、框选同一口径，见 Node.isInteractive）：
      // 业务层把 locked 投影成 listening(false)，语义是画布只读。
      // 不过滤的话，「先选中再加锁」的形状会被 Delete 连锁定一起删掉、被拖动一起拖走。
      const shape = node as Shape;
      if (!selection.has(String(shape._id))) return;
      if (!shape.isInteractive()) return;
      result.push(shape);
    });
    return result;
  }

  // ===========================================================================
  // 几何辅助
  // ===========================================================================

  private _getRotationHandlePos(shape: Shape, viewportScale: number): Vector2 | null {
    // 世界坐标：结果要和鼠标世界坐标比、也要画在世界坐标画布上
    const points: Array<Vector2d> = shape.worldPoints();
    if (!points || points.length !== 4) return null;
    const topCenter = Vector2.from(points[0]!).lerp(Vector2.from(points[1]!), 0.5);
    const hs = (this.handleSize / viewportScale) * 2.5;
    const center = Vector2.centroid(points);
    const up = topCenter.sub(center);
    if (up.length() < 0.01) return null;
    return topCenter.add(up.normalize().scale(hs));
  }
}
