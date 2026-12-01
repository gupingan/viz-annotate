<script setup lang="ts">
/** 标注列表面板：选中、锁定、显隐、复制粘贴、换标签与删除。 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  LockIcon,
  LockOpenIcon,
  EyeOffIcon,
  EyeIcon,
  TriangleAlertIcon,
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  Trash2Icon,
  PencilIcon,
  ShieldCheckIcon,
} from '@lucide/vue';
import type { Annotation, LabelDef } from '@viz-annotate/types';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Button,
  Badge,
} from '@viz-annotate/ui';
import { useVirtualRange } from '@viz-annotate/composables';
import { useProjectStore } from '@/stores/project';
import { useAppStore } from '@/stores/app';
import { formatShortcut } from '@/lib/shortcuts';
import BasePanel from '@/components/shared/BasePanel.vue';
import RelabelModal from './RelabelModal.vue';

const { t } = useI18n();

const store = useProjectStore();
const appStore = useAppStore();
// 走 computed：重置所有会整体换掉 shortcuts 对象，缓存引用会显示旧键
const shortcuts = computed(() => appStore.settings.shortcuts);

/**
 * 标注列表虚拟滚动：只渲染视口里那一小截。
 *
 * 企业规模下几百上千条标注，全量 DOM 会让每次重渲染都把所有行的渲染函数跑一遍
 * （行内还有几何告警）。虚拟化把「渲染多少行」和「有多少行」解耦。
 *
 * **`store` 必须在 `useVirtualRange` 之前声明**：它内部的 `watch(rows, …)` 在 setup
 * 里会立刻读一次列表来取旧值，也就是当场求值这个 computed。
 */
const listRef = ref<HTMLElement | null>(null);
const { rows, padTop, padBottom, onScroll, rowAttrs } = useVirtualRange(
  listRef,
  computed(() => store.currentAnnotations),
);

const emit = defineEmits<{
  selectAnnotation: [id: string, e: MouseEvent];
  deleteAnnotation: [id: string];
  toggleLock: [id: string];
  toggleVisibility: [id: string];
  toggleLockSelected: [];
  toggleVisibilitySelected: [];
  copy: [];
  paste: [];
  deleteSelected: [];
  relabelSelected: [labelId: string];
  trustSelected: [];
}>();

const showRelabel = ref(false);

const hasUntrustedSelected = computed(() => {
  for (const id of store.selectedAnnotationIds) {
    const ann = store.currentAnnotations.find(a => a.id === id);
    if (ann?.fromPredict) return true;
  }
  return false;
});

const firstSelectedLabelId = computed(() => {
  const first = store.currentAnnotations.find(a => store.selectedAnnotationIds.has(a.id));
  return first?.labelId ?? '';
});

function polygonArea(points: { x: number; y: number }[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++)
    area += points[j]!.x * points[i]!.y - points[i]!.x * points[j]!.y;
  return Math.abs(area) / 2;
}

function getAnnotationWarnings(ann: Annotation): string[] {
  const warnings: string[] = [];
  if (ann.points.length === 0) return warnings;
  const record = store.currentRecord;
  if (record && record.imageWidth > 0 && record.imageHeight > 0) {
    const oob = ann.points.some(p => {
      return p.x < 0 || p.y < 0 || p.x > record.imageWidth || p.y > record.imageHeight;
    });

    if (oob) warnings.push(t('workspace.annotations.warnings.outOfBounds'));
  }
  switch (ann.annotationType) {
    case 'rectangle': {
      const [p1, p2] = ann.points;
      if (Math.abs((p2!.x - p1!.x) * (p2!.y - p1!.y)) < 20)
        warnings.push(t('workspace.annotations.warnings.tooSmall'));
      break;
    }
    case 'line': {
      const [p1, p2] = ann.points;
      if (Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y) < 5)
        warnings.push(t('workspace.annotations.warnings.lineTooShort'));
      break;
    }
    case 'polygon':
    case 'obb': {
      if (polygonArea(ann.points) < 20)
        warnings.push(t('workspace.annotations.warnings.polygonTooSmall'));
      break;
    }
  }
  if (ann.fromPredict) {
    warnings.push(t('workspace.annotations.warnings.fromPredict'));
  }
  return warnings;
}
</script>

<template>
  <BasePanel :title="t('workspace.annotations.title')" collapsible>
    <template #actions>
      <Badge variant="secondary" class="font-mono text-[11px]">{{
        store.currentAnnotations.length
      }}</Badge>
    </template>

    <div ref="listRef" class="min-h-0 flex-1 overflow-y-auto py-1" @scroll="onScroll">
      <div :style="{ height: `${padTop}px` }" aria-hidden="true" />
      <div
        v-for="{ item: ann } in rows"
        :key="ann.id"
        v-bind="rowAttrs"
        class="group flex cursor-pointer select-none items-center gap-1 px-3 py-1.5 text-[13px] transition-all"
        :class="{
          'bg-primary/10': store.selectedAnnotationIds.has(ann.id),
          'opacity-40': ann.hidden,
          'hover:bg-muted': !store.selectedAnnotationIds.has(ann.id),
        }"
        @click="emit('selectAnnotation', ann.id, $event)"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          class="shrink-0"
          :class="ann.locked ? 'text-warning' : 'text-muted-foreground hover:text-primary'"
          @click.stop="emit('toggleLock', ann.id)"
        >
          <LockIcon v-if="ann.locked" />
          <LockOpenIcon v-else />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          class="shrink-0"
          :class="
            ann.hidden
              ? 'text-muted-foreground opacity-40'
              : 'text-muted-foreground hover:text-primary'
          "
          @click.stop="emit('toggleVisibility', ann.id)"
        >
          <EyeOffIcon v-if="ann.hidden" />
          <EyeIcon v-else />
        </Button>
        <TooltipProvider v-if="getAnnotationWarnings(ann).length > 0">
          <Tooltip>
            <TooltipTrigger>
              <TriangleAlertIcon
                class="size-3.5 shrink-0"
                :style="{ color: store.getLabelColor(ann.labelId) }"
              />
            </TooltipTrigger>
            <TooltipContent side="left" class="max-w-[200px] flex-col items-start">
              <div v-for="(w, i) in getAnnotationWarnings(ann)" :key="i" class="text-xs">
                {{ i + 1 }}. {{ w }}
              </div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <span
          class="mx-1 flex-1 truncate text-foreground"
          :title="store.getLabelName(ann.labelId)"
          :style="{ color: store.getLabelColor(ann.labelId) }"
          >{{ store.getLabelName(ann.labelId) }}</span
        >
        <span
          class="max-w-[30%] truncate font-mono text-[10px] text-muted-foreground"
          :title="ann.annotationType"
          >{{ ann.annotationType }}</span
        >
        <Button
          variant="ghost"
          size="icon-sm"
          :disabled="ann.locked"
          class="shrink-0 text-muted-foreground"
          :class="
            ann.locked
              ? 'cursor-not-allowed opacity-40'
              : 'opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100'
          "
          @click.stop="emit('deleteAnnotation', ann.id)"
        >
          <Trash2Icon />
        </Button>
      </div>
      <div :style="{ height: `${padBottom}px` }" aria-hidden="true" />
      <div
        v-if="store.currentAnnotations.length === 0"
        class="p-4 text-center text-xs text-muted-foreground"
      >
        {{ t('workspace.annotations.noAnnotations') }}
      </div>
    </div>

    <template #footer>
      <div class="flex flex-1 shrink-0 justify-between py-1.5">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.selectedCount === 0"
                @click="emit('copy')"
                ><ClipboardCopyIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.copy', { shortcut: formatShortcut(shortcuts.copy) })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.clipboard.length === 0"
                @click="emit('paste')"
                ><ClipboardPasteIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.paste', { shortcut: formatShortcut(shortcuts.paste) })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.selectedCount === 0"
                @click="emit('toggleLockSelected')"
                ><LockIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.toggleLock', {
                shortcut: formatShortcut(shortcuts.toggleLock),
              })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.selectedCount === 0"
                @click="emit('toggleVisibilitySelected')"
                ><EyeIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.toggleVisibilitySelected', {
                shortcut: formatShortcut(shortcuts.toggleVisibility),
              })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="!hasUntrustedSelected"
                @click="emit('trustSelected')"
                ><ShieldCheckIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.trust', {
                shortcut: formatShortcut(shortcuts.trustSelected),
              })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.selectedCount === 0"
                @click="emit('deleteSelected')"
                ><Trash2Icon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{
              t('workspace.annotations.deleteSelected', {
                shortcut: formatShortcut(shortcuts.delete),
              })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="outline"
                size="icon-sm"
                :disabled="store.selectedCount === 0"
                @click="showRelabel = true"
                ><PencilIcon
              /></Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('workspace.annotations.changeLabel') }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </template>

    <RelabelModal
      :visible="showRelabel"
      :labels="store.labels"
      :current-label-id="firstSelectedLabelId"
      @close="showRelabel = false"
      @select="emit('relabelSelected', $event)"
    />
  </BasePanel>
</template>
