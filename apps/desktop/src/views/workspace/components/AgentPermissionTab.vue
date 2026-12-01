<script setup lang="ts">
/**
 * 权限矩阵。
 *
 * L0 只读永远放行，界面上不给开关。L1/L2 每条一个开关，开关的含义是
 * 「免确认」：关着每次问，开着直接做。没有总开关。
 */
import { useI18n } from 'vue-i18n';
import { NumberField, Separator, Switch, Label } from '@viz-annotate/ui';
import { AGENT_PERMISSION_DEFS, type AgentPermissionKey } from '@viz-annotate/types';
import { useToast } from '@viz-annotate/composables';
import { useAgentStore } from '@/stores/agent';

const { t } = useI18n();
const agent = useAgentStore();
const toast = useToast();

/** 开关写盘失败要报错并弹回，不能停在假状态 */
function setPermission(key: AgentPermissionKey, on: boolean) {
  void agent.setPermission(key, on).catch(e => toast.error(String(e)));
}

const rows = AGENT_PERMISSION_DEFS;

/** 行文案按权限键取，键变了这里跟着变，不会漏行 */
function labelOf(key: AgentPermissionKey) {
  return t(`agent.permissions.${key}.label`);
}
function hintOf(key: AgentPermissionKey) {
  return t(`agent.permissions.${key}.hint`);
}

/** 解析不出来的输入 reka 会发 undefined，这种不认，停在原值 */
function setRevertSteps(v: number | undefined) {
  if (v === undefined || !Number.isFinite(v)) return;
  const n = Math.max(1, Math.min(200, Math.round(v)));
  if (n === agent.config?.revertSteps) return;
  void agent.setRevertSteps(n).catch(e => toast.error(String(e)));
}
</script>

<template>
  <div v-if="agent.config" class="flex h-full flex-col gap-0 overflow-y-auto p-2">
    <!-- L0 是只读，不给开关，只说明它永远放行 -->
    <div class="flex flex-col gap-0.5 py-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium">{{ t('agent.permissions.readonly.label') }}</span>
        <span class="text-[11px] text-muted-foreground">{{
          t('agent.permissions.readonly.state')
        }}</span>
      </div>
      <p class="m-0 text-[10px] leading-snug text-muted-foreground">
        {{ t('agent.permissions.readonly.hint') }}
      </p>
    </div>

    <Separator />

    <template v-for="row in rows" :key="row.key">
      <div class="flex flex-col gap-0.5 py-1.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <span
              class="rounded border px-1 text-[10px] leading-4 text-muted-foreground"
              :title="t('agent.permissions.levelHint', { level: row.level })"
              >{{ row.level }}</span
            >
            <span class="truncate text-xs font-medium">{{ labelOf(row.key) }}</span>
          </div>
          <Switch
            :model-value="agent.config.permissions[row.key]"
            @update:model-value="(v: boolean) => setPermission(row.key, v)"
          />
        </div>
        <p class="m-0 text-[10px] leading-snug text-muted-foreground">{{ hintOf(row.key) }}</p>
      </div>
      <Separator />
    </template>

    <div class="flex flex-col gap-1 py-2">
      <Label class="text-[11px] font-medium">{{ t('agent.revertSteps.label') }}</Label>
      <p class="m-0 text-[10px] leading-snug text-muted-foreground">
        {{ t('agent.revertSteps.hint') }}
      </p>
      <NumberField
        :model-value="agent.config.revertSteps"
        :min="1"
        :max="200"
        size="sm"
        class="w-[130px]"
        @update:model-value="setRevertSteps"
      />
    </div>
  </div>
</template>
