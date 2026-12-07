<script setup lang="ts">
/** 标注列表面板：选中、锁定、显隐、筛选、复制粘贴、换标签与删除。 */
import { computed, ref, watch } from 'vue';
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
  ListFilterIcon,
  XIcon,
} from '@lucide/vue';
import type { Annotation, LabelDef } from '@viz-annotate/types';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Button,
  Badge,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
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
 * 数据源是筛选后的列表，画布仍看全量：筛掉不等于不存在。
 *
 * `store` 必须在 `useVirtualRange` 之前声明：它内部的 `watch(rows, …)` 在 setup
 * 里会立刻读一次列表来取旧值，也就是当场求值这个 computed。
 */
const listRef = ref<HTMLElement | null>(null);
const { rows, padTop, padBottom, onScroll, rowAttrs } = useVirtualRange(
  listRef,
  computed(() => store.visibleAnnotations),
);

const sourceOptions = [
  { value: 'all', labelKey: 'workspace.annotations.filterSourceAll' },
  { value: 'manual', labelKey: 'workspace.annotations.filterSourceManual' },
  { value: 'assist', labelKey: 'workspace.annotations.filterSourceAssist' },
] as const;

const lockOptions = [
  { value: 'all', labelKey: 'workspace.annotations.filterLockAll' },
  { value: 'locked', labelKey: 'workspace.annotations.filterLockLocked' },
  { value: 'unlocked', labelKey: 'workspace.annotations.filterLockUnlocked' },
] as const;

/** 勾选中的标签数，用于二级菜单标题后的计数 */
const pickedLabelCount = computed(() => store.annotationFilter.labels.length);

/**
 * 一级菜单里紧跟维度名的当前值。
 *
 * 默认那档（不限）返回空串，行首读起来是「Source ›」，不是「Source Any source ›」。
 */
function pickedValueLabel(
  options: readonly { value: string; labelKey: string }[],
  value: string,
): string {
  const hit = options.find(o => o.value === value);
  return !hit || hit.value === 'all' ? '' : t(hit.labelKey);
}

const sourceValueLabel = computed(() =>
  pickedValueLabel(sourceOptions, store.annotationFilter.source),
);
const lockValueLabel = computed(() => pickedValueLabel(lockOptions, store.annotationFilter.lock));

// 筛选后条数变少，滚动位置可能落在新列表外面；回顶，让虚拟窗口从第一行算
watch(
  () => store.annotationFilter,
  () => {
    if (listRef.value) listRef.value.scrollTop = 0;
  },
  { deep: true },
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
      <div class="flex items-center gap-1">
        <Badge variant="secondary" class="font-mono text-[11px]">
          {{
            store.annotationFilterActive
              ? `${store.visibleAnnotations.length}/${store.currentAnnotations.length}`
              : store.currentAnnotations.length
          }}
        </Badge>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground hover:text-foreground"
              :title="t('workspace.annotations.filter')"
              :aria-label="t('workspace.annotations.filter')"
            >
              <!-- 生效色挂在图标上：按钮自带 hover:text-foreground，挂在外层会被它盖掉 -->
              <ListFilterIcon :class="store.annotationFilterActive ? 'text-primary' : ''" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-[210px]">
            <DropdownMenuLabel>{{ t('workspace.annotations.filterTitle') }}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <!--
              每一行是「维度名 + 当前值 + 重置」。
              DropdownMenuSub 自己不出 DOM 节点，SubContent 走 Teleport，
              所以这一层 flex 的直接子元素只有触发按钮和重置按钮。
            -->
            <div class="flex items-center gap-0.5">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger class="min-w-0 flex-1 text-[11px]">
                  <span class="shrink-0">{{ t('workspace.annotations.filterByLabel') }}</span>
                  <span v-if="pickedLabelCount" class="min-w-0 truncate font-mono text-primary">
                    {{ pickedLabelCount }}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent class="max-h-[280px] min-w-[180px] overflow-y-auto">
                  <DropdownMenuCheckboxItem
                    v-for="l in store.labels"
                    :key="l.id"
                    class="text-[11px]"
                    :model-value="store.annotationFilter.labels.includes(l.id)"
                    @update:model-value="() => store.toggleAnnotationFilterLabel(l.id)"
                  >
                    <span
                      class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-black/10"
                      :style="{ background: l.color }"
                    />
                    <span class="truncate">{{ l.name }}</span>
                  </DropdownMenuCheckboxItem>
                  <div
                    v-if="store.labels.length === 0"
                    class="px-1.5 py-1 text-[11px] text-muted-foreground"
                  >
                    {{ t('workspace.labels.noLabels') }}
                  </div>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <button
                v-if="pickedLabelCount"
                class="tap flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground"
                :title="t('common.reset')"
                :aria-label="t('common.reset')"
                @click="store.annotationFilter.labels = []"
              >
                <XIcon class="size-3" />
              </button>
            </div>
            <div class="flex items-center gap-0.5">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger class="min-w-0 flex-1 text-[11px]">
                  <span class="shrink-0">{{ t('workspace.annotations.filterBySource') }}</span>
                  <span v-if="sourceValueLabel" class="min-w-0 truncate text-primary">
                    {{ sourceValueLabel }}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent class="min-w-[150px]">
                  <DropdownMenuRadioGroup
                    :model-value="store.annotationFilter.source"
                    @update:model-value="(v: any) => (store.annotationFilter.source = v)"
                  >
                    <DropdownMenuRadioItem
                      v-for="opt in sourceOptions"
                      :key="opt.value"
                      :value="opt.value"
                      class="text-[11px]"
                    >
                      {{ t(opt.labelKey) }}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <button
                v-if="sourceValueLabel"
                class="tap flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground"
                :title="t('common.reset')"
                :aria-label="t('common.reset')"
                @click="store.annotationFilter.source = 'all'"
              >
                <XIcon class="size-3" />
              </button>
            </div>
            <div class="flex items-center gap-0.5">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger class="min-w-0 flex-1 text-[11px]">
                  <span class="shrink-0">{{ t('workspace.annotations.filterByLock') }}</span>
                  <span v-if="lockValueLabel" class="min-w-0 truncate text-primary">
                    {{ lockValueLabel }}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent class="min-w-[150px]">
                  <DropdownMenuRadioGroup
                    :model-value="store.annotationFilter.lock"
                    @update:model-value="(v: any) => (store.annotationFilter.lock = v)"
                  >
                    <DropdownMenuRadioItem
                      v-for="opt in lockOptions"
                      :key="opt.value"
                      :value="opt.value"
                      class="text-[11px]"
                    >
                      {{ t(opt.labelKey) }}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <button
                v-if="lockValueLabel"
                class="tap flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground"
                :title="t('common.reset')"
                :aria-label="t('common.reset')"
                @click="store.annotationFilter.lock = 'all'"
              >
                <XIcon class="size-3" />
              </button>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              class="text-[11px]"
              :disabled="!store.annotationFilterActive"
              @click="store.resetAnnotationFilter()"
            >
              {{ t('workspace.annotations.filterClear') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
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
      <div
        v-else-if="store.visibleAnnotations.length === 0"
        class="flex flex-col items-center gap-1 p-4 text-center text-xs text-muted-foreground"
      >
        {{ t('workspace.annotations.noMatch') }}
        <Button variant="link" size="xs" class="h-auto p-0 text-[11px]" @click="store.resetAnnotationFilter()">
          {{ t('workspace.annotations.filterClear') }}
        </Button>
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
