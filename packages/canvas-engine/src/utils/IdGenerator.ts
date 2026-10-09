/**
 * ID 生成器。
 *
 * 提供两种 ID：
 * 1. 实例 ID（自增整数）—— 用于 Node._id，场景图内部标识
 * 2. 颜色 Key（24-bit hex）—— 用于 HitCanvas 命中检测的颜色编码
 */

// 实例计数器
let _instanceCounter = 0;

/** 生成唯一的自增实例 ID */
export function nextInstanceId(): number {
  return ++_instanceCounter;
}

/** 生成唯一的 6 位 hex 颜色 key（用于 HitCanvas 命中检测） */
export function nextColorKey(): string {
  const id = nextInstanceId();
  return '#' + (id & 0xffffff).toString(16).padStart(6, '0');
}

/** 重置计数器（仅用于测试） */
export function _resetIdCounter(): void {
  _instanceCounter = 0;
}
