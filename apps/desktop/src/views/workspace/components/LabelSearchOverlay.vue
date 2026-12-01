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

const filteredLabels = computed(() => {
  const query = searchQuery.value.toLowerCase().trim();
  if (!query) return props.labels;
  return props.labels.filter(l => l.name.toLowerCase().includes(query));
});

watch(searchQuery, () => {
  selectedIndex.value = 0;
});

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectedIndex.value = Math.min(selectedIndex.value + 1, filteredLabels.value.length - 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0);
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
          @keydown="handleKeydown"
        />
      </div>
      <div class="max-h-[320px] overflow-y-auto p-1">
        <div
          v-for="(label, index) in filteredLabels"
          :key="label.id"
          class="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 transition-all"
          :class="{
            'bg-muted': index === selectedIndex,
            'bg-primary/10': label.id === activeLabelId,
          }"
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
