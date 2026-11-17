import { computed, ref } from 'vue';
import { i18n } from '@viz-annotate/i18n';

/** 单个设置 Card（对应一个 card 节点） */
export interface SettingsCard {
  id: string;
  titleKey: string;
  searchKey: string;
}

/** 设置 Section（对应侧栏的一级节点 也是一个 Vue 文件） */
export interface SettingsSections {
  id: string;
  titleKey: string;
  cards: SettingsCard[];
}

/** 所有设置分组 — 唯一数据源 */
const sections: SettingsSections[] = [
  {
    id: 'general',
    titleKey: 'settings.sidebar.general',
    cards: [
      {
        id: 'general-home',
        titleKey: 'settings.sidebar.homeDisplay',
        searchKey: 'general recent projects home show display toggle',
      },
      {
        id: 'general-toast',
        titleKey: 'settings.sidebar.toast',
        searchKey: 'toast notification copy hint',
      },
      {
        id: 'general-theme',
        titleKey: 'settings.sidebar.theme',
        searchKey: 'theme dark light system appearance color',
      },
      {
        id: 'general-language',
        titleKey: 'settings.sidebar.language',
        searchKey: 'language locale i18n',
      },
    ],
  },
  {
    id: 'workspace',
    titleKey: 'settings.sidebar.workspace',
    cards: [
      {
        id: 'workspace-panels',
        titleKey: 'settings.sidebar.panelPositions',
        searchKey: 'panel positions layout zone',
      },
      {
        id: 'workspace-auxiliary',
        titleKey: 'settings.sidebar.auxiliary',
        searchKey: 'auxiliary crosshair guidelines color width style',
      },
      {
        id: 'workspace-canvas',
        titleKey: 'settings.sidebar.canvas',
        searchKey: 'canvas ruler grid snap snapping edge guide',
      },
      {
        id: 'workspace-drawing',
        titleKey: 'settings.sidebar.drawingTools',
        searchKey: 'drawing tools line width thickness handle',
      },
      {
        id: 'workspace-interaction',
        titleKey: 'settings.sidebar.interaction',
        searchKey: 'interaction drag threshold zoom sensitivity',
      },
    ],
  },
  {
    id: 'shortcuts',
    titleKey: 'settings.sidebar.shortcuts',
    cards: [
      {
        id: 'shortcuts-configure',
        titleKey: 'settings.sidebar.configureShortcuts',
        searchKey: 'keyboard shortcuts hotkeys key bindings',
      },
    ],
  },
  {
    id: 'sync',
    titleKey: 'settings.sidebar.sync',
    cards: [
      {
        id: 'sync-connection',
        titleKey: 'settings.sidebar.syncConnection',
        searchKey:
          'cloud sync webdav server endpoint url username password remote path test connection',
      },
      {
        id: 'sync-agent',
        titleKey: 'settings.sync.agentCard',
        searchKey:
          'agent model api key anthropic openai permission revert session config sync push pull',
      },
      {
        id: 'sync-options',
        titleKey: 'settings.sidebar.syncOptions',
        searchKey: 'sync settings preferences theme language shortcuts credential privacy',
      },
    ],
  },
  {
    id: 'advanced',
    titleKey: 'settings.sidebar.advanced',
    cards: [
      {
        id: 'advanced-storage',
        titleKey: 'settings.sidebar.storagePath',
        searchKey: 'data directory path folder storage migrate',
      },
      {
        id: 'advanced-reset',
        titleKey: 'settings.sidebar.resetSettings',
        searchKey: 'reset default restore factory settings',
      },
    ],
  },
];
const cardKeywords: Record<string, string> = Object.fromEntries(
  sections.flatMap(g => g.cards.map(c => [c.id, c.searchKey])),
);
const cardIds: string[] = Object.keys(cardKeywords);

// 模块级状态 — 所有调用者共享
const sectionEls = new Map<string, HTMLElement>();
const activeId = ref('');
let observer: IntersectionObserver | null = null;
let clickOverrideUntil = 0;
const searchQuery = ref('');
const visibleCardIds = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();
  if (!q) return new Set(cardIds);
  return new Set(cardIds.filter(id => cardKeywords[id]?.includes(q)));
});
export const visibleSections = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();
  if (!q) return sections;
  return sections.filter(g => {
    if (i18n.global.t(g.titleKey).toLowerCase().includes(q)) return true;
    return g.cards.some(c => visibleCardIds.value.has(c.id));
  });
});

/**
 * 设置面板 section 管理。
 *
 * 模块级共享状态，所有组件调用 useSettingsSections() 共享同一份注册表和高亮状态。
 * groups 是唯一的结构定义，侧栏和 section 组件都从这里读取。
 */
export function useSettingsSections() {
  /** card 是否被搜索到 */
  function isCardSearched(cardId?: string) {
    if (cardId === undefined) return true;
    return visibleCardIds.value.has(cardId);
  }

  /** 对应 section 中的 card 被搜索到 */
  function isSectionCardSearched(sectionId?: string): boolean {
    if (sectionId === undefined) return true;
    const group = sections.find(g => g.id === sectionId);
    if (!group) return false;
    return group.cards.some(s => visibleCardIds.value.has(s.id));
  }

  /** 分组标题是否高亮（有子项被选中） */
  function isGroupActive(groupId: string): boolean {
    const group = sections.find(g => g.id === groupId);
    if (!group) return false;
    return group.cards.some(s => activeId.value === s.id);
  }

  /** section 组件挂载时调用，绑定 DOM 元素 */
  function register(id: string, el: HTMLElement | null) {
    if (el) {
      sectionEls.set(id, el);
      observer?.observe(el);
    } else {
      sectionEls.delete(id);
    }
  }

  /** 启动 observer，监听所有已注册元素 */
  function setupObserver(scrollEl: HTMLElement) {
    if (observer) observer.disconnect();

    observer = new IntersectionObserver(
      entries => {
        if (Date.now() < clickOverrideUntil) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('data-card-id');
            if (id) activeId.value = id;
          }
        }
      },
      {
        root: scrollEl,
        rootMargin: '0px 0px -90% 0px',
        threshold: 0,
      },
    );

    sectionEls.forEach(el => observer!.observe(el));
  }

  /** 侧栏点击时调用，滚动到对应 section */
  function scrollTo(id: string) {
    activeId.value = id;
    clickOverrideUntil = Date.now() + 1000;
    const el = sectionEls.get(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** 清理 observer */
  function destroy() {
    observer?.disconnect();
    observer = null;
  }

  return {
    sections,
    sectionEls,
    activeId,
    searchQuery,
    cardKeywords,
    cardIds,
    visibleCardIds,
    isCardSearched,
    isSectionCardSearched,
    isGroupActive,
    register,
    setupObserver,
    scrollTo,
    destroy,
  };
}
