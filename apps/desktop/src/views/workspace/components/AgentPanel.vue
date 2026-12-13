<script setup lang="ts">
/**
 * Agent 面板。
 *
 * 盖在右侧区上而不是挤开它：右侧区照常布局，面板浮在上面，关掉就回到原样。
 * 宽度记在 settings 的 `workspace.panel.agentWidth`，与左右侧区同等待遇。
 */
import { computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@viz-annotate/ui';
import { startTrackedDrag, useToast } from '@viz-annotate/composables';
import { Icon } from '@/components/icons';
import AgentReasoningControl from './AgentReasoningControl.vue';
import { useAgentStore, type AgentTab } from '@/stores/agent';
import { useAppStore } from '@/stores/app';
import AgentSessionTab from './AgentSessionTab.vue';
import AgentModelTab from './AgentModelTab.vue';
import AgentPermissionTab from './AgentPermissionTab.vue';
import AgentToolsTab from './AgentToolsTab.vue';
import AgentLogTab from './AgentLogTab.vue';

const { t } = useI18n();
const agent = useAgentStore();
const appStore = useAppStore();
const toast = useToast();

/** 头部就地换模型。同一个不用再写一遍盘 */
function switchModel(id: string) {
  if (agent.config?.activeModel === id) return;
  void agent.setActiveModel(id).catch(e => {
    console.error('[agent] 换模型失败:', e);
    toast.error(String(e));
  });
}

/** 头部就地改力度：只动这一个字段，立即写盘 */
function patchActive(patch: { effort?: string; thinking?: boolean }) {
  const id = agent.config?.activeModel;
  if (!id) return;
  void agent.patchModel(id, patch).catch(e => {
    console.error('[agent] 改力度失败:', e);
    toast.error(String(e));
  });
}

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
function onResize(e: PointerEvent) {
  const startX = e.clientX;
  const startWidth = width.value;

  startTrackedDrag(e, {
    cursor: 'col-resize',
    onMove: ev => {
      appStore.settings.workspace.panel.agentWidth = Math.min(
        MAX_WIDTH,
        Math.max(MIN_WIDTH, startWidth + (startX - ev.clientX)),
      );
    },
    onEnd: () => void appStore.persistSettings(),
  });
}

function resetWidth() {
  appStore.settings.workspace.panel.agentWidth = DEFAULT_WIDTH;
  void appStore.persistSettings();
}

/** 配置读一次，四个页签都从 store 取 */
onMounted(() => {
  void agent.loadConfig();
});

/**
 * 工具清单每次打开都重取。
 *
 * 面板是 v-show，挂载只发生一次，只在那时取的话，后端还没起来或换过版本，
 * 这一份就永远停在旧的上。
 */
watch(
  () => agent.panelVisible,
  visible => {
    if (visible) void agent.loadTools();
  },
  { immediate: true },
);

const tabs = computed(() => [
  { value: 'session', label: t('agent.tabs.session') },
  { value: 'model', label: t('agent.tabs.model') },
  { value: 'permission', label: t('agent.tabs.permission') },
  { value: 'tools', label: t('agent.tabs.tools') },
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
      class="resize-handle resize-handle-v absolute inset-y-0 left-0"
      @pointerdown="onResize"
      @dblclick="resetWidth"
    />

    <div class="flex min-w-0 flex-1 flex-col pl-[2px]">
      <div class="flex h-8 shrink-0 items-center gap-1 px-2">
        <span class="shrink-0 text-[12px] font-semibold">{{ t('agent.title') }}</span>
        <!-- 就地换模型：字体比标题小一档，不带边框，只在悬停时浮出手感 -->
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              class="h-6 min-w-0 shrink justify-start gap-1 border border-transparent px-1 text-[10px] font-normal text-muted-foreground hover:border-border hover:bg-hover hover:text-foreground"
              :title="agent.activeModel?.name ?? t('agent.noModel')"
              :aria-label="t('agent.switchModel')"
            >
              <span class="min-w-0 truncate">{{ agent.activeModel?.name ?? t('agent.noModel') }}</span>
              <Icon name="chevron-down" :size="10" class="shrink-0 opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-[220px]">
            <DropdownMenuLabel>{{ t('agent.model.list') }}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              v-for="m in agent.config?.models ?? []"
              :key="m.id"
              class="flex items-center gap-1.5 text-[11px]"
              @click="switchModel(m.id)"
            >
              <Icon
                name="check"
                :size="11"
                class="shrink-0"
                :class="agent.config?.activeModel === m.id ? 'opacity-100' : 'opacity-0'"
              />
              <span class="min-w-0 flex-1 truncate" :title="m.name">{{ m.name }}</span>
              <span class="shrink-0 text-[10px] text-muted-foreground">{{ m.dialect }}</span>
            </DropdownMenuItem>
            <!-- 换完模型可直接改「想多久」，不必绕到模型页再保存一次 -->
            <template v-if="agent.activeModel">
              <DropdownMenuSeparator />
              <div class="px-2 py-1.5" @click.stop>
                <AgentReasoningControl
                  compact
                  :dialect="agent.activeModel.dialect"
                  :effort="agent.activeModel.effort"
                  :thinking="agent.activeModel.thinking"
                  @update:effort="v => patchActive({ effort: v })"
                  @update:thinking="v => patchActive({ thinking: v })"
                />
              </div>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
        <div class="flex-1"></div>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 min-w-6 shrink-0 border border-transparent px-1 text-[11px] text-muted-foreground hover:border-border hover:bg-hover hover:text-foreground"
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
            class="h-6 px-2 text-[11px]"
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
        <TabsContent value="tools" class="min-h-0 flex-1 overflow-hidden">
          <AgentToolsTab />
        </TabsContent>
        <TabsContent value="log" class="min-h-0 flex-1 overflow-hidden">
          <AgentLogTab />
        </TabsContent>
      </Tabs>
    </div>
  </div>
</template>
