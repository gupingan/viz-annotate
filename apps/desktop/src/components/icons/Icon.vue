<script setup lang="ts">
import { computed } from 'vue';
import { iconPaths, type IconName } from './iconPaths';

const props = withDefaults(
  defineProps<{
    name: IconName;
    size?: number;
    rotate?: number;
  }>(),
  {
    size: 16,
    rotate: 0,
  },
);

const path = computed(() => iconPaths[props.name]);

const svgStyle = computed(() => {
  if (!props.rotate) return undefined;
  return { transform: `rotate(${props.rotate}deg)`, transformOrigin: 'center' };
});
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    :style="svgStyle"
    v-html="path"
  />
</template>
