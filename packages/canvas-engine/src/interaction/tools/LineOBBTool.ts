import { OBB } from '../../shapes/OBB';
import { Vector2 } from '../../math/Vector2';
import type { PolygonConfig } from '../../types';
import type { IInteractionTool, ToolConfig, ToolContext, ToolOptions } from '../types';

/** 主轴位置 */
export type AxisPosition = 'start' | 'center' | 'end';

/**
 * LineOBBTool — 主轴线定义旋转矩形。
 * 拖拽两点确定方向线，同时实时预览旋转矩形。
 */
export class LineOBBTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'line_obb';

  /** 旋转矩形宽度（世界坐标） */
  rectWidth = 100;
  /** 旋转矩形高度（世界坐标） */
  rectHeight = 50;
  /** 主轴位置：start（起点对齐）、center（居中）、end（终点对齐） */
  axisPosition: AxisPosition = 'center';

  private _isDrawing = false;
  private _startX = 0;
  private _startY = 0;
  private _currentX = 0;
  private _currentY = 0;

  /** 预览矩形颜色 */
  previewColor = '#a6e3a1';
  /** 预览主轴线颜色 */
  axisColor = '#f38ba8';

  private _shapeLayer?: ToolOptions<PolygonConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<PolygonConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete:
    | ((points: Array<{ x: number; y: number }>, cx: number, cy: number, angle: number) => void)
    | null = null;

  constructor(opts?: ToolOptions<PolygonConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /**
   * 动态配置工具参数。
   * 支持的配置项：width（矩形宽度）、height（矩形高度）、axisPosition（主轴位置）
   */
  setConfig(config: ToolConfig): void {
    if (config.width != null) this.rectWidth = config.width as number;
    if (config.height != null) this.rectHeight = config.height as number;
    if (config.axisPosition != null) this.axisPosition = config.axisPosition as AxisPosition;
  }

  /** 鼠标按下事件，仅响应左键，记录主轴起点 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._startX = ctx.event.worldPos.x;
    this._startY = ctx.event.worldPos.y;
    this._currentX = this._startX;
    this._currentY = this._startY;
    ctx.requestRender();
  }

  /** 鼠标移动事件，更新主轴终点并请求重绘 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._currentX = ctx.event.worldPos.x;
    this._currentY = ctx.event.worldPos.y;
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成旋转矩形绘制，主轴长度大于阈值时创建 OBB 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const start = new Vector2(this._startX, this._startY);
    const current = new Vector2(this._currentX, this._currentY);
    const dist = current.distanceTo(start);
    if (dist > 3) {
      const corners = this._calcCorners();
      const cx = (corners[0]!.x + corners[2]!.x) / 2;
      const cy = (corners[0]!.y + corners[2]!.y) / 2;
      const angle = start.angleTo(current);
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new OBB({ points: corners.map(c => ({ x: c.x, y: c.y })), ...extra }));
      }
      this.onComplete?.(
        corners.map(c => ({ x: c.x, y: c.y })),
        cx,
        cy,
        angle,
      );
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，重置状态 */
  cancel(): void {
    this._isDrawing = false;
  }

  /** 绘制预览（主轴虚线 + 端点标记 + 实时旋转矩形轮廓） */
  drawPreview(ctx: CanvasRenderingContext2D): void {
    if (!this._isDrawing) return;
    ctx.strokeStyle = this.axisColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 4]);
    ctx.beginPath();
    ctx.moveTo(this._startX, this._startY);
    ctx.lineTo(this._currentX, this._currentY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = this.axisColor;
    ctx.beginPath();
    ctx.arc(this._startX, this._startY, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(this._currentX, this._currentY, 4, 0, Math.PI * 2);
    ctx.fill();

    const corners = this._calcCorners();
    ctx.fillStyle = 'rgba(166, 227, 161, 0.15)';
    ctx.strokeStyle = this.previewColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(corners[0]!.x, corners[0]!.y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private _calcCorners() {
    const start = new Vector2(this._startX, this._startY);
    const current = new Vector2(this._currentX, this._currentY);
    const angle = start.angleTo(current);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const d = current.distanceTo(start);
    const hw = d / 2;
    const hh = this.rectHeight / 2;
    let axisOffset = 0;
    if (this.axisPosition === 'start') axisOffset = d / 2 - hw;
    else if (this.axisPosition === 'end') axisOffset = hw - d / 2;
    const local = [
      { x: -hw - axisOffset, y: -hh },
      { x: hw - axisOffset, y: -hh },
      { x: hw - axisOffset, y: hh },
      { x: -hw - axisOffset, y: hh },
    ];
    const mx = (this._startX + this._currentX) / 2;
    const my = (this._startY + this._currentY) / 2;
    return local.map(c => ({
      x: mx + c.x * cos - c.y * sin,
      y: my + c.x * sin + c.y * cos,
    }));
  }
}
