/**
 * VertexEditor — 多边形/线段顶点编辑策略
 *
 * 从 PointerTool 提取的顶点编辑操作：
 * - 顶点 hover 蓝色高亮 / 选中红色高亮
 * - 顶点拖拽（Polygon 自由 / OBB 约束矩形）
 * - Delete 删除选中顶点
 * - 双击边缘插入顶点
 * - click-vs-drag 判定（<3px = 选中，≥3px = 拖拽）
 */
import { Vector2 } from '../../math/Vector2';
import { pointToSegmentProjection } from '../../utils/Geometry';
import type { Shape } from '../../shapes/Shape';
import { Polygon } from '../../shapes/Polygon';
import type { ToolContext } from '../types';
import type { ShapeSnapshot, HandleInfo } from '../ResizeHandleManager';
import { ResizeHandleManager } from '../ResizeHandleManager';
import { DeleteVertexCommand } from '../commands/DeleteVertexCommand';
import { InsertVertexCommand } from '../commands/InsertVertexCommand';

/**
 * 顶点编辑器，负责多边形/线段/OBB 的顶点交互操作。
 * 作为独立策略类被 PointerTool 委托调用。
 *
 * 功能包括：
 * - 顶点 hover 蓝色高亮 / 选中红色高亮
 * - 顶点拖拽（Polygon 自由 / OBB 约束矩形）
 * - Delete 删除选中顶点
 * - 双击边缘插入顶点
 * - click-vs-drag 判定（<3px = 选中，>=3px = 拖拽）
 */
export class VertexEditor {
  /** 当前 hover 的形状（临时，每帧更新） */
  hoverShape: Shape | null = null;
  /** 当前 hover 的顶点索引（-1 表示未 hover） */
  hoverIndex = -1;
  /** 选中的形状（持久，mouseUp 时 click-vs-drag 判定后设置） */
  selectedShape: Shape | null = null;
  /** 选中的顶点索引（-1 表示未选中） */
  selectedIndex = -1;
  /** 待选中标记（mousedown 时设置，mouseUp 时消费） */
  pendingSelect: { shape: Shape; index: number } | null = null;

  // ---------------------------------------------------------------------------
  // Hit 检测
  // ---------------------------------------------------------------------------

  /**
   * 检测鼠标是否命中形状的某个顶点。
   * @param shape 目标形状
   * @param worldPos 鼠标世界坐标
   * @param hs 命中检测半径
   * @returns 命中的顶点索引，未命中返回 -1
   */
  hitVertexHandle(shape: Shape, worldPos: Vector2, hs: number): number {
    // 世界坐标：worldPos 是世界坐标，父级平移过的形状不能拿局部顶点比
    const points: Array<{ x: number; y: number }> = shape.worldPoints();
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      const d = worldPos.distanceTo(Vector2.from(pt));
      if (d < hs) return i;
    }
    return -1;
  }

  /**
   * hover 顶点检测，命中时更新 hoverShape 和 hoverIndex。
   * @returns true = 找到了 hover 顶点
   */
  hoverVertexHandle(shape: Shape, worldPos: Vector2, hs: number): boolean {
    const idx = this.hitVertexHandle(shape, worldPos, hs);
    if (idx >= 0) {
      this.hoverShape = shape;
      this.hoverIndex = idx;
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 拖拽状态（公开，供 PointerTool 检查）
  // ---------------------------------------------------------------------------

  /** 正在拖拽的目标形状 */
  dragTarget: Shape | null = null;
  /** 正在拖拽的顶点索引 */
  dragIndex = -1;
  /** 拖拽开始时的世界坐标（用于计算偏移量） */
  dragStartWorld: Vector2 = Vector2.ZERO;

  // ---------------------------------------------------------------------------
  // 拖拽
  // ---------------------------------------------------------------------------

  /**
   * 开始顶点拖拽，记录拖拽目标和起始位置，并创建形状快照。
   * @param shape 要拖拽的形状
   * @param index 拖拽的顶点索引
   * @param worldPos 鼠标世界坐标
   * @param shapeSnapshots 用于存储形状快照的 Map
   */
  startDrag(
    shape: Shape,
    index: number,
    worldPos: Vector2,
    shapeSnapshots: Map<string, ShapeSnapshot>,
  ): void {
    this.dragTarget = shape;
    this.dragIndex = index;
    this.dragStartWorld = worldPos;
    shapeSnapshots.clear();
    shapeSnapshots.set(String(shape._id), ResizeHandleManager.createSnapshot(shape));
  }

  /**
   * 顶点拖拽中。
   * - Polygon 类型：自由顶点拖拽（直接移动顶点位置）
   * - OBB 类型：约束矩形变形（对角固定，邻角沿边滑动）
   * @param worldPos 当前鼠标世界坐标
   * @param shapeSnapshots 形状初始快照
   */
  doDrag(worldPos: Vector2, shapeSnapshots: Map<string, ShapeSnapshot>): void {
    if (!this.dragTarget) return;
    const snap = shapeSnapshots.get(String(this.dragTarget._id));
    if (!snap) return;
    const dx = worldPos.x - this.dragStartWorld.x;
    const dy = worldPos.y - this.dragStartWorld.y;
    const points = this.dragTarget.points();
    if (!points) return;

    // Polygon 类型（className !== 'OBB'）：自由顶点拖拽
    if (this.dragTarget.className !== 'OBB') {
      if (this.dragIndex < 0 || this.dragIndex >= snap.points.length) return;
      points[this.dragIndex]!.x = snap.points[this.dragIndex]!.x + dx;
      points[this.dragIndex]!.y = snap.points[this.dragIndex]!.y + dy;
      return;
    }

    // OBB：约束矩形变形
    this.doOBBVertexDrag(points, worldPos, snap);
  }

  /** OBB 顶点拖拽：对角固定，邻角沿边滑动 */
  private doOBBVertexDrag(
    points: Array<{ x: number; y: number }>,
    worldPos: Vector2,
    snap: ShapeSnapshot,
  ): void {
    const di = this.dragIndex;
    if (di < 0 || di >= 4 || snap.points.length !== 4) return;

    const dx = worldPos.x - this.dragStartWorld.x;
    const dy = worldPos.y - this.dragStartWorld.y;
    const a1i = (di + 1) % 4;
    const oi = (di + 2) % 4;
    const a2i = (di + 3) % 4;

    const sCenter = Vector2.centroid([snap.points[0]!, snap.points[2]!]);
    const angle = Vector2.from(snap.points[di]!).angleTo(Vector2.from(snap.points[a1i]!));
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const toL = (wx: number, wy: number) => {
      const rx = wx - sCenter.x,
        ry = wy - sCenter.y;
      return { x: rx * c + ry * s, y: -rx * s + ry * c };
    };
    const toW = (lx: number, ly: number) => ({
      x: sCenter.x + lx * c - ly * s,
      y: sCenter.y + lx * s + ly * c,
    });

    const lA1Snap = toL(snap.points[a1i]!.x, snap.points[a1i]!.y);
    const lOSnap = toL(snap.points[oi]!.x, snap.points[oi]!.y);
    const lA2Snap = toL(snap.points[a2i]!.x, snap.points[a2i]!.y);

    const lDrag = toL(snap.points[di]!.x + dx, snap.points[di]!.y + dy);
    const lO = { ...lOSnap };

    const shareXA1 = Math.abs(lA1Snap.x - lOSnap.x) < 1;
    const shareYA1 = Math.abs(lA1Snap.y - lOSnap.y) < 1;

    let lA1: { x: number; y: number };
    let lA2: { x: number; y: number };

    if (shareXA1 && !shareYA1) {
      lA1 = { x: lA1Snap.x, y: lDrag.y };
      lA2 = { x: lDrag.x, y: lA2Snap.y };
    } else if (shareYA1 && !shareXA1) {
      lA1 = { x: lDrag.x, y: lA1Snap.y };
      lA2 = { x: lA2Snap.x, y: lDrag.y };
    } else {
      lA1 = { x: lA1Snap.x, y: lDrag.y };
      lA2 = { x: lDrag.x, y: lA2Snap.y };
    }

    if (Math.abs(lDrag.x - lO.x) < 2 || Math.abs(lDrag.y - lO.y) < 2) return;

    const wd = toW(lDrag.x, lDrag.y);
    const w1 = toW(lA1.x, lA1.y);
    const wo = toW(lO.x, lO.y);
    const w2 = toW(lA2.x, lA2.y);

    points[di]!.x = wd.x;
    points[di]!.y = wd.y;
    points[a1i]!.x = w1.x;
    points[a1i]!.y = w1.y;
    points[oi]!.x = wo.x;
    points[oi]!.y = wo.y;
    points[a2i]!.x = w2.x;
    points[a2i]!.y = w2.y;
  }

  /**
   * mouseUp 时的 click-vs-drag 判定。
   * 移动距离 < 3px 视为选中顶点，>= 3px 视为拖拽（已在 doDrag 中处理）。
   * @param worldPos 鼠标世界坐标
   */
  handleClickUp(worldPos: Vector2): void {
    if (!this.pendingSelect) return;
    const pt = this.pendingSelect;
    const points: Array<{ x: number; y: number }> = pt.shape.worldPoints();
    const vertex = points?.[pt.index];
    if (!vertex) {
      this.pendingSelect = null;
      return;
    }
    const dist = worldPos.distanceTo(Vector2.from(vertex));
    // 移动 < 3px → 选中顶点；≥ 3px → 拖拽（已在 doDrag 中处理）
    if (dist < 3) {
      this.selectedShape = pt.shape;
      this.selectedIndex = pt.index;
    }
    this.pendingSelect = null;
  }

  // ---------------------------------------------------------------------------
  // 键盘
  // ---------------------------------------------------------------------------

  /**
   * 按 Delete 键删除选中的顶点。
   * 多边形至少保留 3 个顶点，不足时不允许删除。
   * 操作通过 DeleteVertexCommand 录入撤销栈。
   * @returns true = 已处理
   */
  deleteSelectedVertex(e: KeyboardEvent, ctx: ToolContext): boolean {
    if (!this.selectedShape || this.selectedIndex < 0) return false;
    const shape = this.selectedShape;
    const idx = this.selectedIndex;
    const points: Array<{ x: number; y: number }> = shape.points();
    if (!points || points.length <= 3) return false; // 至少保留 3 点

    e.preventDefault();
    const cmd = DeleteVertexCommand.create(shape, idx);
    ctx.stage.undoManager.execute(cmd);
    ctx.emitSceneEvent({
      type: 'vertexRemove',
      detail: { shapeId: String(shape._id), index: idx },
    });
    this.selectedShape = null;
    this.selectedIndex = -1;
    this.notifySelection(ctx);
    ctx.requestRender();
    return true;
  }

  /**
   * 双击边缘插入顶点。
   * 检测双击位置是否在 Polygon 某条边的阈值范围内，是则在该位置插入新顶点。
   * 操作通过 InsertVertexCommand 录入撤销栈。
   * @param ctx 工具上下文
   * @param selectedShapes 当前选中的形状列表
   * @returns true = 已处理
   */
  handleDblClick(ctx: ToolContext, selectedShapes: Shape[]): boolean {
    const worldPos = Vector2.from(ctx.event.worldPos);
    const threshold = 10 / ctx.viewport.scale;

    for (const shape of selectedShapes) {
      if (shape.className !== 'Polygon') continue;
      // 投影在世界坐标里做；插入点要写进 _points（父级局部），投完换算回去
      const points: Array<{ x: number; y: number }> = shape.worldPoints();
      if (!points || points.length < 2) continue;

      for (let i = 0; i < points.length; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        const proj = this._projectPointToSegment(worldPos, a, b);
        if (proj.dist < threshold) {
          const local = shape.getAbsoluteTransform().invert().transformPoint(proj.x, proj.y);
          const cmd = new InsertVertexCommand(shape as Polygon, i + 1, { x: local.x, y: local.y });
          ctx.stage.undoManager.execute(cmd);
          ctx.emitSceneEvent({
            type: 'vertexAdd',
            detail: { shapeId: String(shape._id), index: i + 1 },
          });
          ctx.requestRender();
          return true;
        }
      }
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 状态管理
  // ---------------------------------------------------------------------------

  /** 重置 hover 状态，清除 hoverShape 和 hoverIndex */
  resetHover(): void {
    this.hoverShape = null;
    this.hoverIndex = -1;
  }

  /** 清除选中状态，清除 selectedShape 和 selectedIndex */
  clearSelection(): void {
    this.selectedShape = null;
    this.selectedIndex = -1;
  }

  /** 是否有选中的顶点 */
  get hasSelectedVertex(): boolean {
    return this.selectedShape !== null && this.selectedIndex >= 0;
  }

  /** 是否有 hover 的顶点 */
  get hasHoverVertex(): boolean {
    return this.hoverShape !== null && this.hoverIndex >= 0;
  }

  // vertexSelect 事件去重：选中态在 mouseup 里成对翻转，没变化就不发
  private _lastSelectShapeId: string | null = null;
  private _lastSelectIndex = -2;

  /**
   * 上报当前选中顶点，发 `vertexSelect` 交互事件。
   *
   * 画布上那个红色选中点此前只活在这两个字段里，外面看不见 —— 面板要
   * 「跳到画布选中的顶点」必须先能观察到它。状态和通知放在同一个类里，
   * 免得去重基准散在别处：`deleteSelectedVertex` 自己会清状态，
   * 通知若由外层发，去重字段就会落后，下一次真的选中反而被静默丢弃。
   *
   * @param ctx 工具上下文
   */
  notifySelection(ctx: ToolContext): void {
    const shapeId = this.selectedShape ? String(this.selectedShape._id) : null;
    const vertexIndex = this.selectedIndex;
    if (shapeId === this._lastSelectShapeId && vertexIndex === this._lastSelectIndex) return;
    this._lastSelectShapeId = shapeId;
    this._lastSelectIndex = vertexIndex;
    ctx.emitSceneEvent({ type: 'vertexSelect', detail: { shapeId, vertexIndex } });
  }

  // ---------------------------------------------------------------------------
  // 绘制
  // ---------------------------------------------------------------------------

  /**
   * 绘制 Polygon/Line 的顶点 handles 和 OBB 旋转 handle。
   * - 默认：白色填充 + 蓝色边框
   * - hover：蓝色填充 + 蓝色边框（略大）
   * - 选中：红色填充 + 深红边框（更大）
   * @param ctx Canvas 2D 渲染上下文
   * @param shape 目标形状
   * @param info 包含当前缩放比例
   * @param hs 旋转 handle 半径
   * @param vhs 顶点 handle 半径
   * @param getRotationHandlePos 获取旋转 handle 位置的回调
   */
  drawPolygonHandles(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    info: { scale: number },
    hs: number,
    vhs: number,
    getRotationHandlePos: (shape: Shape, scale: number) => Vector2 | null,
  ): void {
    // 世界坐标：与 PointerMode._drawPolygonHandles 同口径，画在世界坐标画布上
    const points: Array<{ x: number; y: number }> = shape.worldPoints();

    // 顶点 handle
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      const isSelected = shape === this.selectedShape && i === this.selectedIndex;
      const isHovered = shape === this.hoverShape && i === this.hoverIndex;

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

    // OBB 旋转 handle
    if (shape.className === 'OBB' && points.length === 4) {
      this._drawRotationHandle(ctx, shape, info, hs, getRotationHandlePos);
    }
  }

  /**
   * 绘制未选中形状的 hover 顶点（蓝色高亮圆）。
   * 当鼠标 hover 到非选中形状的顶点时显示。
   * @param ctx Canvas 2D 渲染上下文
   * @param info 包含当前缩放比例
   * @param vhs 顶点 handle 半径
   */
  drawHoverVertexOnly(ctx: CanvasRenderingContext2D, info: { scale: number }, vhs: number): void {
    if (!this.hasHoverVertex || !this.hoverShape) return;
    const pt = this.hoverShape.worldPoints()[this.hoverIndex];
    if (!pt) return;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, vhs * 1.2, 0, Math.PI * 2);
    ctx.fillStyle = '#89b4fa';
    ctx.fill();
    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = 1.5 / info.scale;
    ctx.stroke();
  }

  // ---------------------------------------------------------------------------
  // 内部
  // ---------------------------------------------------------------------------

  private _projectPointToSegment(
    p: { x: number; y: number },
    a: { x: number; y: number },
    b: { x: number; y: number },
  ): { x: number; y: number; dist: number } {
    const proj = pointToSegmentProjection(Vector2.from(p), Vector2.from(a), Vector2.from(b));
    return { x: proj.x, y: proj.y, dist: Vector2.from(p).distanceTo(proj) };
  }

  private _drawRotationHandle(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    info: { scale: number },
    hs: number,
    getRotationHandlePos: (shape: Shape, scale: number) => Vector2 | null,
  ): void {
    const pos = getRotationHandlePos(shape, info.scale);
    if (!pos) return;

    const topCenter = this._getTopCenter(shape.worldPoints());
    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = 1.5 / info.scale;
    ctx.setLineDash([3 / info.scale, 2 / info.scale]);
    ctx.beginPath();
    ctx.moveTo(topCenter.x, topCenter.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(pos.x, pos.y, hs * 0.7, 0, Math.PI * 2);
    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = 1.5 / info.scale;
    ctx.stroke();
  }

  private _getTopCenter(points: Array<{ x: number; y: number }>): Vector2 {
    if (points.length === 0) return Vector2.ZERO;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
    }
    return new Vector2((minX + maxX) / 2, minY);
  }
}
