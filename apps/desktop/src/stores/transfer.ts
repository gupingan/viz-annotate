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

/** 一个任务在前端的镜像 */
export interface TransferJobView {
  id: string;
  project: string;
  direction: TransferDirection;
  progress: TransferProgress | null;
  /** 文件名 → 下场 */
  items: Record<string, TransferItemState>;
  done: TransferDone | null;
}

/**
 * 图片传输的全局状态。
 *
 * 传输在 Rust 侧后台跑，前端只收事件。弹窗关掉不影响任务，所以状态挂在
 * 全局而不是弹窗里，顶部进度条与云管理弹窗读的是同一份。
 */
export const useTransferStore = defineStore('transfer', () => {
  const jobs = ref<Record<string, TransferJobView>>({});

  /** 云管理弹窗要开给哪个项目，空串即关着 */
  const openFor = ref('');

  /** 刚收尾的任务，弹一次汇总就清掉。挂在全局，弹窗关着也要报 */
  const lastDone = ref<TransferDone | null>(null);

  let listening = false;

  /** 订阅传输事件。重复调用只订一次 */
  async function init(): Promise<void> {
    if (listening) return;
    listening = true;

    await listen<TransferProgress>('transfer-progress', e => {
      const job = jobs.value[e.payload.jobId];
      if (!job) return;
      job.progress = e.payload;
    });

    await listen<TransferItemEvent>('transfer-item', e => {
      const job = jobs.value[e.payload.jobId];
      if (!job) return;
      job.items[e.payload.name] = e.payload.state;
    });

    await listen<TransferDone>('transfer-done', e => {
      const job = jobs.value[e.payload.jobId];
      if (!job) return;
      job.done = e.payload;
      job.progress = null;
      lastDone.value = e.payload;
    });
  }

  /** 任务开始了，先把镜像立起来，否则事件到了没人接 */
  function begin(id: string, project: string, direction: TransferDirection, names: string[]): void {
    const items: Record<string, TransferItemState> = {};
    for (const name of names) items[name] = { kind: 'pending' };
    // 上一批收尾的在这里让位，不然镜像会一路堆下去
    for (const key of Object.keys(jobs.value)) {
      if (jobs.value[key]?.done) delete jobs.value[key];
    }
    jobs.value[id] = { id, project, direction, progress: null, items, done: null };
  }

  /** 换上后端给的现状。弹窗重开时用它把进度条补回原样 */
  function adopt(project: string, id: string, direction: TransferDirection): void {
    if (jobs.value[id]) return;
    jobs.value[id] = { id, project, direction, progress: null, items: {}, done: null };
  }

  function drop(id: string): void {
    delete jobs.value[id];
  }

  /** 汇总报过就清掉 */
  function dismissDone(): void {
    lastDone.value = null;
  }

  /** 还在跑的任务 */
  const active = computed(() => Object.values(jobs.value).filter(j => !j.done));

  /** 跑完还没被清掉的任务，弹窗用它显示汇总 */
  const settled = computed(() => Object.values(jobs.value).filter(j => j.done));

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
    lastDone,
    active,
    settled,
    overall,
    init,
    begin,
    adopt,
    drop,
    dismissDone,
    jobOf,
  };
});
