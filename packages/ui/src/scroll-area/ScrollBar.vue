<script setup lang="ts">
import type { ScrollAreaScrollbarProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { ScrollAreaScrollbar, ScrollAreaThumb } from 'reka-ui';
import { cn } from '@viz-annotate/utils';

const props = withDefaults(
  defineProps<ScrollAreaScrollbarProps & { class?: HTMLAttributes['class'] }>(),
  {
    orientation: 'vertical',
  },
);

const delegatedProps = reactiveOmit(props, 'class');
</script>

<template>
  <ScrollAreaScrollbar
    data-slot="scroll-area-scrollbar"
    :data-orientation="orientation"
    v-bind="delegatedProps"
    :class="
      cn(
        'flex touch-none select-none transition-colors data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1.5 data-[orientation=horizontal]:flex-col',
        props.class,
      )
    "
  >
    <!-- 与 tailwind.css 的 ::-webkit-scrollbar 同为 6px，两处要一起改 -->
    <ScrollAreaThumb
      data-slot="scroll-area-thumb"
      class="relative flex-1 rounded-full bg-[var(--scrollbar-thumb)] transition-colors hover:bg-[var(--scrollbar-thumb-hover)]"
    />
  </ScrollAreaScrollbar>
</template>
