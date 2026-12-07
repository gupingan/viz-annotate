<script setup lang="ts">
/** 工作台布局的缩略预览，两侧面板可拖拽换序。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import draggable from 'vuedraggable';
import { debounce } from '@viz-annotate/utils';
import type { PanelKey } from '@viz-annotate/types';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    left_layout: PanelKey[];
    right_layout: PanelKey[];
    size?: 'default' | 'sm';
    interactive?: boolean;
  }>(),
  {
    size: 'default',
    interactive: false,
  },
);

const emit = defineEmits<{
  change: [leftLayout: PanelKey[], rightLayout: PanelKey[]];
}>();

const panelColors: Record<PanelKey, string> = {
  images: '#3b82f6',
  labels: '#22c55e',
  annotations: '#f97316',
  detail: '#a855f7',
  keypoints: '#f43f5e',
  kp_config: '#06b6d4',
};

const panelLabelsFull: Record<PanelKey, string> = {
  images: 'Images',
  labels: 'Labels',
  annotations: 'Annotations',
  detail: 'Detail',
  keypoints: 'Keypoints',
  kp_config: 'KP Config',
};

const isCompact = computed(() => props.size === 'sm');

const onDragChange = debounce({ delay: 50 }, _ => {
  emit('change', props.left_layout, props.right_layout);
});
</script>

<template>
  <div
    class="layout-preview flex w-full overflow-hidden rounded-sm border shadow-sm"
    :class="isCompact ? 'aspect-[16/10]' : 'aspect-[16/9]'"
  >
    <!-- 左侧栏 -->
    <draggable
      :list="left_layout"
      group="panels"
      item-key="(p: string) => p"
      :disabled="!interactive"
      ghost-class="opacity-40"
      animation="150"
      class="flex w-[30%] flex-col bg-card/50"
      :force-fallback="true"
      :fallback-on-body="true"
      @change="onDragChange"
    >
      <template #item="{ element: p }">
        <div
          class="m-px flex flex-1 flex-col overflow-hidden rounded-sm border border-border/40 transition-all"
          :class="[interactive ? 'cursor-grab hover:border-primary/50 active:cursor-grabbing' : '']"
        >
          <div
            class="flex shrink-0 items-center gap-1 border-b border-border/30 px-1.5 py-0.5"
            :style="{ borderLeft: `2px solid ${panelColors[p as keyof typeof panelColors]}` }"
          >
            <span
              class="truncate text-[8px] font-semibold"
              :style="{ color: panelColors[p as keyof typeof panelColors] }"
            >
              {{ panelLabelsFull[p as keyof typeof panelLabelsFull] }}
            </span>
          </div>
          <div class="flex-1 space-y-1 bg-card/50 px-1.5 py-1">
            <div class="h-[2px] w-3/4 rounded-full bg-muted-foreground/15"></div>
            <div class="h-[2px] w-1/2 rounded-full bg-muted-foreground/10"></div>
            <div v-if="!isCompact" class="h-[2px] w-2/3 rounded-full bg-muted-foreground/10"></div>
          </div>
        </div>
      </template>
    </draggable>

    <!-- 画布占位 -->
    <div class="flex flex-1 items-center justify-center bg-background">
      <div class="rounded-sm border border-dashed border-muted-foreground/20 px-2 py-1">
        <span class="text-muted-foreground" :class="isCompact ? 'text-[7px]' : 'text-[9px]'">
          {{ t('settings.workspace.layoutPreviewCanvas') }}
        </span>
      </div>
    </div>

    <!-- 右侧栏 -->
    <draggable
      :list="right_layout"
      group="panels"
      item-key="(p: string) => p"
      :disabled="!interactive"
      ghost-class="opacity-40"
      animation="150"
      class="flex w-[30%] flex-col bg-card/50"
      :force-fallback="true"
      :fallback-on-body="true"
      @change="onDragChange"
    >
      <template #item="{ element: p }">
        <div
          class="m-px flex flex-1 flex-col overflow-hidden rounded-sm border border-border/40 transition-all"
          :class="[interactive ? 'cursor-grab hover:border-primary/50 active:cursor-grabbing' : '']"
        >
          <div
            class="flex shrink-0 items-center gap-1 border-b border-border/30 px-1.5 py-0.5"
            :style="{ borderLeft: `2px solid ${panelColors[p as keyof typeof panelColors]}` }"
          >
            <span
              class="truncate text-[8px] font-semibold"
              :style="{ color: panelColors[p as keyof typeof panelColors] }"
            >
              {{ panelLabelsFull[p as keyof typeof panelLabelsFull] }}
            </span>
          </div>
          <div class="flex-1 space-y-1 bg-card/50 px-1.5 py-1">
            <div class="h-[2px] w-3/4 rounded-full bg-muted-foreground/15"></div>
            <div class="h-[2px] w-1/2 rounded-full bg-muted-foreground/10"></div>
            <div v-if="!isCompact" class="h-[2px] w-2/3 rounded-full bg-muted-foreground/10"></div>
          </div>
        </div>
      </template>
    </draggable>
  </div>
</template>
