<script setup lang="ts">
/**
 * 审计日志。
 *
 * 工具调用在会话消息里，权限判定、回滚、配置改动记在审计里，
 * 两条来源按时间合在一起看。日志跟着会话走，换会话就换一批。
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Badge } from '@viz-annotate/ui';
import { useAgentStore, type AgentLogRow } from '@/stores/agent';
import { decodeError } from '@/api/invoke';

const { t } = useI18n();
const agent = useAgentStore();

const rows = computed(() => [...agent.logRows].reverse());

function timeOf(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString();
}

/** 审计种类有固定几种，工具行直接显示工具名 */
function kindLabel(row: AgentLogRow): string {
  return row.source === 'tool' ? row.target || row.kind : t(`agent.log.kind.${row.kind}`);
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1 p-2">
    <p class="m-0 shrink-0 text-[11px] text-muted-foreground">
      {{ t('agent.log.hint') }}
    </p>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        v-for="(row, i) in rows"
        :key="`${row.at}-${i}`"
        class="flex items-start gap-1.5 border-b border-border/50 py-1 last:border-b-0"
      >
        <span class="shrink-0 text-[10px] text-muted-foreground">{{ timeOf(row.at) }}</span>
        <Badge variant="secondary" class="shrink-0 px-1 text-[10px]">{{ kindLabel(row) }}</Badge>
        <div class="min-w-0 flex-1">
          <p class="m-0 break-words text-[11px] leading-snug">
            {{ decodeError(row.detail) || t('agent.log.noDetail') }}
          </p>
          <p
            v-if="row.target && row.source === 'audit'"
            class="m-0 truncate text-[10px] text-muted-foreground"
          >
            {{ row.target }}
          </p>
        </div>
        <Badge :variant="row.ok ? 'secondary' : 'destructive'" class="shrink-0 px-1 text-[10px]">{{
          row.ok ? t('agent.log.ok') : t('agent.log.failed')
        }}</Badge>
      </div>
      <p v-if="!rows.length" class="m-0 text-[11px] text-muted-foreground">
        {{ agent.activeSession ? t('agent.log.empty') : t('agent.log.noSession') }}
      </p>
    </div>
  </div>
</template>
