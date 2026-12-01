<script setup lang="ts">
/** 画布容器，透传标尺配置并把容器元素交给上层。 */
import { CanvasRenderer, type RulerConfig } from '@viz-annotate/canvas-vue';

defineProps<{
  /** 标尺配置（传入则显示标尺） */
  rulerConfig?: RulerConfig;
}>();

const emit = defineEmits<{
  'container-ready': [el: HTMLDivElement];
}>();

function handleReady(el: HTMLDivElement) {
  emit('container-ready', el);
}
</script>

<template>
  <CanvasRenderer
    tabindex="0"
    width="100%"
    height="100%"
    :ruler-config="rulerConfig"
    @ready="handleReady"
  />
</template>

<style scoped>
/* 光标由引擎 CursorManager 写到 canvas.style.cursor，容器这里不能再藏光标，
   否则引擎没能设置时用户会连箭头都看不到 */
.canvas-renderer {
  outline: none;
  /* 与标尺同源（--canvas-backdrop），标尺才不会像浮在画布上的一条 */
  background: var(--canvas-backdrop);
}

.canvas-renderer:focus-visible {
  outline: none;
}

.canvas-renderer :deep(canvas:focus-visible) {
  outline: none;
}
</style>
