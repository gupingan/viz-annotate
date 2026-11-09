import { computed, ref } from 'vue';

/** 锁住的图片文件名。会话级，不落盘：任务跑完就散。 */
const lockedNames = ref<Set<string>>(new Set());

/**
 * 任务进行中的图片锁。
 *
 * 锁的是「这张图正在被谁动」，不是归属。锁住的图不许再改：画布蒙上一层，
 * 输入拦掉，免得任务跑到一半被人插一手，收尾时分不清哪条改动是谁的。
 * 只锁参与任务的图，别的图照常编辑。
 */
export function useTaskLock() {
  const locked = computed(() => [...lockedNames.value]);

  function lock(filenames: readonly string[]) {
    if (filenames.length === 0) return;
    const next = new Set(lockedNames.value);
    for (const n of filenames) next.add(n);
    lockedNames.value = next;
  }

  function unlock(filenames: readonly string[]) {
    if (filenames.length === 0) return;
    const next = new Set(lockedNames.value);
    for (const n of filenames) next.delete(n);
    lockedNames.value = next;
  }

  /**
   * 锁着跑一段异步工作，跑完无论成败都解锁。
   *
   * 单独调 lock/unlock 要自己记得在 finally 里放，漏一处就永久锁死。
   */
  async function withLock<T>(filenames: readonly string[], run: () => Promise<T>): Promise<T> {
    lock(filenames);
    try {
      return await run();
    } finally {
      unlock(filenames);
    }
  }

  return {
    locked,
    isLocked: (filename: string) => lockedNames.value.has(filename),
    lock,
    unlock,
    withLock,
  };
}
