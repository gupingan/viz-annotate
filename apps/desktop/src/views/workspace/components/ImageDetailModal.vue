<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Annotation, LabelDef } from '@viz-annotate/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@viz-annotate/ui';
import { Icon, type IconName } from '@/components/icons';

const { t } = useI18n();
const emit = defineEmits<{ close: [] }>();

const props = defineProps<{
  visible: boolean;
  filename: string;
  annotations: Annotation[];
  imageWidth: number;
  imageHeight: number;
  labels: LabelDef[];
}>();

const labelStats = computed(() => {
  const counts: Record<string, number> = {};
  for (const ann of props.annotations) counts[ann.label_id] = (counts[ann.label_id] || 0) + 1;
  return props.labels
    .map(l => ({
      id: l.id,
      name: l.name,
      color: l.color,
      count: counts[l.id] || 0,
    }))
    .filter(s => s.count > 0)
    .sort((a, b) => b.count - a.count);
});

const typeStats = computed(() => {
  const counts: Record<string, number> = {};
  for (const ann of props.annotations)
    counts[ann.annotation_type] = (counts[ann.annotation_type] || 0) + 1;
  const iconMap: Record<string, IconName> = {
    rectangle: 'rectangle',
    polygon: 'polygon',
    point: 'circle-dot',
    line: 'diagonal',
    obb: 'rotate-rect',
    fixed_obb: 'fixed-obb',
    line_obb: 'line-obb',
    circle: 'circle',
    ellipse: 'ellipse',
    pose: 'cursor',
  };
  return Object.entries(counts)
    .map(([type, count]) => ({
      type,
      count,
      icon: iconMap[type] || 'circle-dot',
    }))
    .sort((a, b) => b.count - a.count);
});
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="z-[100] sm:max-w-[380px]">
      <DialogHeader>
        <DialogTitle>{{ t('workspace.imageDetail.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{
          t('workspace.imageDetail.title')
        }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-4">
        <!-- File info -->
        <div class="flex flex-col gap-0.5 rounded-md border bg-background p-2.5">
          <span class="truncate font-mono text-[13px] text-foreground" :title="filename">{{
            filename
          }}</span>
          <span class="font-mono text-[11px] text-muted-foreground">
            {{ imageWidth }}×{{ imageHeight }} · {{ annotations.length }}
            {{ t('workspace.imageDetail.annotations') }}
          </span>
        </div>

        <!-- Label distribution -->
        <div v-if="labelStats.length > 0" class="flex flex-col gap-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.imageDetail.labels') }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="s in labelStats"
              :key="s.id"
              class="flex items-center gap-1.5 rounded border px-2 py-1 text-xs"
              :style="{
                background: s.color + '18',
                borderColor: s.color + '30',
              }"
            >
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :style="{ background: s.color }" />
              <span class="font-medium text-foreground">{{ s.name }}</span>
              <span
                class="min-w-4 text-center font-mono text-[11px] font-bold"
                :style="{ color: s.color }"
                >{{ s.count }}</span
              >
            </div>
          </div>
          <div class="mt-1 flex h-1 gap-px overflow-hidden rounded-full">
            <div
              v-for="s in labelStats"
              :key="s.id + '-bar'"
              class="cursor-default rounded-sm transition-all"
              :style="{ flex: s.count, background: s.color }"
              :title="`${s.name}: ${s.count}`"
            />
          </div>
        </div>

        <!-- Type distribution -->
        <div v-if="typeStats.length > 0" class="flex flex-col gap-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.imageDetail.types') }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="s in typeStats"
              :key="s.type"
              class="flex items-center gap-1.5 rounded border border-border bg-muted px-2 py-1 text-xs"
            >
              <Icon :name="s.icon" :size="13" class="text-muted-foreground" />
              <span class="font-mono capitalize text-secondary-foreground">{{ s.type }}</span>
              <span class="min-w-4 text-center font-mono text-[11px] font-bold text-primary">{{
                s.count
              }}</span>
            </div>
          </div>
        </div>

        <div
          v-if="annotations.length === 0"
          class="py-6 text-center text-[13px] text-muted-foreground"
        >
          {{ t('workspace.imageDetail.noAnnotations') }}
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
