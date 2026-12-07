<script setup lang="ts">
/** 图片详情弹窗：尺寸与标注统计，同时列出这张图的冲突副本。 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDateTime } from '@viz-annotate/i18n';
import type { Annotation, LabelDef, SyncConflictItem } from '@viz-annotate/types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@viz-annotate/ui';
import CheckList from '@/components/shared/CheckList.vue';
import { Icon, type IconName } from '@/components/icons';
import { providerLabel } from '@/lib/provider';

const { t } = useI18n();
const emit = defineEmits<{
  close: [];
  restore: [item: SyncConflictItem];
  delete: [item: SyncConflictItem];
  deleteMany: [paths: string[]];
  clearAll: [];
  /** 重查这张图的冲突副本 */
  refresh: [];
}>();

const props = defineProps<{
  visible: boolean;
  filename: string;
  annotations: Annotation[];
  imageWidth: number;
  imageHeight: number;
  labels: LabelDef[];
  /** 这张图的冲突副本 */
  conflicts?: SyncConflictItem[];
}>();

/** 勾选中的副本，批量操作用 */
const selected = ref<string[]>([]);

function conflictKey(item: SyncConflictItem) {
  return item.relativePath;
}

// 副本恢复或删除后就没了，勾选状态跟着收
watch(
  () => props.conflicts,
  list => {
    const alive = new Set((list ?? []).map(c => c.relativePath));
    selected.value = selected.value.filter(k => alive.has(k));
  },
);

// 打开时重查一次：副本是磁盘上的文件，在别处也能动
watch(
  () => props.visible,
  v => {
    if (v) emit('refresh');
  },
);

const labelStats = computed(() => {
  const counts: Record<string, number> = {};
  for (const ann of props.annotations) counts[ann.labelId] = (counts[ann.labelId] || 0) + 1;
  return props.labels
    .map(l => ({
      id: l.id,
      name: l.name,
      color: l.color,
      count: counts[l.id] || 0,
    }))
    .filter(s => s.count > 0)
    .sort((a, b) => b.count - a.count);
});

const typeStats = computed(() => {
  const counts: Record<string, number> = {};
  for (const ann of props.annotations)
    counts[ann.annotationType] = (counts[ann.annotationType] || 0) + 1;
  const iconMap: Record<string, IconName> = {
    rectangle: 'rectangle',
    polygon: 'polygon',
    point: 'circle-dot',
    line: 'diagonal',
    obb: 'rotate-rect',
    fixed_obb: 'fixed-obb',
    line_obb: 'line-obb',
    circle: 'circle',
    ellipse: 'ellipse',
    pose: 'cursor',
  };
  return Object.entries(counts)
    .map(([type, count]) => ({
      type,
      count,
      icon: iconMap[type] || 'circle-dot',
    }))
    .sort((a, b) => b.count - a.count);
});

function formatDate(ts: number): string {
  return formatDateTime(ts * 1000, 'full');
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="z-[100] sm:max-w-[380px]">
      <DialogHeader>
        <DialogTitle>{{ t('workspace.imageDetail.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{
          t('workspace.imageDetail.title')
        }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-4">
        <!-- 文件信息 -->
        <div class="flex flex-col gap-0.5 rounded-md border bg-background p-2.5">
          <span class="truncate font-mono text-[13px] text-foreground" :title="filename">{{
            filename
          }}</span>
          <span class="font-mono text-[11px] text-muted-foreground">
            {{ imageWidth }}×{{ imageHeight }} · {{ annotations.length }}
            {{ t('workspace.imageDetail.annotations') }}
          </span>
        </div>

        <!-- 标签分布 -->
        <div v-if="labelStats.length > 0" class="flex flex-col gap-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.imageDetail.labels') }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="s in labelStats"
              :key="s.id"
              class="flex items-center gap-1.5 rounded border px-2 py-1 text-xs"
              :style="{
                background: s.color + '18',
                borderColor: s.color + '30',
              }"
            >
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :style="{ background: s.color }" />
              <span class="font-medium text-foreground">{{ s.name }}</span>
              <span
                class="min-w-4 text-center font-mono text-[11px] font-bold"
                :style="{ color: s.color }"
                >{{ s.count }}</span
              >
            </div>
          </div>
          <div class="mt-1 flex h-1 gap-px overflow-hidden rounded-full">
            <div
              v-for="s in labelStats"
              :key="s.id + '-bar'"
              class="cursor-default rounded-sm transition-all"
              :style="{ flex: s.count, background: s.color }"
              :title="`${s.name}: ${s.count}`"
            />
          </div>
        </div>

        <!-- 类型分布 -->
        <div v-if="typeStats.length > 0" class="flex flex-col gap-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.imageDetail.types') }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="s in typeStats"
              :key="s.type"
              class="flex items-center gap-1.5 rounded border border-border bg-muted px-2 py-1 text-xs"
            >
              <Icon :name="s.icon" :size="13" class="text-muted-foreground" />
              <span class="font-mono capitalize text-secondary-foreground">{{ s.type }}</span>
              <span class="min-w-4 text-center font-mono text-[11px] font-bold text-primary">{{
                s.count
              }}</span>
            </div>
          </div>
        </div>

        <div
          v-if="annotations.length === 0"
          class="py-6 text-center text-[13px] text-muted-foreground"
        >
          {{ t('workspace.imageDetail.noAnnotations') }}
        </div>

        <!-- 冲突副本：定高，超出在这里滚。没有也要留着标题行，否则没法手动重查 -->
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {{ t('workspace.imageDetail.conflicts') }}
              <span class="font-mono font-normal">{{ conflicts?.length ?? 0 }}</span>
            </div>
            <Button size="xs" variant="ghost" @click="emit('refresh')">
              {{ t('common.refresh') }}
            </Button>
          </div>
          <CheckList
            v-if="conflicts && conflicts.length > 0"
            v-model:selected="selected"
            :items="conflicts"
            :key-of="conflictKey"
            class="h-[176px]"
          >
            <template #row="{ item }">
              <span class="truncate text-[11px] text-muted-foreground">
                {{ providerLabel(item.provider) }} · {{ formatDate(item.createdAtSec) }}
              </span>
            </template>
            <template #actions="{ item }">
              <Button size="xs" variant="outline" @click="emit('restore', item)">
                {{ t('common.restore') }}
              </Button>
              <Button size="xs" variant="ghost" @click="emit('delete', item)">
                {{ t('common.delete') }}
              </Button>
            </template>
            <template #footer>
              <Button
                size="xs"
                variant="destructive"
                :disabled="selected.length === 0"
                @click="emit('deleteMany', selected)"
              >
                {{ t('common.checkList.deleteSelected', { count: selected.length }) }}
              </Button>
              <Button size="xs" variant="outline" @click="emit('clearAll')">
                {{ t('common.checkList.clearAll') }}
              </Button>
            </template>
          </CheckList>
          <p v-else class="text-[11px] text-muted-foreground">
            {{ t('workspace.imageDetail.noConflicts') }}
          </p>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
