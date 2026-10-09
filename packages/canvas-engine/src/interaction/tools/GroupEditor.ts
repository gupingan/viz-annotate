/**
 * GroupEditor — Group 穿透编辑策略
 *
 * 从 PointerTool 提取的 Group 相关操作：
 * - 单击选组 / 双击进编辑 / Esc 退出
 * - Ctrl+G 组合 / Ctrl+Shift+G 取消组合
 * - 框选自动合并 Group 子节点
 * - 编辑模式指示器绘制
 * - Group 子节点等比缩放
 */
import type { Shape } from '../../shapes/Shape';
import { Group, isInsideGroup, liftChildrenFromGroup, selectionUnitOf } from '../../core/Group';
import type { Container } from '../../core/Container';
import type { ToolContext } from '../types';
import type { ShapeSnapshot } from '../ResizeHandleManager';
import { GroupCommand } from '../commands/GroupCommand';
import { UngroupCommand } from '../commands/UngroupCommand';

/**
 * Group 编辑器，负责 Group 的选择、编辑、组合/取消组合等操作。
 * 作为独立策略类被 PointerTool 委托调用。
 */
export class GroupEditor {
  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------

  /** 向上查找最近的 Group 祖先节点 */
  findParentGroup(shape: Shape): Group | null {
    let node = shape.parent;
    while (node) {
      if (node instanceof Group) return node;
      node = node.parent;
    }
    return null;
  }

  /** 通过唯一 ID 在场景图中查找节点 */
  findNodeById(stage: any, id: string): Shape | null {
    let found: Shape | null = null;
    stage.walk((node: any) => {
      if (!found && String(node._id) === id) found = node;
    });
    return found;
  }

  /** 获取当前选中的 Group（仅当恰好选中了一个 Group 时返回，否则返回 null） */
  getSelectedGroup(ctx: ToolContext): Group | null {
    if (ctx.selection.count !== 1) return null;
    const id = [...ctx.selection.selectedIds][0]!;
    const node = this.findNodeById(ctx.stage, id);
    return node instanceof Group ? node : null;
  }

  // ---------------------------------------------------------------------------
  // 选择逻辑
  // ---------------------------------------------------------------------------

  /**
   * 处理点击形状时的 Group 选择逻辑。
   * - 编辑模式内点击子 Shape：选中子 Shape
   * - 编辑模式内点击 Group 外形状：退出编辑模式
   * - 非编辑模式点击 Group 子节点：选中整个 Group
   * @returns true = 已处理（选中了 Group 或子节点），false = 不涉及 Group
   */
  /**
   * 处理点击形状时的选择逻辑：把命中节点归一到它的选中单位（见 {@link selectionUnit}）。
   * - 编辑态内点被编辑组的子孙 → 选中该单位（直接子节点或嵌套组），编辑态保持
   * - 编辑态内点组外的形状 → 退出编辑态，再按普通规则选
   */
  handleSelect(ctx: ToolContext, target: Shape, ctrl: boolean): boolean {
    const editingGid = ctx.selection.editingGroupId;
    const inside = !!editingGid && isInsideGroup(target, editingGid);
    if (editingGid && !inside) ctx.selection.exitEditMode();

    const unit = selectionUnitOf(target, inside ? editingGid : null);
    this.selectWithCtrl(ctx, String(unit._id), ctrl);
    return true;
  }

  /** 带 Ctrl 修饰的选中逻辑：Ctrl 切换选中，否则单选（已在多选中则保留） */
  selectWithCtrl(ctx: ToolContext, id: string, ctrl: boolean): void {
    if (ctrl) {
      ctx.selection.toggle(id);
    } else if (ctx.selection.has(id) && ctx.selection.count > 1) {
      // 已在多选中 → 保留多选
    } else {
      ctx.selection.select(id, false);
    }
  }

  // ---------------------------------------------------------------------------
  // 双击 / 键盘
  // ---------------------------------------------------------------------------

  /** 双击已选中的 Group 进入编辑模式，清空选区后选中 Group 内部子节点可交互。@returns true = 已处理 */
  handleDblClick(ctx: ToolContext): boolean {
    const group = this.getSelectedGroup(ctx);
    if (!group) return false;
    ctx.selection.enterEditMode(String(group._id));
    // 不清空选区：清了 store 侧就跟着空，右侧面板立刻失去上下文。
    // pose 组最明显 —— 组的子节点（bbox / 关键点）不带 annotationId，
    // 一清空就报不出任何标注，关键点列表直接空白，编辑态里看不到自己在改什么。
    ctx.requestRender();
    return true;
  }

  /** 按 Esc 键退出编辑模式，清空选区后重新选中该 Group 整体。@returns true = 已处理 */
  handleEsc(ctx: ToolContext): boolean {
    if (!ctx.selection.isEditingGroup) return false;
    const gid = ctx.selection.editingGroupId!;
    ctx.selection.exitEditMode();
    ctx.selection.clearSelection();
    ctx.selection.select(gid);
    ctx.requestRender();
    return true;
  }

  /** 点击空白或其他形状时，如果当前处于编辑模式则自动退出 */
  exitEditModeIfNeeded(ctx: ToolContext): void {
    if (ctx.selection.isEditingGroup) ctx.selection.exitEditMode();
  }

  // ---------------------------------------------------------------------------
  // 组合 / 取消组合
  // ---------------------------------------------------------------------------

  /**
   * Ctrl+G：将选中的多个形状组合为一个 Group。
   * 要求：选中 >= 2 个形状，且拥有共同父节点，且不处于编辑模式。
   * 操作录入撤销栈。
   */
  tryGroup(ctx: ToolContext): void {
    if (ctx.groupConfig.enabled === false) return;
    const sel = ctx.selection;
    if (sel.count < 2 || sel.isEditingGroup) return;

    // 锁定组的子孙一律不许再组合。整条祖先链都要看 —— 只查最近的组会漏掉
    // 「未锁定的内层组 装在 锁定的外层组里」这种情况（例如 pose 组）。
    for (const id of sel.selectedIds) {
      const node = this.findNodeById(ctx.stage, id);
      if (!node) return;
      for (let p = node.parent as any; p; p = p.parent) {
        if (p instanceof Group && p.locked()) return;
      }
    }

    const shapes: Shape[] = [];
    let commonParent: any = null;
    for (const id of sel.selectedIds) {
      const node = this.findNodeById(ctx.stage, id);
      if (!node) return;
      if (!commonParent) commonParent = node.parent;
      else if (node.parent !== commonParent) return;
      shapes.push(node);
    }
    if (!commonParent || shapes.length < 2) return;

    const group = new Group();
    for (const s of shapes) {
      s.remove();
      group.add(s);
    }
    commonParent.add(group);

    // 录入撤销栈
    ctx.stage.undoManager.pushUndo(new GroupCommand(group, commonParent, shapes));
    ctx.emitSceneEvent({
      type: 'group',
      detail: { groupId: String(group._id), childIds: shapes.map(s => String(s._id)) },
    });

    sel.clearSelection();
    sel.select(String(group._id));
    ctx.requestRender();
  }

  /**
   * Ctrl+Shift+G：取消选中 Group 的组合。
   * 将 Group 子节点提升到父容器，删除空 Group。
   * 操作录入撤销栈。
   */
  tryUngroup(ctx: ToolContext): void {
    if (ctx.groupConfig.enabled === false) return;
    const group = this.getSelectedGroup(ctx);
    if (!group || group.locked()) return;

    const parent = group.parent as Container;
    if (!parent) return;

    ctx.selection.exitEditMode();

    const children = [...group.getChildren()] as Shape[];
    // 直接 parent.add(child) 会把组内局部坐标当成世界坐标：组被拖过之后解组，
    // 子形状会跳回拖动前的位置。搬运必须烘焙 group 的变换，见 liftChildrenFromGroup。
    liftChildrenFromGroup(group, parent, children);
    group.remove();

    // 录入撤销栈
    ctx.stage.undoManager.pushUndo(new UngroupCommand(group, parent, children));
    ctx.emitSceneEvent({
      type: 'ungroup',
      detail: { groupId: String(group._id), childIds: children.map(c => String(c._id)) },
    });

    ctx.selection.clearSelection();
    for (const child of children) {
      ctx.selection.select(String(child._id), true);
    }
    ctx.requestRender();
  }

  // ---------------------------------------------------------------------------
  // 框选合并
  // ---------------------------------------------------------------------------

  /**
   * 把选中集归一到「选中单位」（框选结束后调用）。
   *
   * 框选的命中结果是叶子形状，选中单位却可能是它的某个组，两者必须对齐：
   * 否则编辑态里框到几个子形状会显示成整组，与同一状态下的单击行为自相矛盾。
   *
   * 框里若混进了被编辑组之外的节点，与单击一致 —— 退出编辑态后再归并。
   */
  normalizeSelection(ctx: ToolContext): void {
    const sel = ctx.selection;
    const nodes: Shape[] = [];
    for (const id of sel.selectedIds) {
      const node = this.findNodeById(ctx.stage, id);
      if (node) nodes.push(node);
    }

    const editingGid = sel.editingGroupId;
    if (editingGid && nodes.some(n => !isInsideGroup(n, editingGid))) {
      sel.exitEditMode();
    }

    const gid = sel.editingGroupId;
    const units = new Map<string, Shape>();
    for (const node of nodes) {
      const unit = selectionUnitOf(node, gid) as Shape;
      units.set(String(unit._id), unit);
    }

    sel.clearSelection();
    for (const id of units.keys()) sel.select(id, true);
  }

  // ---------------------------------------------------------------------------
  // Group resize（子节点等比缩放）
  // ---------------------------------------------------------------------------

  /**
   * Group 整体 resize 时，按包围盒比例缩放所有子节点的位置。
   * @param group 目标 Group
   * @param shapeSnapshots 子节点的初始快照
   * @param oldRect resize 前的包围盒
   */
  scaleGroupChildren(
    group: Group,
    shapeSnapshots: Map<string, ShapeSnapshot>,
    oldRect: { x: number; y: number; w: number; h: number },
  ): void {
    const newRect = group.getClientRect();
    const oldW = oldRect.w || 1;
    const oldH = oldRect.h || 1;
    const sx = newRect.width / oldW;
    const sy = newRect.height / oldH;

    for (const child of group.getChildren() as Shape[]) {
      const snap = shapeSnapshots.get(String(child._id));
      if (!snap) continue;

      const pts = child.points();
      if (snap.points && pts.length > 0) {
        for (let i = 0; i < pts.length && i < snap.points.length; i++) {
          const sp = snap.points[i]!;
          pts[i]!.x = newRect.x + (sp.x - oldRect.x) * sx;
          pts[i]!.y = newRect.y + (sp.y - oldRect.y) * sy;
        }
      } else {
        child.x(newRect.x + (snap.x - oldRect.x) * sx);
        child.y(newRect.y + (snap.y - oldRect.y) * sy);
      }
    }
  }

  /** 为 Group 的所有子节点创建位置快照，用于 resize 时的比例计算 */
  snapshotGroupChildren(
    group: Group,
    shapeSnapshots: Map<string, ShapeSnapshot>,
    createSnapshot: (shape: Shape) => ShapeSnapshot,
  ): void {
    for (const child of group.getChildren() as Shape[]) {
      shapeSnapshots.set(String(child._id), createSnapshot(child));
    }
  }

  // ---------------------------------------------------------------------------
  // 绘制
  // ---------------------------------------------------------------------------

  /**
   * 绘制编辑模式指示器：正在编辑的 Group 边界（绿色虚线框 + 淡绿底色 + "编辑中" 标签）
   * @param ctx Canvas 2D 渲染上下文
   * @param group 正在编辑的 Group
   * @param info 包含当前缩放比例
   */
  drawEditModeIndicator(
    ctx: CanvasRenderingContext2D,
    group: Shape,
    info: { scale: number },
  ): void {
    const rect = group.getClientRect();
    const pad = 6 / info.scale;
    const lw = 1.5 / info.scale;

    ctx.strokeStyle = '#a6e3a1';
    ctx.lineWidth = lw;
    ctx.setLineDash([8 / info.scale, 4 / info.scale]);
    ctx.fillStyle = 'rgba(166, 227, 161, 0.06)';
    ctx.fillRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
    ctx.strokeRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
    ctx.setLineDash([]);

    const fontSize = 10 / info.scale;
    ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
    ctx.fillStyle = '#a6e3a1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('编辑中', rect.x - pad, rect.y - pad - 2 / info.scale);
  }

  /**
   * 绘制 Group 选中效果（蓝色虚线框 + 淡蓝底色，带内边距）
   * @param ctx Canvas 2D 渲染上下文
   * @param rect Group 的包围盒矩形
   * @param info 包含当前缩放比例
   */
  drawGroupSelection(
    ctx: CanvasRenderingContext2D,
    rect: { x: number; y: number; width: number; height: number },
    info: { scale: number },
  ): void {
    const pad = 6 / info.scale;
    const lw = 1.5 / info.scale;

    ctx.strokeStyle = '#4f8ef7';
    ctx.lineWidth = lw;
    ctx.setLineDash([6 / info.scale, 4 / info.scale]);
    ctx.fillStyle = 'rgba(79, 142, 247, 0.04)';
    ctx.fillRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
    ctx.strokeRect(rect.x - pad, rect.y - pad, rect.width + pad * 2, rect.height + pad * 2);
    ctx.setLineDash([]);
  }
}
