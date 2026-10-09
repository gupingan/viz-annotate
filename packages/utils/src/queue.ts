/**
 * 创建一个带并发控制的异步任务队列。
 *
 * 原理：
 * 1. 维护一个 `active` 计数器，表示当前正在执行的任务数
 * 2. 每次调用 `enqueue` 时，如果 `active < concurrency` 则立即执行
 * 3. 如果 `active >= concurrency`，则创建一个 Promise 挂起等待，
 *    将其 resolve 函数推入 `pending` 队列
 * 4. 任务完成（finally）后 `active--`，然后调用 `next()` 从队列中
 *    取出下一个等待者并 resolve，使其从 await 处恢复执行
 * 5. await 恢复后统一由 `active++` 计数，保证只加一次
 *
 * 原理示例：
 * 并发=2，来了 4 个任务：
 *
 * Task A: active=0 < 2 → active=1 → 执行 ✓
 * Task B: active=1 < 2 → active=2 → 执行 ✓
 * Task C: active=2 >= 2 → 挂起等待...
 * Task D: active=2 >= 2 → 挂起等待...
 *
 * Task A 完成: active-- → active=1 → next() resolve Task C
 * Task C 恢复: active++ → active=2 → 执行 ✓
 *
 * Task B 完成: active-- → active=1 → next() resolve Task D
 * Task D 恢复: active++ → active=2 → 执行 ✓
 *
 *
 * @param concurrency - 最大并发数
 * @returns enqueue 函数，将异步任务加入队列
 */
export function createQueue(concurrency: number) {
  let active = 0;
  const pending: (() => void)[] = [];

  /** 从等待队列中取出下一个任务并激活 */
  function next() {
    if (pending.length === 0 || active >= concurrency) return;
    // 只 resolve，不 active++ —— 让 enqueue 的 await 恢复后统一计数
    pending.shift()!();
  }

  /**
   * 将一个异步任务加入队列。
   * - 若当前并发未满，立即执行
   * - 若已满，则排队等待前序任务完成后再执行
   *
   * @param task - 返回 Promise 的异步函数
   * @returns task 的执行结果
   */
  return async function enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (active >= concurrency) {
      // 并发已满：挂起，等待 next() resolve
      await new Promise<void>(resolve => pending.push(resolve));
    }
    active++;
    try {
      return await task();
    } finally {
      active--;
      next();
    }
  };
}
