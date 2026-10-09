<script setup lang="ts">
import { computed } from 'vue';
import ImageListPanel from './ImageListPanel.vue';
import LabelsPanel from './LabelsPanel.vue';
import AnnotationsPanel from './AnnotationsPanel.vue';
import KeypointsAnnoPanel from './KeypointsAnnoPanel.vue';
import KeypointsConfigPanel from './KeypointsConfigPanel.vue';
import DetailPanel from './DetailPanel.vue';
import type { Annotation, LabelDef, KeypointInstance } from '@viz-annotate/types';

const props = withDefaults(
  defineProps<{
    pk: string;
    collapsed?: boolean;
    images: string[];
    currentIndex: number;
    labels: LabelDef[];
    activeLabelId: string;
    annotations: Annotation[];
    selectedIds: Set<string>;
    getAnnotationColor: (labelId: string) => string;
    getAnnotationLabelName: (labelId: string) => string;
    clipboardLength: number;
    selectedCount: number;
    selectedAnnotation: Annotation | null;
    selectedPoseAnnotation: Annotation | null;
    selectedPoseLabelKeypoints: any[];
    placing: boolean;
    /** 画布上正被悬浮的关键点下标（不属于当前选中姿态时为 null） */
    hoveredKpIndex?: number | null;
    task: string;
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
  updatePoints: [id: string, points: { x: number; y: number }[]];
  updateLabel: [id: string, labelId: string];
  deletePoint: [id: string, pointIndex: number];
  hoverPoint: [id: string, pointIndex: number];
}>();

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
      :images="images"
      :current-index="currentIndex"
      @select="emit('select', $event)"
      @show-detail="emit('showDetail', $event)"
    />
    <LabelsPanel
      v-else-if="pk === 'labels'"
      v-model:collapsed="isCollapsed"
      :labels="labels"
      :active-label-id="activeLabelId"
      :get-annotation-color="getAnnotationColor"
      @select-label="emit('selectLabel', $event)"
    />
    <KeypointsConfigPanel
      v-else-if="pk === 'kp_config' && task === 'pose'"
      v-model:collapsed="isCollapsed"
      :active-label-id="activeLabelId"
      :labels="labels"
    />
    <AnnotationsPanel
      v-else-if="pk === 'annotations'"
      v-model:collapsed="isCollapsed"
      :annotations="annotations"
      :labels="labels"
      :selected-ids="selectedIds"
      :get-annotation-color="getAnnotationColor"
      :get-annotation-label-name="getAnnotationLabelName"
      :clipboard-length="clipboardLength"
      :selected-count="selectedCount"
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
      v-else-if="pk === 'keypoints' && task === 'pose'"
      v-model:collapsed="isCollapsed"
      :annotation="selectedPoseAnnotation"
      :keypoint-defs="selectedPoseLabelKeypoints"
      :placing="placing"
      :hovered-kp-index="hoveredKpIndex"
      @toggle-visibility="emit('toggleKeypointVisibility', $event)"
      @enter-placement="emit('enterPlacement')"
      @cancel-placement="emit('cancelPlacement')"
      @delete-keypoint="emit('deleteKeypoint', $event)"
      @hover-kp="emit('hoverKp', $event)"
      @update-keypoints="emit('updateKeypoints', $event)"
    />
    <DetailPanel
      v-else-if="pk === 'detail'"
      v-model:collapsed="isCollapsed"
      :annotation="selectedAnnotation"
      :labels="labels"
      :get-annotation-color="getAnnotationColor"
      :get-annotation-label-name="getAnnotationLabelName"
      @update-points="(id, pts) => emit('updatePoints', id, pts)"
      @update-label="(id, lid) => emit('updateLabel', id, lid)"
      @delete-point="(id, pi) => emit('deletePoint', id, pi)"
      @hover-point="(id, pi) => emit('hoverPoint', id, pi)"
    />
  </div>
</template>
