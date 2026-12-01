import type { Command } from './Command';
import type { Polygon } from '../../shapes/Polygon';

/**
 * InsertVertexCommand — 插入顶点的撤销/重做命令
 *
 * 适用于 Polygon 形状，支持在指定索引位置插入新控制点。
 *
 * - execute: 调用 `shape.insertPoint()` 在指定索引位置插入新顶点
 * - undo:    使用 `splice` 从 points 数组中移除该索引处的顶点
 *
 * @remarks
 * 插入走 Polygon 的 insertPoint，画布重绘等副作用由它处理；
 * undo 直接 splice points，不走 insertPoint 的反向操作。
 */
export class InsertVertexCommand implements Command {
  /** 命令名称，固定为 'insert-vertex' */
  readonly name = 'insert-vertex';

  private _shape: Polygon;
  private _index: number;
  private _point: { x: number; y: number };

  /**
   * 创建插入顶点命令
   * @param shape - 要插入顶点的 Polygon 形状实例
   * @param index - 插入位置在 points 数组中的索引
   * @param point - 新顶点的坐标
   */
  constructor(shape: Polygon, index: number, point: { x: number; y: number }) {
    this._shape = shape;
    this._index = index;
    this._point = { x: point.x, y: point.y };
  }

  /**
   * 执行命令：在指定索引位置插入新顶点
   * @remarks 调用 `shape.insertPoint(index, x, y)`，会自动触发画布重绘
   */
  execute(): void {
    this._shape.insertPoint(this._index, this._point.x, this._point.y);
  }

  /**
   * 撤销命令：从 points 数组中移除刚插入的顶点
   * @remarks 使用 `splice` 移除指定索引处的顶点，恢复到插入前的状态
   */
  undo(): void {
    const pts = this._shape.points();
    pts.splice(this._index, 1);
  }
}
