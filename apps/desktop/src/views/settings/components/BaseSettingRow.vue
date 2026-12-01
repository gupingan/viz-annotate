<script setup lang="ts">
/** 设置页的一行：标题、说明、可选的动作插槽，同时是搜索索引的最小单位。 */
import { computed, inject, onUnmounted, useId, watch, type ComputedRef } from 'vue';
import { Label } from '@viz-annotate/ui';
import { useSettingsSections } from '@viz-annotate/composables';

const props = defineProps<{
  label?: string;
  hint?: string;
  actions?: boolean;
}>();

/** 所在卡片，供搜索归组。卡片外使用时是 null */
const cardId = inject<ComputedRef<string | undefined> | null>('settingsCardId', null);
const rowId = useId();
const { isRowSearched, registerRow, unregisterRow, highlight } = useSettingsSections();

/** 界面实际显示的文字，就是搜索的索引。跟着 i18n 走，换语言自动重登记 */
const text = computed(() => `${props.label ?? ''} ${props.hint ?? ''}`);
const visible = computed(() => isRowSearched(cardId?.value, text.value));
const labelParts = computed(() => highlight(props.label ?? ''));
const hintParts = computed(() => highlight(props.hint ?? ''));

watch(
  () => [cardId?.value ?? '', text.value] as const,
  ([id, t]) => registerRow(rowId, id, t),
  { immediate: true },
);
onUnmounted(() => unregisterRow(rowId));
</script>

<template>
  <div
    v-show="visible"
    class="px-5 py-4"
    :class="actions ? 'flex items-center justify-between gap-4' : 'flex flex-col gap-2'"
  >
    <!-- actions 布局下这一列要撑满：否则里面的块级内容（如 Alert）会被压成内容宽度 -->
    <div
      class="flex min-w-0 flex-col gap-2"
      :class="actions ? 'flex-1' : ''"
      v-if="label || hint || !$slots.actions"
    >
      <!-- Label 自己是 flex + gap-2，分段必须包进同一个子元素，否则每段之间撑出一段间距 -->
      <Label v-if="label" class="text-[13px] font-medium text-secondary-foreground">
        <span>
          <template v-for="(seg, i) in labelParts" :key="i">
            <mark v-if="seg.hit" class="rounded-sm bg-primary/20 text-inherit">
              {{ seg.text }}
            </mark>
            <template v-else>{{ seg.text }}</template>
          </template>
        </span>
      </Label>
      <p v-if="hint" class="m-0 text-[11px] leading-relaxed text-muted-foreground">
        <template v-for="(seg, i) in hintParts" :key="i">
          <mark v-if="seg.hit" class="rounded-sm bg-primary/20 text-inherit">
            {{ seg.text }}
          </mark>
          <template v-else>{{ seg.text }}</template>
        </template>
      </p>
      <slot />
    </div>
    <slot name="actions" />
  </div>
</template>
