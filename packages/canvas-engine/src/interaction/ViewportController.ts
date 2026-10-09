import { Vector2 } from '../math/Vector2';
import type { IRect } from '../types';

/**
 * ViewportController — 视口控制
 *
 * 管理画布的平移（pan）和缩放（zoom）状态。
 * 提供屏幕坐标 ↔ 世界坐标 的转换。
 *
 * 视口变换含义：
 * - scale: 缩放因子（1.0 = 原始大小，2.0 = 放大两倍）
 * - offsetX/offsetY: 世界坐标原点在屏幕上的偏移（像素）
 *
 * 变换公式：
 *   screenX = worldX * scale + offsetX
 *   screenY = worldY * scale + offsetY
 *   worldX = (screenX - offsetX) / scale
 *   worldY = (screenY - offsetY) / scale
 */
export class ViewportController {
  private _scale: number = 1;
  private _offsetX: number = 0;
  private _offsetY: number = 0;

  /** 最小缩放 */
  private _minScale: number = 0.05;
  /** 最大缩放 */
  private _maxScale: number = 50;

  /**
   * 视口变化回调。pan/zoom/fitToRect/resetToCenter 每次修改后自动调用。
   * 用于通知外部（如 Vue 响应式系统）视口状态已变化。
   */
  onChange: (() => void) | null = null;

  private _notify(): void {
    this.onChange?.();
  }

  // ---------------------------------------------------------------------------
  // 状态
  // ---------------------------------------------------------------------------

  /** 当前缩放比 */
  get scale(): number {
    return this._scale;
  }
  /** 水平偏移量（屏幕像素） */
  get offsetX(): number {
    return this._offsetX;
  }
  /** 垂直偏移量（屏幕像素） */
  get offsetY(): number {
    return this._offsetY;
  }

  /**
   * 获取当前视口状态快照
   * @returns 包含 scale、offsetX、offsetY 的不可变对象
   */
  getState(): { scale: number; offsetX: number; offsetY: number } {
    return { scale: this._scale, offsetX: this._offsetX, offsetY: this._offsetY };
  }

  /**
   * 设置缩放范围限制
   * @param min 最小缩放比（默认 0.05）
   * @param max 最大缩放比（默认 50）
   */
  setScaleLimits(min: number, max: number): void {
    this._minScale = min;
    this._maxScale = max;
  }

  // ---------------------------------------------------------------------------
  // 变换操作
  // ---------------------------------------------------------------------------

  /**
   * 平移视口（屏幕像素单位）
   * @param dx 水平偏移量（正值向右）
   * @param dy 垂直偏移量（正值向下）
   */
  pan(dx: number, dy: number): void {
    this._offsetX += dx;
    this._offsetY += dy;
    this._notify();
  }

  /**
   * 以指定屏幕点为中心缩放。
   * 缩放后，worldPoint 在屏幕上的位置保持不变。
   *
   * @param screenPoint 缩放中心（屏幕坐标）
   * @param factor 缩放因子（>1 放大，<1 缩小）
   */
  zoomAt(screenPoint: Vector2, factor: number): void {
    const newScale = Math.max(this._minScale, Math.min(this._maxScale, this._scale * factor));
    if (newScale === this._scale) return;

    // 缩放前后 screenPoint 对应的世界坐标应保持不变
    // worldBefore = (screenPoint - offset) / scale
    // worldAfter  = (screenPoint - newOffset) / newScale
    // worldBefore = worldAfter → newOffset = screenPoint - (screenPoint - offset) * newScale / scale
    const ratio = newScale / this._scale;
    this._offsetX = screenPoint.x - (screenPoint.x - this._offsetX) * ratio;
    this._offsetY = screenPoint.y - (screenPoint.y - this._offsetY) * ratio;
    this._scale = newScale;
    this._notify();
  }

  /**
   * 以画布中心为锚点缩放
   * @param factor 缩放因子（>1 放大，<1 缩小）
   * @param canvasWidth 画布逻辑宽度
   * @param canvasHeight 画布逻辑高度
   */
  zoom(factor: number, canvasWidth: number, canvasHeight: number): void {
    this.zoomAt(new Vector2(canvasWidth / 2, canvasHeight / 2), factor);
  }

  /**
   * 适应画布：将指定的世界坐标区域完整显示在画布中。
   * 用于图片初始加载或"缩放到适合"功能。
   *
   * @param worldRect 世界坐标区域（如图片的 {0, 0, imgW, imgH}）
   * @param canvasWidth 画布逻辑宽度
   * @param canvasHeight 画布逻辑高度
   * @param margin 边距比例（默认 0.05 = 5%）
   */
  fitToRect(
    worldRect: IRect,
    canvasWidth: number,
    canvasHeight: number,
    margin: number = 0.05,
  ): void {
    const availableW = canvasWidth * (1 - margin * 2);
    const availableH = canvasHeight * (1 - margin * 2);

    if (worldRect.width === 0 || worldRect.height === 0) {
      this._scale = 1;
      this._offsetX = canvasWidth / 2;
      this._offsetY = canvasHeight / 2;
      this._notify();
      return;
    }

    const scaleX = availableW / worldRect.width;
    const scaleY = availableH / worldRect.height;
    this._scale = Math.max(this._minScale, Math.min(this._maxScale, Math.min(scaleX, scaleY)));

    // 居中
    const scaledW = worldRect.width * this._scale;
    const scaledH = worldRect.height * this._scale;
    this._offsetX = (canvasWidth - scaledW) / 2 - worldRect.x * this._scale;
    this._offsetY = (canvasHeight - scaledH) / 2 - worldRect.y * this._scale;
    this._notify();
  }

  /**
   * 居中并设为 1:1 比例。
   * @param worldCenter 世界坐标中的中心点
   */
  resetToCenter(worldCenter: Vector2, canvasWidth: number, canvasHeight: number): void {
    this._scale = 1;
    this._offsetX = canvasWidth / 2 - worldCenter.x;
    this._offsetY = canvasHeight / 2 - worldCenter.y;
    this._notify();
  }

  // ---------------------------------------------------------------------------
  // 坐标转换
  // ---------------------------------------------------------------------------

  /**
   * 屏幕坐标 → 世界坐标
   * @param screenX 屏幕 X 坐标（像素）
   * @param screenY 屏幕 Y 坐标（像素）
   * @returns 世界坐标
   */
  screenToWorld(screenX: number, screenY: number): Vector2 {
    return new Vector2(
      (screenX - this._offsetX) / this._scale,
      (screenY - this._offsetY) / this._scale,
    );
  }

  /**
   * 世界坐标 → 屏幕坐标
   * @param worldX 世界 X 坐标
   * @param worldY 世界 Y 坐标
   * @returns 屏幕坐标（像素）
   */
  worldToScreen(worldX: number, worldY: number): Vector2 {
    return new Vector2(worldX * this._scale + this._offsetX, worldY * this._scale + this._offsetY);
  }

  // ---------------------------------------------------------------------------
  // 应用到 Canvas
  // ---------------------------------------------------------------------------

  /**
   * 将视口变换应用到 canvas context（通过 ctx.translate + ctx.scale 叠加）。
   *
   * 调用前应已设置 pixelRatio 缩放。此方法保留供外部直接操作 ctx 时使用。
   */
  applyToContext(ctx: CanvasRenderingContext2D): void {
    ctx.translate(this._offsetX, this._offsetY);
    ctx.scale(this._scale, this._scale);
  }

  /**
   * 将视口变换 + pixelRatio 合并后通过 setTransform 一次性设置（覆盖而非叠加）。
   *
   * 自包含方法，无需预先设置 pixelRatio。
   * @param pixelRatio 设备像素比
   */
  setTransform(ctx: CanvasRenderingContext2D, pixelRatio: number): void {
    const s = this._scale * pixelRatio;
    ctx.setTransform(s, 0, 0, s, this._offsetX * pixelRatio, this._offsetY * pixelRatio);
  }
}
