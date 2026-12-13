<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import draggable from 'vuedraggable';
import {
  GripVerticalIcon,
  XIcon,
  Trash2Icon,
  PlusIcon,
  ClipboardIcon,
  LinkIcon,
} from '@lucide/vue';
import { useConfirm } from '@viz-annotate/composables';
import { duplicateLabelNames } from '@viz-annotate/utils';
import type { LabelDef } from '@viz-annotate/types';
import { Button, ColorPicker } from '@viz-annotate/ui';

const { t } = useI18n();
const { confirm } = useConfirm();

const props = defineProps<{
  modelValue: LabelDef[];
  /** 当前任务类型，pose 时显示骨架编辑按钮 */
  task?: string;
}>();
const emit = defineEmits<{
  'update:modelValue': [labels: LabelDef[]];
  /** 点击骨架编辑按钮，传递 label 索引 */
  editKeypoint: [index: number];
}>();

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

const duplicateNames = computed(() => new Set(duplicateLabelNames(props.modelValue)));

function updateLabels(labels: LabelDef[]) {
  emit('update:modelValue', labels);
}

function addLabel() {
  const idx = props.modelValue.length;
  updateLabels([
    ...props.modelValue,
    {
      id: crypto.randomUUID(),
      name: '',
      color: defaultColors[idx % defaultColors.length] ?? '#ef4444',
    },
  ]);
}

function removeLabel(index: number) {
  const labels = [...props.modelValue];
  labels.splice(index, 1);
  updateLabels(labels);
}

async function clearExtraLabels() {
  if (props.modelValue.length <= 1) return;
  const ok = await confirm({
    message: t('workspace.labels.clearExtraConfirm'),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (ok && props.modelValue[0]) updateLabels([props.modelValue[0]]);
}

async function pasteLabels() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return;
    const lines = text
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l.length > 0);
    const existing = new Set(props.modelValue.map(l => l.name));
    const newLabels = [...props.modelValue];
    for (const name of lines) {
      if (!existing.has(name)) {
        newLabels.push({
          id: crypto.randomUUID(),
          name,
          color: defaultColors[newLabels.length % defaultColors.length] ?? '#ef4444',
        });
        existing.add(name);
      }
    }
    updateLabels(newLabels);
  } catch {}
}
</script>

<template>
  <div>
    <!-- 行间只用细线分隔，名字那栏平时留白；逐行填底会连成一整块 -->
    <!-- 滚动条占掉的宽度是从内容里扣的，行的盒子够不到右边框 -->
    <!-- 行伸过这一段，内边距把内容退回原位 -->
    <!-- 父级高度 auto 时百分比 max-height 不生效，限高必须写 px -->
    <div class="overflow-hidden rounded-lg border">
      <draggable
        :model-value="modelValue"
        @update:model-value="updateLabels"
        item-key="id"
        handle=".drag-handle"
        ghost-class="drag-ghost"
        animation="150"
        class="max-h-[130px] overflow-y-auto overflow-x-hidden"
        :force-fallback="true"
        :fallback-on-body="true"
      >
        <template #item="{ element: label, index }">
          <div
            class="group -me-[var(--scrollbar-w)] flex select-auto items-center gap-2 border-b ps-2 py-1 pe-[calc(0.5rem+var(--scrollbar-w))] last:border-b-0"
          >
            <span
              class="drag-handle flex shrink-0 cursor-grab touch-none select-none items-center rounded-sm p-0.5 text-muted-foreground hover:text-secondary-foreground"
              :title="t('workspace.labels.dragToReorder')"
            >
              <GripVerticalIcon class="size-3.5" />
            </span>
            <ColorPicker
              :model-value="label.color"
              size="sm"
              @update:model-value="label.color = $event"
            />
            <input
              v-model="label.name"
              type="text"
              class="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-xs outline-none transition-all"
              :class="
                duplicateNames.has(label.name.trim())
                  ? 'shadow-[shadow:var(--field-shadow-invalid)]'
                  : 'focus:bg-elevated focus:shadow-[shadow:var(--field-shadow-focus)]'
              "
              :placeholder="t('workspace.labels.labelName')"
            />
            <div
              class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <Button
                v-if="task === 'pose'"
                variant="ghost"
                size="icon-sm"
                class="shrink-0 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                @click="emit('editKeypoint', index)"
                :title="t('pose.annoKpt.title')"
              >
                <LinkIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                class="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                @click="removeLabel(index)"
                :disabled="modelValue.length <= 1"
              >
                <XIcon />
              </Button>
            </div>
          </div>
        </template>
      </draggable>
    </div>

    <div class="mt-2 flex gap-2">
      <Button
        variant="outline"
        size="sm"
        class="text-destructive hover:border-destructive hover:bg-destructive/10"
        @click="clearExtraLabels"
        :disabled="modelValue.length <= 1"
      >
        <Trash2Icon data-icon="inline-start" />
        {{ t('workspace.labels.clearExtra') }}
      </Button>
      <Button variant="outline" size="sm" class="border-dashed" @click="addLabel">
        <PlusIcon data-icon="inline-start" />
        {{ t('workspace.labels.addLabel') }}
      </Button>
      <Button
        variant="outline"
        size="sm"
        class="border-dashed"
        @click="pasteLabels"
        :title="t('workspace.labels.pasteLabelsHint')"
      >
        <ClipboardIcon data-icon="inline-start" />
        {{ t('workspace.labels.pasteLabels') }}
      </Button>
    </div>
  </div>
</template>

<style>
/* 非 scoped：ghost 由 fallback-on-body 挂到 body 下 */
.drag-ghost {
  opacity: 0.4;
  background: var(--secondary-color) !important;
  border: 1px dashed var(--secondary-color) !important;
  border-radius: var(--radius-md) !important;
}
</style>
