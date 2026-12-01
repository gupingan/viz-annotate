<script setup lang="ts">
/** 设置页的一个分组：标题 + 命中高亮 + 内容插槽。 */
import { computed } from 'vue';
import { useSettingsSections } from '@viz-annotate/composables';

const props = defineProps<{
  title?: string;
  sectionId?: string;
}>();

const { isSectionCardSearched, highlight } = useSettingsSections();

const visible = computed(() => isSectionCardSearched(props.sectionId));
const titleParts = computed(() => highlight(props.title ?? ''));
</script>

<template>
  <!-- v-show 不用 v-if：被搜掉的分组留在 DOM 里，底下的设置项才一直挂在索引上 -->
  <div v-show="visible" class="px-6 pb-8 pt-6">
    <h2 class="mb-3 text-xl font-bold text-foreground">
      <template v-for="(seg, i) in titleParts" :key="i">
        <mark v-if="seg.hit" class="rounded-sm bg-primary/20 text-inherit">
          {{ seg.text }}
        </mark>
        <template v-else>{{ seg.text }}</template>
      </template>
    </h2>
    <slot />
  </div>
</template>
