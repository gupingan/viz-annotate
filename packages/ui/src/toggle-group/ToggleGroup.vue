<script setup lang="ts">
import type { VariantProps } from 'class-variance-authority';
import type { ToggleGroupRootEmits, ToggleGroupRootProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { ToggleGroupRoot, useForwardPropsEmits } from 'reka-ui';
import { nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { cn } from '@viz-annotate/utils';
import type { toggleVariants } from '../toggle';

type ToggleGroupVariants = VariantProps<typeof toggleVariants>;

const props = withDefaults(
  defineProps<
    ToggleGroupRootProps & {
      class?: HTMLAttributes['class'];
      /** 只作分组标记写进 data-variant，不再决定样式 */
      variant?: string;
      size?: ToggleGroupVariants['size'];
      spacing?: number;
    }
  >(),
  {
    // 非 0 就是格子之间有缝，ToggleGroupItem 那套无缝拼接的样式不会生效
    spacing: 0.375,
  },
);

const emits = defineEmits<ToggleGroupRootEmits>();

provide('toggleGroup', {
  variant: props.variant,
  size: props.size,
  spacing: props.spacing,
});

const delegatedProps = reactiveOmit(props, 'class', 'size', 'variant', 'spacing');
const forwarded = useForwardPropsEmits(delegatedProps, emits);

/**
 * 选中块，压在格子下面滑动。
 *
 * 位置取选中格的 offsetLeft / offsetWidth：格子和它同一个定位父级，量出来就是同一套坐标。
 */
const bar = ref<HTMLElement | null>(null);
const slide = ref({ x: 0, y: 0, w: 0, h: 0 });
const shown = ref(false);
const animate = ref(false);

/**
 * 用户点过一次就滑一次。弹窗打开时配置是异步补进来的，那几次只跳，
 * 否则滑块会从左上角飞进选中格。
 */
let pendingAnim = false;

function arm() {
  pendingAnim = true;
}

function measure() {
  const host = bar.value?.parentElement;
  const active = host?.querySelector('[aria-pressed="true"]') as HTMLElement | null;
  if (!host || !active) {
    shown.value = false;
    return;
  }
  const next = {
    x: active.offsetLeft,
    y: active.offsetTop,
    w: active.offsetWidth,
    h: active.offsetHeight,
  };
  shown.value = true;
  const cur = slide.value;
  if (cur.x === next.x && cur.y === next.y && cur.w === next.w && cur.h === next.h) return;
  // 尺寸没变就别动 animate：同一次切换会量两遍，第二遍撤掉过渡会把滑块弹回原位
  animate.value = pendingAnim;
  pendingAnim = false;
  slide.value = next;
}

let ro: ResizeObserver | undefined;
let mo: MutationObserver | undefined;
let hostEl: HTMLElement | undefined;

onMounted(() => {
  const host = bar.value?.parentElement ?? undefined;
  if (host) {
    hostEl = host;
    ro = new ResizeObserver(measure);
    ro.observe(host);
    mo = new MutationObserver(() => void nextTick(measure));
    mo.observe(host, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-pressed'],
    });
    // 监听挂在这里而不是模板上：事件要落在格子的父级，跟量尺寸取的是同一个元素
    host.addEventListener('pointerdown', arm);
    host.addEventListener('keydown', arm);
  }
  measure();
});

onBeforeUnmount(() => {
  ro?.disconnect();
  mo?.disconnect();
  hostEl?.removeEventListener('pointerdown', arm);
  hostEl?.removeEventListener('keydown', arm);
});

watch(
  () => props.modelValue,
  () => void nextTick(measure),
);
</script>

<template>
  <ToggleGroupRoot
    v-slot="slotProps"
    data-slot="toggle-group"
    :data-size="size"
    :data-variant="variant"
    :data-spacing="spacing"
    :style="{ '--gap': `${spacing}rem` }"
    v-bind="forwarded"
    :class="
      cn(
        'group/toggle-group relative flex w-fit flex-row items-center gap-[var(--gap)] overflow-hidden rounded-lg bg-elevated p-1 shadow-[shadow:var(--field-shadow)] data-[orientation=vertical]:flex-col data-[orientation=vertical]:items-stretch data-[size=sm]:rounded-[min(var(--radius-md),10px)]',
        props.class,
      )
    "
  >
    <span
      ref="bar"
      class="pointer-events-none absolute left-0 top-0 rounded-lg bg-primary shadow-sm"
      :class="[
        shown ? 'opacity-100' : 'opacity-0',
        animate ? 'transition-[opacity,transform,width,height] duration-slow ease-spring-soft' : '',
      ]"
      :style="{
        transform: `translate3d(${slide.x}px, ${slide.y}px, 0)`,
        width: `${slide.w}px`,
        height: `${slide.h}px`,
      }"
    />
    <slot v-bind="slotProps" />
  </ToggleGroupRoot>
</template>
