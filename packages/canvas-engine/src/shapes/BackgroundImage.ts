import { Shape } from './Shape';
import type { IRect } from '../types';

/**
 * BackgroundImage — 背景图片形状
 *
 * 放入 Layer 底层，走引擎标准渲染管线（viewport 变换自动应用）。
 * listening=false 不参与命中测试，不可选中不可交互。
 * 图片以原始尺寸绘制，不拉伸。
 */
export class BackgroundImage extends Shape {
  private _img: HTMLImageElement | null = null;
  private _natW = 0;
  private _natH = 0;

  constructor(img?: HTMLImageElement) {
    super({ listening: false, name: '__background__' });
    if (img) this.setImage(img);
  }

  /** 设置要显示的图片 */
  setImage(img: HTMLImageElement): void {
    this._img = img;
    this._natW = img.naturalWidth;
    this._natH = img.naturalHeight;
  }

  /** 获取当前图片 */
  getImage(): HTMLImageElement | null {
    return this._img;
  }

  /** 图片原始宽度 */
  get naturalWidth(): number {
    return this._natW;
  }
  /** 图片原始高度 */
  get naturalHeight(): number {
    return this._natH;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    if (this._img) {
      ctx.drawImage(this._img, 0, 0);
    }
  }

  protected _hitFunc(_ctx: CanvasRenderingContext2D): void {
    // 不参与命中测试
  }

  getClientRect(): IRect {
    return { x: 0, y: 0, width: this._natW, height: this._natH };
  }
}
