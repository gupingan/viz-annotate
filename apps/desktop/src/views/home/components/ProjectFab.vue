<script setup lang="ts">
import { computed, ref, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  CloudDownloadIcon,
  CloudUploadIcon,
  ListChecksIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  Trash2Icon,
  TrashIcon,
} from '@lucide/vue';
import { Button } from '@viz-annotate/ui';

/**
 * 主页右下角的项目管理按钮。
 *
 * 悬停展开菜单，按钮本身只是菜单的开关，图标不随状态变。
 * 同步相关的批量操作只在总开关打开时出现，刷新列表始终可用。
 * 清理已删标注对所有开了云同步的项目一起做，不是单个项目的事。
 * 多选时这里只剩批量动作，选择类动作在左下角的 MultiSelectBar 上。
 * 动作由父组件执行，这里只管外观与开合。
 */
const props = defineProps<{
  /** 同步总开关。只决定一键推送、一键拉取出不出现 */
  syncOn?: boolean;
  /** 批量操作进行中 */
  busy?: boolean;
  /** 批量进度，null 表示没在跑 */
  progress?: { done: number; total: number } | null;
  /** 多选模式，菜单整套换掉 */
  multi?: boolean;
  /** 勾选了几个项目，批量动作的文案里带它 */
  selectedCount?: number;
}>();

const emit = defineEmits<{
  'push-all': [];
  'pull-all': [];
  'purge-deleted': [];
  refresh: [];
  'enter-multi': [];
  'push-selected': [];
  'pull-selected': [];
  'delete-selected': [];
}>();

const { t } = useI18n();

/** 菜单开合。鼠标移入展开、移出收起，点按钮也能切 */
const open = ref(false);

type FabItem = { key: string; label: string; icon: Component; disabled: boolean; run: () => void };

/** 收起菜单再派发动作 */
function fire(action: () => void) {
  open.value = false;
  action();
}

const items = computed<FabItem[]>(() => {
  if (props.multi) {
    const blocked = !!props.busy || !props.selectedCount;
    const count = props.selectedCount ?? 0;
    return [
      {
        key: 'push-selected',
        label: t('home.batch.pushSelected', { count }),
        icon: CloudUploadIcon,
        disabled: blocked,
        run: () => emit('push-selected'),
      },
      {
        key: 'pull-selected',
        label: t('home.batch.pullSelected', { count }),
        icon: CloudDownloadIcon,
        disabled: blocked,
        run: () => emit('pull-selected'),
      },
      {
        key: 'delete-selected',
        label: t('home.batch.deleteSelected', { count }),
        icon: TrashIcon,
        disabled: blocked,
        run: () => emit('delete-selected'),
      },
    ];
  }
  const list: FabItem[] = [];
  if (props.syncOn) {
    list.push(
      {
        key: 'push-all',
        label: t('home.batch.pushAll'),
        icon: CloudUploadIcon,
        disabled: !!props.busy,
        run: () => emit('push-all'),
      },
      {
        key: 'pull-all',
        label: t('home.batch.pullAll'),
        icon: CloudDownloadIcon,
        disabled: !!props.busy,
        run: () => emit('pull-all'),
      },
      {
        key: 'purge-deleted',
        label: t('home.batch.purgeDeleted'),
        icon: Trash2Icon,
        disabled: !!props.busy,
        run: () => emit('purge-deleted'),
      },
    );
  }
  list.push(
    {
      key: 'multi',
      label: t('home.batch.multi'),
      icon: ListChecksIcon,
      disabled: false,
      run: () => emit('enter-multi'),
    },
    {
      key: 'refresh',
      label: t('home.batch.refresh'),
      icon: RefreshCwIcon,
      disabled: false,
      run: () => emit('refresh'),
    },
  );
  return list;
});

/**
 * 逐条错开的进出场。最近的条目先出，关闭时倒序收起。
 *
 * 收起态用 opacity + pointer-events 而不是 v-if：v-if 会让宽度参与容器布局，
 * 菜单开合时悬停区跟着跳动，鼠标还没到按钮上就触发展开。
 */
function stagger(i: number): { transitionDelay: string } {
  const order = open.value ? items.value.length - 1 - i : i;
  return { transitionDelay: `${order * 26}ms` };
}
</script>

<template>
  <div
    class="absolute bottom-6 right-6 z-40 flex w-12 flex-col items-end gap-2"
    @mouseenter="open = true"
    @mouseleave="open = false"
  >
    <p
      v-if="progress"
      class="pointer-events-none whitespace-nowrap rounded-full bg-background/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm"
    >
      {{ t('home.batch.working', progress) }}
    </p>

    <Button
      v-for="(item, i) in items"
      :key="item.key"
      variant="outline"
      size="sm"
      class="h-9 gap-2 whitespace-nowrap rounded-full bg-background px-3 shadow-md transition-[opacity,transform,visibility] duration-150 ease-out"
      :class="open ? 'visible translate-y-0 opacity-100' : 'invisible pointer-events-none translate-y-3 opacity-0'"
      :style="stagger(i)"
      :disabled="item.disabled"
      @click="fire(item.run)"
    >
      <component :is="item.icon" data-icon="inline-start" />
      {{ item.label }}
    </Button>

    <Button
      size="icon"
      class="size-12 rounded-full shadow-lg"
      :class="open ? 'shadow-xl' : ''"
      :title="t('home.batch.title')"
      @click="open = !open"
    >
      <MoreHorizontalIcon class="size-5" />
    </Button>
  </div>
</template>
