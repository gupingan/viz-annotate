import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { Container } from '../../core/Container';
import type { ResizeSnapshot } from '../../types';

/**
 * RemoveShapeCommand — 从图层移除形状的撤销/重做命令
 *
 * - execute: 将形状从图层中移除
 * - undo:    将形状恢复到原图层，并可选地恢复几何状态（位置、尺寸、控制点）
 *
 * @remarks
 * 可选传入 ResizeSnapshot，undo 时不仅恢复父子关系，还会还原
 * 形状的 x/y/宽高/控制点等几何属性，确保与删除前完全一致。
 */
export class RemoveShapeCommand implements Command {
  /** 命令名称，固定为 'remove-shape' */
  readonly name = 'remove-shape';
  private _shape: Shape;
  private _layer: Container;
  private _snapshot: ResizeSnapshot | null;

  /**
   * 创建移除形状命令
   * @param shape - 要移除的形状实例
   * @param layer - 形状原来所在的图层（Container），undo 时恢复到此图层
   * @param snapshot - 可选的几何状态快照，undo 时用于恢复位置、尺寸和控制点
   */
  constructor(shape: Shape, layer: Container, snapshot?: ResizeSnapshot) {
    this._shape = shape;
    this._layer = layer;
    this._snapshot = snapshot ?? null;
  }

  /**
   * 执行命令：将形状从当前父节点移除
   * @remarks 调用 `shape.remove()` 从图层中移除形状
   */
  execute(): void {
    this._shape.remove();
  }

  /**
   * 撤销命令：将形状恢复到原图层，并还原几何状态
   *
   * @remarks
   * 恢复顺序：
   * 1. 将形状添加回原图层
   * 2. 若有快照，还原 x/y 位置
   * 3. 若有快照，还原 width/height 尺寸
   * 4. 若有快照且形状包含控制点（Polygon/Line），逐点还原坐标
   */
  undo(): void {
    this._layer.add(this._shape);
    // 恢复几何状态
    if (this._snapshot) {
      const snap = this._snapshot;
      this._shape.x(snap.x);
      this._shape.y(snap.y);
      if ('_width' in this._shape) (this._shape as any)._width = snap.width;
      if ('_height' in this._shape) (this._shape as any)._height = snap.height;
      if (snap.points.length > 0 && 'points' in this._shape) {
        const pts = this._shape.points();
        for (let i = 0; i < pts.length && i < snap.points.length; i++) {
          pts[i]!.x = snap.points[i]!.x;
          pts[i]!.y = snap.points[i]!.y;
        }
      }
    }
  }
}
