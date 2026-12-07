<script setup lang="ts">
/**
 * 工具清单。
 *
 * 声明只有后端 `llm/tools.rs` 那一份，界面读它，不另抄一遍：加了工具这里自动跟着走，
 * 描述也不会跟模型看到的漂移。
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { AGENT_PERMISSION_DEFS } from '@viz-annotate/types';
import { useAgentStore } from '@/stores/agent';

const { t } = useI18n();
const agent = useAgentStore();

/** 权限键 → 界面名与档位，取自权限矩阵那一份定义 */
const permissionMeta = computed(() => {
  const out = new Map<string, { label: string; level: string }>();
  for (const def of AGENT_PERMISSION_DEFS) {
    out.set(def.key, { label: t(`agent.permissions.${def.key}.label`), level: def.level });
  }
  return out;
});

const rows = computed(() =>
  agent.tools.map(tool => {
    const meta = tool.permission ? permissionMeta.value.get(tool.permission) : undefined;
    return {
      ...tool,
      level: meta?.level ?? 'L0',
      scope: meta?.label ?? t('agent.permissions.readonly.label'),
    };
  }),
);

/**
 * 说明超过三行才给展开。
 *
 * 按字符数近似：面板常见宽度下，一行放得下 55~60 个英文字符。
 */
const LONG = 170;
const open = ref(new Set<string>());

function toggle(name: string) {
  const next = new Set(open.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  open.value = next;
}

/** 点档位标记跳到权限页：想知道这件要不要问人，去那儿翻开关 */
function goPermissions() {
  agent.activeTab = 'permission';
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1 p-2">
    <p class="m-0 shrink-0 text-[11px] text-muted-foreground">{{ t('agent.tools.hint') }}</p>

    <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      <div
        v-for="row in rows"
        :key="row.name"
        class="group/tool relative shrink-0 rounded-md border border-border px-2 py-1.5"
      >
        <div class="flex items-center gap-1.5">
          <code class="min-w-0 flex-1 truncate font-mono text-[11px] font-medium">{{ row.name }}</code>
          <button
            type="button"
            class="tap shrink-0 rounded border px-1 text-[10px] text-muted-foreground hover:border-border hover:text-foreground"
            :class="row.permission ? 'border-primary/30 text-primary' : 'border-border'"
            :title="
              row.permission ? t('agent.tools.openPermissions') : t('agent.permissions.readonly.hint')
            "
            @click="goPermissions"
          >
            {{ row.level }} · {{ row.scope }}
          </button>
        </div>
        <p
          class="m-0 mt-1 whitespace-pre-wrap break-words text-[11px] leading-snug text-muted-foreground"
          :class="row.description.length > LONG && !open.has(row.name) && 'clamp-lines'"
        >
          {{ row.description }}
        </p>
        <!-- 展开按钮贴在正文右下角，与会话里超长消息同一个位置；悬停才现 -->
        <button
          v-if="row.description.length > LONG"
          type="button"
          class="tap absolute bottom-1 right-1 rounded bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/tool:opacity-100 group-focus-within/tool:opacity-100"
          @click="toggle(row.name)"
        >
          {{ open.has(row.name) ? t('agent.fold') : t('agent.unfold') }}
        </button>
      </div>

      <p v-if="!rows.length" class="m-0 py-3 text-[11px] text-muted-foreground">
        {{ t('agent.tools.empty') }}
      </p>
    </div>

    <p class="m-0 shrink-0 text-[10px] leading-snug text-muted-foreground">
      {{ t('agent.tools.count', { count: rows.length }) }}
    </p>
  </div>
</template>
