<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { XIcon } from '@lucide/vue';
import { Button, Separator } from '@viz-annotate/ui';
import { formatShortcut, matchShortcut } from '@/lib/shortcuts';

/**
 * 多选时的选择控制条。
 *
 * 只放选择类动作：勾选计数、全选、反选、清空、退出多选。
 * 批量动作由调用方塞进 actions 槽，摆在选择动作与退出之间。
 * 三个快捷键固定在这里，不进快捷键系统：只作用于这套控件。
 */
const { t } = useI18n();

const props = defineProps<{
  /** 勾选了几个 */
  selectedCount: number;
  /** 可选的一共几个，筛选后的那一批 */
  totalCount: number;
  /** 批量操作进行中，选择动作禁用，退出不受影响 */
  busy?: boolean;
  /** 窄容器里用短文案、更紧的内边距，并占满整行 */
  compact?: boolean;
}>();

const emit = defineEmits<{
  'select-all': [];
  'invert-selection': [];
  'clear-selection': [];
  'exit-multi': [];
}>();

const KEY_ALL = 'ctrl+a';
const KEY_INVERT = 'ctrl+shift+a';
const KEY_EXIT = 'Escape';

const allSelected = computed(
  () => props.totalCount > 0 && props.selectedCount === props.totalCount,
);
const selectDisabled = computed(() => props.busy || props.totalCount === 0);

/** 全选是切换：已经全选时再走一次就是清空。按钮与快捷键同一条路 */
function toggleSelectAll() {
  if (selectDisabled.value) return;
  if (allSelected.value) emit('clear-selection');
  else emit('select-all');
}

/** 弹层开着、或焦点在输入框里时，按键由弹层与输入框处理 */
function keyHandledElsewhere(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (el?.closest('input, textarea, [contenteditable="true"]')) return true;
  return (
    document.querySelector(
      '[data-slot="dialog-content"],[data-slot="alert-dialog-content"],[data-slot="sheet-content"]',
    ) !== null
  );
}

function handleKeyDown(e: KeyboardEvent) {
  if (keyHandledElsewhere(e)) return;
  if (matchShortcut(e, KEY_EXIT)) {
    emit('exit-multi');
  } else if (matchShortcut(e, KEY_INVERT)) {
    e.preventDefault();
    if (!selectDisabled.value) emit('invert-selection');
  } else if (matchShortcut(e, KEY_ALL)) {
    e.preventDefault();
    toggleSelectAll();
  }
}

onMounted(() => window.addEventListener('keydown', handleKeyDown));
onUnmounted(() => window.removeEventListener('keydown', handleKeyDown));

const titleAll = computed(
  () => `${t('common.multiSelect.selectAll')} (${formatShortcut(KEY_ALL)})`,
);
const titleInvert = computed(
  () => `${t('common.multiSelect.invertSelection')} (${formatShortcut(KEY_INVERT)})`,
);
const titleExit = computed(() => {
  const label = props.compact ? 'exit' : 'exitFull';
  return `${t(`common.multiSelect.${label}`)} (${formatShortcut(KEY_EXIT)})`;
});

/** 容器再窄也只是把计数截短，按钮不会被挤变形 */
const countClass = computed(() =>
  props.compact
    ? 'min-w-0 flex-1 truncate text-[11px] tabular-nums text-muted-foreground'
    : 'shrink-0 text-xs tabular-nums text-muted-foreground',
);
</script>

<template>
  <div
    class="flex items-center gap-0.5 rounded-full border bg-background shadow-md"
    :class="compact ? 'w-full py-0.5 pl-1.5 pr-1' : 'py-0.5 pl-3 pr-1.5'"
  >
    <span :class="countClass">
      {{ t('common.multiSelect.selectedRatio', { selected: selectedCount, total: totalCount }) }}
    </span>
    <Separator v-if="!compact" orientation="vertical" class="mx-1 h-4" />
    <Button
      variant="ghost"
      size="xs"
      :class="compact && 'px-1'"
      :disabled="selectDisabled"
      :title="titleAll"
      @click="toggleSelectAll"
    >
      {{ t('common.multiSelect.selectAll') }}
    </Button>
    <Button
      variant="ghost"
      size="xs"
      :class="compact && 'px-1'"
      :disabled="selectDisabled"
      :title="titleInvert"
      @click="emit('invert-selection')"
    >
      {{ t('common.multiSelect.invertSelection') }}
    </Button>
    <Button
      variant="ghost"
      size="xs"
      :class="compact && 'px-1'"
      :disabled="busy || !selectedCount"
      @click="emit('clear-selection')"
    >
      {{ t('common.multiSelect.clearSelection') }}
    </Button>
    <slot name="actions" />
    <Separator v-if="!compact" orientation="vertical" class="mx-1 h-4" />
    <Button
      variant="ghost"
      size="xs"
      :class="compact && 'px-1'"
      :title="titleExit"
      @click="emit('exit-multi')"
    >
      <XIcon v-if="!compact" data-icon="inline-start" />
      {{ t(compact ? 'common.multiSelect.exit' : 'common.multiSelect.exitFull') }}
    </Button>
  </div>
</template>
