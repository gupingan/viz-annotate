<script setup lang="ts">
import { useSettingsSections } from '@viz-annotate/composables';

defineProps<{
  title?: string;
  sectionId?: string;
}>();

const { isSectionCardSearched } = useSettingsSections();
</script>

<template>
  <div v-if="isSectionCardSearched(sectionId)" class="px-6 pb-8 pt-6">
    <h2 class="mb-3 text-sm font-semibold text-foreground">{{ title }}</h2>
    <slot />
  </div>
</template>
