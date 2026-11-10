import { computed, nextTick, onMounted, onUnmounted, ref, watch, type Ref } from 'vue';

/** 虚拟窗口渲染的一行：完整列表里的绝对下标 + 数据 */
export interface VirtualRow<T> {
  /** 在完整列表里的绝对下标（视口外那些由 padTop / padBottom 表达，不渲染） */
  index: number;
  item: T;
}

export interface VirtualRangeOptions {
  /** 视口外多渲染几行，滚动时不会露白 */
  overscan?: number;
  /** 行高还没量到时的兜底值 */
  fallbackRowHeight?: number;
}

/** 标记「虚拟行」的属性名，量行高时按它找样本 */
const VIRTUAL_ROW_ATTR = 'data-virtual-row';

/**
 * 行上的标记属性。模板里 `v-bind="rowAttrs"` 打上，量行高才找得到样本；
 * 名字只在这里定义一次，两边不会漂移。
 */
export const virtualRowAttrs: Record<string, string> = { [VIRTUAL_ROW_ATTR]: '' };

/**
 * 算渲染窗口 `[first, last)`。
 *
 * 抽成纯函数是为了能被单测钉住：虚拟列表最常见的 bug 就是边界差一
 * ——「滚到底少一行」「往上滚露白」，这类问题肉眼很难每次都发现。
 *
 * @returns `first` 起始下标（含），`last` 结束下标（不含）
 */
export function virtualWindow(
  count: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  overscan: number,
): { first: number; last: number } {
  const h = rowHeight > 0 ? rowHeight : 1;
  const first = Math.max(0, Math.floor(scrollTop / h) - overscan);
  const need = Math.ceil(viewportHeight / h) + overscan * 2;
  return { first, last: Math.min(count, first + need) };
}

/**
 * 把第 index 行尽量放在视口中间所需的 scrollTop。
 *
 * 抽成纯函数是为了能被单测钉住：虚拟列表定位错一行就是「高亮在框外面」，
 * 肉眼很难每次都发现。
 *
 * @returns 夹在 `[0, scrollHeight - viewportHeight]` 内的 scrollTop
 */
export function virtualScrollTop(
  index: number,
  rowHeight: number,
  viewportHeight: number,
  scrollHeight: number,
): number {
  const h = rowHeight > 0 ? rowHeight : 1;
  const viewport = Math.max(0, viewportHeight);
  const raw = index * h - Math.max(0, viewport - h) / 2;
  const max = Math.max(0, scrollHeight - viewport);
  return Math.min(Math.max(0, raw), max);
}

/**
 * 计算虚拟窗口：只把视口里那一小截渲染出来，DOM 行数与总条数无关。
 *
 * 1000 行真实 DOM 在企业规模下是硬卡点 —— 每行都要过一次渲染函数，行内的几何校验
 * 也跟着每帧算。虚拟化把「渲染多少行」和「有多少行」解耦：滚动多少条都只画这么几行。
 *
 * **要求行高固定**。行高不一致时滚动会跳，那种列表要换成按需测量的方案。
 * 行高不写死在业务里，而是量第一个渲染出来的行（标着 {@link virtualRowAttrs} 的那个）。
 *
 * **滚动容器必须是块级容器，不要加 `flex`**：`padTop` / `padBottom` 两个占位 div
 * 是空块，一旦成为 flex 子项就会被 `flex-shrink` 压没 —— 滚动条只剩视口那么长，
 * 往下滚时 thumb 还会在两个位置之间来回跳。
 *
 * @param scroller 滚动容器（通常是面板里那个 `overflow-y-auto` 的 div）
 * @param items   完整列表。**它会在 setup 里被立刻求值一次** —— 内部的
 *   `watch(rows, …)` 要读旧值，所以传进来的 computed 必须当场就能算，
 *   不能依赖尚未声明的绑定（会直接 TDZ 崩）。
 */
export function useVirtualRange<T>(
  scroller: Ref<HTMLElement | null>,
  items: Ref<readonly T[]>,
  options: VirtualRangeOptions = {},
) {
  const { overscan = 8, fallbackRowHeight = 40 } = options;

  /** 行高，从第一个虚拟行量出来 */
  const rowHeight = ref(fallbackRowHeight);
  const measured = ref(false);
  const scrollTop = ref(0);
  const viewportHeight = ref(0);

  const window_ = computed(() =>
    virtualWindow(
      items.value.length,
      scrollTop.value,
      viewportHeight.value,
      rowHeight.value,
      overscan,
    ),
  );

  /** 第一个要渲染的行 */
  const first = computed(() => window_.value.first);

  /** 最后一个要渲染的行（不含） */
  const last = computed(() => window_.value.last);

  const rows = computed<VirtualRow<T>[]>(() => {
    const out: VirtualRow<T>[] = [];
    for (let i = first.value; i < last.value; i++) {
      out.push({ index: i, item: items.value[i]! });
    }
    return out;
  });

  /** 顶部占位：把内容顶到正确的位置 */
  const padTop = computed(() => first.value * rowHeight.value);
  /** 底部占位：让滚动条的长度仍然等于完整列表 */
  const padBottom = computed(() => Math.max(0, items.value.length - last.value) * rowHeight.value);

  /** 等行高量到之后要补滚的行号 */
  let pendingScroll: number | null = null;

  /**
   * 把待滚的目标行放进视口。**量到真实行高之前不滚** ——
   * 用兜底行高算出来的位置会偏，而且滚完就把目标丢了，之后没人纠偏。
   *
   * 视口高度为 0 时同样不落地：元素还没显示出来（`display:none`、弹层没展开），
   * 量出来的高度是假的，而且显示出来时浏览器会把 scrollTop 归零。
   *
   * @returns 是否真的定位了
   */
  function applyPendingScroll(): boolean {
    const el = scroller.value;
    const target = pendingScroll;
    if (!el || target === null || !measured.value || el.clientHeight <= 0) return false;
    el.scrollTop = virtualScrollTop(target, rowHeight.value, el.clientHeight, el.scrollHeight);
    scrollTop.value = el.scrollTop;
    pendingScroll = null;
    return true;
  }

  /**
   * 滚到第 index 行（0 起）。
   *
   * **按下标算，不按元素找**：虚拟列表里视口外的行根本不在 DOM 里，
   * 拿元素去 `scrollIntoView` 找不到目标就什么都不做 —— 进项目时列表停在
   * 开头、停不到上次那张，就是这么来的。
   *
   * 行高还没量到时先记下目标，等 DOM 更新完再量再滚 —— 调用点常常在 pre-flush 的
   * watcher 里，那会儿新行还没渲染，硬量只会用兜底行高算出偏差，而且滚完就把
   * 目标丢了，之后没人纠偏。
   *
   * @param index 目标行在 items 里的下标，越界自动夹到有效范围
   */
  function scrollToIndex(index: number): void {
    if (items.value.length === 0) return;
    pendingScroll = Math.min(Math.max(index, 0), items.value.length - 1);
    // nextTick 走到时行已经渲染好了，refresh 会量出真实行高再落地这次定位
    void nextTick(() => refresh());
  }

  /** 重新读滚动位置与视口高度，并在第一次量出行高 */
  function refresh(): void {
    const el = scroller.value;
    if (!el) return;
    viewportHeight.value = el.clientHeight;
    if (!measured.value) {
      const sample = el.querySelector<HTMLElement>(`[${VIRTUAL_ROW_ATTR}]`);
      if (sample && sample.offsetHeight > 0) {
        rowHeight.value = sample.offsetHeight;
        measured.value = true;
      }
    }
    // 有待定位的目标就先按它走；定位成功时 scrollTop 已经更新过了
    if (applyPendingScroll()) return;
    scrollTop.value = el.scrollTop;
  }

  /** 滚动只更新起点，便宜到可以每帧跑 */
  function onScroll(): void {
    const el = scroller.value;
    if (el) scrollTop.value = el.scrollTop;
  }

  let observer: ResizeObserver | null = null;

  onMounted(() => {
    observer = new ResizeObserver(() => refresh());
    if (scroller.value) observer.observe(scroller.value);
    refresh();
  });

  onUnmounted(() => {
    observer?.disconnect();
    observer = null;
  });

  /**
   * 滚动容器可能比 composable 晚出现 —— 面板折叠时 body 是 `v-if` 的，
   * 展开之前 `scroller` 一直是 null。只在 `onMounted` 观察一次的话，
   * 展开后就再也没人量行高，`scrollToIndex` 也就永远不会落地。
   */
  watch(
    scroller,
    (el, prev) => {
      if (prev) observer?.unobserve(prev);
      if (el) observer?.observe(el);
      refresh();
    },
    { flush: 'post' },
  );

  // 列表从空到有内容时补量一次行高（量到就停，不会和 refresh 打架）。
  // flush post —— 量 offsetHeight 要读真实 DOM，pre-flush 那会儿行还没画出来。
  watch(
    rows,
    () => {
      if (!measured.value) refresh();
    },
    { flush: 'post' },
  );

  return { rows, padTop, padBottom, onScroll, refresh, scrollToIndex, rowAttrs: virtualRowAttrs };
}
