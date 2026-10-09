<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    data-slot="empty-header"
    :class="cn('flex max-w-sm flex-col items-center gap-2', props.class)"
  >
    <slot />
  </div>
</template>
