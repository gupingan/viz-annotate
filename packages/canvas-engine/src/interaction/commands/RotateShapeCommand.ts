import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { Vector2d } from '../../types';

/**
 * RotateShapeCommand — 旋转形状的撤销/重做命令
 *
 * 通过记录旋转前后的 OBB（有向包围盒）4 个控制点坐标来实现旋转的撤销/重做。
 * 适用于 Polygon 等基于控制点的形状。
 *
 * @remarks
 * 旋转操作本质是对 4 个控制点做旋转变换，因此命令只需记录
 * 变换前后的点坐标即可完整表达旋转状态。
 */
export class RotateShapeCommand implements Command {
  /** 命令名称，固定为 'rotate' */
  readonly name = 'rotate';
  private _shape: Shape;
  private _beforePoints: Vector2d[];
  private _afterPoints: Vector2d[];

  /**
   * 创建旋转形状命令
   * @param shape - 要旋转的形状实例
   * @param beforePoints - 旋转前的控制点坐标数组
   * @param afterPoints - 旋转后的控制点坐标数组
   */
  constructor(shape: Shape, beforePoints: Vector2d[], afterPoints: Vector2d[]) {
    this._shape = shape;
    this._beforePoints = beforePoints;
    this._afterPoints = afterPoints;
  }

  /**
   * 执行命令：将形状的控制点设置为旋转后的坐标
   * @remarks 内部调用 `_applyPoints(afterPoints)`
   */
  execute(): void {
    this._applyPoints(this._afterPoints);
  }

  /**
   * 撤销命令：将形状的控制点恢复为旋转前的坐标
   * @remarks 内部调用 `_applyPoints(beforePoints)`
   */
  undo(): void {
    this._applyPoints(this._beforePoints);
  }

  /**
   * 将指定的坐标数组应用到形状的控制点上
   * @param points - 要应用的坐标数组
   * @remarks 若形状不支持 points 方法则静默跳过
   */
  private _applyPoints(points: Vector2d[]): void {
    const pts = this._shape.points?.();
    if (!pts) return;
    for (let i = 0; i < pts.length && i < points.length; i++) {
      pts[i]!.x = points[i]!.x;
      pts[i]!.y = points[i]!.y;
    }
  }

  /**
   * 从旋转前快照和形状当前状态创建命令（工厂方法）
   *
   * @param shape - 被旋转的形状实例
   * @param beforePoints - 旋转前的控制点坐标数组（通常在 mouseDown 时捕获）
   * @returns 新的 RotateShapeCommand 实例，afterPoints 从形状当前 points 读取
   *
   * @remarks
   * 通常在 mouseUp 时调用此方法，此时形状已经过旋转操作，
   * 方法会自动从形状当前的 points 读取旋转后的坐标。
   */
  static create(shape: Shape, beforePoints: Vector2d[]): RotateShapeCommand {
    const currentPts = (shape.points?.() as Vector2d[]) ?? [];
    const afterPoints = currentPts.map(p => ({ x: p.x, y: p.y }));
    return new RotateShapeCommand(shape, beforePoints, afterPoints);
  }
}
