<script setup lang="ts">
/**
 * MultiStageRenderer — 多 Stage 渲染容器组件。
 *
 * 提供根容器 div（相对定位，overflow:hidden），useMultiStageEngine 在其中
 * 创建并管理多个 Stage 子容器（绝对定位，通过 display 切换可见性）。
 *
 * 支持可选标尺（rulerConfig prop），通过 inject 获取当前活跃 Stage 的 viewport
 * 实时更新坐标；标尺本身是 <RulerOverlay>，刻度计算与鼠标指示线见 ./ruler.ts。
 */
import { ref, computed, watch, onMounted, onUnmounted, inject, type Ref } from 'vue';
import type { ViewportController } from '@viz-annotate/canvas-engine';
import RulerOverlay from './RulerOverlay.vue';
import {
  resolveRulerConfig,
  useRulerPointer,
  type RulerConfig,
  type RulerViewportState,
} from './ruler';

interface Props {
  /** 外部传入的 containerRef（来自 useMultiStageEngine） */
  containerRef: Ref<HTMLDivElement | null>;
  /** 宽度（默认 '100%'） */
  width?: number | string;
  /** 高度（默认 '100%'） */
  height?: number | string;
  /** 标尺配置（传入则显示标尺） */
  rulerConfig?: RulerConfig;
}

const props = withDefaults(defineProps<Props>(), {
  width: '100%',
  height: '100%',
});

// inject viewport（由 useMultiStageEngine provide，切换 Stage 时自动更新）
const viewport = inject<Ref<ViewportController | null>>('canvas-viewport', ref(null));

// 模板 ref
const rootRef = ref<HTMLDivElement | null>(null);

// 同步模板 ref 到外部 containerRef
onMounted(() => {
  if (rootRef.value) props.containerRef.value = rootRef.value;
});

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
  rootRef,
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
  const el = rootRef.value;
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

// Stage 切换时 viewport 引用改变，这里重绑 onChange 并立刻刷一次坐标
watch(
  viewport,
  (newVp, oldVp) => {
    if (oldVp) oldVp.onChange = null;
    if (newVp) newVp.onChange = () => updateVpState();
    updateVpState();
  },
  { immediate: true },
);

onUnmounted(stopPoll);
</script>

<template>
  <div ref="rootRef" class="multi-stage-renderer" :style="containerStyle">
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
