import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '@viz-annotate/i18n';
import { useSettingsSections, visibleSections } from '../useSettingsSections';

const h = useSettingsSections();

/** 每条测试自带两行设置项，跑完撤掉，别污染下一条 */
function withRows(run: () => void) {
  h.registerRow('t-1', 'workspace-canvas', '网格大小 每格多少像素');
  h.registerRow('t-2', 'workspace-canvas', '启用标尺 在画布边上显示刻度');
  try {
    run();
  } finally {
    h.unregisterRow('t-1');
    h.unregisterRow('t-2');
  }
}

beforeEach(() => {
  h.searchQuery.value = '';
});

afterEach(() => {
  h.searchQuery.value = '';
  setLocale('en');
});

describe('设置搜索', () => {
  it('中文能搜到卡片标题', () => {
    setLocale('zh-cn');
    h.searchQuery.value = '主题';
    expect(h.isCardSearched('general-theme')).toBe(true);
    expect(h.isCardSearched('workspace-canvas')).toBe(false);
  });

  it('中文能搜到设置项里的字', () => {
    setLocale('zh-cn');
    withRows(() => {
      h.searchQuery.value = '网格';
      expect(h.isCardSearched('workspace-canvas')).toBe(true);
    });
  });

  it('英文别名照样命中', () => {
    h.searchQuery.value = 'snap';
    expect(h.isCardSearched('workspace-canvas')).toBe(true);
    expect(h.isCardSearched('general-theme')).toBe(false);
  });

  it('多个词按「与」，缺一个就不算命中', () => {
    withRows(() => {
      h.searchQuery.value = '网格 每格';
      expect(h.isCardSearched('workspace-canvas')).toBe(true);
      h.searchQuery.value = '网格 不存在的词';
      expect(h.isCardSearched('workspace-canvas')).toBe(false);
    });
  });

  it('只有命中的那条留着，同卡片的别条收起', () => {
    withRows(() => {
      h.searchQuery.value = '网格';
      expect(h.isRowSearched('workspace-canvas', '网格大小 每格多少像素')).toBe(true);
      expect(h.isRowSearched('workspace-canvas', '启用标尺 在画布边上显示刻度')).toBe(false);
    });
  });

  it('卡片标题命中时整张卡片的行都放出来', () => {
    setLocale('zh-cn');
    h.searchQuery.value = '画布';
    expect(h.isCardSearched('workspace-canvas')).toBe(true);
    expect(h.isRowSearched('workspace-canvas', '跟标题毫无关系的一行')).toBe(true);
  });

  it('分组标题命中时整组都放出来', () => {
    setLocale('zh-cn');
    h.searchQuery.value = '工作区';
    expect(h.isSectionCardSearched('workspace')).toBe(true);
    expect(h.isCardSearched('workspace-canvas')).toBe(true);
    expect(h.isRowSearched('workspace-canvas', '跟标题毫无关系的一行')).toBe(true);
  });

  it('侧栏与主区用同一套判据', () => {
    setLocale('zh-cn');
    for (const q of ['工作区', '主题', '网格', 'snap', 'ruler']) {
      h.searchQuery.value = q;
      const shown = new Set(visibleSections.value.map(s => s.id));
      for (const s of shown) expect(h.isSectionCardSearched(s)).toBe(true);
    }
  });

  it('命中词切成一段段', () => {
    h.searchQuery.value = 'theme';
    expect(h.highlight('Theme 与 dark theme')).toEqual([
      { text: 'Theme', hit: true },
      { text: ' 与 dark ', hit: false },
      { text: 'theme', hit: true },
    ]);
  });

  it('重叠的命中并成一段', () => {
    h.searchQuery.value = 'aa';
    expect(h.highlight('aaaa')).toEqual([{ text: 'aaaa', hit: true }]);
  });

  it('没有搜索词就整段不动', () => {
    expect(h.highlight('原样')).toEqual([{ text: '原样', hit: false }]);
  });
});
