import { listen } from '@tauri-apps/api/event';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  TransferDirection,
  TransferDone,
  TransferItemEvent,
  TransferItemState,
  TransferProgress,
} from '@viz-annotate/types';

/** 一个在跑的任务在前端的镜像 */
export interface TransferJobView {
  id: string;
  /** 项目 ID，回后端时用它 */
  project: string;
  /** 项目显示名，只用来在进度条上认人 */
  projectName: string;
  direction: TransferDirection;
  progress: TransferProgress | null;
  /** 文件名 → 下场 */
  items: Record<string, TransferItemState>;
}

/**
 * 图片传输的全局状态。
 *
 * 传输在 Rust 侧后台跑，前端只收事件。弹窗关掉不影响任务，所以状态挂在
 * 全局而不是弹窗里，顶部进度条与云管理弹窗读的是同一份。
 */
export const useTransferStore = defineStore('transfer', () => {
  /** 在跑的任务，按任务号索引。收尾即摘掉 */
  const jobs = ref<Record<string, TransferJobView>>({});

  /** 云管理弹窗要开给哪个项目，null 即关着 */
  const openFor = ref<{ id: string; name: string } | null>(null);

  /**
   * 已收尾的任务，只追加。
   *
   * 消费方盯 `finished.at(-1)` 的身份变化，不读 `job.done`：收尾那一刻任务会从
   * `jobs` 里摘掉，盯 job 的人正好错过。
   */
  const finished = ref<TransferDone[]>([]);

  let listening = false;

  /** 订阅传输事件。重复调用只订一次 */
  async function init(): Promise<void> {
    if (listening) return;
    listening = true;

    await listen<TransferProgress>('transfer-progress', e => {
      const job = jobs.value[e.payload.jobId];
      if (job) job.progress = e.payload;
    });

    await listen<TransferItemEvent>('transfer-item', e => {
      const job = jobs.value[e.payload.jobId];
      if (job) job.items[e.payload.name] = e.payload.state;
    });

    await listen<TransferDone>('transfer-done', e => {
      delete jobs.value[e.payload.jobId];
      finished.value = [...finished.value, e.payload];
    });
  }

  /** 任务开始了，先把镜像立起来，否则事件到了没人接 */
  function begin(
    id: string,
    project: string,
    projectName: string,
    direction: TransferDirection,
    names: string[],
  ): void {
    const items: Record<string, TransferItemState> = {};
    for (const name of names) items[name] = { kind: 'pending' };
    if (finished.value.length > 50) finished.value = finished.value.slice(-50);
    jobs.value[id] = { id, project, projectName, direction, progress: null, items };
  }

  /** 换上后端给的现状。弹窗重开时用它把进度条补回原样 */
  function adopt(
    project: string,
    projectName: string,
    id: string,
    direction: TransferDirection,
  ): void {
    if (jobs.value[id]) return;
    jobs.value[id] = { id, project, projectName, direction, progress: null, items: {} };
  }

  function drop(id: string): void {
    delete jobs.value[id];
  }

  /** 在跑的任务 */
  const active = computed(() => Object.values(jobs.value));

  function jobOf(project: string): TransferJobView | undefined {
    return Object.values(jobs.value).find(j => j.project === project);
  }

  /** 总进度，多任务时按字节合并 */
  const overall = computed(() => {
    const list = active.value;
    if (list.length === 0) return null;
    let bytes = 0;
    let bytesTotal = 0;
    let files = 0;
    let filesTotal = 0;
    for (const j of list) {
      bytes += j.progress?.bytes ?? 0;
      bytesTotal += j.progress?.bytesTotal ?? 0;
      files += j.progress?.files ?? 0;
      filesTotal += j.progress?.filesTotal ?? 0;
    }
    return { bytes, bytesTotal, files, filesTotal, count: list.length };
  });

  return {
    jobs,
    openFor,
    finished,
    active,
    overall,
    init,
    begin,
    adopt,
    drop,
    jobOf,
  };
});
