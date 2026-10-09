import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { Vector2d } from '../../types';

/**
 * MoveShapeCommand — 移动形状的撤销/重做命令
 *
 * 支持普通形状（通过 x/y 移动）和 Polygon/Line（额外记录 points 控制点）。
 * 采用延迟捕获模式：构造时记录旧位置，mouseUp 时通过 {@link captureAfter} 捕获新位置。
 *
 * @remarks
 * 对于 Polygon/Line 类型的形状，除了 x/y 位置外，还会记录所有控制点
 * 的坐标快照，确保 undo 时控制点位置也能完全还原。
 */
export class MoveShapeCommand implements Command {
  /** 命令名称，固定为 'move' */
  readonly name = 'move';
  private _shape: Shape;
  private _oldX: number;
  private _oldY: number;
  private _newX: number;
  private _newY: number;
  private _oldPoints?: Vector2d[];
  private _newPoints?: Vector2d[];

  /**
   * 创建移动形状命令
   *
   * 构造时自动捕获旧位置（x/y 和可选的控制点）。
   * 新位置应在 mouseUp 时通过 {@link captureAfter} 设置。
   *
   * @param shape - 要移动的形状实例
   * @param oldX - 移动前的 x 坐标
   * @param oldY - 移动前的 y 坐标
   * @param newX - 移动后的 x 坐标（初始值，后续通过 captureAfter 更新）
   * @param newY - 移动后的 y 坐标（初始值，后续通过 captureAfter 更新）
   */
  constructor(
    shape: Shape,
    oldX: number,
    oldY: number,
    newX: number,
    newY: number,
    oldPoints?: Vector2d[],
  ) {
    this._shape = shape;
    this._oldX = oldX;
    this._oldY = oldY;
    this._newX = newX;
    this._newY = newY;
    // Polygon/Line: 记录旧控制点（优先使用外部传入的快照，否则从 shape 读取）
    if ('points' in shape) {
      if (oldPoints && oldPoints.length > 0) {
        this._oldPoints = oldPoints.map(p => ({ x: p.x, y: p.y }));
      } else {
        const pts = shape.points();
        if (pts && pts.length > 0) {
          this._oldPoints = pts.map((p: any) => ({ x: p.x, y: p.y }));
        }
      }
    }
  }

  /**
   * 执行命令：将形状移动到新位置
   *
   * @remarks
   * 设置 shape 的 x/y 坐标，若为 Polygon/Line 且存在新控制点快照，
   * 则同步恢复所有控制点坐标。
   */
  execute(): void {
    this._shape.x(this._newX);
    this._shape.y(this._newY);
    if (this._newPoints && 'points' in this._shape) {
      const pts = this._shape.points();
      for (let i = 0; i < pts.length && i < this._newPoints.length; i++) {
        pts[i]!.x = this._newPoints[i]!.x;
        pts[i]!.y = this._newPoints[i]!.y;
      }
    }
  }

  /**
   * 撤销命令：将形状恢复到旧位置
   *
   * @remarks
   * 还原 shape 的 x/y 坐标到移动前的值，若为 Polygon/Line
   * 则同步还原所有控制点到移动前的坐标。
   */
  undo(): void {
    this._shape.x(this._oldX);
    this._shape.y(this._oldY);
    if (this._oldPoints && 'points' in this._shape) {
      const pts = this._shape.points();
      for (let i = 0; i < pts.length && i < this._oldPoints.length; i++) {
        pts[i]!.x = this._oldPoints[i]!.x;
        pts[i]!.y = this._oldPoints[i]!.y;
      }
    }
  }

  /**
   * 捕获移动后的最终状态（在 mouseUp 时调用）
   *
   * @remarks
   * 从形状当前的 x/y 和控制点读取新位置，更新内部的 `_newX`/`_newY`
   * 和 `_newPoints` 快照。必须在 execute 之前调用，否则 execute 使用的
   * 是构造时传入的初始 newX/newY。
   */
  captureAfter(): void {
    this._newX = this._shape.x();
    this._newY = this._shape.y();
    if ('points' in this._shape) {
      const pts = this._shape.points();
      if (pts && pts.length > 0) {
        this._newPoints = pts.map((p: any) => ({ x: p.x, y: p.y }));
      }
    }
  }
}
