/**
 * 魔法棒：点一下要哪块，模型给出这块的轮廓，人看过再落标注。
 *
 * 工具只管提示、预览与手势。落标注、撤销栈、标签都在应用层，
 * 这里不碰 store，因此整个模块不依赖 Vue。
 */
import type { IInteractionTool, ToolContext } from '@viz-annotate/canvas-engine';
import { minAreaRect } from '@viz-annotate/canvas-engine';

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

/** 落标注时的形状，跟项目任务走 */
export type WandShape = 'rectangle' | 'polygon' | 'obb' | 'pose';

/**
 * 一个候选折成标注用的点。
 *
 * rectangle 与 pose 取外接框的两个对角，obb 取最小外接旋转矩形的四个角，
 * polygon 取轮廓顶点。预览画的也是这一份，画的和落的不会对不上。
 */
export function hitPoints(hit: WandHit, shape: WandShape): { x: number; y: number }[] {
  if (shape === 'rectangle' || shape === 'pose') {
    const [x0, y0, x1, y1] = hit.bbox;
    return [
      { x: x0, y: y0 },
      { x: x1, y: y1 },
    ];
  }
  if (shape === 'obb') {
    return minAreaRect(hit.polygon.map(([x, y]) => ({ x, y })));
  }
  return hit.polygon.map(([x, y]) => ({ x, y }));
}

export interface WandState {
  busy: boolean;
  points: WandPoint[];
  preview: WandHit | null;
  /** 一轮提示给出的全部候选 */
  hits: WandHit[];
  /** 预览的是第几个候选，从 0 数 */
  selected: number;
}

export interface WandHooks {
  /** 跑一次分割。失败由调用方自己报错，返回空数组即可 */
  segment(points: WandPoint[]): Promise<WandHit[]>;
  /** 落一条标注 */
  commit(hit: WandHit): void;
  /** 状态变了，外面的提示条要跟着重画 */
  onStateChange(state: WandState): void;
  /** 落标注时的形状，预览照着画 */
  commitShape(): WandShape;
}

/** 一轮提示里分数最高的那个候选 */
function bestIndex(hits: WandHit[]): number {
  let best = 0;
  for (let i = 1; i < hits.length; i++) {
    if (hits[i]!.score > hits[best]!.score) best = i;
  }
  return best;
}

export class WandTool implements IInteractionTool {
  readonly name = 'wand';
  /**
   * 这几个键写死，不进快捷键面板：候选切换跟工具绑在一起，提示条上的说法也照着它们写，
   * 用户改了键就对不上了。
   */
  readonly keyBindings = {
    enter: () => {
      this.commit();
      return true;
    },
    tab: () => {
      this.cycle(1);
      return true;
    },
    'shift+tab': () => {
      this.cycle(-1);
      return true;
    },
    arrowleft: () => {
      this.cycle(-1);
      return true;
    },
    arrowright: () => {
      this.cycle(1);
      return true;
    },
  };

  /** 预览轮廓颜色 */
  previewColor = '#f38ba8';
  /** 提示点半径（世界坐标） */
  markerRadius = 4;

  private points: WandPoint[] = [];
  private hits: WandHit[] = [];
  private selected = 0;
  private busy = false;
  /** 每次请求自增，晚到的结果直接作废 */
  private seq = 0;
  /** 预览是异步回来的，回来时那一帧已经画过了，得自己再要一帧 */
  private requestRender: (() => void) | null = null;

  constructor(private hooks: WandHooks) {}

  /** 正在预览的那个候选 */
  private get preview(): WandHit | null {
    return this.hits[this.selected] ?? null;
  }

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

  /** 换一个候选。只有一个候选时不动 */
  cycle(delta: number): void {
    if (this.hits.length < 2) return;
    this.selected = (this.selected + delta + this.hits.length) % this.hits.length;
    this.emit();
  }

  /** Esc：清掉这一轮提示。再按一次 Esc 才轮到切换工具 */
  cancel(): void {
    if (this.points.length === 0 && this.hits.length === 0) return;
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
    const hit = this.preview;
    if (!hit || this.busy) return;
    this.reset();
    this.hooks.commit(hit);
  }

  /** 换图、退出工具时调用 */
  reset(): void {
    this.seq++;
    this.points = [];
    this.hits = [];
    this.selected = 0;
    this.busy = false;
    this.emit();
  }

  private async run() {
    this.busy = true;
    this.hits = [];
    this.selected = 0;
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
    this.hits = hits;
    this.selected = bestIndex(hits);
    this.busy = false;
    this.emit();
  }

  private emit() {
    this.requestRender?.();
    this.hooks.onStateChange({
      busy: this.busy,
      points: [...this.points],
      preview: this.preview,
      hits: [...this.hits],
      selected: this.selected,
    });
  }

  /** 预览的轮廓。落什么形状就画什么形状 */
  private outline(hit: WandHit): [number, number][] {
    const shape = this.hooks.commitShape();
    const pts = hitPoints(hit, shape);
    const a = pts[0];
    const b = pts[1];
    // 对角两点要补成框，其余的点列本身就是闭合轮廓
    if ((shape === 'rectangle' || shape === 'pose') && a && b) {
      return [
        [a.x, a.y],
        [b.x, a.y],
        [b.x, b.y],
        [a.x, b.y],
      ];
    }
    return pts.map(p => [p.x, p.y]);
  }

  drawPreview(ctx: CanvasRenderingContext2D): void {
    const hit = this.preview;
    if (hit) {
      const outline = this.outline(hit);
      if (outline.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(outline[0]![0], outline[0]![1]);
        for (let i = 1; i < outline.length; i++) {
          ctx.lineTo(outline[i]![0], outline[i]![1]);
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
