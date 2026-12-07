import { Node } from '../core/Node';
import { nextColorKey } from '../utils/IdGenerator';
import { labelStyle } from '../utils/Color';
import { colorKeyToNumber } from '../utils/Color';
import type {
  ShapeConfig,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
  Vector2d,
} from '../types';

/**
 * Shape — 形状基类
 *
 * 所有可渲染形状（Rect, Polygon, Line, Circle, ...）的公共基类。
 * 职责：
 * 1. 样式属性（fill, stroke, strokeWidth, dash, lineCap, lineJoin）
 * 2. 颜色编码 key（用于 HitCanvas 命中检测）
 * 3. 渲染管线（transform + opacity + 样式 → 子类 _sceneFunc / _hitFunc）
 * 4. 子类只需实现 _sceneFunc(ctx) 和 getWorldAABB()
 */
export abstract class Shape<TConfig extends ShapeConfig = ShapeConfig> extends Node {
  // ---------------------------------------------------------------------------
  // 样式属性
  // ---------------------------------------------------------------------------

  private _fill: string;
  private _stroke: string;
  private _strokeWidth: number;
  private _lineCap: CanvasLineCap;
  private _lineJoin: CanvasLineJoin;
  private _dash: number[];
  private _dashOffset: number;
  private _showTooltip: boolean;
  private _showLabel: boolean;

  // ---------------------------------------------------------------------------
  // 颜色编码（HitCanvas 命中检测）
  // ---------------------------------------------------------------------------

  /** 唯一颜色 key，用于在 HitCanvas 上标识该 Shape */
  readonly colorKey: string;
  /** colorKey 对应的数值（从 HitCanvas 像素读取后反查） */
  readonly colorKeyNumber: number;

  // ---------------------------------------------------------------------------
  // 自定义渲染函数（可选，不依赖泛型以保持类型兼容）
  // ---------------------------------------------------------------------------

  private _customSceneFunc: ((ctx: CanvasRenderingContext2D, shape: Shape) => void) | null = null;
  private _customHitFunc: ((ctx: CanvasRenderingContext2D, shape: Shape) => void) | null = null;

  // ---------------------------------------------------------------------------
  // 构造
  // ---------------------------------------------------------------------------

  constructor(config?: TConfig) {
    super(config);
    this._fill = config?.fill ?? '';
    this._stroke = config?.stroke ?? '';
    this._strokeWidth = config?.strokeWidth ?? 1;
    this._lineCap = config?.lineCap ?? 'butt';
    this._lineJoin = config?.lineJoin ?? 'miter';
    this._dash = config?.dash ?? [];
    this._dashOffset = config?.dashOffset ?? 0;
    this._showTooltip = config?.showTooltip ?? false;
    this._showLabel = config?.showLabel ?? false;

    if (config?.sceneFunc) this._customSceneFunc = config.sceneFunc;
    if (config?.hitFunc) this._customHitFunc = config.hitFunc;

    // 分配唯一的颜色 key
    this.colorKey = nextColorKey();
    this.colorKeyNumber = colorKeyToNumber(this.colorKey);
  }

  // ---------------------------------------------------------------------------
  // 样式访问器（getter/setter 二合一，无参读取，有参设置并返回 this 支持链式调用）
  // ---------------------------------------------------------------------------

  /** 填充颜色（CSS 颜色字符串，空字符串 = 不填充） */
  fill(): string;
  fill(val: string): this;
  fill(val?: string): string | this {
    if (val === undefined) return this._fill;
    this._fill = val;
    return this;
  }

  /** 描边颜色（CSS 颜色字符串，空字符串 = 不描边） */
  stroke(): string;
  stroke(val: string): this;
  stroke(val?: string): string | this {
    if (val === undefined) return this._stroke;
    this._stroke = val;
    return this;
  }

  /** 描边宽度（像素，默认 1） */
  strokeWidth(): number;
  strokeWidth(val: number): this;
  strokeWidth(val?: number): number | this {
    if (val === undefined) return this._strokeWidth;
    this._strokeWidth = val;
    return this;
  }

  /** 线帽样式（`'butt'` | `'round'` | `'square'`，默认 `'butt'`） */
  lineCap(): CanvasLineCap;
  lineCap(val: CanvasLineCap): this;
  lineCap(val?: CanvasLineCap): CanvasLineCap | this {
    if (val === undefined) return this._lineCap;
    this._lineCap = val;
    return this;
  }

  /** 线连接样式（`'miter'` | `'round'` | `'bevel'`，默认 `'miter'`） */
  lineJoin(): CanvasLineJoin;
  lineJoin(val: CanvasLineJoin): this;
  lineJoin(val?: CanvasLineJoin): CanvasLineJoin | this {
    if (val === undefined) return this._lineJoin;
    this._lineJoin = val;
    return this;
  }

  /** 虚线模式（如 `[5, 3]` 表示 5px 实线 + 3px 间隔，空数组 = 实线） */
  dash(): number[];
  dash(val: number[]): this;
  dash(val?: number[]): number[] | this {
    if (val === undefined) return this._dash;
    this._dash = val;
    return this;
  }

  /** 虚线偏移量（控制虚线起始位置，默认 0） */
  dashOffset(): number;
  dashOffset(val: number): this;
  dashOffset(val?: number): number | this {
    if (val === undefined) return this._dashOffset;
    this._dashOffset = val;
    return this;
  }

  // ---------------------------------------------------------------------------
  // 顶点（子类 Polygon/Line/OBB 覆盖）
  // ---------------------------------------------------------------------------

  /** 获取顶点数组的可变引用。基类默认返回空数组，Polygon/Line/OBB 覆盖。 */
  points(): Vector2d[] {
    return [];
  }

  /**
   * 顶点的世界坐标副本，给命中检测、手柄绘制、鼠标比对用。
   *
   * `points()` 返回的是父级局部坐标（Polygon/Line/OBB 的顶点就这么存），
   * 而鼠标位置、hit-test、drawPreview 全在世界坐标系。父级（用户组合）被平移过之后
   * 两者不再相等，直接拿 `points()` 去比鼠标，手柄会停在形状移动前的位置上。
   *
   * 只读场景一律用这个方法；写回顶点仍然用 `points()`（拖拽走的是世界坐标增量，
   * 对纯平移的父级两者等价），别把这里的副本写回去。
   */
  worldPoints(): Vector2d[] {
    const m = this.getAbsoluteTransform();
    return this.points().map(p => m.transformPoint(p.x, p.y));
  }

  // ---------------------------------------------------------------------------
  // Tooltip
  // ---------------------------------------------------------------------------

  /** hover 时是否显示名称 tooltip */
  showTooltip(): boolean;
  showTooltip(val: boolean): this;
  showTooltip(val?: boolean): boolean | this {
    if (val === undefined) return this._showTooltip;
    this._showTooltip = val;
    return this;
  }

  /** 常驻名称标签（客户端矩形左上角），文字取 name() */
  showLabel(): boolean;
  showLabel(val: boolean): this;
  showLabel(val?: boolean): boolean | this {
    if (val === undefined) return this._showLabel;
    this._showLabel = val;
    return this;
  }

  // ---------------------------------------------------------------------------
  // 序列化
  // ---------------------------------------------------------------------------

  /**
   * 序列化为 JSON 对象。
   * 基类捕获公共属性（Node 级 + 样式），子类覆盖时调用 super.toJSON() 合并类型特有属性。
   */
  toJSON(): Record<string, any> {
    return {
      className: this.className,
      // Node 级
      x: this.x(),
      y: this.y(),
      scaleX: this.scaleX(),
      scaleY: this.scaleY(),
      rotation: this.rotation(),
      opacity: this.opacity(),
      visible: this.visible(),
      listening: this.listening(),
      name: this.name(),
      // 样式
      fill: this._fill,
      stroke: this._stroke,
      strokeWidth: this._strokeWidth,
      lineCap: this._lineCap,
      lineJoin: this._lineJoin,
      dash: this._dash.length > 0 ? [...this._dash] : undefined,
      dashOffset: this._dashOffset || undefined,
      showTooltip: this._showTooltip || undefined,
      showLabel: this._showLabel || undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // 渲染管线
  // ---------------------------------------------------------------------------

  /**
   * 渲染到场景画布。
   * 由 Stage.draw() → Layer.renderScene() → 此方法调用。
   *
   * 处理 transform + opacity + 样式后，委托给 _sceneFunc()。
   * Shape 子类只需实现 _sceneFunc()，无需关心变换和样式应用。
   */
  renderScene(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number = 1,
    viewport: { scale: number; offsetX: number; offsetY: number } = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    },
  ): void {
    if (!this.visible()) return;

    ctx.save();

    // 合并变换：viewport × pixelRatio × absoluteTransform
    // viewport 先缩放再平移，absoluteTransform 是形状在世界坐标中的变换
    const m = this.getAbsoluteTransform();
    const vs = viewport.scale;
    const pr = pixelRatio;
    const [a, b, c, d, e, f] = m.toCanvasTransform();
    // viewport.scale 缩放形状，viewport.offset 偏移形状
    ctx.setTransform(
      a * vs * pr,
      b * vs * pr,
      c * vs * pr,
      d * vs * pr,
      (e * vs + viewport.offsetX) * pr,
      (f * vs + viewport.offsetY) * pr,
    );

    // 应用透明度
    ctx.globalAlpha *= this.opacity();

    // 应用样式
    this._applyStyles(ctx);

    // 委托给形状特定的渲染逻辑
    if (this._customSceneFunc) {
      this._customSceneFunc(ctx, this);
    } else {
      this._sceneFunc(ctx);
    }

    ctx.restore();

    this._renderLabel(ctx, pixelRatio, viewport, false);
  }

  /**
   * 渲染到命中画布（颜色编码）。
   * 使用 colorKey 填充，不应用样式。
   */
  renderHit(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number = 1,
    viewport: { scale: number; offsetX: number; offsetY: number } = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    },
  ): void {
    if (!this.visible() || !this.listening()) return;

    ctx.save();

    // 合并变换：viewport × pixelRatio × absoluteTransform（与 renderScene 一致）
    const m = this.getAbsoluteTransform();
    const vs = viewport.scale;
    const pr = pixelRatio;
    const [a, b, c, d, e, f] = m.toCanvasTransform();
    ctx.setTransform(
      a * vs * pr,
      b * vs * pr,
      c * vs * pr,
      d * vs * pr,
      (e * vs + viewport.offsetX) * pr,
      (f * vs + viewport.offsetY) * pr,
    );

    // 用 colorKey 填充（不透明，确保像素检测准确）
    ctx.globalAlpha = 1;

    if (this._customHitFunc) {
      this._customHitFunc(ctx, this);
    } else {
      this._hitFunc(ctx);
    }

    ctx.restore();

    this._renderLabel(ctx, pixelRatio, viewport, true);
  }

  // ---------------------------------------------------------------------------
  // 名称标签
  // ---------------------------------------------------------------------------

  /**
   * 客户端矩形左上角的常驻类名角标。
   *
   * 字号按屏幕像素算：正常恒定基准字号 {@link LABEL_FONT_SIZE}，形状小到托不住时按典型边长
   * 收缩，再小就整个不画。屏幕上读不清的角标只是噪声。这样小图和大图的默认视图观感一致
   * （字号不再被 fit 缩放比带着跑），缩小视图又不会糊成一片。
   *
   * 几何写在世界坐标里，绘制走屏幕空间，文字按整设备像素栅格化，任何缩放比下都不发虚。
   * 场景层画装饰，命中层用 colorKey 铺同一块。画在哪就点得到哪，角标也是形状的点击区。
   */
  private _renderLabel(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number,
    viewport: { scale: number; offsetX: number; offsetY: number },
    hit: boolean,
  ): void {
    const l = this._labelLayout(ctx, viewport);
    if (!l) return;

    const pr = pixelRatio;
    const x = Math.round(l.x * pr) / pr;
    const y = Math.round(l.y * pr) / pr;
    const w = Math.round(l.w * pr) / pr;
    const h = Math.round(l.h * pr) / pr;
    const r = Math.max(2, Math.round(l.fs * 0.25));

    ctx.save();
    // 屏幕空间：只留 pixelRatio，字号与屏幕像素一一对应
    ctx.setTransform(pr, 0, 0, pr, 0, 0);
    if (hit) {
      ctx.fillStyle = this.colorKey;
      _fillRoundRect(ctx, x, y, w, h, r);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.globalAlpha *= this.opacity();
    ctx.font = `bold ${l.fs}px system-ui, sans-serif`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    // 基线跟着已对齐设备像素的框走，文字才不会落在半像素上发虚
    const baseline = y + h - l.pad;

    const { bg, fg } = labelStyle(this.stroke(), this.fill());
    if (bg) {
      ctx.fillStyle = bg;
      _fillRoundRect(ctx, x, y, w, h, r);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.fillText(l.text, x + l.pad, baseline);
    } else {
      // 无背景：描暗边，深浅底图上都读得清
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.strokeText(l.text, x + l.pad, baseline);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(l.text, x + l.pad, baseline);
    }
    ctx.restore();
  }

  /**
   * 角标读不全时返回 true：被截断，或者小到干脆没画出来。
   * 悬浮气泡只在这种时候补全名，角标读得全就不必再叠一层。
   */
  labelNeedsTooltip(ctx: CanvasRenderingContext2D, scale: number): boolean {
    if (!this._showLabel || !this.name()) return false;
    const l = this._labelLayout(ctx, { scale, offsetX: 0, offsetY: 0 });
    return !l || l.truncated;
  }

  /**
   * 角标布局（屏幕像素）。不需要画时返回 null。
   *
   * 字号 = 基准字号与「形状典型边长 × 缩放比」的较小者；典型边长取宽高的几何平均，
   * 正方形就是边长，细长的线不会因为高度趋零而把角标挤没。选中的形状不受这条约束
   * （见 {@link _labelBoosted}），缩得再小也要认得出自己在改哪个。
   * 文字过长时截断加省略号，角标宽度封在形状宽度的 1.2 倍之内（窄形状另有最小宽度）。
   */
  private _labelLayout(
    ctx: CanvasRenderingContext2D,
    viewport: { scale: number; offsetX: number; offsetY: number },
  ): LabelLayout | null {
    const full = this.name();
    if (!this._showLabel || !full) return null;

    const rect = this.getWorldAABB();
    const vs = viewport.scale;
    const screenW = rect.width * vs;
    const screenH = rect.height * vs;

    const boosted = this._labelBoosted();
    const fs = boosted
      ? this._labelBaseSize()
      : this._labelSize(screenW, screenH, this._labelBaseSize());
    if (fs <= 0) return null;

    const size = Math.max(1, Math.round(fs));
    const pad = Math.max(2, Math.round(size * 0.35));
    const gap = Math.max(2, Math.round(size * 0.35));
    const h = size + pad * 2;

    ctx.save();
    ctx.font = `bold ${size}px system-ui, sans-serif`;
    // 封顶贴着形状走（1.2 倍），窄形状另给一条最小宽度
    const maxW = Math.max(LABEL_MAX_WIDTH_RATIO * screenW, LABEL_MIN_WIDTH_CHARS * size + pad * 2);
    let text = full;
    let truncated = false;
    let tw = ctx.measureText(text).width;
    if (tw + pad * 2 > maxW) {
      truncated = true;
      const avail = maxW - pad * 2 - ctx.measureText('…').width;
      let cut = Math.max(1, Math.floor((avail / Math.max(tw, 1)) * text.length));
      let out = `${full.slice(0, cut)}…`;
      tw = ctx.measureText(out).width;
      // 字宽不均匀，估算可能偏长，最多再收两轮
      for (let i = 0; i < 2 && tw + pad * 2 > maxW && cut > 1; i++) {
        out = `${full.slice(0, --cut)}…`;
        tw = ctx.measureText(out).width;
      }
      text = out;
    }
    ctx.restore();

    return {
      fs: size,
      pad,
      text,
      truncated,
      x: rect.x * vs + viewport.offsetX,
      y: rect.y * vs + viewport.offsetY - gap - h,
      w: tw + pad * 2,
      h,
    };
  }

  /**
   * 角标字号（屏幕像素），0 = 不画。
   *
   * 基准字号与「形状典型边长」取小：角标不该比它标注的对象还大，形状小到托不住就跟着缩，
   * 再小就整个不画。典型边长取宽高的几何平均；细长形状高度趋零会把它压成 0，
   * 再取长边的一半作为下限，短的水平线和扁框才不会没有角标。
   *
   * 标记类形状覆盖它，见 Point。
   */
  protected _labelSize(screenW: number, screenH: number, base: number): number {
    const typical = Math.max(Math.sqrt(screenW * screenH), Math.max(screenW, screenH) * 0.5);
    const fs = Math.min(base, LABEL_SIZE_RATIO * typical);
    return fs < LABEL_MIN_FONT_SIZE ? 0 : fs;
  }

  /** 类名角标基准字号（屏幕像素），跟随 Stage.labelFontSize */
  private _labelBaseSize(): number {
    const v = this._labelStage()?.labelFontSize?.();
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : LABEL_FONT_SIZE;
  }

  /** 选中的形状角标按基准字号画满、不参与收缩和隐藏；大批量拖拽时退回普通规则 */
  private _labelBoosted(): boolean {
    const stage = this._labelStage();
    const sel = stage?.getSelectionManager?.();
    if (!sel?.has(String(this._id))) return false;
    // 几百条一起拖，每帧几百次 measureText/fillText 拖拽就追不上鼠标；这个密度下角标也读不过来
    return !(stage?.isDragging && sel.isBulk);
  }

  /**
   * 向上找 Stage。
   *
   * 角标字号和选中态都是舞台级配置，不该复制进每个形状；这里按结构认而不是 instanceof，
   * 否则 Shape 与 Stage 互相 import 成环。
   */
  private _labelStage(): LabelStage | null {
    let n: unknown = this.parent;
    while (n) {
      const node = n as LabelStage & { parent?: unknown };
      if (typeof node.getSelectionManager === 'function') return node;
      n = node.parent;
    }
    return null;
  }

  /**
   * 子类实现：只构建路径。fill 与 stroke 由子类调用 `fillStroke(ctx)` 落地，
   * 基类只把 paint 状态写进 ctx。基类自身是空实现。
   */
  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
  }

  /**
   * 命中画布渲染（使用 colorKey 填充）。
   * 默认行为：使用与 _sceneFunc 相同的路径，用 colorKey 填充。
   * 子类可以覆写 _hitFunc 实现自定义命中路径。
   */
  protected _hitFunc(ctx: CanvasRenderingContext2D): void {
    // 默认与场景渲染使用相同路径
    this._sceneFunc(ctx);
    ctx.fillStyle = this.colorKey;
    ctx.fill();
  }

  /**
   * 应用样式属性到 ctx（fill, stroke, lineWidth, dash, lineCap, lineJoin）。
   */
  private _applyStyles(ctx: CanvasRenderingContext2D): void {
    if (this._fill) ctx.fillStyle = this._fill;
    if (this._stroke) {
      ctx.strokeStyle = this._stroke;
      ctx.lineWidth = this._strokeWidth;
      ctx.lineCap = this._lineCap;
      ctx.lineJoin = this._lineJoin;
      if (this._dash.length > 0) {
        ctx.setLineDash(this._dash);
        ctx.lineDashOffset = this._dashOffset;
      }
    }
  }

  /**
   * 辅助方法：在 _sceneFunc 中调用，自动处理 fill 和 stroke。
   * 子类在 _sceneFunc 中构建路径后调用此方法。
   *
   * 用法：
   * ```ts
   * _sceneFunc(ctx) {
   *   ctx.beginPath();
   *   ctx.rect(0, 0, this.width(), this.height());
   *   this.fillStroke(ctx);
   * }
   * ```
   */
  protected fillStroke(ctx: CanvasRenderingContext2D): void {
    if (this._fill) ctx.fill();
    if (this._stroke) ctx.stroke();
  }

  // ---------------------------------------------------------------------------
  // Resize 策略（子类可覆写）
  // ---------------------------------------------------------------------------

  /**
   * 返回该形状的 resize 策略。
   * 默认：Rect 行为（8 个 handle，矩形 resize）。
   * 子类覆写以提供自己的 handle 布局和 resize 逻辑。
   */
  getResizeStrategy(): ResizeStrategy {
    return Shape.DEFAULT_RESIZE_STRATEGY;
  }

  /** 默认 resize 策略（Rect 行为） */
  private static readonly DEFAULT_RESIZE_STRATEGY: ResizeStrategy = {
    getHandles(shape: any): ResizeHandleInfo[] {
      const absPos = shape.getAbsolutePosition();
      const w = shape._width ?? 0;
      const h = shape._height ?? 0;
      const x = absPos.x;
      const y = absPos.y;
      const all: ResizeHandleInfo[] = [
        { pos: 'tl', x, y },
        { pos: 'tc', x: x + w / 2, y },
        { pos: 'tr', x: x + w, y },
        { pos: 'ml', x, y: y + h / 2 },
        { pos: 'mr', x: x + w, y: y + h / 2 },
        { pos: 'bl', x, y: y + h },
        { pos: 'bc', x: x + w / 2, y: y + h },
        { pos: 'br', x: x + w, y: y + h },
      ];
      const filter: string[] | undefined = shape._handleNames;
      return filter ? all.filter(h => filter.includes(h.pos)) : all;
    },

    createSnapshot(shape: any): ResizeSnapshot {
      return {
        x: shape.x(),
        y: shape.y(),
        width: shape._width ?? 0,
        height: shape._height ?? 0,
        radius: 0,
        radiusX: 0,
        radiusY: 0,
        fontSize: 0,
        points: [],
      };
    },

    applyResize(
      shape: any,
      handle: HandlePosition,
      startMouse: Vector2d,
      currentMouse: Vector2d,
      snap: ResizeSnapshot,
    ): void {
      const dx = currentMouse.x - startMouse.x;
      const dy = currentMouse.y - startMouse.y;
      let newX = snap.x,
        newY = snap.y,
        newW = snap.width,
        newH = snap.height;
      if (handle.includes('l')) {
        newX = snap.x + dx;
        newW = snap.width - dx;
      } else if (handle.includes('r')) {
        newW = snap.width + dx;
      }
      if (handle.includes('t')) {
        newY = snap.y + dy;
        newH = snap.height - dy;
      } else if (handle.includes('b')) {
        newH = snap.height + dy;
      }
      if (newW < 0) {
        newX += newW;
        newW = -newW;
      }
      if (newH < 0) {
        newY += newH;
        newH = -newH;
      }
      newW = Math.max(2, newW);
      newH = Math.max(2, newH);
      shape.x(newX).y(newY);
      shape._width = newW;
      shape._height = newH;
    },
  };

  // ---------------------------------------------------------------------------
  // 类名
  // ---------------------------------------------------------------------------

  get className(): string {
    return 'Shape';
  }
}

/** 类名角标基准字号（屏幕像素） */
const LABEL_FONT_SIZE = 12;
/** 角标字号上限：不超过形状典型边长的 45%，小形状的角标跟着缩 */
const LABEL_SIZE_RATIO = 0.45;
/** 小于这个屏幕字号就不画角标。读不清的角标只是噪声 */
export const LABEL_MIN_FONT_SIZE = 7;
/** 角标宽度封顶（形状宽度的倍数），长类名截断加省略号 */
const LABEL_MAX_WIDTH_RATIO = 1.2;
/** 角标最小宽度（字号倍数）：窄形状也要留得出几个字，否则短名字只剩省略号 */
const LABEL_MIN_WIDTH_CHARS = 4;

/** 角标布局，全部是屏幕像素 */
interface LabelLayout {
  fs: number;
  pad: number;
  text: string;
  truncated: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 角标反查的舞台级配置（真实实现是 Stage） */
interface LabelStage {
  labelFontSize?: () => number;
  isDragging?: boolean;
  getSelectionManager?: () => { has(id: string): boolean; isBulk?: boolean };
}

/** 构造圆角矩形路径（只建路径，样式和填充由调用方决定） */
function _fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const cr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.lineTo(x + w - cr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
  ctx.lineTo(x + w, y + h - cr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
  ctx.lineTo(x + cr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
  ctx.lineTo(x, y + cr);
  ctx.quadraticCurveTo(x, y, x + cr, y);
  ctx.closePath();
}
