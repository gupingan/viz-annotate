import { reactive, ref } from 'vue';

import { describe, expect, it } from 'vitest';
import { clonePlain } from '../clonePlain';

/**
 * 拷贝 store 里的东西时踩过的坑：`structuredClone` 拿到 Vue 的响应式代理
 * 会抛 `DataCloneError`，`toRaw` 又只脱最外层。这里把两种输入都钉住。
 */
describe('clonePlain', () => {
  it('把响应式代理复制成纯数据，嵌套也不留代理', () => {
    const source = reactive({
      list: [{ id: 'a', points: [{ x: 1, y: 2 }], nested: { deep: true } }],
    });

    const copy = clonePlain(source);

    expect(copy).toEqual({ list: [{ id: 'a', points: [{ x: 1, y: 2 }], nested: { deep: true } }] });
    // 原型是普通对象，说明代理已经脱掉了
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(copy.list[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(copy.list[0].points[0])).toBe(Object.prototype);
  });

  it('改副本不影响原值', () => {
    const source = reactive({ list: [{ id: 'a', n: 1 }] });

    const copy = clonePlain(source);
    copy.list[0]!.n = 9;

    expect(source.list[0]!.n).toBe(1);
  });

  it('ref 要先解包再拷贝', () => {
    const source = ref({ list: [{ id: 'a' }] });

    expect(clonePlain(source.value)).toEqual({ list: [{ id: 'a' }] });
  });
});
