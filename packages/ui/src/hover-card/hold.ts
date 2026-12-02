import type { InjectionKey } from 'vue';
import { inject, provide } from 'vue';

/**
 * HoverCard 面板的「已被操作」状态。
 *
 * 面板里放了表单控件和二级浮层（Select / Popover / DropdownMenu …）时，不能沿用
 * 「指针一移出就关」：二级浮层是独立 DOM 子树，portal 之后更是不在子树里，指针一移过去
 * 就被 reka 的 useGraceArea 判成离开了面板，整块面板连同浮层一起关掉。
 *
 * 所以分成两段语义：纯粹的 hover 预览仍然移出即关；面板一旦被点击或聚焦过就转成
 * 「点外部或按 Esc 才关」，与模态窗口一致。见 HoverCard.vue 的 handleOpenChange。
 */
export interface HoverCardHold {
  /** 面板根元素的标记值，落到 data-hover-card-panel 上，拿不到 DOM 引用时的回退值 */
  id: string;
  /** 面板被 pointerdown / focusin 命中后调用，进入常驻状态 */
  markTouched(): void;
  /** 硬关闭：外部点击、Escape。不受常驻状态影响 */
  dismiss(): void;
}

const HOLD_KEY: InjectionKey<HoverCardHold> = Symbol('HoverCardHold');

/** 同时只留一个面板：hover 到别的工具按钮时，上一个（尤其是常驻的）要立刻退场 */
const openPanels = new Set<() => void>();

let panelUid = 0;

/** 由 HoverCard 根调用，id 由这里发号，保证跨实例唯一 */
export function provideHoverCardHold(handlers: Omit<HoverCardHold, 'id'>): void {
  provide(HOLD_KEY, { id: `hover-card-${++panelUid}`, ...handlers });
}

export function useHoverCardHold(): HoverCardHold | null {
  return inject(HOLD_KEY, null);
}

/** 打开时调用：关掉其它面板并登记自己，返回注销函数 */
export function registerOpenPanel(close: () => void): () => void {
  openPanels.forEach(other => other());
  openPanels.add(close);
  return () => openPanels.delete(close);
}
