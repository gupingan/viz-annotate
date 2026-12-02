// @vitest-environment happy-dom
import { createApp, defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@viz-annotate/i18n';
import type { LabelDef } from '@viz-annotate/types';
import LabelSearchOverlay from '../LabelSearchOverlay.vue';

const labels: LabelDef[] = [
  { id: 'a', name: 'cat', color: '#f00' },
  { id: 'b', name: 'dog', color: '#0f0' },
  { id: 'c', name: 'bus', color: '#00f' },
];

const hosts: HTMLElement[] = [];

beforeAll(() => {
  // happy-dom 不实现滚动，键盘定位那一步会调它
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  hosts.splice(0).forEach(h => h.remove());
});

function mount(activeLabelId = 'a') {
  const picked: string[] = [];
  let closed = 0;
  const host = document.createElement('div');
  document.body.appendChild(host);
  hosts.push(host);
  createApp(
    defineComponent({
      setup: () => () =>
        h(LabelSearchOverlay, {
          labels,
          activeLabelId,
          onSelect: (id: string) => picked.push(id),
          onClose: () => (closed += 1),
        }),
    }),
  )
    .use(i18n)
    .mount(host);

  return {
    host,
    rows: () => Array.from(host.querySelectorAll<HTMLElement>('.cursor-pointer')),
    /** hover:bg-hover 里也含 bg-hover，按整词判 */
    has: (i: number, cls: string) =>
      (host.querySelectorAll<HTMLElement>('.cursor-pointer')[i]?.className ?? '')
        .split(/\s+/)
        .includes(cls),
    input: () => host.querySelector('input') as HTMLInputElement,
    key: async (k: string) => {
      host
        .querySelector('input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      await nextTick();
    },
    picked,
    closed: () => closed,
  };
}

describe('标签快搜浮层', () => {
  it('方向键把高亮移到下一行，用的是与面板底色不同的 bg-hover', async () => {
    const m = mount('c');
    expect(m.has(0, 'bg-hover')).toBe(true);

    await m.key('ArrowDown');
    expect(m.has(0, 'bg-hover')).toBe(false);
    expect(m.has(1, 'bg-hover')).toBe(true);
    // bg-muted 与 --card 同值，套上去等于没高亮
    expect(m.has(1, 'bg-muted')).toBe(false);
  });

  it('选中行正好是当前标签时只留一种底色', async () => {
    const m = mount('b');
    await m.key('ArrowDown');
    expect(m.has(1, 'bg-primary/15')).toBe(true);
    expect(m.has(1, 'bg-hover')).toBe(false);
  });

  it('上方向键停在第一行，回车选中的是高亮那条', async () => {
    const m = mount('c');
    await m.key('ArrowUp');
    await m.key('ArrowDown');
    await m.key('Enter');
    expect(m.picked).toEqual(['b']);
    expect(m.closed()).toBe(1);
  });
});
