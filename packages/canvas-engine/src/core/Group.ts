import { Container } from './Container';
import { Matrix3 } from '../math/Matrix3';
import type { Node } from './Node';
import type { Shape } from '../shapes/Shape';
import type { IRect, NodeConfig } from '../types';

/**
 * Group — 分组容器
 *
 * 最轻量的容器，不持有独立 canvas，仅作为子节点的逻辑分组。
 * 继承 Container 的全部能力（子节点管理、递归渲染、变换传递）。
 *
 * 支持穿透编辑：
 * - 单击 Group 整体选中，可整体移动/resize
 * - 双击进入编辑模式，可单独选中/操作子节点
 * - Esc 退出编辑模式
 *
 * 支持锁定：
 * - locked = true 的 Group 不可取消组合、不可手动合并其他形状
 * - 用于 Pose 等引擎内部创建的复合形状
 */
export class Group extends Container {
  private _locked = false;

  /**
   * 创建 Group 实例。
   *
   * @param config - 可选的节点配置，支持 locked 属性锁定 Group
   */
  constructor(config?: NodeConfig & { locked?: boolean }) {
    super(config);
    if (config?.locked) this._locked = true;
  }

  /**
   * 获取或设置锁定状态。
   * 锁定的 Group 不可取消组合、不可手动合并其他形状，用于引擎内部创建的复合形状（如 Pose）。
   * - 无参调用：返回当前锁定状态
   * - 传入布尔值：设置锁定状态
   */
  locked(): boolean;
  locked(val: boolean): this;
  locked(val?: boolean): boolean | this {
    if (val === undefined) return this._locked;
    this._locked = val;
    return this;
  }

  /**
   * 获取 Group 的轴对齐包围盒（AABB），合并所有子节点的边界。
   * @returns 包含 x, y, width, height 的矩形对象
   */
  getClientRect(): IRect {
    const children = this.getChildren();
    if (children.length === 0) {
      const p = this.getAbsolutePosition();
      return { x: p.x, y: p.y, width: 0, height: 0 };
    }

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const child of children) {
      const r = child.getClientRect();
      if (!r) continue;
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }

    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  /**
   * 将 Group 序列化为纯 JS 对象（不含子节点，子节点由 ShapeSerializer 递归处理）。
   * @returns 序列化数据对象
   */
  toJSON(): Record<string, any> {
    return {
      className: 'Group',
      x: this.x(),
      y: this.y(),
      scaleX: this.scaleX(),
      scaleY: this.scaleY(),
      rotation: this.rotation(),
      opacity: this.opacity(),
      visible: this.visible(),
      name: this.name(),
    };
  }

  get className(): string {
    return 'Group';
  }
}

/**
 * 节点是否位于某个 Group 之内（含节点自身）。
 */
export function isInsideGroup(node: unknown, groupId: string): boolean {
  for (let p = node as { _id?: unknown; parent?: unknown } | null; p; p = p.parent as any) {
    if (String(p._id) === groupId) return true;
  }
  return false;
}

/**
 * 节点在当前编辑态下的「选中单位」。
 *
 * 不是**最近**的 Group，而是**最外层**的那个：组 A 与形状 b 再组成 G 之后，
 * 点 A 内部也应当选中整个 G —— 否则同一层的成员点起来粒度不一致
 * （点 b 选整组，点 A 内部却只选 A）。
 *
 * 编辑态下以被编辑的组为界：单位是它的直接子节点。所以 G 内嵌套的组 A
 * 仍是一个独立单位，要改 A 里的东西再双击进一层。
 *
 * 节点不在任何组里时返回它自身。画布与上层 UI 必须共用这一条规则，
 * 两边各写一份必然演化出不一致的选中粒度。
 */
export function selectionUnitOf(node: Node, editingGroupId?: string | null): Node {
  let unit: Node = node;
  let cur = node.parent as { _id?: unknown; parent?: unknown } | null;
  while (cur) {
    if (editingGroupId && String(cur._id) === editingGroupId) break;
    if (cur instanceof Group) unit = cur as unknown as Node;
    cur = cur.parent as any;
  }
  return unit;
}

/**
 * 把子形状从 group 提升到 parent（解组、撤销一次组合）。
 *
 * 子形状的 `x()` / `points()` 是**组内局部坐标**，Group 自己的变换写在 group 的 transform 上。
 * 直接 `parent.add(child)` 会把局部坐标当成 parent 的坐标 —— 组被拖过之后再解组，
 * 子形状会跳回拖动前的位置。所以先把 group 相对 parent 的变换烘焙进子形状。
 */
export function liftChildrenFromGroup(group: Group, parent: Container, children: Shape[]): void {
  const rel = group.getTransform();
  for (const child of children) {
    child.remove();
    applyMatrixToNode(child, rel);
    parent.add(child);
  }
}

/**
 * 把子形状放回 group（重做一次组合、撤销一次解组）。
 *
 * 是 {@link liftChildrenFromGroup} 的逆操作：抵消 group 相对 parent 的变换，
 * 把世界坐标还原成组内局部坐标，否则重做组合会把子形状平移两次。
 */
export function dropChildrenIntoGroup(group: Group, children: Shape[]): void {
  const rel = group.getTransform().invert();
  for (const child of children) {
    child.remove();
    applyMatrixToNode(child, rel);
    group.add(child);
  }
}

/** 把矩阵作用到节点的几何上：有点的形状挪点，其余挪 x/y（与 PointerMode._doMove 同一口径） */
function applyMatrixToNode(node: Shape, m: Matrix3): void {
  const pts = node.points?.() ?? [];
  if (pts.length > 0) {
    for (const p of pts) {
      const t = m.transformPoint(p.x, p.y);
      p.x = t.x;
      p.y = t.y;
    }
    return;
  }
  const t = m.transformPoint(node.x(), node.y());
  node.x(t.x);
  node.y(t.y);
}
