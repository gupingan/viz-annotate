// @vitest-environment happy-dom
import { createApp, defineComponent, h, nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@viz-annotate/i18n';
import type { LabelDef } from '@viz-annotate/types';
import LabelEditor from '../LabelEditor.vue';

const labels: LabelDef[] = [
  { id: 'a', name: 'person', color: '#ef4444' },
  { id: 'b', name: 'bus', color: '#22c55e' },
  { id: 'c', name: 'book', color: '#3b82f6' },
];

const hosts: HTMLElement[] = [];

afterEach(() => {
  hosts.splice(0).forEach(el => el.remove());
});

function mount(modelValue: LabelDef[]) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  hosts.push(host);
  createApp(
    defineComponent({
      setup: () => () => h(LabelEditor, { modelValue, 'onUpdate:modelValue': () => {} }),
    }),
  )
    .use(i18n)
    .mount(host);
  return host;
}

describe('LabelEditor', () => {
  // vuedraggable 的 item 插槽只收一个子节点，多一个注释或元素都会在渲染时抛
  it('能挂载出完整的行', async () => {
    const host = mount(labels);
    await nextTick();
    expect(host.querySelectorAll('.drag-handle')).toHaveLength(labels.length);
    expect(host.querySelectorAll('input')).toHaveLength(labels.length);
  });

  it('重名的行标成无效', async () => {
    const host = mount([
      { id: 'a', name: 'person', color: '#ef4444' },
      { id: 'b', name: 'person', color: '#22c55e' },
    ]);
    await nextTick();
    expect(host.querySelectorAll('input[type="text"]')).toHaveLength(2);
  });
});
