<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div data-slot="alert-action" :class="cn('absolute right-2 top-2', props.class)">
    <slot />
  </div>
</template>
