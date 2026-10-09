<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Annotation, LabelDef, Point } from '@viz-annotate/types';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  Label,
  NumberField,
} from '@viz-annotate/ui';
import { obbFromPoints } from '@viz-annotate/utils';
import { Trash2Icon } from '@lucide/vue';
import { Icon, type IconName } from '@/components/icons';
import BasePanel from '@/components/shared/BasePanel.vue';

const { t } = useI18n();

const props = defineProps<{
  annotation: Annotation | null;
  labels: LabelDef[];
  getAnnotationColor: (labelId: string) => string;
  getAnnotationLabelName: (labelId: string) => string;
}>();

const emit = defineEmits<{
  updatePoints: [id: string, points: Point[]];
  updateLabel: [id: string, labelId: string];
  deletePoint: [id: string, pointIndex: number];
  /** 面板中鼠标悬浮在某个顶点行上，通知 canvas 高亮对应顶点（-1 表示离开） */
  hoverPoint: [id: string, pointIndex: number];
}>();

const bbox = computed(() => {
  if (!props.annotation || props.annotation.points.length === 0) return null;
  const pts = props.annotation.points;
  let minX = pts[0]!.x,
    minY = pts[0]!.y,
    maxX = pts[0]!.x,
    maxY = pts[0]!.y;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX: Math.round(minX),
    minY: Math.round(minY),
    maxX: Math.round(maxX),
    maxY: Math.round(maxY),
  };
});

const searchQuery = ref('');

const filteredLabels = computed(() => {
  if (!searchQuery.value.trim()) return props.labels;
  const q = searchQuery.value.toLowerCase().trim();
  return props.labels.filter(l => l.name.toLowerCase().includes(q));
});

function handleLabelChange(labelId: string) {
  if (!props.annotation) return;
  emit('updateLabel', props.annotation.id, labelId);
}

const rectSize = computed(() => {
  if (!props.annotation || props.annotation.annotation_type !== 'rectangle' || !bbox.value)
    return null;
  return {
    width: bbox.value.maxX - bbox.value.minX,
    height: bbox.value.maxY - bbox.value.minY,
  };
});

const lineLength = computed(() => {
  if (!props.annotation || props.annotation.annotation_type !== 'line') return null;
  const [a, b] = props.annotation.points;
  if (a == undefined || b == undefined) return null;
  return Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2).toFixed(2);
});

const obbInfo = computed(() => {
  if (
    !props.annotation ||
    props.annotation.annotation_type !== 'obb' ||
    props.annotation.points.length < 4
  )
    return null;
  const { w, h, angle } = obbFromPoints(props.annotation.points);
  return {
    width: Math.round(w),
    height: Math.round(h),
    angleDeg: ((angle * 180) / Math.PI).toFixed(1),
  };
});

const editPoints = ref<{ label: string; x: number; y: number }[]>([]);

function round2(v: number): number {
  return !!Number(v) ? Number(v.toFixed(2)) : parseInt(v.toString());
}

function syncEditPoints() {
  if (!props.annotation) {
    editPoints.value = [];
    return;
  }
  const pts = props.annotation.points;
  if (!pts.length) {
    editPoints.value = [];
    return;
  }
  if (props.annotation.annotation_type === 'point') {
    editPoints.value = [
      {
        label: t('workspace.detail.pointLabels.point'),
        x: round2(pts[0]!.x),
        y: round2(pts[0]!.y),
      },
    ];
  } else if (props.annotation.annotation_type === 'line') {
    if (pts.length < 2) return;
    editPoints.value = [
      {
        label: t('workspace.detail.pointLabels.start'),
        x: round2(pts[0]!.x),
        y: round2(pts[0]!.y),
      },
      {
        label: t('workspace.detail.pointLabels.end'),
        x: round2(pts[1]!.x),
        y: round2(pts[1]!.y),
      },
    ];
  } else if (
    props.annotation.annotation_type === 'rectangle' ||
    props.annotation.annotation_type === 'pose'
  ) {
    if (pts.length < 2) return;
    editPoints.value = [
      {
        label: t('workspace.detail.pointLabels.topLeft'),
        x: round2(pts[0]!.x),
        y: round2(pts[0]!.y),
      },
      {
        label: t('workspace.detail.pointLabels.bottomRight'),
        x: round2(pts[1]!.x),
        y: round2(pts[1]!.y),
      },
    ];
  } else {
    editPoints.value = pts.map((p, i) => ({
      label: `#${i + 1}`,
      x: round2(p.x),
      y: round2(p.y),
    }));
  }
}

watch(
  () => props.annotation?.id,
  () => syncEditPoints(),
);
watch(
  () => props.annotation?.points,
  () => syncEditPoints(),
  { deep: true },
);

function commitPoint(idx: number) {
  if (!props.annotation) return;
  const ep = editPoints.value[idx];
  if (!ep) return;
  if (isNaN(ep.x) || isNaN(ep.y)) return;
  const newPts = [...props.annotation.points];
  newPts[idx] = { x: ep.x, y: ep.y };
  emit('updatePoints', props.annotation.id, newPts);
}

function deletePoint(idx: number) {
  if (!props.annotation) return;
  if (props.annotation.points.length <= 3) return;
  emit('deletePoint', props.annotation.id, idx);
}

const typeIcon = computed<IconName>(() => {
  if (!props.annotation) return 'circle-dot';
  const map: Record<string, IconName> = {
    rectangle: 'rectangle',
    polygon: 'polygon',
    point: 'circle-dot',
    line: 'diagonal',
    obb: 'rotate-rect',
  };
  return map[props.annotation.annotation_type] || 'circle-dot';
});
</script>

<template>
  <BasePanel :title="t('workspace.detail.title')" collapsible>
    <template #actions>
      <!-- Type -->
      <div
        v-if="annotation"
        class="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
      >
        <Icon :name="typeIcon" :size="13" class="text-muted-foreground" />
        <span>{{ annotation.annotation_type }}</span>
      </div>
    </template>

    <template v-if="annotation">
      <!-- Label -->
      <div class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.label') }}
        </div>
        <Select
          :model-value="annotation.label_id"
          @update:model-value="(v: any) => handleLabelChange(v)"
        >
          <SelectTrigger class="h-8 w-full text-xs">
            <SelectValue>
              <div class="flex items-center gap-2">
                <span
                  class="size-2.5 shrink-0 rounded-full"
                  :style="{
                    background: getAnnotationColor(annotation.label_id),
                  }"
                />
                <span>{{
                  getAnnotationLabelName(annotation.label_id) || t('workspace.detail.noLabel')
                }}</span>
              </div>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="label in filteredLabels" :key="label.id" :value="label.id">
                <div class="flex items-center gap-2">
                  <span
                    class="size-2.5 shrink-0 rounded-full"
                    :style="{ background: label.color }"
                  />
                  <span>{{ label.name }}</span>
                </div>
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <!-- Size (rectangle only) -->
      <div v-if="rectSize" class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.size') }}
        </div>
        <div class="flex items-center gap-2 font-mono text-[13px] text-foreground">
          <span class="flex items-baseline gap-0.5"
            >{{ rectSize.width }}
            <span class="text-[10px] text-muted-foreground">{{
              t('workspace.detail.width')
            }}</span></span
          >
          <span class="text-xs text-muted-foreground">×</span>
          <span class="flex items-baseline gap-0.5"
            >{{ rectSize.height }}
            <span class="text-[10px] text-muted-foreground">{{
              t('workspace.detail.height')
            }}</span></span
          >
        </div>
      </div>

      <!-- OBB Size & Angle -->
      <div v-if="obbInfo" class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.size') }}
        </div>
        <div class="flex items-center gap-2 font-mono text-[13px] text-foreground">
          <span class="flex items-baseline gap-0.5"
            >{{ obbInfo.width }}
            <span class="text-[10px] text-muted-foreground">{{
              t('workspace.detail.width')
            }}</span></span
          >
          <span class="text-xs text-muted-foreground">×</span>
          <span class="flex items-baseline gap-0.5"
            >{{ obbInfo.height }}
            <span class="text-[10px] text-muted-foreground">{{
              t('workspace.detail.height')
            }}</span></span
          >
          <span class="ml-1 text-xs text-muted-foreground">∠</span>
          <span class="flex items-baseline gap-0.5">{{ obbInfo.angleDeg }}°</span>
        </div>
      </div>

      <!-- Length (line only) -->
      <div v-if="lineLength" class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.length') }}
        </div>
        <div class="flex items-baseline gap-0.5 font-mono text-[13px] text-foreground">
          {{ lineLength }}
          <span class="text-[10px] text-muted-foreground">{{ t('workspace.detail.size') }}</span>
        </div>
      </div>

      <!-- Points -->
      <div>
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.points') }}
        </div>
        <div class="flex flex-col gap-1.5">
          <div
            v-for="(pt, idx) in editPoints"
            :key="pt.label"
            class="flex items-center gap-2"
            @mouseenter="
              annotation &&
              (annotation.annotation_type === 'polygon' || annotation.annotation_type === 'obb') &&
              emit('hoverPoint', annotation.id, idx)
            "
            @mouseleave="annotation && emit('hoverPoint', annotation.id, -1)"
          >
            <span class="min-w-8 font-mono text-[10px] uppercase text-muted-foreground">{{
              pt.label
            }}</span>
            <div class="flex items-center gap-2">
              <Label class="font-mono text-[10px] text-muted-foreground">{{
                t('workspace.detail.x')
              }}</Label>
              <NumberField
                :model-value="pt.x"
                :step="0.01"
                :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
                size="sm"
                class="w-full"
                @update:model-value="
                  (v: number) => {
                    pt.x = v;
                    commitPoint(idx);
                  }
                "
              />
            </div>
            <div class="flex items-center gap-1">
              <Label class="font-mono text-[10px] text-muted-foreground">{{
                t('workspace.detail.y')
              }}</Label>
              <NumberField
                :model-value="pt.y"
                :step="0.01"
                :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
                size="sm"
                class="w-full"
                @update:model-value="
                  (v: number) => {
                    pt.y = v;
                    commitPoint(idx);
                  }
                "
              />
            </div>
            <button
              v-if="
                annotation.annotation_type === 'polygon' || annotation.annotation_type === 'obb'
              "
              :disabled="annotation.points.length <= 3 || annotation.annotation_type === 'obb'"
              class="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
              :title="
                annotation.points.length <= 3 || annotation.annotation_type === 'obb'
                  ? t('workspace.detail.minPoints')
                  : t('workspace.detail.deletePoint')
              "
              @click="deletePoint(idx)"
            >
              <Trash2Icon class="size-3" />
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="flex h-full items-center justify-center text-muted-foreground">
      {{ t('workspace.detail.noSelection') }}
    </div>
  </BasePanel>
</template>
