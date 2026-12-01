<script setup lang="ts">
/** 姿态标注的关键点面板，逐条编辑当前选中 pose 的点。 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CrosshairIcon, Trash2Icon } from '@lucide/vue';
import type { KeypointInstance } from '@viz-annotate/types';
import {
  Badge,
  Button,
  NumberField,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@viz-annotate/ui';
import BasePanel from '@/components/shared/BasePanel.vue';
import { useProjectStore } from '@/stores/project';

const { t } = useI18n();

/** 要看哪条 pose 的关键点，由 store 的选中态决定，不再由父组件透传 */
const store = useProjectStore();

const props = defineProps<{
  /** 是否正在关键点放置模式中 */
  placing?: boolean;
  /** 画布上正被悬浮的关键点下标（不属于当前选中姿态时为 null） */
  hoveredKpIndex?: number | null;
}>();

const emit = defineEmits<{
  /** 切换指定关键点的可见性 */
  toggleVisibility: [kpIndex: number];
  /** 更新整个 keypoints 数组 */
  updateKeypoints: [keypoints: (KeypointInstance | null)[]];
  /** 进入关键点放置模式 */
  enterPlacement: [];
  /** 退出关键点放置模式 */
  cancelPlacement: [];
  /** 删除指定关键点（及其后续所有关键点） */
  deleteKeypoint: [kpIndex: number];
  /** 鼠标悬浮在某条关键点上（-1 = 离开），画布要跟着高亮 */
  hoverKp: [kpIndex: number];
}>();

/** keypoints[i] 对齐 keypoint_defs[i]，未放置的槽位是 null，可能中间有洞 */
const kps = computed(() => store.selectedPoseAnnotation?.keypoints ?? []);
const placedCount = computed(() => kps.value.filter(Boolean).length);
const allPlaced = computed(() => placedCount.value >= store.selectedPoseKeypoints.length);

/**
 * 画布悬浮 → 列表滚动定位。
 *
 * `block: 'nearest'`：已经在视野里就一动不动，只在真看不见时才滚。
 * 刻意**不用 smooth**：hover 是高频交互，smooth 会在快速扫点时排队一堆滚动动画，
 * 既拖慢反馈又白烧主线程；即时跳过去才是企业级 hover 该有的手感。
 */
const rowEls = new Map<number, HTMLElement>();
function bindRow(idx: number, el: unknown) {
  if (el) rowEls.set(idx, el as HTMLElement);
  else rowEls.delete(idx);
}

watch(
  () => props.hoveredKpIndex,
  idx => {
    if (idx === null || idx === undefined) return;
    rowEls.get(idx)?.scrollIntoView({ block: 'nearest' });
  },
);

/** 可见性文字标签 */
function visLabel(v: number): string {
  if (v === 2) return 'visible';
  if (v === 1) return 'occluded';
  return 'hidden';
}

function toggleVis(idx: number) {
  emit('toggleVisibility', idx);
}

/** 修改指定关键点的单个坐标轴（只对已放置的槽位有意义） */
function updateCoord(idx: number, axis: 'x' | 'y', value: number) {
  if (!store.selectedPoseAnnotation?.keypoints) return;
  const kps = store.selectedPoseAnnotation.keypoints.map((k, i) =>
    i === idx && k ? { ...k, [axis]: value } : k,
  );
  emit('updateKeypoints', kps);
}
</script>

<template>
  <BasePanel :title="t('pose.panel.title')" collapsible>
    <template #actions>
      <Badge variant="secondary" class="font-mono text-[11px]">
        {{ placedCount }}/{{ store.selectedPoseKeypoints.length }}
      </Badge>
    </template>

    <!-- 未选中 pose 标注时的提示 -->
    <div
      v-if="!store.selectedPoseAnnotation"
      class="px-2 py-4 text-center text-[11px] text-muted-foreground"
    >
      {{ t('pose.panel.selectPose') }}
    </div>

    <template v-else>
      <!-- 放置模式操作栏 -->
      <div class="flex items-center gap-1 border-b border-border/30 px-2 py-1.5">
        <template v-if="placing">
          <span class="flex-1 animate-pulse text-[11px] text-primary">
            {{ t('pose.panel.placing') }} ({{ placedCount }}/{{
              store.selectedPoseKeypoints.length
            }})
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            :title="t('pose.panel.cancelPlacing')"
            @click="emit('cancelPlacement')"
          >
            <CrosshairIcon class="size-3.5 text-destructive" />
          </Button>
        </template>
        <template v-else-if="!allPlaced">
          <Button
            variant="ghost"
            size="sm"
            class="h-6 flex-1 gap-1 text-[11px]"
            @click="emit('enterPlacement')"
          >
            <CrosshairIcon class="size-3" />
            {{ t('pose.panel.startPlacing') }} ({{
              store.selectedPoseKeypoints.length - placedCount
            }})
          </Button>
        </template>
        <span v-else class="flex-1 text-[11px] text-muted-foreground">
          {{ t('pose.panel.allPlaced') }}
        </span>
      </div>

      <!-- 关键点列表 -->
      <div class="flex flex-col">
        <div
          v-for="(kp, idx) in store.selectedPoseKeypoints"
          :key="idx"
          :ref="el => bindRow(idx, el)"
          class="group flex items-center gap-2 border-b border-border/30 px-2 py-1.5 last:border-b-0 hover:bg-primary/15 hover:ring-1 hover:ring-inset hover:ring-primary/40"
          :class="hoveredKpIndex === idx ? 'bg-primary/15 ring-1 ring-inset ring-primary/40' : ''"
          @mouseenter="emit('hoverKp', idx)"
          @mouseleave="emit('hoverKp', -1)"
        >
          <!-- 序号 -->
          <span class="w-5 shrink-0 text-center text-[10px] text-muted-foreground">{{ idx }}</span>

          <!-- 可见性切换（颜色圆点，同时承担可见性状态指示） -->
          <TooltipProvider v-if="kps[idx]">
            <Tooltip>
              <TooltipTrigger as-child>
                <button
                  class="size-3.5 shrink-0 rounded-full border-2 transition-all hover:scale-125 active:scale-95"
                  :style="
                    kps[idx]!.visibility > 0 ? { background: kp.color } : { borderColor: kp.color }
                  "
                  :class="[
                    kps[idx]!.visibility === 2
                      ? 'border-transparent'
                      : kps[idx]!.visibility === 1
                        ? 'border-transparent opacity-40'
                        : 'opacity-60',
                  ]"
                  @click="toggleVis(idx)"
                />
              </TooltipTrigger>
              <TooltipContent>
                {{ kp.name || `#${idx}` }} · {{ t(`pose.panel.${visLabel(kps[idx]!.visibility)}`) }}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <!-- 未放置时只显示静态颜色点 -->
          <span
            v-else
            class="size-3.5 shrink-0 rounded-full opacity-30"
            :style="{ background: kp.color }"
          />

          <!-- 名称 -->
          <span class="min-w-0 flex-1 truncate text-xs">
            {{ kp.name || `#${idx}` }}
          </span>

          <!-- 关键点坐标（可编辑） -->
          <template v-if="kps[idx]">
            <NumberField
              :model-value="kps[idx]!.x"
              :step="0.01"
              :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
              size="sm"
              class="w-full"
              @update:model-value="updateCoord(idx, 'x', $event)"
            />
            <NumberField
              :model-value="kps[idx]!.y"
              :step="0.01"
              :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
              size="sm"
              class="w-full"
              @update:model-value="updateCoord(idx, 'y', $event)"
            />
          </template>
          <span v-else class="h-8 shrink-0 text-[10px] text-muted-foreground/50"> — </span>

          <!-- 删除按钮（仅已放置的关键点显示） -->
          <TooltipProvider v-if="kps[idx]">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                  @click="emit('deleteKeypoint', idx)"
                >
                  <Trash2Icon class="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{ t('pose.panel.deleteFromHere') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
    </template>
  </BasePanel>
</template>
