import { toRaw } from 'vue';

/**
 * 复制一份纯数据出来。
 *
 * `structuredClone` 认不出 Vue 的响应式代理，拿到 `[object Object]` 直接抛
 * `DataCloneError`；`toRaw` 只脱最外层，嵌套的代理还留在里面。走 JSON 往返，
 * 对标注这类纯数据是精确的，也不受任何一层代理影响。
 */
export function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(toRaw(value) ?? null)) as T;
}
