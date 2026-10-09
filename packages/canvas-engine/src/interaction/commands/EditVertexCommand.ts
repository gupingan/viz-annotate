import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { Vector2d } from '../../types';

/**
 * EditVertexCommand — 编辑单个顶点的撤销/重做命令
 *
 * 适用于 Polygon、Line 等基于控制点的形状。
 * 通过记录指定索引处顶点的旧坐标和新坐标，支持单顶点拖拽操作的撤销/重做。
 *
 * @remarks
 * 仅修改 points 数组中指定索引处的一个顶点，不影响其他顶点。
 * 适用于用户拖拽单个控制点的场景。
 */
export class EditVertexCommand implements Command {
  /** 命令名称，固定为 'edit-vertex' */
  readonly name = 'edit-vertex';
  private _shape: Shape;
  private _index: number;
  private _oldX: number;
  private _oldY: number;
  private _newX: number;
  private _newY: number;

  /**
   * 创建编辑顶点命令
   * @param shape - 包含目标顶点的形状实例
   * @param index - 要编辑的顶点在 points 数组中的索引
   * @param oldX - 顶点移动前的 x 坐标
   * @param oldY - 顶点移动前的 y 坐标
   * @param newX - 顶点移动后的 x 坐标
   * @param newY - 顶点移动后的 y 坐标
   */
  constructor(shape: Shape, index: number, oldX: number, oldY: number, newX: number, newY: number) {
    this._shape = shape;
    this._index = index;
    this._oldX = oldX;
    this._oldY = oldY;
    this._newX = newX;
    this._newY = newY;
  }

  /**
   * 执行命令：将指定索引处的顶点移动到新坐标
   * @remarks 安全检查：若 points 数组或目标索引不存在则静默跳过
   */
  execute(): void {
    const pts = this._shape.points?.() as Vector2d[] | undefined;
    if (pts && pts[this._index]) {
      pts[this._index]!.x = this._newX;
      pts[this._index]!.y = this._newY;
    }
  }

  /**
   * 撤销命令：将指定索引处的顶点恢复到旧坐标
   * @remarks 安全检查：若 points 数组或目标索引不存在则静默跳过
   */
  undo(): void {
    const pts = this._shape.points?.() as Vector2d[] | undefined;
    if (pts && pts[this._index]) {
      pts[this._index]!.x = this._oldX;
      pts[this._index]!.y = this._oldY;
    }
  }

  /**
   * 从旧坐标快照和形状当前状态创建命令（工厂方法）
   *
   * @param shape - 包含目标顶点的形状实例
   * @param index - 要编辑的顶点在 points 数组中的索引
   * @param oldPt - 顶点移动前的坐标（通常在 mouseDown 时捕获）
   * @returns 新的 EditVertexCommand 实例，newX/newY 从形状当前 points 读取
   *
   * @remarks
   * 通常在 mouseUp 时调用此方法，此时顶点已经被拖拽到新位置，
   * 方法会自动从形状当前的 points 读取新坐标。
   */
  static create(shape: Shape, index: number, oldPt: Vector2d): EditVertexCommand {
    const pts = shape.points?.() as Vector2d[] | undefined;
    const newPt = pts?.[index] ?? oldPt;
    return new EditVertexCommand(shape, index, oldPt.x, oldPt.y, newPt.x, newPt.y);
  }
}
