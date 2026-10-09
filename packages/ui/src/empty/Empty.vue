<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    data-slot="empty"
    :class="
      cn(
        'flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 text-balance rounded-xl border-dashed p-6 text-center',
        props.class,
      )
    "
  >
    <slot />
  </div>
</template>
