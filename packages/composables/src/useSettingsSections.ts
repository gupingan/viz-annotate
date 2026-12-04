import { computed, reactive, ref } from 'vue';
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

/** 所有设置分组，唯一数据源 */
export const sections: SettingsSections[] = [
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
        id: 'workspace-ruler',
        titleKey: 'settings.sidebar.ruler',
        searchKey: 'ruler indicator guide coordinates tick',
      },
      {
        id: 'workspace-snap',
        titleKey: 'settings.sidebar.snap',
        searchKey: 'snap snapping grid edge magnet size',
      },
      {
        id: 'workspace-drawing',
        titleKey: 'settings.sidebar.drawingTools',
        searchKey: 'drawing tools line width thickness handle',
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
const cardTitleKeys: Record<string, string> = Object.fromEntries(
  sections.flatMap(g => g.cards.map(c => [c.id, c.titleKey])),
);
const cardSectionIds: Record<string, string> = Object.fromEntries(
  sections.flatMap(g => g.cards.map(c => [c.id, g.id])),
);

/**
 * 各卡片下的设置项文字，行挂上时登记、卸载时撤。
 *
 * 用界面实际显示的文字做索引，中文英文才都搜得到，新增设置项也不用再手写关键词。
 */
const rowTexts = reactive(new Map<string, { cardId: string; text: string }>());

// 模块级状态，所有调用者共享
const sectionEls = new Map<string, HTMLElement>();
const activeId = ref('');
let observer: IntersectionObserver | null = null;
let clickOverrideUntil = 0;
const searchQuery = ref('');

/** 空白分词，每个词都要命中，跟 VS Code 一样按「与」 */
const queryTokens = computed(() => searchQuery.value.toLowerCase().split(/\s+/).filter(Boolean));

function hit(text: string, tokens: string[]): boolean {
  const s = text.toLowerCase();
  return tokens.every(t => s.includes(t));
}

/**
 * 标题或英文别名命中：整张卡片连同它的全部设置项一起放出来。
 *
 * `searchKey` 是界面文案里没有的英文别名，只作补充，不再是唯一来源。
 */
function headlineHits(cardId: string): boolean {
  const tokens = queryTokens.value;
  if (!tokens.length) return true;
  const titleKey = cardTitleKeys[cardId];
  return (
    hit(cardKeywords[cardId] ?? '', tokens) ||
    (titleKey !== undefined && hit(i18n.global.t(titleKey), tokens))
  );
}

function anyRowHits(cardId: string): boolean {
  for (const row of rowTexts.values()) {
    if (row.cardId === cardId && hit(row.text, queryTokens.value)) return true;
  }
  return false;
}

function sectionHeadlineHits(sectionId: string): boolean {
  const group = sections.find(g => g.id === sectionId);
  return group !== undefined && hit(i18n.global.t(group.titleKey), queryTokens.value);
}

/** 卡片要不要留着：所在分组、自己、或底下任意一条设置项命中 */
function isCardSearched(cardId?: string): boolean {
  if (cardId === undefined || !queryTokens.value.length) return true;
  const sectionId = cardSectionIds[cardId];
  if (sectionId !== undefined && sectionHeadlineHits(sectionId)) return true;
  return headlineHits(cardId) || anyRowHits(cardId);
}

/** 一条设置项要不要留着。上头的分组或卡片被标题带出来时，行全留 */
function isRowSearched(cardId: string | undefined, text: string): boolean {
  if (!queryTokens.value.length) return true;
  if (cardId !== undefined) {
    const sectionId = cardSectionIds[cardId];
    if (sectionId !== undefined && sectionHeadlineHits(sectionId)) return true;
    if (headlineHits(cardId)) return true;
  }
  return hit(text, queryTokens.value);
}

/** 分组要不要留着。与侧栏的判据是同一套，否则一边有内容一边空着 */
function isSectionCardSearched(sectionId?: string): boolean {
  if (sectionId === undefined || !queryTokens.value.length) return true;
  if (sectionHeadlineHits(sectionId)) return true;
  const group = sections.find(g => g.id === sectionId);
  return group !== undefined && group.cards.some(c => isCardSearched(c.id));
}

function registerRow(id: string, cardId: string, text: string) {
  rowTexts.set(id, { cardId, text });
}

function unregisterRow(id: string) {
  rowTexts.delete(id);
}

export interface TextSegment {
  text: string;
  hit: boolean;
}

/** 把命中的词切成一段段，模板里把命中那几段包起来就行 */
function highlight(text: string): TextSegment[] {
  const tokens = queryTokens.value;
  if (!tokens.length || !text) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const t of tokens) {
    for (let from = 0; ; ) {
      const i = lower.indexOf(t, from);
      if (i < 0) break;
      ranges.push([i, i + t.length]);
      from = i + t.length;
    }
  }
  if (!ranges.length) return [{ text, hit: false }];
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [a, b] of ranges) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const out: TextSegment[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({ text: text.slice(at, a), hit: false });
    out.push({ text: text.slice(a, b), hit: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

const visibleCardIds = computed(() => new Set(cardIds.filter(id => isCardSearched(id))));

export const visibleSections = computed(() => sections.filter(g => isSectionCardSearched(g.id)));

/**
 * 设置面板 section 管理。
 *
 * 模块级共享状态，所有组件调用 useSettingsSections() 共享同一份注册表和高亮状态。
 * groups 是唯一的结构定义，侧栏和 section 组件都从这里读取。
 */
export function useSettingsSections() {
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
    isRowSearched,
    isSectionCardSearched,
    isGroupActive,
    registerRow,
    unregisterRow,
    highlight,
    register,
    setupObserver,
    scrollTo,
    destroy,
  };
}
