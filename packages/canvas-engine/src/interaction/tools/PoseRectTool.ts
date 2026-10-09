import { Vector2 } from '../../math/Vector2';
import { Group } from '../../core/Group';
import { Rect } from '../../shapes/Rect';
import { Point } from '../../shapes/Point';
import { CycleVisibilityCommand } from '../commands/CycleVisibilityCommand';
import { KeypointCommand } from '../commands/KeypointCommand';
import type { RectConfig, PointConfig } from '../../types';
import type { Shape } from '../../shapes/Shape';
import type { Stage } from '../../core/Stage';
import type { SelectionManager } from '../SelectionManager';
import type { UndoRedoManager } from '../UndoRedoManager';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * PoseRectTool — 姿态标注工具（bbox + 关键点）。
 *
 * 创建：拖拽 bbox → 立即创建 Group → 逐个点放关键点
 * 编辑：双击 Group 进编辑模式 → 点击点切可见性 / 点空白加点
 * 取消：ESC 退出放置（保留 Group + 已有点）
 */
export class PoseRectTool implements IInteractionTool {
  readonly name = 'pose';

  private _phase: 'idle' | 'keypoints' = 'idle';
  private _isDrawing = false;
  private _start = Vector2.ZERO;
  private _current = Vector2.ZERO;
  private _editGroup: Group | null = null;
  private _nextKP: { x: number; y: number } | null = null;
  private _undoManager: UndoRedoManager | null = null;
  private _selection: SelectionManager | null = null;

  previewColor = '#89b4fa';
  kpColors = [
    '#f38ba8',
    '#a6e3a1',
    '#89b4fa',
    '#fab387',
    '#f9e2af',
    '#cba6f7',
    '#94e2d5',
    '#89dceb',
    '#f5c2e7',
    '#eba0ac',
    '#74c7ec',
    '#b4befe',
    '#f2cdcd',
    '#a6adc8',
    '#cdd6f4',
  ];

  private _shapeLayer?: ToolOptions<RectConfig>['shapeLayer'];
  private _bboxConfig?: ToolOptions<RectConfig>['shapeConfig'];
  private _keypointConfig?: (index: number) => Partial<PointConfig>;
  private _keypointDefs: Array<{ name: string; color: string }> = [];

  skeleton: [string, string][] = [];
  onComplete: ((group: Group) => void) | null = null;
  /** 状态变化回调（phase 或 editGroup 变化时触发，Demo 用于同步 UI 状态） */
  onStateChange: (() => void) | null = null;

  constructor(
    opts?: ToolOptions<RectConfig> & {
      keypointConfig?: (index: number) => Partial<PointConfig>;
      keypointDefs?: Array<{ name: string; color: string }>;
      skeleton?: [string, string][];
    },
  ) {
    this._shapeLayer = opts?.shapeLayer;
    this._bboxConfig = opts?.shapeConfig;
    this._keypointConfig = opts?.keypointConfig;
    if (opts?.keypointDefs) this._keypointDefs = opts.keypointDefs;
    if (opts?.skeleton) this.skeleton = opts.skeleton;
  }

  setKeypointDefs(defs: Array<{ name: string; color: string }>): void {
    this._keypointDefs = defs;
  }

  private get _totalKP(): number {
    return this._keypointDefs.length;
  }
  isActive(): boolean {
    return this._isDrawing || this._phase === 'keypoints';
  }

  /** 当前编辑的 pose Group（供外部查询状态） */
  get editGroup(): Group | null {
    return this._editGroup;
  }
  /** 当前阶段 */
  get phase(): string {
    return this._phase;
  }

  // ── pose Group 识别 ──
  // 只要求 name='pose' + locked + 含 Rect（不要求含 Point，允许空 Group）

  isPoseGroup(group: Group): boolean {
    if (group.name() !== 'pose' || !group.locked()) return false;
    return group.children.some(c => c instanceof Rect);
  }

  private _findPoseAncestor(shape: Shape): Group | null {
    let node: any = shape.parent;
    while (node) {
      if (node instanceof Group && this.isPoseGroup(node)) return node;
      node = node.parent;
    }
    return null;
  }

  private _placedCount(group: Group): number {
    return group.children.filter(c => c instanceof Point).length;
  }

  /**
   * 关键点属于 keypoint_defs 的第几个。
   *
   * 优先看 `keypointIndex` 属性，没有就按 def 名字认。子节点顺序**不是**依据：
   * KeypointCommand 的 remove 撤销会把点重新 add 到末尾，顺序会乱。
   */
  private _defIndexOf(point: Point): number {
    const attr = point.getAttr<number>('keypointIndex');
    if (typeof attr === 'number') return attr;
    return this._keypointDefs.findIndex(d => d.name === point.name());
  }

  private _getKeypoints(group: Group): Point[] {
    return group.children.filter(c => c instanceof Point) as Point[];
  }

  private _getBBox(group: Group): Rect | null {
    return (group.children.find(c => c instanceof Rect) as Rect | undefined) ?? null;
  }

  private _isAttached(group: Group): boolean {
    return group.parent !== null;
  }

  /**
   * 下一个该放的定义下标 —— **缺哪个放哪个**，从头扫起。
   *
   * 认 `keypointIndex` 而不是点的名字：名字可以为空、可以重复，改名后新旧也对不上。
   * 按名字认的话，「加回 nose 调到最前」时 nose 的槽位会被别的点的名字占着，
   * 于是放不进去，只能眼看着坐标顶在别人身上。
   */
  private _nextMissingIndex(group: Group): number {
    const placed = new Set(this._getKeypoints(group).map(p => this._defIndexOf(p)));
    for (let i = 0; i < this._keypointDefs.length; i++) {
      if (!placed.has(i)) return i;
    }
    return -1;
  }

  // ── 编辑模式 ──

  enterEditMode(group: Group): boolean {
    if (!this.isPoseGroup(group)) return false;
    this._editGroup = group;
    this._phase = 'keypoints';
    return true;
  }

  cycleVisibility(point: Point, undoManager: UndoRedoManager): void {
    const old = point.visibility();
    const next = ((old + 1) % 3) as 0 | 1 | 2;
    undoManager.execute(new CycleVisibilityCommand(point, old, next));
  }

  /**
   * 删除第 index 个及其**之后**的全部关键点（面板「从这里删」的语义）。
   *
   * 一次命令删完，撤销才是一个整体 —— 逐个删的话中间任意一步撤销都会把
   * 「删了一半」的状态存进记录。下标是 keypoint_defs 的下标，不是数组下标。
   */
  deleteKeypointsFrom(group: Group, index: number, undoManager: UndoRedoManager): boolean {
    const points = this._getKeypoints(group).filter(p => this._defIndexOf(p) >= index);
    if (points.length === 0) return false;
    const cmd = KeypointCommand.remove(group, index, points);
    if (!cmd) return false;
    undoManager.execute(cmd);
    return true;
  }

  /** 删除最后一个关键点（按定义下标取最大的那个，中间有洞时不是数组末尾） */
  deleteLastKeypoint(group: Group, undoManager: UndoRedoManager): boolean {
    const points = this._getKeypoints(group);
    if (points.length === 0) return false;
    const last = Math.max(...points.map(p => this._defIndexOf(p)));
    return this.deleteKeypointsFrom(group, last, undoManager);
  }

  // ── 激活/停用 ──

  onActivate(): void {
    // 不自动恢复编辑模式 — 只有双击/外部按钮才能进入
    this._editGroup = null;
    this._phase = 'idle';
  }

  onDeactivate(): void {
    this._isDrawing = false;
    this._nextKP = null;
    this._editGroup = null;
    this._phase = 'idle';
  }

  private _findNodeById(stage: Stage, id: string): Group | null {
    let found: Group | null = null;
    stage.walk((node: any) => {
      if (!found && String(node._id) === id && node instanceof Group) found = node;
    });
    return found;
  }

  // ── 双击：检测 editingGroupId（GroupEditor 设置后立即同步） ──
  onDblClick(ctx: ToolContext): void {
    if (this._phase !== 'idle') return;
    const editingGid = ctx.selection.editingGroupId;
    if (editingGid) {
      const node = this._findNodeById(ctx.stage, editingGid);
      if (node && this.isPoseGroup(node)) {
        this._editGroup = node;
        this._phase = 'keypoints';
        ctx.stage.sceneCanvas.element.style.cursor = 'crosshair';
        this.onStateChange?.();
      }
    }
  }

  // ── 鼠标事件 ──

  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._undoManager = ctx.stage.undoManager;
    this._selection = ctx.selection;
    const p = ctx.event.worldPos;
    const target = ctx.target;

    // ── idle + 无 _editGroup：检测 editingGroupId ──
    if (this._phase === 'idle' && !this._editGroup) {
      const editingGid = ctx.selection.editingGroupId;
      if (editingGid) {
        const node = this._findNodeById(ctx.stage, editingGid);
        if (node && this.isPoseGroup(node)) {
          this._editGroup = node;
          this._phase = 'keypoints';
          ctx.stage.sceneCanvas.element.style.cursor = 'crosshair';
        }
      }
    }

    // ── 关键点阶段 ──
    if (this._phase === 'keypoints' && this._editGroup) {
      if (!this._isAttached(this._editGroup)) {
        this._reset();
        return;
      }

      // 点击已有关键点 → 切换可见性
      if (target instanceof Point) {
        const poseGroup = this._findPoseAncestor(target);
        if (poseGroup && poseGroup === this._editGroup) {
          this.cycleVisibility(target, ctx.stage.undoManager);
          ctx.emitSceneEvent({
            type: 'shapeChange',
            detail: { shapeIds: [String(poseGroup._id)], changeType: 'vertexEdit' },
          });
          ctx.requestRender();
          return;
        }
      }

      // 点击空白 → 放置下一个缺失的关键点
      const nextIdx = this._nextMissingIndex(this._editGroup);
      if (nextIdx >= 0) {
        const kpColor =
          this._keypointDefs[nextIdx]?.color ?? this.kpColors[nextIdx % this.kpColors.length]!;
        const kpExtra = this._keypointConfig?.(nextIdx) ?? {};
        const point = new Point({
          x: p.x,
          y: p.y,
          fill: kpColor,
          stroke: '#ffffff',
          strokeWidth: 1.5,
          showTooltip: true,
          ...kpExtra,
        });
        if (this._keypointDefs[nextIdx]?.name) point.name(this._keypointDefs[nextIdx]!.name);
        // 盖上下标：子节点顺序不是关键点顺序的真相（KeypointCommand 的 remove 撤销会把点
        // 重新 add 到末尾），持久化按这个下标对齐 keypoint_defs。
        point.setAttr('keypointIndex', nextIdx);
        ctx.stage.undoManager.execute(KeypointCommand.add(this._editGroup, point, nextIdx));
        this.onStateChange?.();
        ctx.emitSceneEvent({
          type: 'vertexAdd',
          detail: { shapeId: String(this._editGroup._id), index: nextIdx },
        });

        if (this._totalKP > 0 && this._placedCount(this._editGroup) >= this._totalKP) {
          this.onComplete?.(this._editGroup);
          this._reset();
        }
        ctx.requestRender();
      }
      return;
    }

    // ── bbox 绘制 ──
    this._isDrawing = true;
    this._start = Vector2.from(p);
    this._current = this._start;
    ctx.requestRender();
  }

  onMouseMove(ctx: ToolContext): void {
    const p = ctx.event.worldPos;
    if (this._phase === 'idle' && this._isDrawing) {
      this._current = Vector2.from(p);
    } else if (this._phase === 'keypoints') {
      this._nextKP = { x: p.x, y: p.y };
    }
    ctx.requestRender();
  }

  onMouseUp(ctx: ToolContext): void {
    if (this._phase !== 'idle' || !this._isDrawing) return;
    this._isDrawing = false;
    const w = Math.abs(this._current.x - this._start.x);
    const h = Math.abs(this._current.y - this._start.y);
    if (w < 3 || h < 3) {
      ctx.requestRender();
      return;
    }

    const bbox = {
      x: Math.min(this._start.x, this._current.x),
      y: Math.min(this._start.y, this._current.y),
      width: w,
      height: h,
    };
    const group = new Group({ name: 'pose', locked: true });
    group.add(
      new Rect({
        x: bbox.x,
        y: bbox.y,
        width: bbox.width,
        height: bbox.height,
        ...(this._bboxConfig?.() ?? {}),
      }),
    );
    this._shapeLayer?.add(group);
    // 不在这里 pushUndo(AddShapeCommand)：ToolManager._detectAndCommitNewShapes 已经
    // 为新建的顶层形状提交过一次并发出 shapeAdd，再提交一次 = 一次拖拽两个撤销条目。
    this._editGroup = group;
    this._phase = 'keypoints';
    this.onStateChange?.();
    ctx.requestRender();
  }

  /**
   * 取消当前操作。
   * - idle + isDrawing：取消 bbox 拖拽
   * - keypoints：退出放置，清理 editingGroupId，保留 Group
   */
  cancel(): void {
    if (this._phase === 'idle') {
      this._isDrawing = false;
      // 清理残留的编辑上下文（防止切换工具后自动进入放置）
      if (this._editGroup) {
        this._selection?.exitEditMode();
        this._editGroup = null;
      }
      return;
    }
    // 先清理状态（防止 demo/外部看到旧的 editingGroupId）
    const group = this._editGroup;
    this._selection?.exitEditMode();
    this._reset();
    // 状态清理完成后再通知 onComplete
    if (group) {
      this.onComplete?.(group);
    }
  }

  // ── 绘制预览 ──

  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: {
      scale: number;
      offsetX: number;
      offsetY: number;
      stage: Stage;
      selection: SelectionManager;
    },
  ): void {
    // ── idle + 非绘制：不在此处做状态转换（只在 onMouseDown 检测 editingGroupId） ──

    // ── bbox 拖拽预览 ──
    if (this._phase === 'idle' && this._isDrawing) {
      const x = Math.min(this._start.x, this._current.x);
      const y = Math.min(this._start.y, this._current.y);
      const w = Math.abs(this._current.x - this._start.x);
      const h = Math.abs(this._current.y - this._start.y);
      ctx.fillStyle = 'rgba(137, 180, 250, 0.15)';
      ctx.strokeStyle = this.previewColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      return;
    }

    if (this._phase !== 'keypoints' || !this._editGroup || !this._isAttached(this._editGroup))
      return;
    const s = info.scale;
    const canvas = info.stage.sceneCanvas.element;

    // 光标同步
    canvas.style.cursor = 'crosshair';

    // 虚线 bbox 提示框（使用 Rect 的绝对坐标）
    const rect = this._getBBox(this._editGroup);
    if (rect) {
      const absPos = rect.getAbsolutePosition();
      ctx.strokeStyle = 'rgba(137, 180, 250, 0.4)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(absPos.x, absPos.y, rect.width(), rect.height());
      ctx.setLineDash([]);
    }

    // 下一个关键点预览
    const nextIdx = this._nextMissingIndex(this._editGroup);
    if (this._nextKP && nextIdx >= 0) {
      const c = this._kpColor(nextIdx);
      ctx.beginPath();
      ctx.arc(this._nextKP.x, this._nextKP.y, 5, 0, Math.PI * 2);
      ctx.strokeStyle = c;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      const name = this._keypointDefs[nextIdx]?.name;
      const placed = this._placedCount(this._editGroup);
      const label =
        this._totalKP > 0
          ? `${placed + 1}/${this._totalKP}${name ? ' ' + name : ''}`
          : name
            ? `${placed + 1} ${name}`
            : '';
      if (label) {
        const fs = 10 / s;
        ctx.font = `bold ${fs}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(label).width;
        const pad = 3 / s;
        ctx.fillStyle = c;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(this._nextKP.x + 8 / s, this._nextKP.y - 4 / s, tw + pad * 2, fs + pad * 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, this._nextKP.x + 8 / s + pad, this._nextKP.y - 4 / s + fs + pad);
      }
    }
  }

  // ── 骨架线（供 postRender 调用） ──

  /**
   * 画一个 pose 组的骨架线（供 postRender 调用）。
   *
   * @param ctx 已按世界坐标设好变换的画布上下文
   * @param group 待画的 pose 组
   * @param scale 视口缩放（线宽按它换算成屏幕像素）
   * @param config 用哪套关键点定义与骨架；**不传则用工具身上那套**
   *
   * @remarks
   * 工具身上那套跟着「正在编辑谁 / 激活标签」变，画布上却可能同时有好几条 pose。
   * 宿主有多条 pose 时必须按**每条自己的 label**传 `config`，
   * 否则换个激活标签，全画布的骨架线会一起消失。
   */
  drawSkeleton(
    ctx: CanvasRenderingContext2D,
    group: Group,
    scale: number,
    config?: { defs?: Array<{ name: string; color: string }>; skeleton?: [string, string][] },
  ): void {
    const defs = config?.defs ?? this._keypointDefs;
    const skeleton = config?.skeleton ?? this.skeleton;
    if (skeleton.length === 0) return;
    const points = this._getKeypoints(group);
    if (points.length < 2) return;

    // 按 **def 下标**找点，不按 name：关键点改名后旧 name 与骨架里的新名字对不上，
    // 那条线就断了（正是「改名字连线断开」的现象）。下标不随改名变化。
    const indexOf = (p: Point): number => {
      const attr = p.getAttr<number>('keypointIndex');
      return typeof attr === 'number' ? attr : defs.findIndex(d => d.name === p.name());
    };
    const byIndex = new Map<number, Point>();
    for (const p of points) byIndex.set(indexOf(p), p);

    ctx.save();
    ctx.lineWidth = Math.max(1.5, 2) / scale;
    for (const [nameA, nameB] of skeleton) {
      const idxA = defs.findIndex(d => d.name === nameA);
      const idxB = defs.findIndex(d => d.name === nameB);
      const pa = byIndex.get(idxA);
      const pb = byIndex.get(idxB);
      if (!pa || !pb) continue;
      if (pa.visibility() === 0 || pb.visibility() === 0) continue;
      const posA = pa.getAbsolutePosition();
      const posB = pb.getAbsolutePosition();
      ctx.beginPath();
      ctx.moveTo(posA.x, posA.y);
      ctx.lineTo(posB.x, posB.y);
      ctx.strokeStyle = hexToRgba(defs[idxA]?.color || '#89b4fa', 0.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  private _kpColor(index: number): string {
    return this._keypointDefs[index]?.color ?? this.kpColors[index % this.kpColors.length]!;
  }

  private _reset(): void {
    this._phase = 'idle';
    this._isDrawing = false;
    this._nextKP = null;
    this._editGroup = null;
    this.onStateChange?.();
  }
}

function hexToRgba(hex: string, alpha: number): string {
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  const h = hex.replace('#', '');
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
