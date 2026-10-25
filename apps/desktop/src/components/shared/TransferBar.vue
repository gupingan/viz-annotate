<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from '@viz-annotate/composables';
import { useTransferStore } from '@/stores/transfer';

/**
 * 传输进度的全局指示：标题栏下沿一条细进度条，右上角一个可点的角标。
 *
 * 传输在后台跑，关掉云管理弹窗也照跑，所以进度与收尾汇总都不能只活在弹窗里。
 */
const { t } = useI18n();
const toast = useToast();
const transfer = useTransferStore();

onMounted(() => {
  void transfer.init();
});

watch(
  () => transfer.lastDone,
  done => {
    if (!done) return;
    const summary = t('home.cloud.transferDone', {
      done: done.done,
      skipped: done.skipped,
      failed: done.failed.length,
    });
    if (done.failed.length > 0) {
      toast.error(`${summary}\n${done.failed.slice(0, 5).join('\n')}`);
    } else if (done.cancelled) {
      toast.info(
        t('home.cloud.transferCancelled', { done: done.done, failed: done.failed.length }),
      );
    } else {
      toast.success(summary);
    }
    transfer.dismissDone();
  },
);

const overall = computed(() => transfer.overall);

const percent = computed(() => {
  const o = overall.value;
  if (!o || o.bytesTotal === 0) return 0;
  return Math.min(100, (o.bytes / o.bytesTotal) * 100);
});

/** 多个任务时角标打开最早那个 */
function openJob() {
  const first = transfer.active[0];
  if (first) transfer.openFor = first.project;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
</script>

<template>
  <template v-if="overall">
    <!-- 标题栏 h-10，这里贴着它下沿走 -->
    <div class="fixed inset-x-0 top-10 z-[45] h-0.5 bg-muted">
      <div
        class="h-full bg-primary transition-[width] duration-200"
        :style="{ width: `${percent}%` }"
      />
    </div>
    <button
      type="button"
      class="fixed right-3 top-11 z-[45] flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm hover:bg-muted"
      :title="t('home.cloud.barHint')"
      @click="openJob"
    >
      <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
      {{ t('home.cloud.barLabel', { count: overall.count }) }}
      <span class="font-mono">
        {{ overall.files }} / {{ overall.filesTotal }} · {{ formatBytes(overall.bytes) }} /
        {{ formatBytes(overall.bytesTotal) }}
      </span>
    </button>
  </template>
</template>
