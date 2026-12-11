/**
 * 魔法棒：点一下要哪块，模型给出这块的轮廓，人看过再落标注。
 *
 * 工具只管提示、预览与手势。落标注、撤销栈、标签都在应用层，
 * 这里不碰 store，因此整个模块不依赖 Vue。
 */
import type { IInteractionTool, ToolContext } from '@viz-annotate/canvas-engine';

/** 一个提示点。`positive` 为假是「不要这块」的负点 */
export interface WandPoint {
  x: number;
  y: number;
  positive: boolean;
}

/** 一个候选掩码。多边形已过轮廓追踪与简化，坐标是图像素 */
export interface WandHit {
  score: number;
  polygon: [number, number][];
  bbox: [number, number, number, number];
}

export interface WandState {
  busy: boolean;
  points: WandPoint[];
  preview: WandHit | null;
}

export interface WandHooks {
  /** 跑一次分割。失败由调用方自己报错，返回空数组即可 */
  segment(points: WandPoint[]): Promise<WandHit[]>;
  /** 落一条标注 */
  commit(hit: WandHit): void;
  /** 状态变了，外面的提示条要跟着重画 */
  onStateChange(state: WandState): void;
}

export class WandTool implements IInteractionTool {
  readonly name = 'wand';
  readonly keyBindings = {
    enter: () => {
      this.commit();
      return true;
    },
  };

  /** 预览轮廓颜色 */
  previewColor = '#f38ba8';
  /** 提示点半径（世界坐标） */
  markerRadius = 4;

  private points: WandPoint[] = [];
  private preview: WandHit | null = null;
  private busy = false;
  /** 每次请求自增，晚到的结果直接作废 */
  private seq = 0;
  /** 预览是异步回来的，回来时那一帧已经画过了，得自己再要一帧 */
  private requestRender: (() => void) | null = null;

  constructor(private hooks: WandHooks) {}

  onMouseDown(ctx: ToolContext): void {
    if (this.busy) return;
    const evt = ctx.event.evt as MouseEvent;
    const { x, y } = ctx.event.worldPos;
    this.requestRender = () => ctx.requestRender();
    this.points.push({ x, y, positive: !evt.shiftKey });
    void this.run();
  }

  onMouseMove(): void {}
  onMouseUp(): void {}

  /** Esc：清掉这一轮提示。再按一次 Esc 才轮到切换工具 */
  cancel(): void {
    if (this.points.length === 0 && !this.preview) return;
    this.reset();
  }

  onDeactivate(): void {
    this.reset();
  }

  isActive(): boolean {
    return this.busy || this.points.length > 0;
  }

  /** Enter 或提示条上的按钮：把当前预览落成标注 */
  commit(): void {
    if (!this.preview || this.busy) return;
    const hit = this.preview;
    this.reset();
    this.hooks.commit(hit);
  }

  /** 换图、退出工具时调用 */
  reset(): void {
    this.seq++;
    this.points = [];
    this.preview = null;
    this.busy = false;
    this.emit();
  }

  private async run() {
    this.busy = true;
    this.preview = null;
    this.emit();
    const seq = ++this.seq;
    let hits: WandHit[] = [];
    try {
      hits = await this.hooks.segment([...this.points]);
    } catch {
      hits = [];
    }
    // 中途又点了一下：这一轮的结果已经过期
    if (seq !== this.seq) return;
    this.preview = hits[0] ?? null;
    this.busy = false;
    this.emit();
  }

  private emit() {
    this.requestRender?.();
    this.hooks.onStateChange({
      busy: this.busy,
      points: [...this.points],
      preview: this.preview,
    });
  }

  drawPreview(ctx: CanvasRenderingContext2D): void {
    const hit = this.preview;
    if (hit && hit.polygon.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(hit.polygon[0]![0], hit.polygon[0]![1]);
      for (let i = 1; i < hit.polygon.length; i++) {
        ctx.lineTo(hit.polygon[i]![0], hit.polygon[i]![1]);
      }
      ctx.closePath();
      ctx.fillStyle = this.previewColor + '2e';
      ctx.fill();
      ctx.strokeStyle = this.previewColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const p of this.points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, this.markerRadius, 0, Math.PI * 2);
      ctx.fillStyle = p.positive ? '#22c55e' : '#ef4444';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
