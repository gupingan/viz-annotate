// @vitest-environment happy-dom
import { createApp, defineComponent, h, nextTick, ref, TransitionGroup } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { MOTION_LIST } from '../motion';

const hosts: HTMLElement[] = [];

afterEach(() => {
  hosts.splice(0).forEach(h => h.remove());
});

describe('MOTION_LIST 离场', () => {
  it('脱离文档流前把位置钉成内联样式，不靠 absolute 类', async () => {
    const ids = ref(['a', 'b']);
    const host = document.createElement('div');
    document.body.appendChild(host);
    hosts.push(host);
    createApp(
      defineComponent({
        setup: () => () =>
          h(TransitionGroup, { ...MOTION_LIST, class: 'relative' }, () =>
            ids.value.map(id => h('div', { key: id, class: 'relative row', 'data-id': id }, id)),
          ),
      }),
    ).mount(host);

    const leaving = host.querySelector('[data-id="a"]') as HTMLElement;
    // happy-dom 不做布局，偏移量自己给
    Object.defineProperty(leaving, 'offsetLeft', { value: 12 });
    Object.defineProperty(leaving, 'offsetTop', { value: 40 });
    Object.defineProperty(leaving, 'offsetWidth', { value: 280 });
    Object.defineProperty(leaving, 'offsetHeight', { value: 96 });

    ids.value = ['b'];
    await nextTick();

    expect(leaving.style.position).toBe('absolute');
    expect(leaving.style.left).toBe('12px');
    expect(leaving.style.top).toBe('40px');
    expect(leaving.style.width).toBe('280px');
    expect(leaving.style.height).toBe('96px');
    // 行自带的 relative 类压不过内联样式
    expect(leaving.classList.contains('relative')).toBe(true);
    expect(MOTION_LIST.leaveActiveClass).not.toContain('absolute');
  });
});
