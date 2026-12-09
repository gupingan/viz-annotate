<script setup lang="ts">
import type { AlertDialogContentEmits, AlertDialogContentProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import {
  AlertDialogContent,
  AlertDialogOverlay,
  AlertDialogPortal,
  useForwardPropsEmits,
} from 'reka-ui';
import { cn } from '@viz-annotate/utils';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<
    AlertDialogContentProps & {
      class?: HTMLAttributes['class'];
      size?: 'default' | 'sm';
    }
  >(),
  {
    size: 'default',
  },
);
const emits = defineEmits<AlertDialogContentEmits>();

const delegatedProps = reactiveOmit(props, 'class', 'size');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

/**
 * enter 与 exit 的 keyframes 整条覆盖 transform，居中用的 -translate-* 会在动画期间失效；
 * .animate-in 又把 --tw-*-translate-* 重置为 initial，且该类排在 arbitrary property 之后，只能内联。
 */
const ANIMATE_CENTER =
  '--tw-enter-translate-x:-50%;--tw-enter-translate-y:-50%;--tw-exit-translate-x:-50%;--tw-exit-translate-y:-50%';
</script>

<template>
  <AlertDialogPortal to="#app">
    <AlertDialogOverlay
      data-slot="alert-dialog-overlay"
      class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 supports-[backdrop-filter]:backdrop-blur-xs fixed inset-0 z-50 bg-black/15 duration-100"
    />
    <AlertDialogContent
      data-slot="alert-dialog-content"
      :style="ANIMATE_CENTER"
      :data-size="size"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 bg-overlay text-foreground ring-foreground/10 group/alert-dialog-content fixed left-1/2 top-1/2 z-50 grid w-full -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl p-4 text-sm shadow-lg outline-none ring-1 duration-base data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-sm',
          props.class,
        )
      "
    >
      <slot />
    </AlertDialogContent>
  </AlertDialogPortal>
</template>
