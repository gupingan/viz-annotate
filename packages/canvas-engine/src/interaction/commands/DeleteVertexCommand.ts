import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';

/**
 * DeleteVertexCommand — 删除顶点的撤销/重做命令
 *
 * 适用于 Polygon、Line 等基于控制点的形状。
 *
 * - execute: 从 points 数组中移除指定索引处的顶点
 * - undo:    在原索引位置重新插入被删除的顶点，恢复原有顺序
 *
 * @remarks
 * 构造时会深拷贝被删除顶点的坐标，确保 undo 时能精确还原。
 * 使用静态方法 {@link DeleteVertexCommand.create} 可在 execute 前自动捕获快照。
 */
export class DeleteVertexCommand implements Command {
  /** 命令名称，固定为 'delete-vertex' */
  readonly name = 'delete-vertex';

  private _shape: Shape;
  private _index: number;
  private _point: { x: number; y: number };

  /**
   * 创建删除顶点命令
   * @param shape - 包含目标顶点的形状实例
   * @param index - 要删除的顶点在 points 数组中的索引
   * @param point - 被删除顶点的坐标快照（深拷贝），undo 时用于还原
   */
  constructor(shape: Shape, index: number, point: { x: number; y: number }) {
    this._shape = shape;
    this._index = index;
    this._point = { x: point.x, y: point.y };
  }

  /**
   * 执行命令：从 points 数组中移除指定索引处的顶点
   * @remarks 使用 `splice` 从数组中删除一个元素，会改变后续顶点的索引
   */
  execute(): void {
    const pts = this._shape.points();
    pts.splice(this._index, 1);
  }

  /**
   * 撤销命令：在原索引位置重新插入被删除的顶点
   * @remarks 使用 `splice` 在原位置插入顶点，恢复 points 数组到删除前的状态
   */
  undo(): void {
    const pts = this._shape.points();
    pts.splice(this._index, 0, { x: this._point.x, y: this._point.y });
  }

  /**
   * 从形状当前状态创建命令（工厂方法）
   *
   * 在执行删除之前调用，自动从形状的 points 数组中捕获目标顶点的坐标快照。
   *
   * @param shape - 包含目标顶点的形状实例
   * @param index - 要删除的顶点在 points 数组中的索引
   * @returns 新的 DeleteVertexCommand 实例，已包含顶点坐标的深拷贝
   *
   * @remarks
   * 调用此方法时 shape 必须尚未执行删除操作，否则 index 可能越界。
   */
  static create(shape: Shape, index: number): DeleteVertexCommand {
    const pt = shape.points()[index]!;
    return new DeleteVertexCommand(shape, index, pt);
  }
}
