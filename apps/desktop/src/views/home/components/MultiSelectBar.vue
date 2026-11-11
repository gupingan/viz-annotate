<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { XIcon } from '@lucide/vue';
import { Button, Separator } from '@viz-annotate/ui';
import { formatShortcut, matchShortcut } from '@/lib/shortcuts';

/**
 * 多选时的选择控制条，钉在页面左下角。
 *
 * 只放选择类动作：勾选计数、全选、反选、清空、退出多选。批量动作仍在右下角的按钮组里。
 * 三个快捷键写死在此，不进快捷键系统：它们跟这套控件是一体的。
 */
const { t } = useI18n();

const props = defineProps<{
  /** 勾选了几个 */
  selectedCount: number;
  /** 可选的一共几个，筛选后的那一批 */
  totalCount: number;
  /** 批量操作进行中，选择动作让路，退出不让 */
  busy?: boolean;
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

/** 弹层开着、或焦点在输入框里时，键归它们 */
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
</script>

<template>
  <div
    class="absolute bottom-6 left-6 z-40 flex items-center gap-0.5 rounded-full border bg-background py-0.5 pl-3 pr-0.5 shadow-md"
  >
    <span class="text-xs tabular-nums text-muted-foreground">
      {{ t('home.batch.selectedRatio', { selected: selectedCount, total: totalCount }) }}
    </span>
    <Separator orientation="vertical" class="mx-1 h-4" />
    <Button
      variant="ghost"
      size="xs"
      :disabled="selectDisabled"
      :title="`${t('home.batch.selectAll')} (${formatShortcut(KEY_ALL)})`"
      @click="toggleSelectAll"
    >
      {{ t('home.batch.selectAll') }}
    </Button>
    <Button
      variant="ghost"
      size="xs"
      :disabled="selectDisabled"
      :title="`${t('home.batch.invertSelection')} (${formatShortcut(KEY_INVERT)})`"
      @click="emit('invert-selection')"
    >
      {{ t('home.batch.invertSelection') }}
    </Button>
    <Button
      variant="ghost"
      size="xs"
      :disabled="busy || !selectedCount"
      @click="emit('clear-selection')"
    >
      {{ t('home.batch.clearSelection') }}
    </Button>
    <Separator orientation="vertical" class="mx-1 h-4" />
    <Button
      variant="ghost"
      size="xs"
      :title="`${t('home.batch.exitMulti')} (${formatShortcut(KEY_EXIT)})`"
      @click="emit('exit-multi')"
    >
      <XIcon data-icon="inline-start" />
      {{ t('home.batch.exitMulti') }}
    </Button>
  </div>
</template>
