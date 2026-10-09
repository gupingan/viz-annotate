import type { Command } from './Command';
import type { Container } from '../../core/Container';
import { dropChildrenIntoGroup, liftChildrenFromGroup, type Group } from '../../core/Group';
import type { Shape } from '../../shapes/Shape';

/**
 * UngroupCommand — 取消组合（Ungroup）操作的撤销/重做命令
 *
 * 将 Group 节点解散，将其中的子形状恢复到 Group 所在的父容器中。
 *
 * - execute（redo）: 将子形状从 Group 移到父节点 → 移除空的 Group
 * - undo:            重建 Group → 将子形状从父节点移回 Group → 将 Group 添加到父节点
 *
 * @remarks
 * 首次取消组合操作在 `tryUngroup` 中直接完成，execute 方法主要用于 redo 场景。
 * undo 会重建 Group 结构，确保所有子形状回到组合状态。
 */
export class UngroupCommand implements Command {
  /** 命令名称，固定为 'ungroup' */
  readonly name = 'ungroup';

  private _group: Group;
  private _parent: Container;
  private _children: Shape[];

  /**
   * 创建取消组合命令
   * @param group - 要解散的 Group 节点
   * @param parent - Group 所在的父容器（Container），子形状将被移至此容器
   * @param children - Group 中的子形状数组
   */
  constructor(group: Group, parent: Container, children: Shape[]) {
    this._group = group;
    this._parent = parent;
    this._children = children;
  }

  /**
   * 执行（重做）取消组合操作
   *
   * @remarks
   * 执行顺序：
   * 1. 将所有子形状从 Group 中移除
   * 2. 将所有子形状添加到父容器中
   * 3. 移除空的 Group 节点
   *
   * 首次取消组合时此方法不被调用（取消组合在 tryUngroup 中直接完成），
   * 仅在 redo 时调用。
   */
  execute(): void {
    // 取消组合已在 tryUngroup 中完成，此方法仅用于 redo
    liftChildrenFromGroup(this._group, this._parent, this._children);
    this._group.remove();
  }

  /**
   * 撤销取消组合操作，重建 Group 结构
   *
   * @remarks
   * 子形状回到 Group 里时要把坐标还原成组内局部坐标（dropChildrenIntoGroup），
   * 否则组被拖过之后再撤销解组，子形状会被平移两次。
   */
  undo(): void {
    dropChildrenIntoGroup(this._group, this._children);
    this._parent.add(this._group);
  }
}
