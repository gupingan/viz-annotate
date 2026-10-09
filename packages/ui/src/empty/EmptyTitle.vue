<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    data-slot="empty-title"
    :class="cn('font-heading text-sm font-medium tracking-tight', props.class)"
  >
    <slot />
  </div>
</template>
