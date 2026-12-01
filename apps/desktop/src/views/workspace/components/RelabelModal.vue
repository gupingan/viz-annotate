<script setup lang="ts">
/** 换标签弹窗：从标签列表里挑一个作为标注的新归属。 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { SearchIcon } from '@lucide/vue';
import type { LabelDef } from '@viz-annotate/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@viz-annotate/ui';

const { t } = useI18n();

const props = defineProps<{
  visible: boolean;
  labels: LabelDef[];
  currentLabelId: string;
}>();

const emit = defineEmits<{
  close: [];
  select: [labelId: string];
}>();

const searchQuery = ref('');

const filteredLabels = computed(() => {
  if (!searchQuery.value) return props.labels;
  const q = searchQuery.value.toLowerCase();
  return props.labels.filter(l => l.name.toLowerCase().includes(q));
});
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="z-[100] sm:max-w-[320px]">
      <DialogHeader>
        <DialogTitle>{{ t('workspace.relabel.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('workspace.relabel.title') }}</DialogDescription>
      </DialogHeader>

      <div class="flex max-h-[40vh] flex-col">
        <InputGroup class="mb-2 h-8 shrink-0">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            v-model="searchQuery"
            :placeholder="t('workspace.relabel.searchLabels')"
            class="text-xs"
          />
        </InputGroup>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <div class="flex flex-col gap-0.5">
            <button
              v-for="label in filteredLabels"
              :key="label.id"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-md border border-transparent px-3 py-2 text-left text-[13px] text-foreground transition-all"
              :class="
                label.id === currentLabelId ? 'border-primary/30 bg-primary/10' : 'hover:bg-muted'
              "
              @click="
                emit('select', label.id);
                emit('close');
              "
            >
              <span
                class="h-3.5 w-3.5 shrink-0 rounded-full border border-white/10"
                :style="{ background: label.color }"
              />
              <span>{{ label.name }}</span>
            </button>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
