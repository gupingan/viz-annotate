<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    data-slot="card-header"
    :class="
      cn(
        'group/card-header @container grid auto-rows-min items-start gap-1 rounded-t-xl px-4 has-[[data-slot=card-action]]:grid-cols-[1fr_auto] has-[[data-slot=card-description]]:grid-rows-[auto_auto] group-data-[size=sm]/card:px-3 [&:is(.border-b)]:pb-4 group-data-[size=sm]/card:[&:is(.border-b)]:pb-3',
        props.class,
      )
    "
  >
    <slot />
  </div>
</template>
