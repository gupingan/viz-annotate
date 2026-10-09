/**
 * ruler.ts — 标尺与鼠标指示线的共享类型、坐标计算与指针追踪。
 *
 * 标尺是 DOM 叠加层，不参与场景图：刻度位置由 viewport 把世界坐标换算成屏幕坐标。
 * 鼠标指示线只画在标尺带上，用色刻意区别于常规刻度线与刻度值。
 */
import { ref, watch, onUnmounted, type Ref } from 'vue';
import { isLightColor } from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

/** 鼠标指示线配置 */
export interface RulerIndicatorConfig {
  /** 是否显示指示线（默认 true） */
  enabled?: boolean;
  /** 指示线与刻度值气泡的强调色（默认 RULER_INDICATOR_COLOR） */
  color?: string;
}

/** 刻度间距：数字 = 固定世界单位；'auto' = 按当前缩放挑一个好读的档位 */
export type RulerStep = number | 'auto';

/** 自动档位的目标屏幕间距 px；实际间距落在 [target, 2×target) */
const AUTO_STEP_TARGET_PX = 50;

/**
 * 挑一个「好读」的刻度间距：1 / 2 / 5 × 10^n，让屏幕上每档约 targetPx 一个刻度。
 *
 * 固定间距在大图上会挤成一片、在小图上又稀得看不出刻度，所以桌面端走 auto；
 * 需要精确对照时再传具体数字。
 */
export function resolveTickStep(scale: number, targetPx = AUTO_STEP_TARGET_PX): number {
  if (!(scale > 0) || !(targetPx > 0)) return 1;
  const raw = targetPx / scale;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5]) {
    if (raw <= m * pow) return m * pow;
  }
  return 10 * pow;
}

/** 标尺配置 */
export interface RulerConfig {
  /** 标尺尺寸 px（默认 24） */
  size?: number;
  /** 刻度间距（世界坐标，默认 50；'auto' 按缩放自动挑档） */
  step?: RulerStep;
  /** 背景色 */
  background?: string;
  /** 刻度值字体大小 */
  fontSize?: string;
  /** 刻度值字体颜色 */
  color?: string;
  /** 刻度值字体族 */
  fontFamily?: string;
  /** 标尺带外框颜色（默认 RULER_LINE_COLOR） */
  borderColor?: string;
  /** 刻度线颜色（默认 RULER_LINE_COLOR，与外框同色但可单独改） */
  tickColor?: string;
  /** 鼠标指示线配置（不传 = 开启且用预设色） */
  indicator?: RulerIndicatorConfig;
}

/** 标尺外框与刻度线的默认色：两者初始同色，可用 borderColor / tickColor 分别覆盖 */
export const RULER_LINE_COLOR = 'var(--border-color, #313244)';

/** 指示线预设色：高饱和青，和中性的刻度线、刻度值一眼分得开 */
export const RULER_INDICATOR_COLOR = '#22d3ee';

/** 解析后的标尺配置（默认值已补全） */
export interface ResolvedRulerConfig {
  size: number;
  step: RulerStep;
  background?: string;
  fontSize: string;
  color?: string;
  fontFamily: string;
  borderColor: string;
  tickColor: string;
  indicatorEnabled: boolean;
  indicatorColor: string;
}

/** 补全标尺配置的默认值 */
export function resolveRulerConfig(cfg: RulerConfig): ResolvedRulerConfig {
  return {
    size: cfg.size ?? 24,
    step: cfg.step ?? 50,
    background: cfg.background,
    fontSize: cfg.fontSize ?? '8px',
    color: cfg.color,
    fontFamily: cfg.fontFamily ?? 'monospace',
    borderColor: cfg.borderColor ?? RULER_LINE_COLOR,
    tickColor: cfg.tickColor ?? RULER_LINE_COLOR,
    indicatorEnabled: cfg.indicator?.enabled ?? true,
    indicatorColor: cfg.indicator?.color ?? RULER_INDICATOR_COLOR,
  };
}

// ---------------------------------------------------------------------------
// 坐标
// ---------------------------------------------------------------------------

/** 视口状态（标尺只用到这三个量） */
export interface RulerViewportState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** 一条刻度：屏幕位置（容器坐标 px）+ 文本 */
export interface RulerMark {
  pos: number;
  label: string;
}

/** 可视范围内的刻度集合 */
export interface RulerMarks {
  horizontal: RulerMark[];
  vertical: RulerMark[];
}

/**
 * 计算可视范围内的刻度。
 *
 * 刻度取世界坐标里 step 的整数倍，屏幕位置 = 世界值 × scale + offset；
 * 落在标尺带之外（左上角方块那一段）的刻度直接不产出，交给 DOM 裁剪反而白费节点。
 */
export function computeRulerMarks(
  state: RulerViewportState,
  opts: { size: number; step: RulerStep; width: number; height: number },
): RulerMarks {
  const { scale, offsetX, offsetY } = state;
  const { size, width, height } = opts;
  const step = opts.step === 'auto' ? resolveTickStep(scale) : opts.step;
  const horizontal: RulerMark[] = [];
  const vertical: RulerMark[] = [];
  if (!(scale > 0) || !(step > 0)) return { horizontal, vertical };

  // 用整数下标迭代，避免 w += step 在长区间里累积浮点误差
  for (let i = Math.floor((size - offsetX) / scale / step); ; i++) {
    const w = i * step;
    const pos = w * scale + offsetX;
    if (pos > width) break;
    if (pos >= size) horizontal.push({ pos, label: String(Math.round(w)) });
  }

  for (let i = Math.floor((size - offsetY) / scale / step); ; i++) {
    const h = i * step;
    const pos = h * scale + offsetY;
    if (pos > height) break;
    if (pos >= size) vertical.push({ pos, label: String(Math.round(h)) });
  }

  return { horizontal, vertical };
}

/** 指示线刻度值：保留两位小数并去掉多余的 0 */
export function formatRulerValue(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** 气泡前景色：按背景亮度反选，用户自定义指示线颜色下仍然读得清 */
export function indicatorLabelColor(bg: string): string {
  return isLightColor(bg) ? '#111111' : '#ffffff';
}

/**
 * 刻度值气泡高度 px。
 *
 * 气泡贴在标尺带顶端，刻度文字压在带底，两者共用一条带子；
 * 气泡只取刻度文字上方那块空地，才不会把常规刻度值盖掉。
 * 带子实在太窄时保底给到装得下一个数字的高度，此时会压住一点刻度。
 */
export function indicatorChipHeight(bandSize: number, tickFontSize: string): number {
  const tickH = (Number.parseFloat(tickFontSize) || 8) * 1.4;
  return Math.max(11, Math.min(16, Math.round(bandSize - tickH - 2)));
}

/** 气泡字号：跟着气泡高度走，矮气泡用小一号，保证不顶破 */
export function indicatorChipFont(chipHeight: number): number {
  return Math.min(10, Math.max(8, chipHeight - 2));
}

/** 贴近容器边缘时气泡翻转的阈值 px：大于气泡半宽，保证翻转后一定装得下 */
const CHIP_FLIP_EDGE = 72;

/** 气泡相对指示线的横向锚定方式 */
export type ChipAlign = 'start' | 'center' | 'end';

/**
 * 指示线在水平方向上的气泡锚定。
 *
 * 平时居中贴在指示线上；快贴到左右边缘时改成从指示线往外长，
 * 免得气泡被容器的 overflow 裁掉半截。
 */
export function chipAlign(pos: number, extent: number): ChipAlign {
  if (pos < CHIP_FLIP_EDGE) return 'start';
  if (pos > extent - CHIP_FLIP_EDGE) return 'end';
  return 'center';
}

// ---------------------------------------------------------------------------
// 指针追踪
// ---------------------------------------------------------------------------

/** 指针在容器内的位置（px，原点为容器左上角） */
export interface RulerPointer {
  x: number;
  y: number;
}

/**
 * 追踪指针是否落在画布上，以及落在画布的哪个位置。
 *
 * 标尺带和容器之外一律返回 null，指示线随之隐藏 —— 指示线只服务「鼠标在画布上」这一件事。
 * 位置用 rAF 合帧，鼠标抖动不会把每一下都推给 Vue 重渲染。
 *
 * @param el 容器元素（画布在其中，标尺叠加层在其之上）
 * @param bandSize 标尺带尺寸（px），指针落进这一段即视为不在画布上
 */
export function useRulerPointer(
  el: Ref<HTMLElement | null>,
  bandSize: Ref<number>,
): Ref<RulerPointer | null> {
  const pointer = ref<RulerPointer | null>(null);
  let rafId = 0;
  let pending: RulerPointer | null = null;

  function flush() {
    rafId = 0;
    pointer.value = pending;
  }

  function schedule() {
    if (!rafId) rafId = requestAnimationFrame(flush);
  }

  function onMove(e: PointerEvent) {
    const node = el.value;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const band = bandSize.value;
    pending = x >= band && y >= band && x <= rect.width && y <= rect.height ? { x, y } : null;
    schedule();
  }

  function onLeave() {
    pending = null;
    schedule();
  }

  watch(
    el,
    (node, old) => {
      old?.removeEventListener('pointermove', onMove);
      old?.removeEventListener('pointerleave', onLeave);
      node?.addEventListener('pointermove', onMove);
      node?.addEventListener('pointerleave', onLeave);
      if (!node) onLeave();
    },
    { immediate: true },
  );

  onUnmounted(() => {
    if (rafId) cancelAnimationFrame(rafId);
    el.value?.removeEventListener('pointermove', onMove);
    el.value?.removeEventListener('pointerleave', onLeave);
  });

  return pointer;
}
