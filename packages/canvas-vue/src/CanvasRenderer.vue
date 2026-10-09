<script setup lang="ts">
/**
 * CanvasRenderer — 引擎画布容器组件。
 *
 * 提供一个容器 div，Stage 在其中创建并管理 canvas 元素。
 * 通过 @ready 事件传出容器元素，由 useCanvasEngine.init() 接管。
 *
 * 支持可选标尺（rulerConfig prop），通过 inject 获取 viewport 状态实时更新坐标；
 * 标尺本身是 <RulerOverlay>，刻度计算与鼠标指示线见 ./ruler.ts。
 *
 * attrs 透传：class、style、事件等非 prop 属性会自动绑定到根容器 div。
 */
defineOptions({ inheritAttrs: false });

import { ref, computed, watch, onMounted, onUnmounted, inject, useAttrs, type Ref } from 'vue';
import type { ViewportController } from '@viz-annotate/canvas-engine';
import RulerOverlay from './RulerOverlay.vue';
import {
  resolveRulerConfig,
  useRulerPointer,
  type RulerConfig,
  type RulerViewportState,
} from './ruler';

interface Props {
  width?: number | string;
  height?: number | string;
  /** 标尺配置（传入则显示标尺，不传则隐藏） */
  rulerConfig?: RulerConfig;
}

const props = withDefaults(defineProps<Props>(), {
  width: '100%',
  height: '100%',
});

const emit = defineEmits<{
  ready: [container: HTMLDivElement];
}>();

const attrs = useAttrs();

const containerRef: Ref<HTMLDivElement | null> = ref(null);

// inject viewport（由 useCanvasEngine provide）
const viewport = inject<Ref<ViewportController | null>>('canvas-viewport', ref(null));

function toCss(v: number | string): string {
  return typeof v === 'number' ? `${v}px` : v;
}

const containerStyle = computed(() => ({
  position: 'relative' as const,
  width: toCss(props.width),
  height: toCss(props.height),
  overflow: 'hidden' as const,
}));

// ── 标尺状态 ──

const ruler = computed(() => (props.rulerConfig ? resolveRulerConfig(props.rulerConfig) : null));

const vpState = ref<RulerViewportState>({ scale: 1, offsetX: 0, offsetY: 0 });
const containerW = ref(800);
const containerH = ref(600);

/** 指针只在画布上时有值，落进标尺带或离开容器就归 null */
const pointer = useRulerPointer(
  containerRef,
  computed(() => ruler.value?.size ?? 0),
);

function updateVpState() {
  const vp = viewport.value;
  if (vp) {
    const s = vp.getState();
    if (
      s.scale !== vpState.value.scale ||
      s.offsetX !== vpState.value.offsetX ||
      s.offsetY !== vpState.value.offsetY
    ) {
      vpState.value = { scale: s.scale, offsetX: s.offsetX, offsetY: s.offsetY };
    }
  }
  const el = containerRef.value;
  if (el) {
    // 尺寸没变就不要写 ref：每帧都换对象会让刻度列表整段重算
    if (el.clientWidth !== containerW.value) containerW.value = el.clientWidth;
    if (el.clientHeight !== containerH.value) containerH.value = el.clientHeight;
  }
}

// 标尺开着才轮询 viewport；rulerConfig 中途挂上也要能起来，所以按需启停
let rafId = 0;

function pollViewport() {
  updateVpState();
  rafId = requestAnimationFrame(pollViewport);
}

function startPoll() {
  if (!rafId) {
    updateVpState();
    rafId = requestAnimationFrame(pollViewport);
  }
}

function stopPoll() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

watch(
  () => !!ruler.value,
  on => (on ? startPoll() : stopPoll()),
  { immediate: true },
);

onMounted(() => {
  if (containerRef.value) emit('ready', containerRef.value);
});

onUnmounted(stopPoll);
</script>

<template>
  <div ref="containerRef" class="canvas-renderer" :style="containerStyle" v-bind="attrs">
    <RulerOverlay
      v-if="ruler"
      :config="ruler"
      :state="vpState"
      :width="containerW"
      :height="containerH"
      :pointer="pointer"
    />
  </div>
</template>
