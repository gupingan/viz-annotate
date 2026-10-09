import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { ResizeSnapshot } from '../../types';

/**
 * ResizeShapeCommand — 调整形状大小的撤销/重做命令
 *
 * 适用于 Rect、Circle、Ellipse、Text、NumberBadge 等支持调整大小的形状。
 * 使用 {@link ResizeSnapshot} 捕获调整前后的完整几何状态（位置、尺寸、半径、字号、控制点），
 * 通过 Shape 的内部属性直接恢复。
 *
 * @remarks
 * 命令采用双快照模式：构造时传入 before 和 after 两个快照，
 * execute 应用 after，undo 应用 before。
 * 也可通过静态方法 {@link ResizeShapeCommand.fromSnapshots} 延迟创建。
 */
export class ResizeShapeCommand implements Command {
  /** 命令名称，固定为 'resize' */
  readonly name = 'resize';
  private _shape: Shape;
  private _before: ResizeSnapshot;
  private _after: ResizeSnapshot;

  /**
   * 创建调整大小命令
   * @param shape - 要调整大小的形状实例
   * @param before - 调整前的几何状态快照
   * @param after - 调整后的几何状态快照
   */
  constructor(shape: Shape, before: ResizeSnapshot, after: ResizeSnapshot) {
    this._shape = shape;
    this._before = before;
    this._after = after;
  }

  /**
   * 执行命令：将形状应用调整后的几何状态
   * @remarks 内部调用 `_applySnapshot(after)`
   */
  execute(): void {
    this._applySnapshot(this._after);
  }

  /**
   * 撤销命令：将形状恢复到调整前的几何状态
   * @remarks 内部调用 `_applySnapshot(before)`
   */
  undo(): void {
    this._applySnapshot(this._before);
  }

  /**
   * 将快照中的几何属性应用到形状上
   * @param snap - 要应用的几何状态快照
   * @remarks
   * 按以下顺序恢复属性：
   * 1. x/y 位置
   * 2. width/height 尺寸（通过内部 `_width`/`_height` 属性）
   * 3. radius/radiusX/radiusY 圆角或椭圆半径
   * 4. fontSize 字号（Text 形状）
   * 5. points 控制点（Polygon/OBB 形状）
   */
  private _applySnapshot(snap: ResizeSnapshot): void {
    const shape = this._shape;
    shape.x(snap.x);
    shape.y(snap.y);
    // 宽高通过 _width/_height 或 width()/height() setter 设置
    if ('_width' in shape) (shape as any)._width = snap.width;
    if ('_height' in shape) (shape as any)._height = snap.height;
    if ('_radius' in shape && snap.radius) (shape as any)._radius = snap.radius;
    if ('_radiusX' in shape && snap.radiusX) (shape as any)._radiusX = snap.radiusX;
    if ('_radiusY' in shape && snap.radiusY) (shape as any)._radiusY = snap.radiusY;
    if ('_fontSize' in shape && snap.fontSize) (shape as any)._fontSize = snap.fontSize;
    // Polygon/OBB points
    if (snap.points.length > 0 && 'points' in shape) {
      const pts = shape.points();
      for (let i = 0; i < pts.length && i < snap.points.length; i++) {
        pts[i]!.x = snap.points[i]!.x;
        pts[i]!.y = snap.points[i]!.y;
      }
    }
  }

  /**
   * 从调整前快照和形状当前状态创建命令（工厂方法）
   *
   * @param shape - 被调整大小的形状实例
   * @param before - 调整前的几何状态快照（通常在 mouseDown 时捕获）
   * @returns 新的 ResizeShapeCommand 实例，after 快照从形状当前状态读取
   *
   * @remarks
   * 通常在 mouseUp 时调用此方法，此时形状已经过 resize 操作，
   * 方法会自动从形状的 ResizeStrategy 创建 after 快照。
   */
  static fromSnapshots(shape: Shape, before: ResizeSnapshot): ResizeShapeCommand {
    const after = shape.getResizeStrategy().createSnapshot(shape);
    return new ResizeShapeCommand(shape, before, after);
  }
}
