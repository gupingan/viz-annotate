<script setup lang="ts">
/**
 * Agent 面板。
 *
 * 盖在右侧区上而不是挤开它：右侧区照常布局，面板浮在上面，关掉就回到原样。
 * 宽度记在 settings 的 `workspace.panel.agentWidth`，与左右侧区同等待遇。
 */
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button, Separator, Tabs, TabsContent, TabsList, TabsTrigger } from '@viz-annotate/ui';
import { useAgentStore, type AgentTab } from '@/stores/agent';
import { useAppStore } from '@/stores/app';
import AgentSessionTab from './AgentSessionTab.vue';
import AgentModelTab from './AgentModelTab.vue';
import AgentPermissionTab from './AgentPermissionTab.vue';
import AgentLogTab from './AgentLogTab.vue';

const { t } = useI18n();
const agent = useAgentStore();
const appStore = useAppStore();

/** 会话里的图片要能点开，交回工作区走它的 selectImage */
const emit = defineEmits<{ (e: 'openImage', index: number): void }>();

const MIN_WIDTH = 280;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 360;

const width = computed(() => appStore.settings.workspace.panel.agentWidth);

const tab = computed({
  get: () => agent.activeTab,
  set: (v: AgentTab) => {
    agent.activeTab = v;
  },
});

/** 拖左边缘改宽度。松手才落盘，拖动过程不写 */
function onResize(e: MouseEvent) {
  e.preventDefault();
  const startX = e.clientX;
  const startWidth = width.value;

  function onMove(ev: MouseEvent) {
    const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + (startX - ev.clientX)));
    appStore.settings.workspace.panel.agentWidth = next;
  }

  function onUp() {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    void appStore.persistSettings();
  }

  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function resetWidth() {
  appStore.settings.workspace.panel.agentWidth = DEFAULT_WIDTH;
  void appStore.persistSettings();
}

/** 配置一次读全，四个页签都从 store 取 */
onMounted(() => {
  void agent.loadConfig();
});

const tabs = computed(() => [
  { value: 'session', label: t('agent.tabs.session') },
  { value: 'model', label: t('agent.tabs.model') },
  { value: 'permission', label: t('agent.tabs.permission') },
  { value: 'log', label: t('agent.tabs.log') },
]);
</script>

<template>
  <div
    class="absolute inset-y-0 right-0 z-30 flex border-l border-border bg-card shadow-[0_0_24px_-8px_rgba(0,0,0,0.35)]"
    :style="{ width: width + 'px' }"
  >
    <!-- 左边缘拖拽条 -->
    <div
      class="absolute inset-y-0 left-0 z-10 w-[4px] cursor-col-resize bg-transparent transition-colors hover:bg-primary/60"
      @mousedown="onResize"
      @dblclick="resetWidth"
    />

    <div class="flex min-w-0 flex-1 flex-col pl-[4px]">
      <div class="flex h-8 shrink-0 items-center gap-1 px-2">
        <span class="text-xs font-semibold">{{ t('agent.title') }}</span>
        <span class="truncate text-[11px] text-muted-foreground">
          {{ agent.activeModel?.name ?? t('agent.noModel') }}
        </span>
        <div class="flex-1"></div>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 min-w-6 border border-transparent px-1 text-xs text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
          :title="t('agent.close')"
          @click="agent.panelVisible = false"
          >×</Button
        >
      </div>
      <Separator />

      <!-- 页签内容不卸载：切回来时草稿、输入到一半的标题都还在 -->
      <Tabs v-model="tab" :unmount-on-hide="false" class="min-h-0 flex-1">
        <TabsList variant="line" class="mx-2 h-7 shrink-0 justify-start">
          <TabsTrigger
            v-for="item in tabs"
            :key="item.value"
            :value="item.value"
            class="h-6 px-2 text-xs"
            >{{ item.label }}</TabsTrigger
          >
        </TabsList>

        <TabsContent value="session" class="min-h-0 flex-1 overflow-hidden">
          <AgentSessionTab @open-image="emit('openImage', $event)" />
        </TabsContent>
        <TabsContent value="model" class="min-h-0 flex-1 overflow-hidden">
          <AgentModelTab />
        </TabsContent>
        <TabsContent value="permission" class="min-h-0 flex-1 overflow-hidden">
          <AgentPermissionTab />
        </TabsContent>
        <TabsContent value="log" class="min-h-0 flex-1 overflow-hidden">
          <AgentLogTab />
        </TabsContent>
      </Tabs>
    </div>
  </div>
</template>
