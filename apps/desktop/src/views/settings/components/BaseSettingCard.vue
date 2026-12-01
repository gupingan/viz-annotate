<script setup lang="ts">
/** 设置页的卡片：带搜索高亮的标题，内容走插槽。 */
import { computed, provide } from 'vue';
import { useSettingsSections } from '@viz-annotate/composables';
import { Card, CardContent, CardHeader, CardTitle } from '@viz-annotate/ui';
import { MOTION_FADE } from '@/lib/motion';

const props = defineProps<{
  title?: string;
  cardId?: string;
}>();

const { register, isCardSearched, highlight } = useSettingsSections();

/** 底下的设置项靠它归到这张卡片，搜索时标题命中就整组放出来 */
provide('settingsCardId', computed(() => props.cardId));

const visible = computed(() => isCardSearched(props.cardId));
const titleParts = computed(() => highlight(props.title ?? ''));
</script>

<template>
  <!-- 用 v-show 不用 v-if：被搜掉的卡片留在 DOM 里，设置项的文字才一直在索引里 -->
  <Transition v-bind="MOTION_FADE">
    <div
      v-show="visible"
      :data-card-id="cardId"
      :ref="
        (el: any) => {
          if (cardId && el) register(cardId, el as HTMLElement);
        }
      "
    >
      <CardHeader v-if="title" class="px-0 py-2.5">
        <CardTitle class="text-sm font-medium text-foreground-muted">
          <template v-for="(seg, i) in titleParts" :key="i">
            <mark v-if="seg.hit" class="rounded-sm bg-primary/20 text-inherit">
              {{ seg.text }}
            </mark>
            <template v-else>{{ seg.text }}</template>
          </template>
        </CardTitle>
      </CardHeader>
      <Card class="mb-4 overflow-hidden py-0">
        <CardContent class="p-0">
          <slot />
        </CardContent>
      </Card>
    </div>
  </Transition>
</template>
