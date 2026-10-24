<script setup lang="ts" generic="T">
import type { HTMLAttributes } from 'vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Checkbox } from '@viz-annotate/ui';
import { cn } from '@viz-annotate/utils';

/**
 * 带勾选的列表。
 *
 * 点行即选中/取消，行首是勾选框，行尾放单条操作；顶部是全选与已选计数，
 * 底部留给批量操作。定高由外面给（传个高度类），超出的在列表里滚。
 */
const { t } = useI18n();

const props = defineProps<{
  items: readonly T[];
  /** 选中项的 key */
  selected: readonly string[];
  /** 取项的稳定标识 */
  keyOf: (item: T) => string;
  disabled?: boolean;
  class?: HTMLAttributes['class'];
}>();

const emit = defineEmits<{ 'update:selected': [keys: string[]] }>();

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
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-1.5">
      <div
        v-for="item in items"
        :key="keyOf(item)"
        class="flex cursor-pointer items-center gap-2 rounded-sm border-l-2 px-2 py-1.5 transition-colors"
        :class="
          selectedSet.has(keyOf(item))
            ? 'border-l-primary bg-primary/10'
            : 'border-l-transparent hover:bg-muted'
        "
        @click="toggle(item)"
      >
        <div @click.stop>
          <Checkbox
            :model-value="selectedSet.has(keyOf(item))"
            :disabled="disabled"
            tabindex="-1"
            @update:model-value="toggle(item)"
          />
        </div>
        <div class="min-w-0 flex-1">
          <slot name="row" :item="item" />
        </div>
        <div class="flex shrink-0 items-center gap-1" @click.stop>
          <slot name="actions" :item="item" />
        </div>
      </div>
    </div>

    <div v-if="$slots.footer" class="flex items-center gap-2 border-t bg-muted/40 px-2.5 py-1.5">
      <slot name="footer" />
    </div>
  </div>
</template>
