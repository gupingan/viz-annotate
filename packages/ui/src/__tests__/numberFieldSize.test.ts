// @vitest-environment happy-dom
import { createApp, h } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import NumberField from '../number-field/NumberField.vue';

const hosts: HTMLDivElement[] = [];

/** 挂真组件：属性有没有落到根元素上，只有渲染出来才测得到 */
function mount(props: Record<string, unknown>): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  hosts.push(host);
  createApp({ render: () => h(NumberField as never, props as never) }).mount(host);
  return host.querySelector('[data-slot="number-field"]') as HTMLElement;
}

afterEach(() => {
  hosts.splice(0).forEach(host => host.remove());
});

describe('NumberField 的 size', () => {
  it.each(['stepper', 'split'] as const)('%s 布局把 size 写成 data-size', layout => {
    expect(mount({ layout, size: 'sm', modelValue: 1 }).dataset.size).toBe('sm');
    expect(mount({ layout, modelValue: 1 }).dataset.size).toBe('default');
  });

  it('未声明 size 时按 default 渲染，不是 undefined', () => {
    expect(mount({ modelValue: 1 }).dataset.size).toBe('default');
  });

  it('步进按钮读命名 group 的 size，而不是自身的 data-size', () => {
    const root = mount({ layout: 'stepper', size: 'sm', modelValue: 1 });
    expect(root.className).toContain('group/number-field');
    for (const slot of ['number-field-increment', 'number-field-decrement']) {
      const button = root.querySelector(`[data-slot="${slot}"]`) as HTMLElement;
      expect(button.className).toContain('group-data-[size=sm]/number-field:w-5');
      expect(button.className).not.toContain('data-[size=sm]:w-5');
    }
  });
});
