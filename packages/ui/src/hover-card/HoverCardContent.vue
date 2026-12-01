<script setup lang="ts">
import type { HoverCardContentProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit, useEventListener } from '@vueuse/core';
import { HoverCardContent, HoverCardPortal, useForwardExpose, useForwardProps } from 'reka-ui';
import { cn } from '@viz-annotate/utils';
import { useHoverCardHold } from './hold';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<
    HoverCardContentProps & {
      class?: HTMLAttributes['class'];
      /**
       * 面板里放了表单控件或二级浮层（Select / Popover / DropdownMenu …）时打开。
       *
       * 二级浮层的 DismissableLayer 默认 `disableOutsidePointerEvents`，打开时会给
       * `document.body` 写 `pointer-events:none`，并按「layer 下标 ≥ 最高模态层下标」把本面板
       * 整块置成 `pointer-events:none`（面板比它早注册，下标更小）。后果是两个：控件全点不进去；
       * 指针不再命中面板 → pointerleave → 面板连同浮层一起关掉。
       *
       * 这里用 `!important` 把面板的 pointer-events 钉回 auto。之所以不能用内联 style：
       * DismissableLayer 每次重渲染都会重写内联声明，只有样式表里的 important 才压得住。
       * 另一半修法在调用方 —— 二级浮层要传 `:disable-outside-pointer-events="false"`，
       * 否则被冻住的是整个应用，而不仅仅是本面板。
       */
      interactive?: boolean;
    }
  >(),
  {
    align: 'center',
    sideOffset: 4,
  },
);

const delegatedProps = reactiveOmit(props, 'class', 'interactive');

const forwardedProps = useForwardProps(delegatedProps);

/**
 * 模板 ref 必须写 `:ref="forwardRef"`：`ref="forwardRef"` 是字符串 ref，Vue 会拿它去
 * setupState 里按名字找（同时把 forwardRef 这个绑定覆盖掉），函数根本不会被调用。
 */
const { forwardRef, currentElement } = useForwardExpose();

// ── 认出「点击 / 聚焦落在本面板里」，交给 HoverCard 根决定要不要钉住 ──

const hold = useHoverCardHold();

function panelElement(): Element | null {
  // 回退路径走 data-hover-card-panel 标记，ref 链路断了时也不会退化回「一点就关」
  return (
    (currentElement.value as Element | null | undefined) ??
    (hold ? document.querySelector(`[data-hover-card-panel="${hold.id}"]`) : null)
  );
}

function owns(target: EventTarget | null): boolean {
  const panel = panelElement();
  return target instanceof Node && !!panel && panel.contains(target);
}

useEventListener(
  document,
  'pointerdown',
  event => {
    if (owns(event.target)) hold?.markTouched();
  },
  true,
);
useEventListener(
  document,
  'focusin',
  event => {
    if (owns(event.target)) hold?.markTouched();
  },
  true,
);
</script>

<template>
  <HoverCardPortal>
    <HoverCardContent
      :ref="forwardRef"
      data-slot="hover-card-content"
      :data-hover-card-panel="hold?.id"
      v-bind="{ ...$attrs, ...forwardedProps }"
      @pointer-down-outside="hold?.dismiss()"
      @escape-key-down="hold?.dismiss()"
      :class="
        cn(
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 bg-popover text-popover-foreground z-50 w-64 origin-[var(--reka-hover-card-content-transform-origin)] rounded-lg p-2.5 text-sm shadow-md outline-none ring-1 duration-100',
          props.interactive && '!pointer-events-auto',
          props.class,
        )
      "
    >
      <slot />
    </HoverCardContent>
  </HoverCardPortal>
</template>
