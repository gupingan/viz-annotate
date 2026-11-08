<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  CloudDownloadIcon,
  CloudUploadIcon,
  ListChecksIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  Trash2Icon,
  TrashIcon,
  XIcon,
} from '@lucide/vue';
import { Button, Separator } from '@viz-annotate/ui';

/**
 * 主页右下角的项目管理按钮。
 *
 * 悬停展开菜单，按钮本身只是菜单的开关，图标不随状态变。
 * 同步相关的批量操作只在总开关打开时出现，刷新列表始终可用。
 * 清理已删标注对所有开了云同步的项目一起做，不是单个项目的事。
 * 动作由父组件执行，这里只管外观与开合。
 */
const { t } = useI18n();

defineProps<{
  /** 同步总开关。只决定一键推送、一键拉取出不出现 */
  syncOn?: boolean;
  /** 批量操作进行中 */
  busy?: boolean;
  /** 批量进度，null 表示没在跑 */
  progress?: { done: number; total: number } | null;
  /** 多选模式，菜单整套换掉 */
  multi?: boolean;
  /** 勾选了几个项目 */
  selectedCount?: number;
  /** 列表里一共几个项目 */
  totalCount?: number;
}>();

const emit = defineEmits<{
  'push-all': [];
  'pull-all': [];
  'purge-deleted': [];
  refresh: [];
  'enter-multi': [];
  'exit-multi': [];
  'select-all': [];
  'invert-selection': [];
  'clear-selection': [];
  'push-selected': [];
  'pull-selected': [];
  'delete-selected': [];
}>();

/** 菜单开合。鼠标移入展开、移出收起，点按钮也能切 */
const open = ref(false);

/** 收起菜单再派发动作 */
function fire(action: () => void) {
  open.value = false;
  action();
}
</script>

<template>
  <div
    class="absolute bottom-6 right-6 z-40 flex flex-col items-end gap-2"
    @mouseenter="open = true"
    @mouseleave="open = false"
  >
    <p
      v-if="progress"
      class="rounded-full bg-background/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm"
    >
      {{ t('home.batch.working', progress) }}
    </p>

    <div v-show="open" class="flex flex-col items-end gap-2">
      <template v-if="multi">
        <div
          class="flex items-center gap-0.5 rounded-full border bg-background py-0.5 pl-3 pr-0.5 shadow-md"
        >
          <span class="text-xs tabular-nums text-muted-foreground">
            {{
              t('home.batch.selectedRatio', {
                selected: selectedCount ?? 0,
                total: totalCount ?? 0,
              })
            }}
          </span>
          <Separator orientation="vertical" class="mx-1 h-4" />
          <Button
            variant="ghost"
            size="xs"
            :disabled="busy || (totalCount ?? 0) === 0 || selectedCount === totalCount"
            @click="fire(() => emit('select-all'))"
          >
            {{ t('home.batch.selectAll') }}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            :disabled="busy || (totalCount ?? 0) === 0"
            @click="fire(() => emit('invert-selection'))"
          >
            {{ t('home.batch.invertSelection') }}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            :disabled="busy || !selectedCount"
            @click="fire(() => emit('clear-selection'))"
          >
            {{ t('home.batch.clearSelection') }}
          </Button>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy || !selectedCount"
          @click="fire(() => emit('push-selected'))"
        >
          <CloudUploadIcon data-icon="inline-start" />
          {{ t('home.batch.pushSelected', { count: selectedCount ?? 0 }) }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy || !selectedCount"
          @click="fire(() => emit('pull-selected'))"
        >
          <CloudDownloadIcon data-icon="inline-start" />
          {{ t('home.batch.pullSelected', { count: selectedCount ?? 0 }) }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy || !selectedCount"
          @click="fire(() => emit('delete-selected'))"
        >
          <TrashIcon data-icon="inline-start" />
          {{ t('home.batch.deleteSelected', { count: selectedCount ?? 0 }) }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          @click="fire(() => emit('exit-multi'))"
        >
          <XIcon data-icon="inline-start" />
          {{ t('home.batch.exitMulti') }}
        </Button>
      </template>
      <template v-else>
        <Button
          v-if="syncOn"
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy"
          @click="fire(() => emit('push-all'))"
        >
          <CloudUploadIcon data-icon="inline-start" />
          {{ t('home.batch.pushAll') }}
        </Button>
        <Button
          v-if="syncOn"
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy"
          @click="fire(() => emit('pull-all'))"
        >
          <CloudDownloadIcon data-icon="inline-start" />
          {{ t('home.batch.pullAll') }}
        </Button>
        <Button
          v-if="syncOn"
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          :disabled="busy"
          @click="fire(() => emit('purge-deleted'))"
        >
          <Trash2Icon data-icon="inline-start" />
          {{ t('home.batch.purgeDeleted') }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          @click="fire(() => emit('enter-multi'))"
        >
          <ListChecksIcon data-icon="inline-start" />
          {{ t('home.batch.multi') }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-9 gap-2 rounded-full bg-background px-3 shadow-md"
          @click="fire(() => emit('refresh'))"
        >
          <RefreshCwIcon data-icon="inline-start" />
          {{ t('home.batch.refresh') }}
        </Button>
      </template>
    </div>

    <Button
      size="icon"
      class="size-12 rounded-full shadow-lg"
      :title="t('home.batch.title')"
      @click="open = !open"
    >
      <MoreHorizontalIcon class="size-5" />
    </Button>
  </div>
</template>
