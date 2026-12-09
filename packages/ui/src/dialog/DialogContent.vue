<script setup lang="ts">
import { XIcon } from '@lucide/vue';

import type { DialogContentEmits, DialogContentProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { DialogClose, DialogContent, DialogPortal, useForwardPropsEmits } from 'reka-ui';
import { cn } from '@viz-annotate/utils';
import { i18n } from '@viz-annotate/i18n';
import { Button } from '../button';
import DialogOverlay from './DialogOverlay.vue';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<
    DialogContentProps & {
      class?: HTMLAttributes['class'];
      showCloseButton?: boolean;
      /** 点击蒙版是否关闭弹窗（默认 false） */ closeOnOutsideClick?: boolean;
    }
  >(),
  {
    showCloseButton: true,
    closeOnOutsideClick: false,
  },
);
const emits = defineEmits<DialogContentEmits>();

const delegatedProps = reactiveOmit(props, 'class', 'showCloseButton', 'closeOnOutsideClick');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

/** 内置文案跟界面语言走。全局实例不要求宿主装 i18n 插件，useI18n 要求 */
const t = i18n.global.t;

/**
 * enter 与 exit 的 keyframes 整条覆盖 transform，居中用的 -translate-* 会在动画期间失效；
 * .animate-in 又把 --tw-*-translate-* 重置为 initial，且该类排在 arbitrary property 之后，只能内联。
 */
const ANIMATE_CENTER =
  '--tw-enter-translate-x:-50%;--tw-enter-translate-y:-50%;--tw-exit-translate-x:-50%;--tw-exit-translate-y:-50%';
</script>

<template>
  <DialogPortal to="#app">
    <DialogOverlay />
    <DialogContent
      data-slot="dialog-content"
      :style="ANIMATE_CENTER"
      v-bind="{ ...$attrs, ...forwarded }"
      @pointer-down-outside="
        (e: any) => {
          if (!props.closeOnOutsideClick || e.detail.originalEvent.clientY < 34) e.preventDefault();
        }
      "
      @interact-outside="
        (e: any) => {
          if (!props.closeOnOutsideClick || e.detail.originalEvent.clientY < 34) e.preventDefault();
        }
      "
      :class="
        cn(
          'bg-overlay text-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 ring-foreground/10 fixed left-1/2 top-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl p-4 text-sm shadow-lg outline-none ring-1 duration-base sm:max-w-sm',
          props.class,
        )
      "
    >
      <slot />

      <DialogClose v-if="showCloseButton" data-slot="dialog-close" as-child>
        <Button variant="ghost" class="absolute right-2 top-2" size="icon-sm">
          <XIcon />
          <span class="sr-only">{{ t('common.close') }}</span>
        </Button>
      </DialogClose>
    </DialogContent>
  </DialogPortal>
</template>
