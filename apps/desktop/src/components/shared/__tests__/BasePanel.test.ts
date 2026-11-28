// @vitest-environment happy-dom
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import BasePanel from '../BasePanel.vue';

const hosts: HTMLElement[] = [];

function mount() {
  const collapsed = ref(false);
  const host = document.createElement('div');
  document.body.appendChild(host);
  hosts.push(host);
  createApp(
    defineComponent({
      setup: () => () =>
        h(
          BasePanel,
          {
            title: 'T',
            collapsible: true,
            collapsed: collapsed.value,
            'onUpdate:collapsed': (v: boolean) => {
              collapsed.value = v;
            },
          },
          { default: () => h('div', { class: 'body-probe' }, 'body') },
        ),
    }),
  ).mount(host);

  return {
    host,
    /** 折叠动画那一格：grid 容器，行高在 1fr 与 0fr 之间过渡 */
    cell: () => host.querySelector('.grid') as HTMLElement,
    set: async (v: boolean) => {
      collapsed.value = v;
      await nextTick();
    },
  };
}

afterEach(() => {
  hosts.splice(0).forEach(h => h.remove());
});

describe('BasePanel 折叠', () => {
  it('展开态占满剩余高度，收起态行高归零', async () => {
    const { cell, set } = mount();

    expect(cell().className).toContain('grid-rows-[1fr]');
    expect(cell().className).toContain('flex-1');

    await set(true);
    // 收起时必须是 0fr 且不再 flex-1：容器改成内容高，0fr 才有可过渡的终点
    expect(cell().className).toContain('grid-rows-[0fr]');
    expect(cell().className).not.toContain('flex-1');

    await set(false);
    expect(cell().className).toContain('grid-rows-[1fr]');
    expect(cell().className).toContain('flex-1');
  });

  it('收起时内容仍挂载，只是不可见也不可聚焦', async () => {
    const { host, set } = mount();
    await set(true);

    const clip = host.querySelector('.body-probe')?.parentElement?.parentElement as HTMLElement;
    expect(host.querySelector('.body-probe')).not.toBeNull();
    expect(clip.className).toContain('invisible');
    expect(clip.className).toContain('opacity-0');
  });

  it('点标题栏切换折叠', async () => {
    const { host, cell } = mount();
    // 点击落在标题文字那一格上，不是整条 header：handler 挂在里层
    (host.querySelector('.group') as HTMLElement).click();
    await nextTick();
    expect(cell().className).toContain('grid-rows-[0fr]');
  });
});
