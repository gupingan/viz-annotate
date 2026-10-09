/**
 * Canvas 元素封装器。
 *
 * 管理 <canvas> 的尺寸、像素比和 2D 上下文。
 * 不包含渲染逻辑——渲染由 Layer/Shape 负责。
 */
export class CanvasManager {
  readonly element: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  private _pixelRatio: number;
  private _width: number = 0;
  private _height: number = 0;

  /**
   * 创建 CanvasManager 实例。
   *
   * @param offscreen - 是否为离屏画布（true 时不挂载到 DOM，用于命中检测）
   * @param pixelRatio - 设备像素比（默认使用 window.devicePixelRatio）
   * @param willReadFrequently - 是否频繁读取像素（true 时优化 getImageData 性能，HitCanvas 需要）
   */
  constructor(
    /** 是否为离屏画布（不挂载 DOM） */
    offscreen: boolean = false,
    pixelRatio: number = window.devicePixelRatio,
    /** 是否频繁读取像素（HitCanvas 需要，优化 getImageData 性能） */
    willReadFrequently: boolean = false,
  ) {
    this._pixelRatio = pixelRatio;

    if (offscreen) {
      this.element = new OffscreenCanvas(0, 0) as unknown as HTMLCanvasElement;
    } else {
      this.element = document.createElement('canvas');
    }

    const ctx = this.element.getContext('2d', { willReadFrequently });
    if (!ctx) throw new Error('CanvasManager: failed to get 2d context');
    this.ctx = ctx as unknown as CanvasRenderingContext2D;
  }

  // ---------------------------------------------------------------------------
  // 尺寸
  // ---------------------------------------------------------------------------

  /** 逻辑宽度（CSS 像素） */
  get width(): number {
    return this._width;
  }

  /** 逻辑高度（CSS 像素） */
  get height(): number {
    return this._height;
  }

  /** 像素比 */
  get pixelRatio(): number {
    return this._pixelRatio;
  }
  set pixelRatio(value: number) {
    if (value === this._pixelRatio) return;
    this._pixelRatio = value;
    this.setSize(this._width, this._height);
  }

  /**
   * 设置画布逻辑尺寸（自动乘以 pixelRatio 设置物理像素）。
   * 同时设置 CSS style.width/height 以保持显示尺寸正确。
   */
  setSize(width: number, height: number): void {
    this._width = width;
    this._height = height;

    const pr = this._pixelRatio;
    const canvas = this.element;
    canvas.width = width * pr;
    canvas.height = height * pr;

    // 仅对非离屏画布设置 CSS 尺寸
    if (!('convertToBlob' in canvas)) {
      (canvas as HTMLCanvasElement).style.width = `${width}px`;
      (canvas as HTMLCanvasElement).style.height = `${height}px`;
    }

    // 设置尺寸后需要重新应用像素比缩放
    this.ctx.setTransform(pr, 0, 0, pr, 0, 0);
  }

  // ---------------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------------

  /**
   * 清空画布所有内容。
   */
  clear(): void {
    this.ctx.clearRect(0, 0, this._width, this._height);
  }

  /**
   * 将画布内容导出为 data URL（Base64 编码）。
   *
   * @param type - MIME 类型（默认 "image/png"）
   * @param quality - 图片质量（仅对 image/jpeg 等有损格式有效，范围 0-1）
   * @returns data URL 字符串
   */
  toDataURL(type?: string, quality?: number): string {
    return (this.element as HTMLCanvasElement).toDataURL(type, quality);
  }
}
