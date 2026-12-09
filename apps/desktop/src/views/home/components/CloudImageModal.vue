<script setup lang="ts">
/** 云端图片管理弹窗：列目录、筛选、批量删，同名冲突走 DuplicateDialog。 */
import { pictureDir } from '@tauri-apps/api/path';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useI18n } from 'vue-i18n';
import { computed, ref, watch } from 'vue';
import type {
  CloudDuplicateDecision,
  CloudDuplicatePolicy,
  CloudImage,
  CloudImageList,
} from '@viz-annotate/types';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@viz-annotate/ui';
import { tauri } from '@/api';
import CheckList from '@/components/shared/CheckList.vue';
import { useTransferStore } from '@/stores/transfer';
import DuplicateDialog from './DuplicateDialog.vue';

const { t } = useI18n();
const toast = useToast();
const { confirm } = useConfirm();
const transfer = useTransferStore();

/** 开给哪个项目的云管理，null 即关着 */
const project = computed(() => transfer.openFor?.id ?? '');
const projectName = computed(() => transfer.openFor?.name ?? '');

const list = ref<CloudImageList | null>(null);
const loading = ref(false);
const query = ref('');
const selected = ref<string[]>([]);
const busy = ref(false);

/** 同名对话框：逐个问，问到「始终」才不再弹 */
const dup = ref<{
  open: boolean;
  name: string;
  total: number;
  target: string;
  warning: string;
} | null>(null);
let dupResolve: ((d: CloudDuplicateDecision) => void) | null = null;

/** 重命名 */
const renameTarget = ref<CloudImage | null>(null);
const renameValue = ref('');

const images = computed(() => list.value?.images ?? []);

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return images.value;
  return images.value.filter(i => i.name.toLowerCase().includes(q));
});

/** 云端不存在、本地也没有的图片，「下载云端缺失」按它来 */
const downloadMissing = computed(() => images.value.filter(i => i.localSize === null));

const totalSize = computed(() => images.value.reduce((n, i) => n + i.size, 0));

const localDir = computed(() => list.value?.localDir ?? null);

/** 能不能动本地的图。没选目录就既不能下也不能按本地比对 */
const hasLocalDir = computed(() => !!localDir.value && !localDir.value.unset);

/** 前置条件没满足时说清楚，不等点了按钮才报 */
const notice = computed(() => {
  const dir = localDir.value;
  if (!dir) return '';
  if (dir.unset) return t('home.cloud.localUnset');
  if (!dir.exists) return t('home.cloud.localMissing', { path: dir.path });
  if (list.value?.dirMissing) return t('home.cloud.dirMissing');
  return '';
});

const job = computed(() => transfer.jobOf(project.value));

/** 列表框里的占位文字，加载中与空态共用同一个格子 */
const listStatus = computed(() => {
  if (loading.value) return t('common.loading');
  if (images.value.length === 0) return t('home.cloud.empty');
  return t('home.cloud.noResults');
});

watch(
  project,
  v => {
    if (v) void reload();
    else {
      list.value = null;
      selected.value = [];
      query.value = '';
    }
  },
  { immediate: true },
);

/** 传输收尾后刷新一次，列表要反映刚传完的东西。汇总由全局的进度条去报 */
watch(
  () => transfer.finished.at(-1),
  done => {
    if (!done || done.projectId !== project.value) return;
    void reload();
  },
);

async function reload() {
  if (!project.value) return;
  loading.value = true;
  try {
    list.value = await tauri.syncListCloudImages(project.value);
    // 后端只回名字与大小，弹窗重开时任务进度另取一份
    for (const j of await tauri.syncTransferJobs(project.value)) {
      if (!j.finished) transfer.adopt(project.value, projectName.value, j.id, j.direction);
    }
    selected.value = selected.value.filter(name => images.value.some(i => i.name === name));
  } catch (e) {
    toast.error(`${t('home.cloud.loadFailed')}\n${String(e)}`);
  } finally {
    loading.value = false;
  }
}

function ask(
  name: string,
  total: number,
  target: string,
  warning: string,
): Promise<CloudDuplicateDecision> {
  dup.value = { open: true, name, total, target, warning };
  return new Promise(resolve => {
    dupResolve = resolve;
  });
}

function onDupChoose(d: CloudDuplicateDecision) {
  dup.value = null;
  dupResolve?.(d);
  dupResolve = null;
}

/**
 * 逐个问同名怎么办，直到用户给了「始终」或问完。
 *
 * @returns null 表示整批取消
 */
async function resolveDuplicates(
  names: string[],
  target: string,
  warning: string,
): Promise<{ keep: string[]; policy: CloudDuplicatePolicy } | null> {
  if (names.length === 0) return { keep: [], policy: 'overwrite' };
  let always: CloudDuplicatePolicy | null = null;
  const keep: string[] = [];
  for (const name of names) {
    if (always === 'skip') continue;
    if (always === 'overwrite') {
      keep.push(name);
      continue;
    }
    const d = await ask(name, names.length, target, warning);
    if (d === 'cancel') return null;
    if (d === 'skipAll') {
      always = 'skip';
      continue;
    }
    if (d === 'overwriteAll') {
      always = 'overwrite';
      keep.push(name);
      continue;
    }
    if (d === 'overwrite') keep.push(name);
  }
  return { keep, policy: always ?? 'overwrite' };
}

/** 拼一条本地路径。图片目录的分隔符跟着它自己走 */
function joinLocal(dir: string, name: string): string {
  const sep = dir.includes('/') ? '/' : '\\';
  return `${dir.replace(/[/\\]+$/, '')}${sep}${name}`;
}

function baseName(path: string): string {
  return path.split(/[/\\]/).pop() ?? '';
}

/**
 * 传输前对账，按点下去那一刻的盘上与远端算。
 *
 * 界面那份列表可能已经陈旧，拿它判同名会漏判成「没有同名」，于是静默
 * 覆盖掉本地那份。连不上就当整批取消。两侧分开问：下载只读盘，上传才走网络。
 */
async function preflightLocal(names: string[]) {
  try {
    return await tauri.syncLocalPresence(project.value, names);
  } catch (e) {
    toast.error(String(e));
    return null;
  }
}

async function preflightRemote(names: string[]) {
  try {
    return new Set(await tauri.syncRemotePresence(project.value, names));
  } catch (e) {
    toast.error(String(e));
    return null;
  }
}

/** 往上追加一批源文件，同名的先问一遍 */
async function startUpload(sources: string[], policy: CloudDuplicatePolicy, quiet: boolean) {
  if (sources.length === 0) return;
  const names = sources.map(baseName);

  let conflicts: string[] = [];
  if (!quiet) {
    const remote = await preflightRemote(names);
    if (!remote) return;
    conflicts = names.filter(n => remote.has(n));
  }

  let finalPolicy = policy;
  let keep = sources;
  if (!quiet && conflicts.length > 0) {
    const resolved = await resolveDuplicates(
      conflicts,
      t('home.cloud.targetCloud'),
      t('home.cloud.dupUploadWarning'),
    );
    if (!resolved) return;
    const drop = new Set(conflicts.filter(n => !resolved.keep.includes(n)));
    keep = sources.filter((_, i) => !drop.has(names[i] ?? ''));
    finalPolicy = resolved.policy;
    if (keep.length === 0) return;
  }

  busy.value = true;
  try {
    const id = await tauri.syncStartUpload(project.value, keep, finalPolicy);
    transfer.begin(id, project.value, projectName.value, 'upload', keep.map(baseName));
  } catch (e) {
    toast.error(`${t('home.cloud.uploadFailed')}\n${String(e)}`);
  } finally {
    busy.value = false;
  }
}

/** 往下拉一批，本地已有的先问一遍 */
async function startDownload(names: string[], quiet: boolean) {
  if (names.length === 0 || !hasLocalDir.value) return;

  let conflicts: string[] = [];
  if (!quiet) {
    const local = await preflightLocal(names);
    if (!local) return;
    conflicts = names.filter(n => n in local);
  }

  let finalPolicy: CloudDuplicatePolicy = quiet ? 'skip' : 'overwrite';
  let keep = names;
  if (!quiet && conflicts.length > 0) {
    const resolved = await resolveDuplicates(
      conflicts,
      t('home.cloud.targetLocal', { path: localDir.value?.path ?? '' }),
      t('home.cloud.dupDownloadWarning'),
    );
    if (!resolved) return;
    const drop = new Set(conflicts.filter(n => !resolved.keep.includes(n)));
    keep = names.filter(n => !drop.has(n));
    finalPolicy = resolved.policy;
    if (keep.length === 0) return;
  }

  if (!localDir.value?.exists) {
    const ok = await confirm({
      title: t('home.cloud.createDirTitle'),
      message: t('home.cloud.createDirMsg', { path: localDir.value?.path ?? '' }),
      confirmText: t('common.ok'),
    });
    if (!ok) return;
  }

  busy.value = true;
  try {
    const id = await tauri.syncStartDownload(project.value, keep, finalPolicy);
    transfer.begin(id, project.value, projectName.value, 'download', keep);
  } catch (e) {
    toast.error(`${t('home.cloud.downloadFailed')}\n${String(e)}`);
  } finally {
    busy.value = false;
  }
}

/** 上传对话框的起点：项目图片目录还在就用它，不在才退回系统图片目录 */
async function uploadStartDir(): Promise<string | undefined> {
  const dir = localDir.value;
  if (dir && !dir.unset && dir.exists) return dir.path;
  try {
    return await pictureDir();
  } catch {
    return undefined;
  }
}

async function handleUpload() {
  const files = await openDialog({
    multiple: true,
    defaultPath: await uploadStartDir(),
    filters: [
      {
        name: t('common.fileTypes.images'),
        extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tiff', 'tif', 'gif'],
      },
    ],
  });
  if (!files) return;
  await startUpload(Array.isArray(files) ? files : [files], 'overwrite', false);
}

async function handleUploadMissing() {
  const dir = localDir.value?.path ?? '';
  const sources = (list.value?.localOnly ?? []).map(i => joinLocal(dir, i.name));
  if (sources.length === 0) {
    toast.info(t('home.cloud.uploadMissingEmpty'));
    return;
  }
  await startUpload(sources, 'skip', true);
}

async function handleDownloadSelected() {
  await startDownload(selected.value.slice(), false);
}

async function handleDownloadMissing() {
  const names = downloadMissing.value.map(i => i.name);
  if (names.length === 0) {
    toast.info(t('home.cloud.downloadMissingEmpty'));
    return;
  }
  await startDownload(names, true);
}

async function handleDownloadOne(item: CloudImage) {
  await startDownload([item.name], false);
}

function handleRename(item: CloudImage) {
  renameTarget.value = item;
  renameValue.value = item.name;
}

async function commitRename() {
  const target = renameTarget.value;
  const to = renameValue.value.trim();
  if (!target || !to) return;
  busy.value = true;
  try {
    await tauri.syncRenameCloudImage(project.value, target.name, to);
    renameTarget.value = null;
    toast.success(t('home.cloud.renamed'));
    await reload();
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = false;
  }
}

async function handleDelete(items: CloudImage[]) {
  if (items.length === 0) return;
  const one = items.length === 1;
  const ok = await confirm({
    title: t('home.cloud.delete'),
    message: one
      ? t('home.cloud.deleteMsg', { name: items[0]?.name ?? '' })
      : t('home.cloud.deleteSelectedMsg', { count: items.length }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  busy.value = true;
  try {
    const n = await tauri.syncDeleteCloudImages(
      project.value,
      items.map(i => i.name),
    );
    toast.success(t('home.cloud.deleted', { count: n }));
    selected.value = [];
    await reload();
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = false;
  }
}

async function handleClearAll() {
  const ok = await confirm({
    title: t('home.cloud.clearAll'),
    message: t('home.cloud.clearAllMsg', {
      project: projectName.value,
      count: images.value.length,
      size: formatBytes(totalSize.value),
    }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  busy.value = true;
  try {
    const n = await tauri.syncClearCloudImages(project.value);
    toast.success(t('home.cloud.cleared', { count: n }));
    selected.value = [];
    await reload();
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = false;
  }
}

function handleCancelTransfer() {
  if (job.value) void tauri.syncCancelTransfer(job.value.id);
}

/** 本地那份的状态。按字节数比，图片够用 */
function localState(item: CloudImage): 'none' | 'same' | 'diff' {
  if (item.localSize === null) return 'none';
  return item.localSize === item.size ? 'same' : 'diff';
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—';
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}

function formatDate(ts: number | null): string {
  if (!ts) return '—';
  return formatDateTime(ts * 1000, 'full');
}
</script>

<template>
  <!-- 可能叠在项目设置（z-[100]）之上，同名与重命名用 z-[250]，确认框仍是 z-[300] -->
  <Dialog :open="!!transfer.openFor" @update:open="transfer.openFor = null">
    <DialogContent class="z-[200] flex max-h-[86vh] flex-col sm:max-w-[760px]">
      <DialogHeader>
        <DialogTitle>{{ t('home.cloud.title', { project: projectName }) }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ t('home.cloud.title', { project: projectName }) }}
        </DialogDescription>
      </DialogHeader>

      <p
        v-if="notice"
        class="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
      >
        {{ notice }}
      </p>

      <div class="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" :disabled="loading" @click="reload">
          {{ t('home.cloud.refresh') }}
        </Button>
        <Button size="sm" variant="outline" :disabled="busy" @click="handleUpload">
          {{ t('home.cloud.upload') }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          :disabled="busy || !hasLocalDir"
          @click="handleUploadMissing"
        >
          {{ t('home.cloud.uploadMissing') }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          :disabled="busy || !hasLocalDir || selected.length === 0"
          @click="handleDownloadSelected"
        >
          {{ t('home.cloud.downloadSelected', { count: selected.length }) }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          :disabled="busy || !hasLocalDir"
          @click="handleDownloadMissing"
        >
          {{ t('home.cloud.downloadMissing') }}
        </Button>
        <span class="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          class="text-muted-foreground hover:text-destructive"
          :disabled="busy || selected.length === 0"
          @click="handleDelete(images.filter(i => selected.includes(i.name)))"
        >
          {{ t('home.cloud.deleteSelected', { count: selected.length }) }}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          class="text-muted-foreground hover:text-destructive"
          :disabled="busy || images.length === 0"
          @click="handleClearAll"
        >
          {{ t('home.cloud.clearAll') }}
        </Button>
      </div>

      <Input v-model="query" :placeholder="t('home.cloud.searchPlaceholder')" class="h-8 text-xs" />

      <!-- 定高，且刷新时留着旧列表：整块换掉会闪一下 -->
      <div class="h-[320px]">
        <CheckList
          v-if="filtered.length > 0"
          v-model:selected="selected"
          :items="filtered"
          :key-of="(i: CloudImage) => i.name"
          :row-height="48"
          :disabled="busy"
          class="h-full"
        >
          <template #row="{ item }">
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="truncate font-mono text-xs">{{ item.name }}</span>
              <span class="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span class="font-mono">{{ formatBytes(item.size) }}</span>
                <span>{{ formatDate(item.modified) }}</span>
                <span
                  v-if="!item.isImage"
                  class="rounded bg-muted px-1 text-[10px] text-muted-foreground"
                >
                  {{ t('home.cloud.nonImage') }}
                </span>
                <span
                  class="rounded px-1 text-[10px]"
                  :class="{
                    'bg-muted text-muted-foreground': localState(item) === 'none',
                    'bg-primary/15 text-primary': localState(item) === 'same',
                    'bg-amber-500/15 text-amber-600': localState(item) === 'diff',
                  }"
                >
                  {{
                    t(
                      localState(item) === 'none'
                        ? 'home.cloud.stateOnly'
                        : localState(item) === 'same'
                          ? 'home.cloud.stateSame'
                          : 'home.cloud.stateDiff',
                    )
                  }}
                </span>
              </span>
            </div>
          </template>
          <template #actions="{ item }">
            <Button
              size="xs"
              variant="outline"
              :disabled="busy || !hasLocalDir"
              @click="handleDownloadOne(item)"
            >
              {{ t('home.cloud.download') }}
            </Button>
            <Button size="xs" variant="ghost" :disabled="busy" @click="handleRename(item)">
              {{ t('home.cloud.rename') }}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              class="text-muted-foreground hover:text-destructive"
              :disabled="busy"
              @click="handleDelete([item])"
            >
              {{ t('home.cloud.delete') }}
            </Button>
          </template>
        </CheckList>
        <div v-else class="flex h-full items-center justify-center rounded-md border">
          <p class="text-xs text-muted-foreground">{{ listStatus }}</p>
        </div>
      </div>

      <!-- 传输进度。关掉弹窗任务照跑，顶部还有一条全局的 -->
      <div v-if="job" class="flex flex-col gap-1.5 rounded-md border px-3 py-2">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="truncate">
            {{
              job.direction === 'upload'
                ? t('home.cloud.transferUploading')
                : t('home.cloud.transferDownloading')
            }}
            <span class="text-muted-foreground">
              {{
                job.progress
                  ? job.progress.current || t('home.cloud.transferSettling')
                  : t('home.cloud.transferStarting')
              }}
            </span>
          </span>
          <span class="shrink-0 font-mono text-[11px] text-muted-foreground">
            {{ job.progress?.files ?? 0 }} / {{ job.progress?.filesTotal ?? 0 }} ·
            {{ formatBytes(job.progress?.bytes ?? 0) }} /
            {{ formatBytes(job.progress?.bytesTotal ?? 0) }}
          </span>
        </div>
        <div class="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-200"
            :style="{
              width: `${job.progress?.bytesTotal ? Math.min(100, ((job.progress?.bytes ?? 0) / job.progress.bytesTotal) * 100) : 0}%`,
            }"
          />
        </div>
        <div class="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            {{ t('home.cloud.transferSpeed', { speed: formatBytes(job.progress?.speed ?? 0) }) }}
            · {{ t('home.cloud.transferEta', { time: formatTime(job.progress?.eta ?? null) }) }}
          </span>
          <Button
            size="xs"
            variant="ghost"
            class="text-muted-foreground hover:text-destructive"
            @click="handleCancelTransfer"
          >
            {{ t('home.cloud.transferCancel') }}
          </Button>
        </div>
      </div>

      <DialogFooter>
        <span class="mr-auto text-[11px] text-muted-foreground">
          {{ t('home.cloud.summary', { count: images.length, size: formatBytes(totalSize) }) }}
        </span>
        <Button size="sm" @click="transfer.openFor = null">{{ t('common.close') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 重命名：只改云端的名字 -->
  <Dialog :open="!!renameTarget" @update:open="renameTarget = null">
    <DialogContent class="z-[250] sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{{ t('home.cloud.renameTitle') }}</DialogTitle>
        <DialogDescription>{{ t('home.cloud.renameHint') }}</DialogDescription>
      </DialogHeader>
      <Input v-model="renameValue" :placeholder="t('home.cloud.renamePlaceholder')" class="h-8" />
      <DialogFooter>
        <Button size="sm" variant="outline" @click="renameTarget = null">
          {{ t('common.cancel') }}
        </Button>
        <Button size="sm" :disabled="!renameValue.trim()" @click="commitRename">
          {{ t('common.save') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <DuplicateDialog
    :open="!!dup?.open"
    :name="dup?.name ?? ''"
    :total="dup?.total ?? 0"
    :target="dup?.target ?? ''"
    :warning="dup?.warning ?? ''"
    @choose="onDupChoose"
  />
</template>
