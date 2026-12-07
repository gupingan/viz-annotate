<script setup lang="ts">
/** 图片列表面板：带缩略图的行、切换当前图、多选与冲突标记。 */
import { ref, shallowRef, watch, nextTick, computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  RefreshCwIcon,
  PlusIcon,
  SearchIcon,
  FolderIcon,
  Trash2Icon,
  LocateFixedIcon,
  TriangleAlertIcon,
  ListChecksIcon,
} from '@lucide/vue';
import { open } from '@tauri-apps/plugin-dialog';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useConfirm, useToast, useVirtualRange } from '@viz-annotate/composables';
import {
  Button,
  Checkbox,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Badge,
} from '@viz-annotate/ui';
import BasePanel from '@/components/shared/BasePanel.vue';
import MultiSelectBar from '@/components/shared/MultiSelectBar.vue';
import { MOTION_FADE } from '@/lib/motion';
import { tauri } from '@/api';
import { THUMBNAIL_READY, type ThumbnailReadyEvent } from '@/api/image';
import { useProjectStore } from '@/stores/project';

const { t } = useI18n();

const emit = defineEmits<{
  select: [index: number];
  showDetail: [index: number];
}>();

const store = useProjectStore();
const toast = useToast();
const { confirm } = useConfirm();

const imageListRef = ref<HTMLDivElement | null>(null);
const imageItemRefs = shallowRef<Map<string, HTMLDivElement>>(new Map());
const reloading = ref(false);
const deletingIndex = ref<number | null>(null);
const searchInputRef = ref<InstanceType<typeof InputGroupInput> | null>(null);

watch(
  () => store.showSearch,
  showSearch => {
    if (showSearch) nextTick(() => searchInputRef.value?.focus());
    else store.clearSearchQuery();
  },
  { immediate: true },
);

const filterOptions = [
  { value: 'all', labelKey: 'workspace.imageList.filter.all' },
  { value: 'annotated', labelKey: 'workspace.imageList.filter.done' },
  { value: 'unannotated', labelKey: 'workspace.imageList.filter.todo' },
];

const filterImages = computed(() =>
  store.filteredImageIndices.map(i => ({
    filename: store.images[i]!,
    originalIndex: i,
  })),
);

/**
 * 图片列表虚拟滚动：只渲染视口里那一小截。
 * 上千张图的全量 DOM（每行还带 `<img>`）是企业规模下的硬卡点。
 * 滚动容器就是 `imageListRef` 那个 `overflow-y-auto`。
 */
const { rows, padTop, padBottom, onScroll, refresh, scrollToIndex, rowAttrs } = useVirtualRange(
  imageListRef,
  filterImages,
);

/**
 * 缩略图懒加载：后台批量生成，命令立即返回。
 *
 * 生成一张要解码整张原图（4000×4000 = 1600 万像素），是重活。所以这一层只负责
 * 「把要看的文件名按优先级报给后端」，真正的生成在 Rust 的线程池里跑，
 * 结果用事件推回来，界面随时可交互，不会被缩略图拖成「未响应」。
 *
 * `requested` 负责去重：一次生成期间再次进入视口的文件不再重排。
 * 旧实现失败后还会重新入队，滚几次就能把同一张图排上好几遍，那是「越滚越卡」的直接来源。
 */
const thumbs = ref<Map<string, string>>(new Map());
/** 已经报给后端的文件（含正在生成的），去重用 */
const requested = new Set<string>();
/** 已经报给后端的张数（`requested` 是普通 Set 不触发渲染，另存一份响应式的） */
const thumbTotal = ref(0);
/** 已经出结果的张数（含失败），画进度用 */
const thumbSettled = ref(0);
/** 攒一小批再发：一张一次 IPC 对后端不友好，也看不出整体进度 */
let pending: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const thumbUnlisteners: UnlistenFn[] = [];

/** 进度（0~1）；没有待办时为 null，不显示 */
const thumbProgress = computed(() =>
  thumbTotal.value > 0 && thumbSettled.value < thumbTotal.value
    ? thumbSettled.value / thumbTotal.value
    : null,
);

const observer = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const file = (entry.target as HTMLElement).dataset.filename;
      if (!file || thumbs.value.has(file) || requested.has(file)) continue;
      requested.add(file);
      thumbTotal.value++;
      pending.push(file);
    }
    scheduleThumbFlush();
  },
  { rootMargin: '200px' },
);

function scheduleThumbFlush() {
  if (flushTimer || pending.length === 0) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const dir = store.config?.imageDir;
    const batch = pending;
    pending = [];
    if (!dir || batch.length === 0) return;
    void tauri.requestThumbnails(dir, batch);
  }, 120);
}

onMounted(async () => {
  thumbUnlisteners.push(
    await listen<ThumbnailReadyEvent>(THUMBNAIL_READY, e => {
      const { file, dataUrl } = e.payload;
      if (dataUrl) thumbs.value.set(file, dataUrl);
      thumbSettled.value++;
    }),
  );
});

onUnmounted(() => {
  for (const off of thumbUnlisteners) off();
  thumbUnlisteners.length = 0;
  if (flushTimer) clearTimeout(flushTimer);
  observer.disconnect();
});

/**
 * 行挂载/卸载时接管 IntersectionObserver。
 *
 * 虚拟滚动会让行反复挂卸：只 observe 不 unobserve，观察器会一直保留已卸载节点的引用。
 */
function bindThumbObserver(filename: string, el: unknown) {
  const prev = imageItemRefs.value.get(filename);
  if (prev && prev !== el) observer.unobserve(prev);
  imageItemsRefFn(filename)(el);
  if (el) observer.observe(el as Element);
}

function imageItemsRefFn(filename: string) {
  return (el: any) => {
    if (el) imageItemRefs.value.set(filename, el as HTMLDivElement);
    else imageItemRefs.value.delete(filename);
  };
}

/**
 * 滚动容器的挂载回调（模板里 `:ref="bindListRef"`）。
 *
 * 面板折叠时 BasePanel 的 body 是 `v-if` 的，容器比 composable 晚出现。
 * 用 ref 回调而不是静态 ref，出现的那一刻就能补一次量高/定位。
 * 这条路是 DOM 直接通知的，不依赖 watch 什么时候被触发。
 */
function bindListRef(el: unknown) {
  imageListRef.value = el as HTMLDivElement | null;
  if (el) refresh();
}

/**
 * 当前图片在过滤后列表里的行号；被过滤掉就是 -1。
 */
const currentRowPos = computed(() => {
  const idx = store.currentImageIndex;
  if (idx < 0 || idx >= store.images.length) return -1;
  return filterImages.value.findIndex(row => row.originalIndex === idx);
});

/**
 * 还没落地的跟随请求。
 *
 * 请求可能比列表先到（进项目时图片是异步填的），所以先挂着，
 * 等行号出现再滚。
 */
const followPending = ref(false);

/** 把当前图滚进视野；列表还没就绪就留着下一次补 */
function followCurrentRow() {
  const pos = currentRowPos.value;
  if (pos < 0) {
    // 只有「列表还没加载完」才等下一次；被过滤掉了就放弃。
    // 过滤条件是用户自己设的，不该隔一会儿又跳过去打断他
    if (store.images.length > 0) followPending.value = false;
    return;
  }
  followPending.value = false;
  scrollToIndex(pos);
}

/**
 * 只在明确请求时跟随：进项目、快捷键翻图。
 *
 * 之前是 currentIndex 一变就滚，于是外部删掉前面几张图、行号整体位移时，
 * 视口会被硬拽到当前图那儿。用户本来就在看着某一行，不该被打断。
 */
watch(
  () => store.listFollowRequest,
  () => {
    followPending.value = true;
    followCurrentRow();
  },
  { immediate: true },
);

// 请求到得比列表早：行号一出现就把这次跟随补上
watch(currentRowPos, () => {
  if (followPending.value) followCurrentRow();
});

/**
 * 「定位到当前图片」按钮。
 *
 * 走的是同一条跟随路径（`requestListFollow`），不另起一套滚动逻辑。
 * 当前图被筛选条件藏起来时给个说法。按钮点了像没反应，比不工作还让人困惑。
 */
function handleLocateCurrent() {
  if (currentRowPos.value < 0) {
    toast.info(t('workspace.imageList.currentHidden'));
    return;
  }
  store.requestListFollow();
}

async function handleReload() {
  reloading.value = true;
  try {
    await store.reloadImages();
  } catch (e: any) {
    const msg = String(e);
    if (msg.includes('Directory does not exist')) {
      toast.error(t('workspace.imageDirMissing', { dir: store.config?.imageDir || '' }));
    } else {
      toast.error(msg);
    }
  } finally {
    reloading.value = false;
  }
}

async function handleImport() {
  if (!store.config) return;
  try {
    const files = await open({
      multiple: true,
      filters: [
        {
          name: t('common.fileTypes.images'),
          extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tiff', 'tif', 'gif'],
        },
      ],
    });
    if (!files) return;
    const sources = Array.isArray(files) ? files : [files];
    const existingNames = new Set(store.images);
    const duplicates = sources.filter(s => existingNames.has(s.split(/[/\\]/).pop()!));
    let policy: 'overwrite' | 'skip' = 'skip';
    if (duplicates.length > 0) {
      const confirmed = await confirm({
        title: t('workspace.imageList.duplicateTitle'),
        message: t('workspace.imageList.duplicateMsg', {
          count: duplicates.length,
        }),
        confirmText: t('workspace.imageList.overwrite'),
        cancelText: t('workspace.imageList.skip'),
      });
      policy = confirmed ? 'overwrite' : 'skip';
    }
    const result = await tauri.importImages(sources, store.config.imageDir, policy);
    await store.reloadImages();
    toast.success(
      t('workspace.imageList.imported', {
        imported: result.imported,
        skipped: result.skipped,
      }),
    );
    emit('select', store.currentImageIndex);
  } catch (e: any) {
    const msg = String(e);
    if (msg.includes('Directory does not exist')) {
      toast.error(t('workspace.imageDirMissing', { dir: store.config?.imageDir || '' }));
    } else {
      toast.error(msg);
    }
  }
}

function handleSearchKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    store.closeSearch();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'f' && !e.shiftKey) {
    e.preventDefault();
    store.closeSearch();
  }
}

async function handleDeleteImage(index: number) {
  const filename = store.images[index];
  const confirmed = await confirm({
    title: t('workspace.imageList.deleteTitle'),
    message: t('workspace.imageList.deleteMsg', { filename }),
    confirmText: t('common.delete'),
    cancelText: t('common.cancel'),
    danger: true,
  });
  if (confirmed) {
    deletingIndex.value = index;
    try {
      await store.deleteImage(index);
      emit('select', store.currentImageIndex);
    } finally {
      deletingIndex.value = null;
    }
  }
}

async function handleOpenInExplorer(filename: string) {
  if (!store.config) return;
  const imageDir = store.config.imageDir.replace(/[\\/]+$/, '');
  try {
    await tauri.openInExplorer(`${imageDir}\\${filename}`.replace(/\//g, '\\'));
  } catch (e) {
    console.error('Failed to open in explorer:', e);
  }
}

/**
 * 行点击。
 *
 * 普通点击永远只换当前图，多选时也不动勾选。否则一路点过去会把攒起来的勾选冲掉。
 * Ctrl 与 Shift 才动勾选，没进过多选就顺带进。
 */
function handleRowClick(index: number, e: MouseEvent) {
  const additive = e.ctrlKey || e.metaKey;
  if (e.shiftKey && !additive) {
    if (!store.imageMultiSelect) store.enterImageMulti();
    store.selectImageRange(index);
    return;
  }
  if (additive) {
    if (!store.imageMultiSelect) store.enterImageMulti();
    store.toggleImageSelected(index);
    return;
  }
  emit('select', index);
}

/** 批量删除勾中的图片。倒着删，删前面那张不会让后面的目标下标前移 */
async function handleDeleteSelected() {
  const names = [...store.selectedImageFilenames];
  if (names.length === 0) return;
  const confirmed = await confirm({
    title: t('workspace.imageList.deleteSelectedTitle'),
    message: t('workspace.imageList.deleteSelectedMsg', { count: names.length }),
    confirmText: t('common.delete'),
    cancelText: t('common.cancel'),
    danger: true,
  });
  if (!confirmed) return;
  const indices = names
    .map(n => store.images.indexOf(n))
    .filter(i => i >= 0)
    .sort((a, b) => b - a);
  for (const index of indices) {
    deletingIndex.value = index;
    try {
      await store.deleteImage(index);
    } finally {
      deletingIndex.value = null;
    }
  }
  emit('select', store.currentImageIndex);
}
</script>

<template>
  <BasePanel :title="t('workspace.imageList.title')" collapsible>
    <!--
      缩略图生成进度：无文字、纤细、通栏，贴在标题栏下方。
      轨道透明，所以底色天然与面板一致；平时只剩一条 3px 占位，不产生布局跳动。
      走满后填充条收回，面板回到「什么都没有」的样子，沉浸式。
    -->
    <template #progress>
      <div
        class="h-[3px] w-full"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round((thumbProgress ?? 0) * 100)"
        :aria-label="t('workspace.imageList.thumbnails', { done: thumbSettled, total: thumbTotal })"
      >
        <div
          class="h-full bg-primary transition-[width] duration-200 ease-out"
          :style="{ width: `${(thumbProgress ?? 0) * 100}%` }"
        />
      </div>
    </template>
    <template #actions>
      <Badge
        variant="secondary"
        class="font-mono text-[11px]"
        :title="
          t('workspace.imageList.hints.filter') + ' / ' + t('workspace.imageList.hints.total')
        "
      >
        {{ filterImages.length }} / {{ store.images.length }}</Badge
      >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button variant="ghost" size="icon-sm" @click="handleReload" :disabled="reloading"
              ><RefreshCwIcon
                :class="{
                  'animate-spin': reloading,
                }"
            /></Button>
          </TooltipTrigger>
          <TooltipContent>{{ t('workspace.imageList.reload') }}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger as-child
            ><Button variant="ghost" size="icon-sm" @click="handleImport"><PlusIcon /></Button>
          </TooltipTrigger>
          <TooltipContent>{{ t('workspace.imageList.import') }}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger as-child
            ><Button variant="ghost" size="icon-sm" @click="store.toggleSearch"
              ><SearchIcon /></Button
          ></TooltipTrigger>
          <TooltipContent>{{ t('workspace.imageList.search') }}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              :class="store.imageMultiSelect && 'bg-primary/10 text-primary'"
              :disabled="store.images.length === 0"
              @click="store.imageMultiSelect ? store.exitImageMulti() : store.enterImageMulti()"
            >
              <ListChecksIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{{ t('workspace.imageList.multi') }}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </template>

    <div v-if="store.showSearch" class="px-3 pb-2" @keydown="handleSearchKeydown">
      <InputGroup class="h-7">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref="searchInputRef"
          v-model="store.searchQuery"
          :placeholder="t('common.searchPlaceholder')"
          class="text-xs"
        />
      </InputGroup>
    </div>

    <Transition
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="-translate-y-1 opacity-0"
      enter-to-class="translate-y-0 opacity-100"
      leave-active-class="transition duration-100 ease-in"
      leave-from-class="translate-y-0 opacity-100"
      leave-to-class="-translate-y-1 opacity-0"
    >
      <div v-if="store.imageMultiSelect" class="shrink-0 pb-2">
        <MultiSelectBar
          compact
          :selected-count="store.selectedImageCount"
          :total-count="filterImages.length"
          @select-all="store.selectAllImages"
          @invert-selection="store.invertImageSelection"
          @clear-selection="store.clearImageSelection"
          @exit-multi="store.exitImageMulti"
        >
          <template #actions>
            <Button
              variant="ghost"
              size="xs"
              class="px-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
              :disabled="!store.selectedImageCount"
              :title="t('workspace.imageList.deleteSelectedTitle')"
              @click="handleDeleteSelected"
            >
              <Trash2Icon />
            </Button>
          </template>
        </MultiSelectBar>
      </div>
    </Transition>

    <div :ref="bindListRef" class="min-h-0 flex-1 overflow-y-auto py-1" @scroll="onScroll">
      <div :style="{ height: `${padTop}px` }" aria-hidden="true" />
      <div
        v-for="{ item: { filename, originalIndex }, index } in rows"
        :key="filename"
        v-bind="rowAttrs"
        class="group flex cursor-pointer select-none items-center gap-2 px-3 py-1.5 transition-all"
        :class="{
          'border-r-2 border-r-primary bg-primary/10': originalIndex === store.currentImageIndex,
          'bg-primary/5':
            originalIndex !== store.currentImageIndex && store.selectedImageFilenames.has(filename),
          'pointer-events-none opacity-50': deletingIndex === originalIndex,
          'hover:bg-muted': originalIndex !== store.currentImageIndex,
        }"
        :data-filename="filename"
        :ref="el => bindThumbObserver(filename, el)"
        @click="handleRowClick(originalIndex, $event)"
      >
        <div
          class="relative flex h-[27px] w-9 shrink-0 items-center justify-center overflow-hidden rounded-sm"
          @click.stop="emit('showDetail', originalIndex)"
        >
          <img
            v-if="thumbs.has(filename)"
            :src="thumbs.get(filename)"
            class="h-full w-full animate-fade-in object-cover"
          />
          <span v-else class="h-full w-full bg-muted" />
          <!-- 有冲突副本就加半透明角标，只用于区分，不干扰视线 -->
          <span
            v-if="store.conflictImages.has(filename)"
            class="absolute right-0 top-0 flex size-[11px] items-center justify-center rounded-bl-[3px] bg-black/50 text-amber-300"
            :title="t('workspace.imageList.hasConflict')"
          >
            <TriangleAlertIcon :size="8" />
          </span>
        </div>
        <!-- 多选时勾选框占掉序号那一格：行宽不变，文件名不会被挤窄 -->
        <div
          v-if="store.imageMultiSelect"
          class="flex w-[18px] shrink-0 items-center justify-center"
          @click.stop
        >
          <Checkbox
            :model-value="store.selectedImageFilenames.has(filename)"
            tabindex="-1"
            @update:model-value="store.toggleImageSelected(originalIndex)"
          />
        </div>
        <span v-else class="min-w-[10px] text-right font-mono text-[11px] text-muted-foreground">{{
          index + 1
        }}</span>
        <span
          class="max-w-[120px] flex-1 truncate text-[13px] text-secondary-foreground"
          :class="{ 'text-foreground': originalIndex === store.currentImageIndex }"
          :title="filename"
          >{{ filename }}</span
        >
        <div
          class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
        >
          <Button
            variant="ghost"
            size="icon"
            class="size-[18px] text-muted-foreground hover:bg-primary/10 hover:text-primary"
            @click.stop="handleOpenInExplorer(filename)"
          >
            <FolderIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-[18px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            @click.stop="handleDeleteImage(originalIndex)"
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>
      <div :style="{ height: `${padBottom}px` }" aria-hidden="true" />
      <Transition v-bind="MOTION_FADE">
        <div v-if="store.images.length === 0" class="p-4 text-center text-xs text-muted-foreground">
          {{ t('workspace.imageList.noImages') }}
        </div>
      </Transition>
    </div>

    <!-- 定位到当前图片：浮在列表右下角。放标题栏里会挤掉 IMAGES 标题 -->
    <div class="pointer-events-none absolute bottom-2 right-2">
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              variant="bare"
              size="icon"
              class="pointer-events-auto border-border/70 bg-background/80 shadow-sm"
              :disabled="store.images.length === 0"
              @click="handleLocateCurrent"
            >
              <LocateFixedIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{{ t('workspace.imageList.locate') }}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>

    <template #footer>
      <span
        v-if="store.currentRecord?.imageWidth && store.currentRecord?.imageHeight"
        class="font-mono text-[11px] text-muted-foreground"
      >
        {{
          t('workspace.imageList.sizeLabel', {
            width: store.currentRecord.imageWidth,
            height: store.currentRecord.imageHeight,
          })
        }}
      </span>
      <div class="ml-auto">
        <Select v-model="store.imageFilter">
          <SelectTrigger class="h-7 w-[70px] text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="opt in filterOptions" :key="opt.value" :value="opt.value">{{
                t(opt.labelKey)
              }}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </template>
  </BasePanel>
</template>
