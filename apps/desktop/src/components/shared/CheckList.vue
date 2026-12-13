<script setup lang="ts" generic="T">
import type { HTMLAttributes } from 'vue';
import { computed, ref, toRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useVirtualRange } from '@viz-annotate/composables';
import { Checkbox } from '@viz-annotate/ui';
import { cn } from '@viz-annotate/utils';

/**
 * 带勾选的列表。
 *
 * 点行即选中/取消，行首是勾选框，行尾放单条操作；顶部是全选与已选计数，
 * 底部留给批量操作。定高由外面给（传个高度类），超出的在列表里滚。
 *
 * 行按虚拟窗口渲染，DOM 行数与条数无关。行高固定，`rowHeight` 要包得住行内容。
 */
const { t } = useI18n();

const props = defineProps<{
  items: readonly T[];
  /** 选中项的 key */
  selected: readonly string[];
  /** 取项的稳定标识 */
  keyOf: (item: T) => string;
  disabled?: boolean;
  /** 行高，虚拟滚动按它算窗口 */
  rowHeight?: number;
  class?: HTMLAttributes['class'];
}>();

const emit = defineEmits<{
  'update:selected': [keys: string[]];
  /** 当前渲染窗口里的项，随滚动变。外面要按可见区取资源就订阅它 */
  visible: [items: unknown[]];
}>();

const rowHeight = computed(() => props.rowHeight ?? 40);

const scroller = ref<HTMLElement | null>(null);
const { rows, padTop, padBottom, onScroll, scrollToIndex, rowAttrs } = useVirtualRange(
  scroller,
  toRef(props, 'items'),
);

const selectedSet = computed(() => new Set(props.selected));

const allSelected = computed(
  () => props.items.length > 0 && props.items.every(i => selectedSet.value.has(props.keyOf(i))),
);

const indeterminate = computed(
  () => !allSelected.value && props.items.some(i => selectedSet.value.has(props.keyOf(i))),
);

function toggle(item: T) {
  if (props.disabled) return;
  const key = props.keyOf(item);
  const next = new Set(selectedSet.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  emit('update:selected', [...next]);
}

function toggleAll() {
  if (props.disabled) return;
  emit('update:selected', allSelected.value ? [] : props.items.map(i => props.keyOf(i)));
}

// 定位走 ref，窗口走 visible 事件：状态往外发，指令往里走
defineExpose({ scrollToIndex });

watch(
  rows,
  r =>
    emit(
      'visible',
      r.map(x => x.item as unknown),
    ),
  { immediate: true },
);
</script>

<template>
  <div :class="cn('flex min-h-0 flex-col overflow-hidden rounded-md border', props.class)">
    <div class="flex items-center gap-2 border-b bg-muted/40 px-2.5 py-1.5">
      <div @click.stop>
        <Checkbox
          :model-value="allSelected ? true : indeterminate ? 'indeterminate' : false"
          :disabled="disabled || items.length === 0"
          :aria-label="t('common.checkList.selectAll')"
          @update:model-value="toggleAll"
        />
      </div>
      <span class="text-[11px] text-muted-foreground">
        {{ t('common.checkList.selected', { count: selected.length }) }}
      </span>
      <slot name="header" />
    </div>

    <!-- 滚动容器保持块级：两个占位 div 是空块，一旦成 flex 子项会被压没 -->
    <!-- 滚动区会被 Tab 聚焦，浏览器画的焦点圈正好压在上下两条边框上，看成粗线 -->
    <div
      ref="scroller"
      class="min-h-0 flex-1 overflow-y-auto px-1.5 outline-none"
      @scroll="onScroll"
    >
      <div :style="{ height: `${padTop}px` }" />
      <div
        v-for="row in rows"
        :key="keyOf(row.item)"
        v-bind="rowAttrs"
        class="flex cursor-pointer items-center gap-2 border-l-2 px-2 transition-colors"
        :class="
          selectedSet.has(keyOf(row.item))
            ? 'border-l-primary bg-primary/10'
            : 'border-l-transparent hover:bg-muted'
        "
        :style="{ height: `${rowHeight}px` }"
        @click="toggle(row.item)"
      >
        <div @click.stop>
          <Checkbox
            :model-value="selectedSet.has(keyOf(row.item))"
            :disabled="disabled"
            tabindex="-1"
            @update:model-value="toggle(row.item)"
          />
        </div>
        <div class="min-w-0 flex-1">
          <slot name="row" :item="row.item" />
        </div>
        <div class="flex shrink-0 items-center gap-1" @click.stop>
          <slot name="actions" :item="row.item" />
        </div>
      </div>
      <div :style="{ height: `${padBottom}px` }" />
    </div>

    <div v-if="$slots.footer" class="flex items-center gap-2 border-t bg-muted/40 px-2.5 py-1.5">
      <slot name="footer" />
    </div>
  </div>
</template>
