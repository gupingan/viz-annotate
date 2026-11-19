// @vitest-environment happy-dom
import { createApp, h, ref } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import Input from '../input/Input.vue';
import Textarea from '../textarea/Textarea.vue';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * 挂真的组件，不是裸元素。
 *
 * 裸元素测过是好的，出问题的是「ref 到底有没有绑上、监听有没有装上」这一层，
 * 只有挂真组件才验得到。
 */
function mountComponent(component: unknown, tag: 'input' | 'textarea') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const model = ref('');
  const app = createApp({
    setup: () => () =>
      h(component as never, {
        modelValue: model.value,
        'onUpdate:modelValue': (v: unknown) => {
          model.value = String(v);
        },
      }),
  });
  app.mount(host);
  return { el: host.querySelector(tag) as Field, model, unmount: () => app.unmount() };
}

function type(el: Field, text: string) {
  for (const ch of text) {
    const opts = { inputType: 'insertText', data: ch, bubbles: true, cancelable: true };
    el.dispatchEvent(new InputEvent('beforeinput', opts));
    el.value += ch;
    el.dispatchEvent(new InputEvent('input', opts));
  }
}

/** 按 n 次退格 */
function backspace(el: Field, n: number) {
  for (let i = 0; i < n; i++) {
    const opts = { inputType: 'deleteContentBackward', bubbles: true, cancelable: true };
    el.dispatchEvent(new InputEvent('beforeinput', opts));
    el.value = el.value.slice(0, -1);
    el.dispatchEvent(new InputEvent('input', opts));
  }
}

function pressUndo(el: Field) {
  const event = new KeyboardEvent('keydown', {
    key: 'z',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  el.dispatchEvent(event);
  return event;
}

function pressRedo(el: Field) {
  el.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }),
  );
}

const cases = [
  { name: 'Input', component: Input, tag: 'input' as const },
  { name: 'Textarea', component: Textarea, tag: 'textarea' as const },
];

describe.each(cases)('$name 上的撤销按框隔离', ({ component, tag }) => {
  let cleanup: (() => void) | null = null;
  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = '';
  });

  it('敲进去的字撤得掉，重做得回来', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'abc');

    expect(pressUndo(el).defaultPrevented).toBe(true);
    expect(el.value).toBe('');
    pressRedo(el);
    expect(el.value).toBe('abc');
  });

  it('一次退一个词', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'hello world');

    pressUndo(el);
    expect(el.value).toBe('hello ');
  });

  it('连着删的字一次撤回来，不用一个字一下', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'hello');
    backspace(el, 3);
    expect(el.value).toBe('he');

    pressUndo(el);
    expect(el.value).toBe('hello');
  });

  it('删几个字再打字，撤两次：先退打的字，删掉的跟着复原', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'hello');
    backspace(el, 3);
    type(el, 'xy');
    expect(el.value).toBe('hexy');

    pressUndo(el);
    expect(el.value).toBe('he');
    pressUndo(el);
    expect(el.value).toBe('hello');
  });

  it('v-model 回填过的值，撤不回上一次的', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'abc');

    // 外部写值不发 input 事件
    el.value = '';

    pressUndo(el);
    expect(el.value).toBe('');
  });

  it('外部清空之后接着打字，撤销只退新敲的，不会连旧的一起退掉', () => {
    const { el, unmount } = mountComponent(component, tag);
    cleanup = unmount;
    type(el, 'abc');
    el.value = '';
    type(el, 'xy');
    expect(el.value).toBe('xy');

    pressUndo(el);
    expect(el.value).toBe('');
    // 旧的 abc 已经作废，不该再撤回来
    expect(pressUndo(el).defaultPrevented).toBe(true);
    expect(el.value).toBe('');
  });

  it('两个框互不抢占', () => {
    const a = mountComponent(component, tag);
    const b = mountComponent(component, tag);
    cleanup = () => {
      a.unmount();
      b.unmount();
    };
    type(a.el, 'aaa');
    type(b.el, 'bbb');

    pressUndo(a.el);
    expect(a.el.value).toBe('');
    expect(b.el.value).toBe('bbb');

    pressUndo(b.el);
    expect(b.el.value).toBe('');
    expect(a.el.value).toBe('');
  });
});
