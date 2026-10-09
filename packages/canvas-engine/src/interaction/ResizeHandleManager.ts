import { Vector2 } from '../math/Vector2';
import type { Shape } from '../shapes/Shape';
import type { HandlePosition, IRect, ResizeHandleInfo, ResizeSnapshot } from '../types';

/**
 * ResizeHandleManager — Resize 锚点管理器
 *
 * 负责：
 * 1. 检测鼠标附近的 resize handle
 * 2. 委托给 Shape.getResizeStrategy() 获取 handle 位置、快照、resize 应用
 *
 * 形状自声明 resize 策略，此处只做调度，不感知具体形状类型。
 */

// 重导出类型（保持向后兼容）
export type { ResizeHandleInfo as HandleInfo, ResizeSnapshot as ShapeSnapshot };

/**
 * Resize 锚点管理器
 * 检测鼠标附近的 resize handle，委托形状的 resize 策略完成实际操作
 */
export class ResizeHandleManager {
  // ---------------------------------------------------------------------------
  // 锚点检测
  // ---------------------------------------------------------------------------

  /**
   * 检测鼠标附近的 resize handle
   * @param shape 目标 Shape
   * @param worldPos 鼠标世界坐标
   * @param handleSize handle 检测半径（世界坐标单位）
   * @returns 命中的 handle 信息（含方向提示），未命中时返回 null
   */
  getHoveredHandle(shape: Shape, worldPos: Vector2, handleSize: number): ResizeHandleInfo | null {
    const handles = this.getHandlePositions(shape);
    for (const h of handles) {
      if (Vector2.from(h).distanceTo(worldPos) < handleSize) {
        return h;
      }
    }
    return null;
  }

  /**
   * 获取 Shape 的所有 resize handle 的世界坐标
   * 委托给 shape.getResizeStrategy().getHandles()
   * @param shape 目标 Shape
   * @returns handle 位置信息数组
   */
  getHandlePositions(shape: Shape): ResizeHandleInfo[] {
    return shape.getResizeStrategy().getHandles(shape);
  }

  // ---------------------------------------------------------------------------
  // Resize 应用
  // ---------------------------------------------------------------------------

  /**
   * 应用 resize 操作
   * 委托给 shape.getResizeStrategy().applyResize()
   * @param shape 目标 Shape
   * @param handle 被拖拽的 handle 位置
   * @param startMouse 拖拽起始世界坐标
   * @param currentMouse 当前鼠标世界坐标
   * @param startSnapshot 拖拽开始时的形状快照
   */
  applyResize(
    shape: Shape,
    handle: HandlePosition,
    startMouse: Vector2,
    currentMouse: Vector2,
    startSnapshot: ResizeSnapshot,
  ): void {
    shape.getResizeStrategy().applyResize(shape, handle, startMouse, currentMouse, startSnapshot);
  }

  // ---------------------------------------------------------------------------
  // 快照
  // ---------------------------------------------------------------------------

  /**
   * 创建 Shape 的几何快照
   * 委托给 shape.getResizeStrategy().createSnapshot()
   * @param shape 目标 Shape
   * @returns 形状几何快照（包含位置、尺寸、顶点等）
   */
  static createSnapshot(shape: Shape): ResizeSnapshot {
    return shape.getResizeStrategy().createSnapshot(shape);
  }
}
