<script setup lang="ts">
/** 标签快搜浮层，方向键选行、回车切换激活标签。 */
import { ref, computed, watch, nextTick, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { SearchIcon } from '@lucide/vue';
import type { LabelDef } from '@viz-annotate/types';

const { t } = useI18n();

const props = defineProps<{
  labels: LabelDef[];
  activeLabelId: string;
}>();

const emit = defineEmits<{
  select: [labelId: string];
  close: [];
}>();

const searchQuery = ref('');
const inputRef = ref<HTMLInputElement | null>(null);
const selectedIndex = ref(0);
const rowEls = ref<HTMLElement[]>([]);

/** 键盘移动后把选中行带进可视区；鼠标悬停不滚，否则指针底下的行会自己跑 */
function revealPicked() {
  void nextTick(() => rowEls.value[selectedIndex.value]?.scrollIntoView({ block: 'nearest' }));
}

function setRow(el: unknown, index: number) {
  if (el instanceof HTMLElement) rowEls.value[index] = el;
}

const filteredLabels = computed(() => {
  const query = searchQuery.value.toLowerCase().trim();
  if (!query) return props.labels;
  return props.labels.filter(l => l.name.toLowerCase().includes(query));
});

watch(searchQuery, () => {
  selectedIndex.value = 0;
  rowEls.value = [];
});

function handleKeyDown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectedIndex.value = Math.min(selectedIndex.value + 1, filteredLabels.value.length - 1);
    revealPicked();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0);
    revealPicked();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    selectLabel(filteredLabels.value[selectedIndex.value]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    emit('close');
  }
}

function selectLabel(label: LabelDef | undefined) {
  if (label) {
    emit('select', label.id);
    emit('close');
  }
}

/**
 * 选中行与当前标签行各自一种底色，两者同时命中时只留一种。
 * 选中用 bg-hover：--muted 与 --card 都指向 --surface，bg-muted 在这块面板上看不出来。
 */
function rowClass(label: LabelDef, index: number): string {
  const picked = index === selectedIndex.value;
  const active = label.id === props.activeLabelId;
  if (picked && active) return 'bg-primary/15';
  if (picked) return 'bg-hover';
  if (active) return 'bg-primary/10';
  return 'hover:bg-hover';
}

onMounted(() => {
  nextTick(() => inputRef.value?.focus());
});
</script>

<template>
  <div
    class="fixed inset-0 z-[200] flex items-start justify-center bg-black/50 pt-20"
    @mousedown.self="emit('close')"
  >
    <div
      class="flex max-h-[400px] w-[400px] flex-col overflow-hidden rounded-lg border bg-card shadow-2xl"
    >
      <div class="flex items-center gap-2 border-b px-3 py-2.5">
        <SearchIcon class="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref="inputRef"
          v-model="searchQuery"
          class="flex-1 border-none bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground"
          :placeholder="t('workspace.labelSearch.searchLabels')"
          @keydown="handleKeyDown"
        />
      </div>
      <div class="max-h-[320px] overflow-y-auto p-1">
        <div
          v-for="(label, index) in filteredLabels"
          :key="label.id"
          :ref="el => setRow(el, index)"
          class="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 transition-all"
          :class="rowClass(label, index)"
          @click="selectLabel(label)"
          @mouseenter="selectedIndex = index"
        >
          <span
            class="size-3.5 shrink-0 rounded-full border border-white/10"
            :style="{ background: label.color }"
          />
          <span class="flex-1 truncate whitespace-nowrap text-[13px] text-foreground">{{
            label.name
          }}</span>
        </div>
        <div
          v-if="filteredLabels.length === 0"
          class="p-4 text-center text-xs text-muted-foreground"
        >
          {{ t('workspace.labelSearch.noLabels') }}
        </div>
      </div>
    </div>
  </div>
</template>
