import type { Shape } from '../shapes/Shape';

/**
 * 吸附配置
 *
 * @example
 * ```ts
 * const snap = new SnapManager({ gridSize: 20, enabled: true });
 * const snapped = snap.snapPosition(x, y, shapes);
 * ```
 */
export interface SnapConfig {
  /** 是否启用吸附（默认 false） */
  enabled?: boolean;
  /** 网格大小（像素，世界坐标，默认 20） */
  gridSize?: number;
  /** 吸附距离（屏幕像素，缩放无关，默认 8） */
  threshold?: number;
  /** 启用网格吸附 */
  gridSnap?: boolean;
  /** 启用形状边缘吸附 */
  edgeSnap?: boolean;
}

/** 吸附结果 */
export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

/** 参考线（UI 绘制用） */
export interface SnapGuide {
  /** 'h' 水平线 / 'v' 垂直线 */
  axis: 'h' | 'v';
  /** 参考线位置（世界坐标） */
  position: number;
}

/**
 * SnapManager — 吸附管理器
 *
 * 提供网格吸附和形状边缘吸附，在移动/缩放时调用。
 * 吸附距离基于屏幕像素，自动除以 viewport scale 保持一致。
 */
export class SnapManager {
  private _enabled: boolean;
  private _gridSize: number;
  private _threshold: number;
  private _gridSnap: boolean;
  private _edgeSnap: boolean;

  constructor(config?: SnapConfig) {
    this._enabled = config?.enabled ?? false;
    this._gridSize = config?.gridSize ?? 20;
    this._threshold = config?.threshold ?? 8;
    this._gridSnap = config?.gridSnap ?? true;
    this._edgeSnap = config?.edgeSnap ?? true;
  }

  // ── 配置 ──

  get enabled(): boolean {
    return this._enabled;
  }
  set enabled(v: boolean) {
    this._enabled = v;
  }

  get gridSize(): number {
    return this._gridSize;
  }
  set gridSize(v: number) {
    this._gridSize = v;
  }

  /** 更新配置 */
  setConfig(config: Partial<SnapConfig>): void {
    if (config.enabled !== undefined) this._enabled = config.enabled;
    if (config.gridSize !== undefined) this._gridSize = config.gridSize;
    if (config.threshold !== undefined) this._threshold = config.threshold;
    if (config.gridSnap !== undefined) this._gridSnap = config.gridSnap;
    if (config.edgeSnap !== undefined) this._edgeSnap = config.edgeSnap;
  }

  // ── 吸附计算 ──

  /**
   * 将位置吸附到最近的网格点或形状边缘。
   *
   * @param x - 当前 x 坐标
   * @param y - 当前 y 坐标
   * @param shapes - 场景中的形状（用于边缘吸附，排除自身）
   * @param viewportScale - 视口缩放（用于将屏幕像素阈值转为世界坐标）
   * @param excludeIds - 排除的形状 ID（通常是正在移动的形状）
   * @returns 吸附后的位置 + 参考线
   */
  snapPosition(
    x: number,
    y: number,
    shapes: Shape[],
    viewportScale: number = 1,
    excludeIds?: Set<string>,
  ): SnapResult {
    if (!this._enabled) return { x, y, guides: [] };

    const worldThreshold = this._threshold / viewportScale;
    const guides: SnapGuide[] = [];
    let snappedX = x;
    let snappedY = y;
    let bestDx = Infinity;
    let bestDy = Infinity;

    // 网格吸附
    if (this._gridSnap) {
      const gx = Math.round(x / this._gridSize) * this._gridSize;
      const gy = Math.round(y / this._gridSize) * this._gridSize;
      if (Math.abs(gx - x) < worldThreshold && Math.abs(gx - x) < Math.abs(bestDx)) {
        bestDx = gx - x;
        snappedX = gx;
      }
      if (Math.abs(gy - y) < worldThreshold && Math.abs(gy - y) < Math.abs(bestDy)) {
        bestDy = gy - y;
        snappedY = gy;
      }
    }

    // 形状边缘吸附
    if (this._edgeSnap) {
      for (const shape of shapes) {
        if (excludeIds?.has(String((shape as any)._id))) continue;
        const box = shape.getClientRect();
        if (box.width === 0 && box.height === 0) continue;

        // x 方向：左、中、右
        const xEdges = [box.x, box.x + box.width / 2, box.x + box.width];
        for (const ex of xEdges) {
          const d = Math.abs(ex - x);
          if (d < worldThreshold && d < Math.abs(bestDx)) {
            bestDx = ex - x;
            snappedX = ex;
          }
        }

        // y 方向：上、中、下
        const yEdges = [box.y, box.y + box.height / 2, box.y + box.height];
        for (const ey of yEdges) {
          const d = Math.abs(ey - y);
          if (d < worldThreshold && d < Math.abs(bestDy)) {
            bestDy = ey - y;
            snappedY = ey;
          }
        }
      }
    }

    // 生成参考线（仅在实际吸附时）
    if (Math.abs(bestDx) < worldThreshold && snappedX !== x) {
      guides.push({ axis: 'v', position: snappedX });
    }
    if (Math.abs(bestDy) < worldThreshold && snappedY !== y) {
      guides.push({ axis: 'h', position: snappedY });
    }

    return { x: snappedX, y: snappedY, guides };
  }

  /**
   * 将尺寸吸附到网格（缩放时用）。
   *
   * @param value - 当前尺寸
   * @param viewportScale - 视口缩放
   * @returns 吸附后的尺寸
   */
  snapSize(value: number, viewportScale: number = 1): number {
    if (!this._enabled || !this._gridSnap) return value;
    const worldThreshold = this._threshold / viewportScale;
    const snapped = Math.round(value / this._gridSize) * this._gridSize;
    return Math.abs(snapped - value) < worldThreshold ? snapped : value;
  }
}
