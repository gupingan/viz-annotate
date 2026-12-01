<script setup lang="ts">
/** 标签面板：增删改标签、换色、点行切换激活标签。 */
import { ref, nextTick, watch, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { PlusIcon, PencilIcon, Trash2Icon } from '@lucide/vue';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { Button, Badge, ColorPicker } from '@viz-annotate/ui';
import { useProjectStore } from '@/stores/project';
import BasePanel from '@/components/shared/BasePanel.vue';
import { MOTION_FADE, MOTION_LIST } from '@/lib/motion';

const { t } = useI18n();

const emit = defineEmits<{ selectLabel: [id: string] }>();

const store = useProjectStore();
const { confirm } = useConfirm();
const toast = useToast();

const editingId = ref<string | null>(null);
const editValue = ref('');
const editInvalid = ref(false);
const editInputRef = ref<HTMLInputElement | null>(null);
function setEditInputRef(el: any) {
  editInputRef.value = el as HTMLInputElement | null;
}

const defaultColors = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#14b8a6',
  '#84cc16',
  '#a855f7',
];

const labelListRef = ref<HTMLDivElement | null>(null);
const labelItemRefs = shallowRef<Map<string, HTMLDivElement>>(new Map());

function labelItemsRefFn(labelId: string) {
  return (el: any) => {
    if (el) labelItemRefs.value.set(labelId, el as HTMLDivElement);
    else labelItemRefs.value.delete(labelId);
  };
}

function scrollToLabelItem(labelId: string) {
  const el = labelItemRefs.value.get(labelId);
  if (el && labelListRef.value) {
    const listRect = labelListRef.value.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (elRect.top < listRect.top || elRect.bottom > listRect.bottom)
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

watch(
  () => store.activeLabelId,
  id => {
    if (!id) return;
    nextTick(() => {
      scrollToLabelItem(id);
    });
  },
  { immediate: true },
);

function startRename(label: { id: string; name: string }) {
  editingId.value = label.id;
  editValue.value = label.name;
  editInvalid.value = false;
  nextTick(() => {
    nextTick(() => {
      editInputRef.value?.focus();
      editInputRef.value?.select();
    });
  });
}

function confirmRename(label: { id: string; name: string; color: string }) {
  if (editingId.value !== label.id) return;
  const newName = editValue.value.trim();
  if (!newName || newName === label.name) {
    editingId.value = null;
    editInvalid.value = false;
    return;
  }
  if (store.labels.some(l => l.id !== label.id && l.name === newName)) {
    // 行内地方太窄，报错走 toast；输入框标红负责指位
    editInvalid.value = true;
    toast.error(t('workspace.labels.nameExists', { name: newName }));
    nextTick(() => editInputRef.value?.select());
    return;
  }
  editingId.value = null;
  editInvalid.value = false;
  store.renameLabel(label.id, newName, label.color);
}

function cancelRename() {
  editingId.value = null;
  editInvalid.value = false;
}

async function handleDelete(label: { id: string; name: string }) {
  let count = 0;
  for (const record of store.records)
    for (const ann of record.annotations) {
      if (ann.labelId === label.id) count++;
    }
  const message =
    count > 0
      ? t('workspace.labels.deleteMsgWithAnnotations', {
          name: label.name,
          count,
        })
      : t('workspace.labels.deleteMsgSimple', { name: label.name });
  const ok = await confirm({
    title: t('workspace.labels.deleteTitle'),
    message: count > 0 ? `${message}\n\n${t('workspace.labels.deleteOrphans')}` : message,
    confirmText: count > 0 ? t('workspace.labels.deleteAll') : t('common.delete'),
    danger: true,
  });
  if (ok) await store.deleteLabel(label.id, true);
}

function handleColorChange(label: { id: string }, color: string) {
  store.updateLabelColor(label.id, color);
}

function addNewLabel() {
  const idx = store.labels.length;
  const newLabelId = crypto.randomUUID();
  const newLabelName = `label_${idx + 1}`;
  store.addLabel({
    id: newLabelId,
    name: newLabelName,
    color: defaultColors[idx % defaultColors.length] ?? '#ef4444',
  });
  nextTick(() => {
    // 滚动到指定位置
    scrollToLabelItem(newLabelId);
    nextTick(() => {
      // 用户手动重命名
      startRename({
        id: newLabelId,
        name: newLabelName,
      });
    });
  });
}
</script>

<template>
  <BasePanel :title="t('workspace.labels.title')" collapsible>
    <template #actions>
      <Badge variant="secondary" class="font-mono text-[11px]">{{ store.labels.length }}</Badge>
      <Button
        variant="ghost"
        size="icon"
        class="size-6"
        @click="addNewLabel"
        :title="t('workspace.labels.add')"
      >
        <PlusIcon />
      </Button>
    </template>

    <div class="min-h-0 flex-1 overflow-y-auto py-1" ref="labelListRef">
      <TransitionGroup v-bind="MOTION_LIST" class="relative">
        <div
        v-for="(label, index) in store.labels"
        :key="label.id"
        class="group relative flex cursor-pointer select-none items-center gap-2 px-3 py-1.5 transition-all"
        :class="{
          'bg-primary/10': store.activeLabelId === label.id,
          'hover:bg-muted': store.activeLabelId !== label.id && editingId !== label.id,
        }"
        :ref="labelItemsRefFn(label.id)"
        @click="editingId !== label.id && emit('selectLabel', label.id)"
      >
        <span class="w-4 shrink-0 text-center font-mono text-[11px] text-muted-foreground">{{
          index + 1
        }}</span>

        <ColorPicker
          :model-value="label.color || store.getLabelColor(label.id)"
          size="sm"
          :show-input="false"
          :show-presets="false"
          @click.stop
          @update:model-value="handleColorChange(label, $event)"
        />

        <template v-if="editingId === label.id">
          <input
            :ref="setEditInputRef"
            v-model="editValue"
            class="h-7 min-w-0 flex-1 rounded-md bg-background px-1.5 text-[13px] outline-none transition-all"
            :class="
              editInvalid
                ? 'shadow-[shadow:var(--field-shadow-invalid)]'
                : 'shadow-[shadow:var(--field-shadow)] focus:shadow-[shadow:var(--field-shadow-focus)]'
            "
            @keydown.enter="confirmRename(label)"
            @keydown.escape="cancelRename"
            @blur="confirmRename(label)"
            @click.stop
          />
        </template>
        <template v-else>
          <span
            class="flex h-7 min-w-0 flex-1 items-center truncate text-[13px] text-foreground"
            :title="label.name"
            >{{ label.name }}</span
          >
          <div
            class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
          >
            <Button
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground hover:bg-primary/10 hover:text-primary"
              @click.stop="startRename(label)"
            >
              <PencilIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              @click.stop="handleDelete(label)"
            >
              <Trash2Icon />
            </Button>
          </div>
        </template>
      </div>
      </TransitionGroup>
      <Transition v-bind="MOTION_FADE">
        <div v-if="!store.labels.length" class="p-4 text-center text-xs text-muted-foreground">
          {{ t('workspace.labels.noLabels') }}
        </div>
      </Transition>
    </div>
  </BasePanel>
</template>
