import type { Command } from './Command';
import type { Container } from '../../core/Container';
import { dropChildrenIntoGroup, liftChildrenFromGroup, type Group } from '../../core/Group';
import type { Shape } from '../../shapes/Shape';

/**
 * GroupCommand — 组合（Group）操作的撤销/重做命令
 *
 * 将多个形状组合为一个 Group 节点，支持完整的撤销/重做。
 *
 * - execute（redo）: 从原父节点移除子形状 → 将子形状添加到 Group → 将 Group 添加到原父节点
 * - undo:            从父节点移除 Group → 将子形状从 Group 中移出 → 恢复到原父节点
 *
 * @remarks
 * 首次组合操作在 `tryGroup` 中直接完成，execute 方法主要用于 redo 场景。
 * undo 会完整还原父子关系，确保所有形状回到组合前的图层位置。
 */
export class GroupCommand implements Command {
  /** 命令名称，固定为 'group' */
  readonly name = 'group';

  private _group: Group;
  private _parent: Container;
  private _children: Shape[];

  /**
   * 创建组合命令
   * @param group - 组合后生成的 Group 节点
   * @param parent - 子形状原来所在的父容器（Container），undo 时子形状恢复到此容器
   * @param children - 参与组合的子形状数组
   */
  constructor(group: Group, parent: Container, children: Shape[]) {
    this._group = group;
    this._parent = parent;
    this._children = children;
  }

  /**
   * 执行（重做）组合操作
   *
   * @remarks
   * 执行顺序：
   * 1. 将所有子形状从其当前父节点移除
   * 2. 将所有子形状添加到 Group 中
   * 3. 将 Group 添加到原父节点
   *
   * 首次组合时此方法不被调用（组合在 tryGroup 中直接完成），
   * 仅在 redo 时调用。
   */
  execute(): void {
    // 组合已在 tryGroup 中完成，此方法仅用于 redo
    dropChildrenIntoGroup(this._group, this._children);
    this._parent.add(this._group);
  }

  /**
   * 撤销组合操作，将所有子形状恢复到原父节点
   *
   * @remarks
   * 顺序：先把 Group 从父节点移除，再把子形状搬运回父节点。
   * 搬运必须烘焙 group 的变换（liftChildrenFromGroup），否则组被拖过之后再撤销组合，
   * 子形状的组内局部坐标会被当成世界坐标，直接跳回拖动前的位置。
   */
  undo(): void {
    this._group.remove();
    liftChildrenFromGroup(this._group, this._parent, this._children);
  }
}
