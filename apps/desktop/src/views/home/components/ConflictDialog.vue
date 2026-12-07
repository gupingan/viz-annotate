<script setup lang="ts">
/** 同步冲突逐条处置弹窗，条目按配置、项目、标注记录分组。 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { SyncConflictItem } from '@viz-annotate/types';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import { tauri } from '@/api';
import { providerLabel } from '@/lib/provider';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@viz-annotate/ui';

const { t } = useI18n();
const toast = useToast();
const { confirm } = useConfirm();

const props = defineProps<{
  visible: boolean;
  /** 项目 ID 与显示名 */
  project: { id: string; name: string };
}>();

const emit = defineEmits<{ close: []; changed: [] }>();

const items = ref<SyncConflictItem[]>([]);
const loading = ref(false);

/** 按副本对应的对象分组，空组不出现 */
const groups = computed(() =>
  [
    {
      key: 'config',
      labelKey: 'home.conflicts.groupConfig',
      list: items.value.filter(i => i.kind === 'config'),
    },
    {
      key: 'predict',
      labelKey: 'home.conflicts.groupPredict',
      list: items.value.filter(i => i.kind === 'predict'),
    },
    {
      key: 'record',
      labelKey: 'home.conflicts.groupRecords',
      list: items.value.filter(i => i.kind === 'record'),
    },
  ].filter(g => g.list.length > 0),
);

/** 标注记录按图片名显示，其余显示原文件名 */
function displayName(item: SyncConflictItem): string {
  return item.imageFilename ?? item.originalPath;
}

async function reload() {
  loading.value = true;
  try {
    items.value = await tauri.syncListProjectConflicts(props.project.id);
  } catch (e) {
    toast.error(`${t('home.conflicts.failed')}\n${String(e)}`);
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.visible,
  v => {
    if (v) void reload();
  },
);

async function restore(item: SyncConflictItem) {
  try {
    await tauri.syncRestoreProjectConflict(props.project.id, item.relativePath);
    emit('changed');
    await reload();
  } catch (e) {
    toast.error(`${t('home.conflicts.failed')}\n${String(e)}`);
  }
}

async function remove(item: SyncConflictItem) {
  try {
    await tauri.syncDeleteProjectConflict(props.project.id, item.relativePath);
    emit('changed');
    await reload();
  } catch (e) {
    toast.error(`${t('home.conflicts.failed')}\n${String(e)}`);
  }
}

async function clearAll() {
  const ok = await confirm({
    title: t('home.conflicts.clearAll'),
    message: t('home.conflicts.clearAllMsg', { project: props.project.name }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  try {
    const n = await tauri.syncClearProjectConflicts(props.project.id);
    toast.success(t('home.conflicts.cleared', { count: n }));
    emit('changed');
    await reload();
  } catch (e) {
    toast.error(`${t('home.conflicts.failed')}\n${String(e)}`);
  }
}

function formatDate(ts: number): string {
  return formatDateTime(ts * 1000, 'full');
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="sm:max-w-[560px]">
      <DialogHeader>
        <DialogTitle>{{ t('home.conflicts.title', { project: project.name }) }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ t('home.conflicts.title', { project: project.name }) }}
        </DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-3">
        <p v-if="loading" class="text-xs text-muted-foreground">{{ t('common.loading') }}</p>
        <p v-else-if="items.length === 0" class="text-xs text-muted-foreground">
          {{ t('home.conflicts.empty') }}
        </p>

        <!-- 每组各有一个滚动区，翻一组时其它组不动 -->
        <section v-for="group in groups" :key="group.key" class="flex flex-col gap-2">
          <h4
            class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
          >
            {{ t(group.labelKey) }}
            <span class="font-mono font-normal">{{ group.list.length }}</span>
          </h4>
          <div class="flex max-h-[132px] flex-col gap-2 overflow-y-auto pr-1">
            <div
              v-for="item in group.list"
              :key="item.relativePath"
              class="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
            >
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="truncate font-mono text-xs">{{ displayName(item) }}</span>
                <span class="text-[11px] text-muted-foreground">
                  {{ providerLabel(item.provider) }} ·
                  {{ t('home.conflicts.createdAt', { date: formatDate(item.createdAtSec) }) }}
                </span>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <Button size="sm" variant="outline" class="h-7 text-xs" @click="restore(item)">
                  {{ t('common.restore') }}
                </Button>
                <Button size="sm" variant="ghost" class="h-7 text-xs" @click="remove(item)">
                  {{ t('common.delete') }}
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <DialogFooter>
        <Button variant="outline" size="sm" :disabled="items.length === 0" @click="clearAll">
          {{ t('home.conflicts.clearAll') }}
        </Button>
        <Button size="sm" @click="emit('close')">{{ t('common.close') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
