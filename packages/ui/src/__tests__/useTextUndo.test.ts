// @vitest-environment happy-dom
import { createApp, defineComponent, h, ref } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { useTextUndo } from '../useTextUndo';

/** 挂一个带 useTextUndo 的输入框，返回 DOM 节点 */
function mountInput() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(
    defineComponent({
      setup() {
        const el = ref<HTMLInputElement>();
        useTextUndo(el);
        return () => h('input', { ref: el });
      },
    }),
  );
  app.mount(host);
  return { input: host.querySelector('input')!, unmount: () => app.unmount() };
}

/** 模拟敲一个字符：先 beforeinput，再改值，再 input */
function type(el: HTMLInputElement, ch: string) {
  const opts = { inputType: 'insertText', data: ch, bubbles: true, cancelable: true };
  el.dispatchEvent(new InputEvent('beforeinput', opts));
  el.value += ch;
  el.dispatchEvent(new InputEvent('input', opts));
}

function typeText(el: HTMLInputElement, text: string) {
  for (const ch of text) type(el, ch);
}

function pressUndo(el: HTMLInputElement) {
  const event = new KeyboardEvent('keydown', {
    key: 'z',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  el.dispatchEvent(event);
  return event;
}

function pressRedo(el: HTMLInputElement) {
  el.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }),
  );
}

describe('useTextUndo', () => {
  let cleanup: (() => void) | null = null;
  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = '';
  });

  it('敲进去的字 Ctrl+Z 撤得掉', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    typeText(input, 'abc');

    pressUndo(input);
    expect(input.value).toBe('');
  });

  it('撤销之后 Ctrl+Y 重做回来', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    typeText(input, 'ab');

    pressUndo(input);
    pressRedo(input);
    expect(input.value).toBe('ab');
  });

  it('Ctrl+Z 被自己接管，不再交给浏览器', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    typeText(input, 'ab');

    expect(pressUndo(input).defaultPrevented).toBe(true);
  });

  it('一个词一次，退一次退掉一个词', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    typeText(input, 'hello world');

    pressUndo(input);
    expect(input.value).toBe('hello ');
    pressUndo(input);
    expect(input.value).toBe('');
  });

  it('外部把值改掉之后，旧历史不再被撤回来', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    typeText(input, 'abc');

    // 外部写值不发 input 事件 —— v-model 回填就是这样
    input.value = '';

    pressUndo(input);
    expect(input.value).toBe('');
  });

  it('没有历史时按 Ctrl+Z 什么都不做，但仍然拦下浏览器', () => {
    const { input, unmount } = mountInput();
    cleanup = unmount;
    input.value = '外部给的';
    const event = pressUndo(input);

    expect(event.defaultPrevented).toBe(true);
    expect(input.value).toBe('外部给的');
  });
});
