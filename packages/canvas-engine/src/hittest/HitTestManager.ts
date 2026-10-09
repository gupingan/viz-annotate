import type { Stage } from '../core/Stage';
import type { Shape } from '../shapes/Shape';
import type { IRect } from '../types';

/**
 * HitTestManager — 命中测试管理器
 *
 * 提供两种命中检测方式：
 * 1. hitTestByColor — HitCanvas 颜色编码检测（像素级精确，O(1)）
 * 2. boxSelect — 框选（几何 AABB 相交检测）
 */

export class HitTestManager {
  private _stage: Stage;

  /**
   * 创建 HitTestManager 实例。
   *
   * @param stage - 所属的 Stage 实例，用于访问场景图和 HitCanvas
   */
  constructor(stage: Stage) {
    this._stage = stage;
  }

  // ---------------------------------------------------------------------------
  // HitCanvas 颜色检测
  // ---------------------------------------------------------------------------

  /**
   * 通过 HitCanvas 颜色编码查找指定位置的 Shape。
   * 像素级精确，O(1) 查询。
   *
   * @param worldX - 世界坐标 X
   * @param worldY - 世界坐标 Y
   * @returns 命中的 Shape，未命中返回 null
   */
  hitTestByColor(worldX: number, worldY: number): Shape | null {
    const colorId = this._stage.getIntersectionId(worldX, worldY);
    if (colorId === 0) return null;

    let found: Shape | null = null;
    this._stage.walk(node => {
      if (found) return;
      if ('colorKeyNumber' in node && (node as Shape).colorKeyNumber === colorId) {
        if (!node.visible() || !node.listening()) return;
        found = node as Shape;
      }
    });
    return found;
  }

  // ---------------------------------------------------------------------------
  // 框选
  // ---------------------------------------------------------------------------

  /**
   * 框选：获取与指定世界坐标矩形相交的所有 Shape。
   * 检查 Shape 自身及其祖先链的 visible/listening 状态。
   *
   * @param worldRect - 世界坐标系下的选择矩形
   * @returns 与矩形相交的所有 Shape 数组
   */
  boxSelect(worldRect: IRect): Shape[] {
    const shapes = this._collectShapes();
    const result: Shape[] = [];
    for (const shape of shapes) {
      // 隐藏的点不中，只读的（locked）也不该被框进选中集
      if (!shape.visible() || !shape.isInteractive()) continue;
      const clientRect = shape.getClientRect();
      if (this._rectsIntersect(worldRect, clientRect)) {
        result.push(shape);
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // 内部工具
  // ---------------------------------------------------------------------------

  /** 收集场景图中所有 Shape */
  private _collectShapes(): Shape[] {
    const shapes: Shape[] = [];
    this._stage.walk(node => {
      if ('colorKeyNumber' in node) {
        shapes.push(node as Shape);
      }
    });
    return shapes;
  }

  private _rectsIntersect(a: IRect, b: IRect): boolean {
    return !(
      a.x + a.width < b.x ||
      b.x + b.width < a.x ||
      a.y + a.height < b.y ||
      b.y + b.height < a.y
    );
  }
}
