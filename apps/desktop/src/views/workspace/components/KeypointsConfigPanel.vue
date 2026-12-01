<script setup lang="ts">
/** 侧栏里的骨架配置面板，编辑当前标签的 keypoints 与 skeleton。 */
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import draggable from 'vuedraggable';
import type { LabelDef, KeypointDef } from '@viz-annotate/types';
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
import {
  PlusIcon,
  Maximize2Icon,
  Trash2Icon,
  ClipboardPasteIcon,
  GripVerticalIcon,
} from '@lucide/vue';
import { useProjectStore } from '@/stores/project';
import { keypointSlot } from '@/lib/keypointLayout';
import { useToast, useConfirm } from '@viz-annotate/composables';
import BasePanel from '@/components/shared/BasePanel.vue';
import SkeletonCanvas from './SkeletonCanvas.vue';

const { t } = useI18n();
const store = useProjectStore();
const toast = useToast();
const { confirm } = useConfirm();

const props = defineProps<{
  /** 折叠状态 v-model:collapsed */
  collapsed?: boolean;
}>();

const emit = defineEmits<{
  'update:collapsed': [value: boolean];
}>();

const isCollapsed = computed({
  get: () => props.collapsed ?? false,
  set: v => emit('update:collapsed', v),
});

const activeLabel = computed(() => store.labels.find(l => l.id === store.activeLabelId));
const kptDefs = computed(() => activeLabel.value?.keypointDefs ?? []);
const skeleton = computed(() => activeLabel.value?.skeleton ?? []);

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

function updateKpts(updates: { keypointDefs?: KeypointDef[]; skeleton?: [number, number][] }) {
  if (!activeLabel.value) return;
  store.updateLabelDef(activeLabel.value.id, updates);
}

// ---- 关键点 CRUD ----

/** 新加的点摆哪儿。与预览画布缺坐标时补的摆位同一套，别一个圈大一个圈小 */
function slotFor(count: number) {
  return keypointSlot(count, count + 1);
}

function addKeypoint() {
  const defs = [...kptDefs.value];
  const slot = slotFor(defs.length);
  defs.push({
    name: '',
    color: defaultColors[defs.length % defaultColors.length] ?? '#3b82f6',
    x: slot.x,
    y: slot.y,
  });
  updateKpts({ keypointDefs: defs });
}

async function pasteKeypoints() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return;
    const lines = text
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l.length > 0);
    if (lines.length === 0) return;

    const existing = new Set(kptDefs.value.map(k => k.name));
    const defs = [...kptDefs.value];
    let added = 0;
    for (const name of lines) {
      if (existing.has(name)) continue;
      const slot = slotFor(defs.length);
      defs.push({
        name,
        color: defaultColors[defs.length % defaultColors.length] ?? '#3b82f6',
        x: slot.x,
        y: slot.y,
      });
      existing.add(name);
      added++;
    }
    if (added > 0) {
      updateKpts({ keypointDefs: defs });
      toast.success(t('pose.annoKpt.pasteSuccess', { count: added }));
    } else {
      toast.info(t('pose.annoKpt.pasteDuplicate'));
    }
  } catch {
    toast.error(t('pose.annoKpt.pasteError'));
  }
}

/**
 * 拖拽行：`idx` 是它在松手前 keypointDefs 里的下标。
 * 顺序就是 keypoints 的下标（keypoints[i] 对齐 keypointDefs[i]），换了必须连标注一起换。
 */
type KptRow = { key: string; idx: number; def: KeypointDef };

const kptRows = computed<KptRow[]>(() =>
  kptDefs.value.map((def, idx) => ({ key: `kp-${idx}`, idx, def })),
);

/** 按 origins（新第 i 项 ← 旧第 origins[i] 个）把骨架下标对换算到新顺序 */
function remapSkel(origins: number[]): [number, number][] {
  return skeleton.value
    .map(([a, b]): [number, number] => [origins.indexOf(a), origins.indexOf(b)])
    .filter(([a, b]) => a >= 0 && b >= 0);
}

function reorderKeypoints(rows: KptRow[]) {
  const label = activeLabel.value;
  if (!label) return;
  const origins = rows.map(r => r.idx);
  store.updateKeypointDefs(
    label.id,
    rows.map(r => r.def),
    remapSkel(origins),
    origins,
  );
}

async function removeKeypoint(idx: number) {
  const name = kptDefs.value[idx]?.name || `#${idx}`;
  const ok = await confirm({
    message: t('pose.annoKpt.deleteConfirm', { name }),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (!ok) return;
  // 放在 await 之后取：确认框挂起期间标签可能已经不在了
  const label = activeLabel.value;
  if (!label) return;
  // 带上 origins：只删定义不删标注里的关键点，后面的坐标会整体上移一格
  const origins = kptDefs.value.map((_, i) => i).filter(i => i !== idx);
  store.updateKeypointDefs(
    label.id,
    kptDefs.value.filter((_, i) => i !== idx),
    remapSkel(origins),
    origins,
  );
}

function updateKeypointName(idx: number, name: string) {
  updateKpts({ keypointDefs: kptDefs.value.map((k, i) => (i === idx ? { ...k, name } : k)) });
}

function updateKeypointColor(idx: number, color: string) {
  updateKpts({ keypointDefs: kptDefs.value.map((k, i) => (i === idx ? { ...k, color } : k)) });
}

// ---- 弹窗 ----
const showExpandDialog = ref(false);
</script>

<template>
  <BasePanel
    v-if="activeLabel"
    v-model:collapsed="isCollapsed"
    :title="t('pose.annoKpt.title')"
    collapsible
  >
    <template #actions>
      <Badge variant="secondary" class="text-[10px]">
        {{ kptDefs.length }}
      </Badge>
    </template>

    <!-- 关键点列表：可拖拽换序。顺序即 keypoints 的下标，换序必须连标注一起换 -->
    <draggable
      :model-value="kptRows"
      @update:model-value="reorderKeypoints"
      item-key="key"
      handle=".drag-handle"
      ghost-class="drag-ghost"
      animation="150"
      :force-fallback="true"
      :fallback-on-body="true"
    >
      <template #item="{ element: row, index }">
        <div
          class="group flex items-center gap-1.5 border-b border-border/30 px-2 py-1 last:border-b-0 hover:bg-accent/30"
        >
          <span
            class="drag-handle shrink-0 cursor-grab text-muted-foreground/40 active:cursor-grabbing"
            :title="t('workspace.labels.dragToReorder')"
          >
            <GripVerticalIcon class="size-3" />
          </span>
          <span class="w-4 shrink-0 text-center text-[10px] text-muted-foreground">{{
            index
          }}</span>
          <ColorPicker
            :model-value="row.def.color"
            size="sm"
            :show-input="false"
            @update:model-value="updateKeypointColor(row.idx, $event)"
          />
          <input
            :value="row.def.name"
            @input="updateKeypointName(row.idx, ($event.target as HTMLInputElement).value)"
            type="text"
            class="h-6 min-w-0 flex-1 rounded bg-background shadow-[shadow:var(--field-shadow)] px-1.5 text-[10px] outline-none transition-all focus:shadow-[shadow:var(--field-shadow-focus)]"
            :placeholder="t('pose.kptNamePlaceholder')"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground/50 hover:text-destructive"
            @click="removeKeypoint(row.idx)"
          >
            <Trash2Icon class="size-3" />
          </Button>
        </div>
      </template>
    </draggable>

    <div class="flex gap-1 px-2 py-1.5">
      <Button variant="ghost" size="sm" class="h-6 text-[11px]" @click="addKeypoint">
        <PlusIcon data-icon="inline-start" class="size-3" />
        {{ t('pose.addKeypoint') }}
      </Button>
      <Button variant="ghost" size="sm" class="h-6 text-[11px]" @click="pasteKeypoints">
        <ClipboardPasteIcon data-icon="inline-start" class="size-3" />
        {{ t('pose.pasteKeypoints') }}
      </Button>
    </div>

    <!-- Canvas 骨架编辑器 -->
    <div class="flex flex-col border-t border-border/30 px-2 py-2">
      <div class="mb-1.5 flex items-center justify-between">
        <span class="text-[10px] uppercase tracking-wider text-muted-foreground">
          {{ t('pose.skeleton') }}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          class="size-5"
          :title="t('pose.annoKpt.expand')"
          @click="showExpandDialog = true"
        >
          <Maximize2Icon class="size-3 text-muted-foreground" />
        </Button>
      </div>

      <div class="flex justify-center">
        <SkeletonCanvas
          :model-value="kptDefs"
          :skeleton="skeleton"
          :width="200"
          :height="180"
          :ctrl-zoom="true"
          @update:model-value="updateKpts({ keypointDefs: $event })"
          @update:skeleton="updateKpts({ skeleton: $event })"
        />
      </div>
    </div>
  </BasePanel>

  <!-- 放大编辑弹窗 -->
  <Dialog :open="showExpandDialog" @update:open="showExpandDialog = $event">
    <DialogContent class="sm:max-w-[760px]">
      <DialogHeader>
        <DialogTitle>{{ t('pose.annoKpt.title') }} — {{ activeLabel?.name }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('pose.annoKpt.expandDesc') }}</DialogDescription>
      </DialogHeader>
      <div class="py-2">
        <SkeletonCanvas
          :model-value="kptDefs"
          :skeleton="skeleton"
          :width="620"
          :height="420"
          :show-connections="true"
          @update:model-value="updateKpts({ keypointDefs: $event })"
          @update:skeleton="updateKpts({ skeleton: $event })"
        />
      </div>
    </DialogContent>
  </Dialog>
</template>
