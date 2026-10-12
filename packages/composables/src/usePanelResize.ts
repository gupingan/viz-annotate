import { computed, type Ref } from 'vue';
import type { PanelSettings } from '@viz-annotate/types';

const MIN_WIDTH = 220;
const MAX_WIDTH = 400;

/** 面板拖拽调整大小 composable */
export function usePanelResize(panelSettings: Ref<PanelSettings>, onSave?: () => void) {
  const leftWidth = computed(() => panelSettings.value.zoneWidths?.left ?? 250);
  const rightWidth = computed(() => panelSettings.value.zoneWidths?.right ?? 280);

  // ==================== 侧区宽度拖拽 ====================

  function onHorizontalResize(side: 'left' | 'right', e: MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth =
      (side === 'left'
        ? panelSettings.value.zoneWidths?.left
        : panelSettings.value.zoneWidths?.right) ?? 280;

    function onMove(ev: MouseEvent) {
      const delta = ev.clientX - startX;
      const newWidth = Math.min(
        MAX_WIDTH,
        Math.max(MIN_WIDTH, startWidth + (side === 'left' ? delta : -delta)),
      );
      const prev = panelSettings.value.zoneWidths ?? { left: 250, right: 280 };
      panelSettings.value.zoneWidths = { ...prev, [side === 'left' ? 'left' : 'right']: newWidth };
    }

    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      onSave?.();
    }

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function resetZoneWidth(side: 'left' | 'right') {
    const prev = panelSettings.value.zoneWidths ?? { left: 250, right: 280 };
    panelSettings.value.zoneWidths = { ...prev, [side]: side === 'left' ? 250 : 280 };
    onSave?.();
  }

  // ==================== 面板高度比例 ====================

  /**
   * 当前面板的 flex 样式：折叠 = 仅标题栏高度，展开 = 按比例。
   *
   * **列里只剩一个展开面板时一律给 `1`，不看比例** —— 这条是硬不变量：
   * 只要还有别的展开面板，比例才有意义；只剩一个时它就该吃满整列。
   * 少了这条，「比例小的那个 + 对方折叠」会在底部空出一块。
   *
   * @param expandedCount 本列当前展开的面板数
   */
  function panelFlex(pk: string, isCollapsed: boolean, expandedCount: number): string {
    if (isCollapsed) return '0 0 auto';
    if (expandedCount <= 1) return '1';
    const ratio = panelSettings.value.panelRatios?.[pk];
    // 比例必须是「正的有限数」才敢拼进 CSS：`flex` 的值一旦不合法，浏览器会把
    // 整条声明丢掉，元素退化成 `flex: 0 1 auto`（按内容高、不伸展），底部就空一块。
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) return '1';
    // 取三位小数：既避免拼出 1e-7 这种 CSS 不认的科学计数法，也好读
    return `${Math.round(ratio * 1000) / 1000} 1 0%`;
  }

  /** 相邻面板之间的 resize 拖拽 */
  function onPanelResize(pkAbove: string, pkBelow: string, e: MouseEvent) {
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    const prevSibling = handle.previousElementSibling as HTMLElement;
    const nextSibling = handle.nextElementSibling as HTMLElement;
    const startY = e.clientY;
    const ratios = panelSettings.value.panelRatios ?? {};
    const ratioAbove = ratios[pkAbove] ?? 1;
    const ratioBelow = ratios[pkBelow] ?? 1;
    const pairHeight =
      (prevSibling?.getBoundingClientRect().height ?? 0) +
      (nextSibling?.getBoundingClientRect().height ?? 0);
    const totalRatio = ratioAbove + ratioBelow;
    let raf = 0;

    function onMove(ev: MouseEvent) {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const delta = ev.clientY - startY;
        // pairHeight 取自两个面板的实测高度；为 0 时 pct 是 NaN/Infinity，
        // 而 Math.max(0.1, NaN) 还是 NaN，会把 panelRatios 直接写脏
        if (pairHeight <= 0) return;
        const pct = delta / pairHeight;
        if (!Number.isFinite(pct)) return;
        const newAbove = Math.max(0.1, ratioAbove + pct * totalRatio);
        const newBelow = Math.max(0.1, totalRatio - newAbove);
        panelSettings.value.panelRatios = {
          ...panelSettings.value.panelRatios,
          [pkAbove]: newAbove,
          [pkBelow]: newBelow,
        };
      });
    }
    function onUp() {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      onSave?.();
    }
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  /** 双击重置相邻面板比例 */
  function resetPanelResize(pkAbove: string, pkBelow: string) {
    const r = { ...(panelSettings.value.panelRatios ?? {}) };
    delete r[pkAbove];
    delete r[pkBelow];
    panelSettings.value.panelRatios = r;
    onSave?.();
  }

  return {
    leftWidth,
    rightWidth,
    onHorizontalResize,
    resetZoneWidth,
    panelFlex,
    onPanelResize,
    resetPanelResize,
  };
}
