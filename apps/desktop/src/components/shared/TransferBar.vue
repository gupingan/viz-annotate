<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { useToast } from '@viz-annotate/composables';
import type { TransferDirection } from '@viz-annotate/types';
import type { TransferJobView } from '@/stores/transfer';
import { useTransferStore } from '@/stores/transfer';
import { useAgentStore } from '@/stores/agent';
import { useAppStore } from '@/stores/app';

/**
 * 传输进度的全局指示：标题栏下沿一条细进度条，右上角一个可点的角标。
 *
 * 传输在后台跑，关掉云管理弹窗也照跑，所以进度与收尾汇总都不能只活在弹窗里。
 */
const { t } = useI18n();
const toast = useToast();
const transfer = useTransferStore();
const agent = useAgentStore();
const appStore = useAppStore();
const route = useRoute();

/**
 * Agent 面板停在右侧、层级比角标低，角标压在它的标题行上会整块盖掉关闭 ×。
 * 面板开着时角标与选单都让开一个面板宽。
 *
 * 只在项目路由让：panelVisible 是内存态，带着它回首页会凭空白让出一段。
 */
const badgeRight = computed(() =>
  agent.panelVisible && route.name === 'project'
    ? `${12 + (appStore.settings.workspace.panel.agentWidth ?? 360)}px`
    : undefined,
);

/** 多项目同时传输时列出它们的面板 */
const panel = ref(false);

onMounted(() => {
  void transfer.init();
});

watch(
  () => transfer.finished.at(-1),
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
  },
);

// 没得可挑就收起来，否则下次开任务它会自己弹回来
watch(
  () => transfer.active.length,
  n => {
    if (n === 0) panel.value = false;
  },
);

const overall = computed(() => transfer.overall);

const percent = computed(() => {
  const o = overall.value;
  if (!o || o.bytesTotal === 0) return 0;
  return Math.min(100, (o.bytes / o.bytesTotal) * 100);
});

/**
 * 点角标。只有一个在跑时不必挑，多个才列出来选。
 */
function onBadgeClick() {
  const list = transfer.active;
  if (list.length === 1) {
    const only = list[0];
    if (only) openProject(only);
    return;
  }
  panel.value = !panel.value;
}

function openProject(job: TransferJobView) {
  panel.value = false;
  transfer.openFor = { id: job.project, name: job.projectName };
}

function directionLabel(d: TransferDirection): string {
  return d === 'upload' ? t('home.cloud.transferUploading') : t('home.cloud.transferDownloading');
}

function jobPercent(done: number, total: number): number {
  return total > 0 ? Math.min(100, (done / total) * 100) : 0;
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
        class="h-full w-full origin-left bg-primary transition-transform duration-slow ease-standard"
        :style="{ transform: `scaleX(${percent / 100})` }"
      />
    </div>
    <button
      type="button"
      class="tap fixed top-11 right-3 z-[45] flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm hover:bg-hover"
      :title="t('home.cloud.barHint')"
      :style="{ right: badgeRight }"
      @click="onBadgeClick"
    >
      <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
      {{ t('home.cloud.barLabel', { count: overall.count }) }}
      <span class="font-mono">
        {{ overall.files }} / {{ overall.filesTotal }} · {{ formatBytes(overall.bytes) }} /
        {{ formatBytes(overall.bytesTotal) }}
      </span>
    </button>

    <!-- 多项目时的选单。角标 z-[45]，垫片压在它下面，点角标才收得掉 -->
    <template v-if="panel && transfer.active.length > 0">
      <div class="fixed inset-0 z-[44]" @click="panel = false" />
      <div
        class="fixed right-3 top-[3.15rem] z-[46] flex w-[19rem] flex-col gap-1 rounded-md border bg-card p-1 shadow-md"
        :style="{ right: badgeRight }"
      >
        <p class="px-2 py-1 text-[11px] text-muted-foreground">
          {{ t('home.cloud.barJobs') }}
        </p>
        <button
          v-for="j in transfer.active"
          :key="j.id"
          type="button"
          class="flex flex-col gap-1 rounded-sm px-2 py-1.5 text-left hover:bg-muted"
          :title="t('home.cloud.barHint')"
          @click="openProject(j)"
        >
          <span class="flex items-center justify-between gap-2 text-xs">
            <span class="truncate font-medium">{{ j.projectName }}</span>
            <span class="shrink-0 text-[11px] text-muted-foreground">
              {{ directionLabel(j.direction) }}
            </span>
          </span>
          <span class="h-1 overflow-hidden rounded-full bg-muted">
            <span
              class="block h-full w-full origin-left rounded-full bg-primary transition-transform duration-slow ease-standard"
              :style="{
                transform: `scaleX(${jobPercent(j.progress?.bytes ?? 0, j.progress?.bytesTotal ?? 0) / 100})`,
              }"
            />
          </span>
          <span class="font-mono text-[10px] text-muted-foreground">
            {{ j.progress?.files ?? 0 }} / {{ j.progress?.filesTotal ?? 0 }} ·
            {{ formatBytes(j.progress?.bytes ?? 0) }} /
            {{ formatBytes(j.progress?.bytesTotal ?? 0) }}
          </span>
        </button>
      </div>
    </template>
  </template>
</template>
