<script setup lang="ts">
/**
 * 审计日志。
 *
 * 工具调用在会话消息里，权限判定、回滚、配置改动记在审计里，
 * 两条来源按时间合在一起看。日志跟着会话走，换会话就换一批。
 *
 * 列表走虚拟滚动，行高必须一致，所以「看全文」不把行撑高，
 * 而是开一块固定高度的详情栏：审计只增不减，撑高的做法在长会话里会先卡。
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Badge, Button } from '@viz-annotate/ui';
import { useToast, useVirtualRange } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { useAgentStore, type AgentLogRow } from '@/stores/agent';
import { decodeError } from '@/api/invoke';
import { Icon } from '@/components/icons';

const { t } = useI18n();
const agent = useAgentStore();
const toast = useToast();

/** 新的在上面：日志是流水，人在看的总是最新那条 */
const rows = computed<AgentLogRow[]>(() => [...agent.logRows].reverse());

const scroller = ref<HTMLElement | null>(null);
const {
  rows: virtualRows,
  padTop,
  padBottom,
  onScroll,
  rowAttrs: virtualAttrs,
} = useVirtualRange(scroller, rows);

/** 行上的标记属性名与虚拟列表那份同源，别在这儿再写一遍字符串 */
const rowAttrs = { ...virtualAttrs, 'data-log-row': '' };

/**
 * 列表是反过来的新在前，来一条新记录所有下标都会后移，按下标记选中会让
 * 正看着的详情悄悄换成另一条，所以按行身份记。uid 由 store 给，
 * `at` 单独不够：同一轮的几条工具调用与权限判定共用一个时间戳。
 */
const picked = ref<string | null>(null);
const detail = computed(() =>
  picked.value === null ? null : (rows.value.find(r => r.uid === picked.value) ?? null),
);

function textOf(row: AgentLogRow): string {
  return decodeError(row.detail) || t('agent.log.noDetail');
}

function timeOf(iso: string): string {
  if (!iso) return '';
  return formatDateTime(iso, 'time');
}

/** 审计种类有固定几种，工具行直接显示工具名 */
function kindLabel(row: AgentLogRow): string {
  return row.source === 'tool' ? row.kind : t(`agent.log.kind.${row.kind}`);
}

function toggle(row: AgentLogRow) {
  picked.value = picked.value === row.uid ? null : row.uid;
}

async function copyDetail() {
  if (!detail.value) return;
  try {
    await writeText(textOf(detail.value));
    toast.success(t('agent.log.copied'));
  } catch (e) {
    toast.error(String(e));
  }
}

// 换会话就是换一批行，按绝对下标记的选中项不跟着走
watch(
  () => agent.activeSession?.id,
  () => {
    picked.value = null;
  },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1 p-2">
    <div class="flex shrink-0 items-center gap-1.5">
      <p class="m-0 min-w-0 flex-1 text-[11px] text-muted-foreground">{{ t('agent.log.hint') }}</p>
      <span class="shrink-0 text-[10px] text-muted-foreground tabular-nums">{{
        t('agent.log.count', { count: rows.length })
      }}</span>
    </div>

    <!-- 滚动容器保持块级：占位 div 一旦成了 flex 子项会被压没，滚动条长度就错了 -->
    <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @scroll="onScroll">
      <div :style="{ height: `${padTop}px` }" aria-hidden="true" />
      <button
        v-for="row in virtualRows"
        :key="row.item.uid"
        v-bind="rowAttrs"
        type="button"
        class="flex h-[34px] w-full items-center gap-1.5 px-1.5 text-left transition-colors"
        :class="
          picked === row.item.uid
            ? 'border-r-2 border-r-primary bg-primary/10 text-foreground'
            : 'hover:bg-hover active:bg-active'
        "
        :title="t('agent.log.pick')"
        @click="toggle(row.item)"
      >
        <span class="w-[58px] shrink-0 text-[10px] text-muted-foreground tabular-nums">{{
          timeOf(row.item.at)
        }}</span>
        <Badge variant="secondary" class="shrink-0 px-1 text-[10px]">{{
          kindLabel(row.item)
        }}</Badge>
        <span class="min-w-0 flex-1 truncate text-[11px]">{{ textOf(row.item) }}</span>
        <span
          class="size-1.5 shrink-0 rounded-full"
          :class="row.item.ok ? 'bg-primary' : 'bg-destructive'"
          :title="row.item.ok ? t('agent.log.ok') : t('agent.log.failed')"
        ></span>
      </button>
      <div :style="{ height: `${padBottom}px` }" aria-hidden="true" />
      <p v-if="!rows.length" class="m-0 px-1 py-3 text-[11px] text-muted-foreground">
        {{ agent.activeSession ? t('agent.log.empty') : t('agent.log.noSession') }}
      </p>
    </div>

    <!-- 详情栏高度固定：撑来撑去会让列表的滚动位置跳 -->
    <div
      v-if="detail"
      class="flex h-[150px] shrink-0 flex-col gap-1 rounded-md border border-border bg-muted/60 p-2"
    >
      <div class="flex shrink-0 items-center gap-1.5">
        <Badge variant="secondary" class="shrink-0 px-1 text-[10px]">{{ kindLabel(detail) }}</Badge>
        <span v-if="detail.target" class="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">{{
          detail.target
        }}</span>
        <span v-else class="min-w-0 flex-1"></span>
        <Button
          size="sm"
          variant="ghost"
          class="h-5 w-5 shrink-0 p-0 text-muted-foreground hover:text-foreground"
          :title="t('agent.log.copy')"
          @click="copyDetail"
        >
          <Icon name="clipboard-copy" :size="11" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          class="h-5 w-5 shrink-0 p-0 text-muted-foreground hover:text-foreground"
          :title="t('agent.log.closeDetail')"
          @click="picked = null"
        >
          <Icon name="close" :size="11" />
        </Button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <p class="m-0 whitespace-pre-wrap break-words font-mono text-[11px] leading-snug">
          {{ textOf(detail) }}
        </p>
      </div>
    </div>
  </div>
</template>
