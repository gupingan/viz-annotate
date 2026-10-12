import { describe, it, expect } from 'vitest';
import { ref } from 'vue';
import type { PanelSettings } from '@viz-annotate/types';
import { usePanelResize } from '../usePanelResize';

function flexWith(ratios: Record<string, number> | undefined) {
  const settings = ref({ panelRatios: ratios } as unknown as PanelSettings);
  return usePanelResize(settings).panelFlex;
}

describe('usePanelResize.panelFlex（面板高度 flex）', () => {
  it('折叠 = 只占标题栏高度', () => {
    expect(flexWith({ a: 0.3 })('a', true, 2)).toBe('0 0 auto');
    expect(flexWith(undefined)('a', true, 1)).toBe('0 0 auto');
  });

  it('列里只剩一个展开面板时一律给 1 —— 不看比例', () => {
    // 这是「最小化对方后，剩下的那个必须吃满整列」的那条不变量
    expect(flexWith({ a: 0.1 })('a', false, 1)).toBe('1');
    expect(flexWith({ a: 999 })('a', false, 1)).toBe('1');
  });

  it('两个都展开时按比例走', () => {
    expect(flexWith({ a: 0.3, b: 1.7 })('a', false, 2)).toBe('0.3 1 0%');
    expect(flexWith({ a: 0.3, b: 1.7 })('b', false, 2)).toBe('1.7 1 0%');
  });

  it('没有比例记录时退化成 1', () => {
    expect(flexWith(undefined)('a', false, 2)).toBe('1');
    expect(flexWith({ b: 2 })('a', false, 2)).toBe('1');
  });

  it('比例不合法时回退成 1 —— 拼进 CSS 会让整条 flex 声明失效', () => {
    // Math.max(0.1, NaN) 是 NaN，这类值一旦写进 style 就是 `flex: NaN 1 0%`：
    // 浏览器丢弃整条声明，元素退化成按内容高、不伸展，底部空出一块
    const bad = { a: NaN, b: 0, c: -1, d: Infinity } as unknown as Record<string, number>;
    for (const key of ['a', 'b', 'c', 'd']) {
      expect(flexWith(bad)(key, false, 2)).toBe('1');
    }
  });

  it('比例只保留三位小数，避免拼出 CSS 不认的科学计数法', () => {
    expect(flexWith({ a: 1 / 3 })('a', false, 2)).toBe('0.333 1 0%');
  });
});
