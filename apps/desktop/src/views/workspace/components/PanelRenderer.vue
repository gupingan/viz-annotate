<script setup lang="ts">
import { computed } from 'vue';
import ImageListPanel from './ImageListPanel.vue';
import LabelsPanel from './LabelsPanel.vue';
import AnnotationsPanel from './AnnotationsPanel.vue';
import KeypointsAnnoPanel from './KeypointsAnnoPanel.vue';
import KeypointsConfigPanel from './KeypointsConfigPanel.vue';
import DetailPanel from './DetailPanel.vue';
import type { KeypointInstance } from '@viz-annotate/types';
import { useProjectStore } from '@/stores/project';

/**
 * 侧栏面板分发器：按 `pk` 挑一个面板渲染，并把子组件的事件转给父级。
 *
 * 数据不再从这里过。 面板各自 `useProjectStore()` 读自己要的东西，
 * 只留确实不属于 store 的三样：
 * - `placing` / `hoveredKpIndex` / `selectedVertexIndex`：画布与面板之间的联动状态，住在工作台页面
 * - `pk` / `collapsed`：布局
 */
const props = withDefaults(
  defineProps<{
    /** 面板标识，与布局配置里的 key 一致 */
    pk: string;
    collapsed?: boolean;
    /** 是否正在关键点放置模式中（画布 ↔ 面板联动） */
    placing: boolean;
    /** 画布上正被悬浮的关键点下标（不属于当前选中姿态时为 null） */
    hoveredKpIndex?: number | null;
    /** 画布上选中的多边形顶点下标（红色选中点；不属于当前选中标注时为 null） */
    selectedVertexIndex?: number | null;
  }>(),
  { collapsed: false },
);

const emit = defineEmits<{
  'update:collapsed': [value: boolean];
  select: [index: number];
  showDetail: [index: number];
  selectLabel: [id: string];
  selectAnnotation: [id: string, e: MouseEvent];
  deleteAnnotation: [id: string];
  toggleLock: [id: string];
  toggleVisibility: [id: string];
  toggleLockSelected: [];
  toggleVisibilitySelected: [];
  copy: [];
  paste: [];
  deleteSelected: [];
  relabelSelected: [labelId: string];
  trustSelected: [];
  toggleKeypointVisibility: [kpIndex: number];
  enterPlacement: [];
  cancelPlacement: [];
  deleteKeypoint: [kpIndex: number];
  hoverKp: [kpIndex: number];
  updateKeypoints: [keypoints: (KeypointInstance | null)[]];
  updatePoints: [id: string, points: { x: number; y: number }[], coalesceKey?: string];
  updateLabel: [id: string, labelId: string];
  deletePoint: [id: string, pointIndex: number];
  hoverPoint: [id: string, pointIndex: number];
  /** 一次面板编辑结束，父级关闭撤销合并窗口 */
  endEdit: [];
}>();

const store = useProjectStore();

const isCollapsed = computed({
  get: () => props.collapsed,
  set: v => emit('update:collapsed', v),
});
</script>

<template>
  <div class="flex min-h-0 flex-col overflow-hidden" :class="isCollapsed ? 'shrink-0' : 'flex-1'">
    <ImageListPanel
      v-if="pk === 'images'"
      v-model:collapsed="isCollapsed"
      @select="emit('select', $event)"
      @show-detail="emit('showDetail', $event)"
    />
    <LabelsPanel
      v-else-if="pk === 'labels'"
      v-model:collapsed="isCollapsed"
      @select-label="emit('selectLabel', $event)"
    />
    <!-- 关键点两块只有 pose 任务才有，其余任务下这两个 key 会被静默滤掉 -->
    <KeypointsConfigPanel
      v-else-if="pk === 'kp_config' && store.task === 'pose'"
      v-model:collapsed="isCollapsed"
    />
    <AnnotationsPanel
      v-else-if="pk === 'annotations'"
      v-model:collapsed="isCollapsed"
      @select-annotation="(id, e) => emit('selectAnnotation', id, e)"
      @delete-annotation="emit('deleteAnnotation', $event)"
      @toggle-lock="emit('toggleLock', $event)"
      @toggle-visibility="emit('toggleVisibility', $event)"
      @toggle-lock-selected="emit('toggleLockSelected')"
      @toggle-visibility-selected="emit('toggleVisibilitySelected')"
      @copy="emit('copy')"
      @paste="emit('paste')"
      @delete-selected="emit('deleteSelected')"
      @relabel-selected="emit('relabelSelected', $event)"
      @trust-selected="emit('trustSelected')"
    />
    <KeypointsAnnoPanel
      v-else-if="pk === 'keypoints' && store.task === 'pose'"
      v-model:collapsed="isCollapsed"
      :placing="placing"
      :hovered-kp-index="hoveredKpIndex"
      @toggle-visibility="emit('toggleKeypointVisibility', $event)"
      @enter-placement="emit('enterPlacement')"
      @cancel-placement="emit('cancelPlacement')"
      @delete-keypoint="emit('deleteKeypoint', $event)"
      @hover-kp="emit('hoverKp', $event)"
      @update-keypoints="emit('updateKeypoints', $event)"
      @toggle-lock="emit('toggleLock', $event)"
    />
    <DetailPanel
      v-else-if="pk === 'detail'"
      v-model:collapsed="isCollapsed"
      :selected-vertex-index="selectedVertexIndex"
      @update-points="(id, pts, key) => emit('updatePoints', id, pts, key)"
      @update-label="(id, lid) => emit('updateLabel', id, lid)"
      @delete-point="(id, pi) => emit('deletePoint', id, pi)"
      @hover-point="(id, pi) => emit('hoverPoint', id, pi)"
      @end-edit="emit('endEdit')"
      @relabel-selected="emit('relabelSelected', $event)"
      @toggle-lock="emit('toggleLock', $event)"
    />
  </div>
</template>
