<script setup lang="ts">
/** 关键点定义编辑弹窗：增删改名换色、拖拽排序，右侧骨架预览。 */
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import draggable from 'vuedraggable';
import { PlusIcon, GripVerticalIcon } from '@lucide/vue';
import type { KeypointDef } from '@viz-annotate/types';
import {
  Badge,
  Button,
  ColorPicker,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@viz-annotate/ui';
import { useProjectStore } from '@/stores/project';
import SkeletonCanvas from './SkeletonCanvas.vue';

const { t } = useI18n();
const store = useProjectStore();

const props = defineProps<{
  visible: boolean;
  labelId: string;
  labelName: string;
  labelColor: string;
  keypointDefs: KeypointDef[];
  skeleton: [number, number][];
}>();

const emit = defineEmits<{
  'update:visible': [v: boolean];
}>();

const localDefs = ref<KeypointDef[]>([]);
const localSkel = ref<[number, number][]>([]);
/**
 * 与 localDefs 等长：每条草稿在打开对话框时 keypoint_defs 里的下标（新建的为 -1）。
 *
 * 草稿里的位置会因为删除/拖拽而变，但标注的 keypoints 认的是**原始**下标 ——
 * 必须靠这个映射还原出「新第 i 项 ← 旧第几个」。旧下标没出现在里面的即被删除。
 */
const origins = ref<number[]>([]);

watch(
  () => props.visible,
  v => {
    if (v) {
      localDefs.value = JSON.parse(JSON.stringify(props.keypointDefs));
      localSkel.value = JSON.parse(JSON.stringify(props.skeleton));
      origins.value = props.keypointDefs.map((_, i) => i);
    }
  },
);

/** 拖拽行：`idx` 是松手前的草稿下标 */
type DraftRow = { key: string; idx: number; def: KeypointDef };

const draftRows = computed<DraftRow[]>(() =>
  localDefs.value.map((def, idx) => ({ key: `kp-${idx}`, idx, def })),
);

/** 拖拽换序：草稿与骨架下标对一起换，origins 跟着走 */
function reorder(rows: DraftRow[]) {
  const toNew = new Map(rows.map((r, i) => [r.idx, i]));
  localSkel.value = localSkel.value
    .map(([a, b]): [number, number] => [toNew.get(a) ?? -1, toNew.get(b) ?? -1])
    .filter(([a, b]) => a >= 0 && b >= 0);
  origins.value = rows.map(r => origins.value[r.idx]!);
  localDefs.value = rows.map(r => r.def);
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
  '#e11d48',
  '#0891b2',
  '#7c3aed',
];

function addKeypoint() {
  const count = localDefs.value.length;
  const angle = (2 * Math.PI * count) / Math.max(count + 1, 2) - Math.PI / 2;
  localDefs.value = [
    ...localDefs.value,
    {
      name: '',
      color: defaultColors[count % defaultColors.length] ?? '#3b82f6',
      x: 0.5 + 0.35 * Math.cos(angle),
      y: 0.5 + 0.35 * Math.sin(angle),
    },
  ];
  origins.value = [...origins.value, -1]; // 新建的在标注里没有对应关键点
}

function removeKeypoint(idx: number) {
  // 从 origins 里去掉即代表「删除」：保存时旧下标缺席，标注里的对应关键点会被丢掉
  origins.value = origins.value.filter((_, i) => i !== idx);

  const defs = [...localDefs.value];
  defs.splice(idx, 1);
  localDefs.value = defs;
  // 同步更新骨架索引
  localSkel.value = localSkel.value
    .filter(([a, b]) => a !== idx && b !== idx)
    .map(([a, b]): [number, number] => [a > idx ? a - 1 : a, b > idx ? b - 1 : b]);
}

function updateName(idx: number, name: string) {
  localDefs.value = localDefs.value.map((k, i) => (i === idx ? { ...k, name } : k));
}

function updateColor(idx: number, color: string) {
  localDefs.value = localDefs.value.map((k, i) => (i === idx ? { ...k, color } : k));
}

function handleSave() {
  // origins 不能省：keypoints[i] 对齐 keypoint_defs[i]，删了定义/换了顺序而标注不动，
  // 坐标就会整体错位到别的关节上
  store.updateKeypointDefs(props.labelId, localDefs.value, localSkel.value, origins.value);
  emit('update:visible', false);
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('update:visible', $event)">
    <DialogContent class="z-[100] flex max-h-[85vh] flex-col sm:max-w-[820px]">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <span class="size-3 rounded-full" :style="{ background: labelColor }" />
          {{ labelName }} — {{ t('pose.annoKpt.title') }}
          <Badge v-if="localDefs.length" variant="secondary" class="text-[10px]">
            {{ localDefs.length }}
          </Badge>
        </DialogTitle>
        <DialogDescription class="sr-only">{{ t('pose.annoKpt.expandDesc') }}</DialogDescription>
      </DialogHeader>

      <!-- 关键点列表 + 画布 并排 -->
      <div class="flex min-h-0 flex-1 gap-4 overflow-hidden">
        <!-- 左栏：关键点列表 -->
        <div class="w-56 shrink-0 overflow-y-auto">
          <div class="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
            {{ t('pose.panel.title') }}
          </div>
          <draggable
            :model-value="draftRows"
            @update:model-value="reorder"
            item-key="key"
            handle=".drag-handle"
            ghost-class="drag-ghost"
            animation="150"
            :force-fallback="true"
            :fallback-on-body="true"
            class="flex max-h-[50vh] flex-col overflow-y-auto pr-2"
          >
            <template #item="{ element: row, index }">
              <div
                class="group flex items-center gap-1.5 border-b border-border/30 py-1 last:border-b-0 hover:bg-accent/30"
              >
                <span
                  class="drag-handle shrink-0 cursor-grab text-muted-foreground/40 active:cursor-grabbing"
                  :title="t('workspace.labels.dragToReorder')"
                >
                  <GripVerticalIcon class="size-3" />
                </span>
                <span class="w-5 shrink-0 text-center text-[10px] text-muted-foreground">{{
                  index
                }}</span>
                <ColorPicker
                  :model-value="row.def.color"
                  size="sm"
                  :show-input="false"
                  @update:model-value="updateColor(row.idx, $event)"
                />
                <input
                  :value="row.def.name"
                  @input="updateName(row.idx, ($event.target as HTMLInputElement).value)"
                  type="text"
                  class="h-6 min-w-0 flex-1 rounded bg-background shadow-[shadow:var(--field-shadow)] px-1.5 text-[10px] outline-none transition-all focus:shadow-[shadow:var(--field-shadow-focus)]"
                  :placeholder="t('pose.kptNamePlaceholder')"
                />
                <button
                  class="tap shrink-0 text-muted-foreground/50 hover:text-destructive"
                  @click="removeKeypoint(row.idx)"
                >
                  ×
                </button>
              </div>
            </template>
          </draggable>
          <div class="mt-2">
            <Button
              variant="outline"
              size="sm"
              class="h-6 w-full border-dashed text-[11px]"
              @click="addKeypoint"
            >
              <PlusIcon data-icon="inline-start" class="size-3" />
              {{ t('pose.addKeypoint') }}
            </Button>
          </div>
        </div>

        <!-- 右栏：骨架画布 -->
        <div class="min-w-0 flex-1">
          <SkeletonCanvas
            :model-value="localDefs"
            :skeleton="localSkel"
            :width="520"
            :height="380"
            :show-connections="true"
            @update:model-value="localDefs = $event"
            @update:skeleton="localSkel = $event"
          />
        </div>
      </div>

      <div class="flex justify-end gap-2 border-t border-border/30 pt-3">
        <Button variant="outline" @click="emit('update:visible', false)">{{
          t('common.cancel')
        }}</Button>
        <Button @click="handleSave">{{ t('common.save') }}</Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
