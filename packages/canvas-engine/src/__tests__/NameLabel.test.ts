import { describe, it, expect } from 'vitest';
import { Rect } from '../shapes/Rect';
import { Polygon } from '../shapes/Polygon';
import { Line } from '../shapes/Line';
import { Point } from '../shapes/Point';
import { Group } from '../core/Group';
import { Layer } from '../core/Layer';
import { Matrix3 } from '../math/Matrix3';
import type { Node } from '../core/Node';

// ---------------------------------------------------------------------------
// 最小可用的 CanvasRenderingContext2D：只记录填充、文字和字号，不真的画
// ---------------------------------------------------------------------------

type Bounds = { x: number; y: number; w: number; h: number };
type Fill = { fillStyle: string; bounds: Bounds };

function createCtx(charWidth = 8) {
  const fills: Fill[] = [];
  const texts: Array<{ text: string; x: number; y: number }> = [];
  const fonts: string[] = [];
  let path: Array<{ x: number; y: number }> = [];
  let font = '';

  const bounds = (): Bounds => {
    const xs = path.map(p => p.x);
    const ys = path.map(p => p.y);
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  };

  const ctx: any = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    textBaseline: '',
    textAlign: '',
    save() {},
    restore() {},
    setTransform() {},
    beginPath() {
      path = [];
    },
    moveTo(x: number, y: number) {
      path.push({ x, y });
    },
    lineTo(x: number, y: number) {
      path.push({ x, y });
    },
    quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
      path.push({ x, y });
    },
    arcTo(x1: number, y1: number, x2: number, y2: number) {
      path.push({ x: x1, y: y1 }, { x: x2, y: y2 });
    },
    closePath() {},
    rect(x: number, y: number, w: number, h: number) {
      path.push({ x, y }, { x: x + w, y: y + h });
    },
    arc(x: number, y: number, r: number) {
      path.push({ x: x - r, y: y - r }, { x: x + r, y: y + r });
    },
    fill() {
      fills.push({ fillStyle: String(ctx.fillStyle), bounds: bounds() });
    },
    stroke() {},
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y });
    },
    strokeText() {},
    // 字宽按字符数线性建模：截断比例可预测，不用真字体
    measureText(text: string) {
      return { width: text.length * charWidth };
    },
  };
  Object.defineProperty(ctx, 'font', {
    get: () => font,
    set: (v: string) => {
      font = v;
      fonts.push(v);
    },
  });

  return {
    ctx,
    fills,
    texts,
    fonts,
    /** 最后一次设置的字号（px） */
    fontSize: () => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? NaN),
  };
}

const VP = { scale: 1, offsetX: 0, offsetY: 0 };

/** 角标命中框（最后一次 colorKey 填充） */
function labelBoxOf(fills: Fill[]): Bounds {
  return fills.at(-1)!.bounds;
}

/** 形状挂在伪造的 Stage 下，用来驱动选中提升与自定义字号 */
function hangOnFakeStage(shape: { parent: unknown }, selected: boolean, fontSize = 12): void {
  shape.parent = {
    parent: null,
    getSelectionManager: () => ({ has: () => selected }),
    labelFontSize: () => fontSize,
    getAbsoluteTransform: () => Matrix3.identity(),
  } as unknown as Node;
}

describe('名称角标：命中层', () => {
  it('角标区域用 colorKey 填充 —— 点标签就等于点形状本体', () => {
    const shape = new Rect({
      x: 100,
      y: 200,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const { ctx, fills } = createCtx();
    shape.renderHit(ctx, 1, VP);

    expect(fills.at(-1)!.fillStyle).toBe(shape.colorKey);
    // 猫字 3 字 × 8 + 左右内边距 4 = 32，高 = 12 + 2×4，贴在形状上沿上方 4
    expect(labelBoxOf(fills)).toEqual({ x: 100, y: 176, w: 32, h: 20 });
  });

  it('场景层与命中层的角标几何完全一致（画在哪就点得到哪）', () => {
    const shape = new Rect({
      x: 100,
      y: 200,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const scene = createCtx();
    const hit = createCtx();
    shape.renderScene(scene.ctx, 1, VP);
    shape.renderHit(hit.ctx, 1, VP);

    expect(labelBoxOf(scene.fills)).toEqual(labelBoxOf(hit.fills));
  });

  it('关闭 showLabel 或没有名字时两层都不画', () => {
    for (const cfg of [
      { showLabel: false, name: 'cat' },
      { showLabel: true, name: '' },
    ]) {
      const shape = new Rect({ x: 0, y: 0, width: 50, height: 40, stroke: '#e64553', ...cfg });
      const { ctx, fills } = createCtx();
      shape.renderHit(ctx, 1, VP);
      // 只剩形状本体那一次 colorKey 填充
      expect(fills).toHaveLength(1);
    }
  });
});

describe('名称角标：字号校准', () => {
  /** 500×400 的大形状：任何缩放比下都托得住基准字号 */
  function bigRect(): Rect {
    return new Rect({
      x: 0,
      y: 0,
      width: 500,
      height: 400,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
  }

  it('字号按屏幕像素恒定，不随视口缩放比漂移（小图大图默认视图观感一致）', () => {
    for (const scale of [0.25, 1, 3]) {
      const { ctx, fontSize } = createCtx();
      bigRect().renderHit(ctx, 1, { scale, offsetX: 0, offsetY: 0 });
      expect(fontSize()).toBe(12);
    }
  });

  it('形状小到托不住角标时，字号跟着形状缩', () => {
    const shape = new Rect({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const { ctx, fontSize, fills } = createCtx();
    shape.renderHit(ctx, 1, VP);

    // 典型边长 20 → 0.45×20 = 9 < 基准 12
    expect(fontSize()).toBe(9);
    expect(labelBoxOf(fills).h).toBe(9 + 2 * 3);
  });

  it('小到读不清就不画（两层都干净），悬浮时再用气泡兜底', () => {
    const shape = new Rect({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const scene = createCtx();
    const hit = createCtx();
    shape.renderScene(scene.ctx, 1, VP);
    shape.renderHit(hit.ctx, 1, VP);

    expect(scene.fills).toHaveLength(0);
    expect(hit.fills).toHaveLength(1);
    expect(shape.labelNeedsTooltip(hit.ctx, 1)).toBe(true);
  });

  it('选中的形状不受收缩和隐藏约束：缩得再小也认得出在改哪个', () => {
    const shape = new Rect({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    hangOnFakeStage(shape, true);

    const { ctx, fontSize, fills } = createCtx();
    shape.renderHit(ctx, 1, VP);

    expect(fontSize()).toBe(12);
    expect(fills).toHaveLength(2);
  });

  it('类名角标字号跟随 Stage.labelFontSize', () => {
    const shape = new Rect({
      x: 0,
      y: 0,
      width: 500,
      height: 400,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    hangOnFakeStage(shape, false, 16);

    const { ctx, fontSize } = createCtx();
    shape.renderHit(ctx, 1, VP);
    expect(fontSize()).toBe(16);
  });

  it('细长形状不被挤没角标：高度趋零时按长边兜底', () => {
    // 水平线的包围盒高度是 0，几何平均也是 0 —— 不兜底就没有角标了
    const line = new Line({
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
      ],
      stroke: '#e64553',
      name: 'edge',
      showLabel: true,
    });
    const { ctx, fontSize, fills } = createCtx();
    line.renderHit(ctx, 1, VP);

    expect(fontSize()).toBe(12);
    expect(labelBoxOf(fills)).toEqual({ x: 0, y: -24, w: 40, h: 20 });
  });
});

describe('名称角标：截断与悬浮全名', () => {
  function namedRect(name: string, size = 30): Rect {
    return new Rect({
      x: 0,
      y: 0,
      width: size,
      height: size,
      stroke: '#e64553',
      name,
      showLabel: true,
    });
  }

  it('角标宽度封在形状宽度的 1.2 倍，长类名截断成省略号', () => {
    const shape = namedRect('internationalization', 100);
    // 文字只画在场景层，命中层只铺色块
    const scene = createCtx();
    shape.renderScene(scene.ctx, 1, VP);
    const hit = createCtx();
    shape.renderHit(hit.ctx, 1, VP);

    const drawn = scene.texts.map(t => t.text).find(t => t.includes('…'));
    expect(drawn).toBe('international…');
    // 封顶 1.2×100 = 120；命中框与可见框同宽
    expect(labelBoxOf(hit.fills).w).toBe(120);
    expect(labelBoxOf(hit.fills).w).toBe(labelBoxOf(scene.fills).w);
  });

  it('窄形状走最小宽度兜底：不截成一个省略号，总还留得出几个字', () => {
    // 1.2×30 = 36 塞不下几个字，兜底给到 4 个字宽 56
    const { ctx, texts, fills } = createCtx();
    namedRect('international').renderScene(ctx, 1, VP);

    expect(texts.map(t => t.text).find(t => t.includes('…'))).toBe('inter…');
    expect(labelBoxOf(fills).w).toBe(56);
    expect(labelBoxOf(fills).w).toBeGreaterThan(1.2 * 30);
  });

  it('被截断的角标要能悬浮出全名，没截断就不用', () => {
    const truncated = namedRect('international');
    const plain = namedRect('cat');

    const a = createCtx();
    const b = createCtx();
    expect(truncated.labelNeedsTooltip(a.ctx, 1)).toBe(true);
    expect(plain.labelNeedsTooltip(b.ctx, 1)).toBe(false);
  });

  it('名字短就不截断，绘制的是原名', () => {
    const { ctx, texts } = createCtx();
    namedRect('cat').renderScene(ctx, 1, VP);
    expect(texts.map(t => t.text)).toContain('cat');
  });
});

describe('名称角标：位置', () => {
  it('贴在客户端矩形左上角上方，形状挪了跟着挪', () => {
    const shape = new Rect({
      x: 500,
      y: 600,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const { ctx, fills } = createCtx();
    shape.renderHit(ctx, 1, VP);

    expect(labelBoxOf(fills)).toEqual({ x: 500, y: 576, w: 32, h: 20 });
  });

  it('视口偏移参与屏幕坐标，角标跟着画布平移', () => {
    const shape = new Rect({
      x: 500,
      y: 600,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    const { ctx, fills } = createCtx();
    shape.renderHit(ctx, 1, { scale: 1, offsetX: 30, offsetY: -12 });

    expect(labelBoxOf(fills)).toEqual({ x: 530, y: 564, w: 32, h: 20 });
  });

  it('组被拖走后角标仍贴着形状（Rect 与多边形同一口径）', () => {
    const layer = new Layer();
    const group = new Group();
    layer.add(group);

    const rect = new Rect({
      x: 100,
      y: 200,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });
    // 顶点是组内局部坐标，世界位置 = 顶点 + 组平移
    const poly = new Polygon({
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 30 },
      ],
      name: 'poly',
      showLabel: true,
    });
    group.add(rect);
    group.add(poly);
    group.x(40);
    group.y(-10);

    const a = createCtx();
    rect.renderHit(a.ctx, 1, VP);
    expect(labelBoxOf(a.fills)).toEqual({ x: 140, y: 166, w: 32, h: 20 });

    const b = createCtx();
    poly.renderHit(b.ctx, 1, VP);
    // 多边形世界 AABB = (40,-10) 起 40×30 → 角标贴在它左上角上方
    expect(poly.getClientRect()).toEqual({ x: 40, y: -10, width: 40, height: 30 });
    expect(labelBoxOf(b.fills)).toEqual({ x: 40, y: -34, w: 40, h: 20 });
  });
});

describe('名称角标：标记与细长形状', () => {
  it('点的角标和轮廓形状一样大，不被 10px 的圆点卡住', () => {
    const dot = new Point({ x: 0, y: 0, radius: 5, fill: '#e64553', name: 'dot', showLabel: true });
    const rect = new Rect({
      x: 0,
      y: 0,
      width: 50,
      height: 40,
      stroke: '#e64553',
      name: 'cat',
      showLabel: true,
    });

    for (const scale of [0.7, 1, 2]) {
      const a = createCtx();
      dot.renderHit(a.ctx, 1, { scale, offsetX: 0, offsetY: 0 });
      const b = createCtx();
      rect.renderHit(b.ctx, 1, { scale, offsetX: 0, offsetY: 0 });
      expect(a.fontSize()).toBe(b.fontSize());
      expect(a.fontSize()).toBe(12);
    }
  });

  it('圆点小到快看不见时角标才跟着收，再小一起收掉', () => {
    const dot = new Point({ x: 0, y: 0, radius: 5, fill: '#e64553', name: 'dot', showLabel: true });

    // 直径 5 屏幕像素：还能认出是个点，角标收到 10
    const small = createCtx();
    dot.renderHit(small.ctx, 1, { scale: 0.5, offsetX: 0, offsetY: 0 });
    expect(small.fontSize()).toBe(10);

    // 直径 3 屏幕像素：标记本身快没了，角标一起收（命中层只剩圆点自己）
    const gone = createCtx();
    dot.renderHit(gone.ctx, 1, { scale: 0.3, offsetX: 0, offsetY: 0 });
    expect(gone.fills).toHaveLength(1);
    expect(dot.labelNeedsTooltip(gone.ctx, 0.3)).toBe(true);
  });

  it('短而细的线不再被挤没角标（60×2 的线高度趋零，按长边兜底）', () => {
    const line = new Line({
      points: [
        { x: 0, y: 0 },
        { x: 60, y: 2 },
      ],
      stroke: '#e64553',
      name: 'edge',
      showLabel: true,
    });
    const { ctx, fontSize } = createCtx();
    line.renderHit(ctx, 1, VP);
    expect(fontSize()).toBe(12);
  });
});
