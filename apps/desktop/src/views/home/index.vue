<script setup lang="ts">
/** 首页路由组件：本地项目列表、搜索筛选、批量操作与云端同步入口。 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  SearchIcon,
  SettingsIcon,
  PlusIcon,
  FolderIcon,
  CloudIcon,
  Trash2Icon,
  LayoutGridIcon,
  LayoutListIcon,
  ChevronRightIcon,
} from '@lucide/vue';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { formatDateTime, intlLocale } from '@viz-annotate/i18n';
import type { ProjectConfig, RemoteProject, Task } from '@viz-annotate/types';
import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  Card,
  CardContent,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@viz-annotate/ui';
import type { ReportError } from '@viz-annotate/types';
import { tauri } from '@/api';
import { decodeError, reportLine } from '@/api/invoke';
import { useAppStore } from '@/stores/app';
import { useProjectStore } from '@/stores/project';
import TitleBar from '@/layouts/TitleBar.vue';
import ProjectCard from './components/ProjectCard.vue';
import ProjectFab from './components/ProjectFab.vue';
import { MOTION_LIST } from '@/lib/motion';
import MultiSelectBar from '@/components/shared/MultiSelectBar.vue';
import CreateProjectModal from './components/CreateProjectModal.vue';
import ProjectSettingsModal from './components/ProjectSettingsModal.vue';
import ConflictDialog from './components/ConflictDialog.vue';

const { t } = useI18n();
const router = useRouter();

/** 标题逐字动画的字符列；空格换 nbsp 保证 inline-block 格子有宽度 */
const titleChars = computed(() =>
  Array.from(t('home.appTitle')).map(c => (c === ' ' ? ' ' : c)),
);

/** 逐字入场间隔：基础步进加固定抖动，跟随但不齐步走 */
const CHAR_JITTER = [0, 70, -30, 110, 20, 90, -20, 130];
function charDelay(i: number): number {
  return i * 150 + (CHAR_JITTER[i % CHAR_JITTER.length] ?? 0);
}
const appStore = useAppStore();

const projects = ref<ProjectConfig[]>([]);
const showModal = ref(false);
const showSettings = ref(false);
const settingsProject = ref<ProjectConfig | null>(null);
const { confirm } = useConfirm();
const toast = useToast();

const searchQuery = ref('');
const sortBy = ref<'recent' | 'name' | 'created'>('recent');
const sortOptions = [
  { value: 'recent' as const, labelKey: 'home.sort.recent' },
  { value: 'name' as const, labelKey: 'home.sort.name' },
  { value: 'created' as const, labelKey: 'home.sort.created' },
];

const filteredProjects = computed(() => {
  let list = projects.value;
  if (searchQuery.value.trim()) {
    const q = searchQuery.value.toLowerCase();
    list = list.filter(p => p.name.toLowerCase().includes(q));
  }
  return [...list].sort((a, b) => {
    if (sortBy.value === 'name') return a.name.localeCompare(b.name, intlLocale());
    // 时间戳串定宽且高位在前，字典序即时间序；collation 对 `-` `:` 的处理随 locale 变
    if (sortBy.value === 'created') {
      const ca = a.createdAt ?? '';
      const cb = b.createdAt ?? '';
      return cb < ca ? -1 : cb > ca ? 1 : 0;
    }
    const da = a.lastUsedAt || a.createdAt || '';
    const db = b.lastUsedAt || b.createdAt || '';
    return db < da ? -1 : db > da ? 1 : 0;
  });
});

const recentProjects = computed(() =>
  [...projects.value]
    .filter(p => p.lastUsedAt)
    .sort((a, b) => {
      const ua = a.lastUsedAt!;
      const ub = b.lastUsedAt!;
      return ub < ua ? -1 : ub > ua ? 1 : 0;
    })
    .slice(0, 5),
);

// 首页卡片布局：平铺 / 按类型分组。与设置面板「首页显示」里的下拉框同一份设置
// 未知值归到平铺：将来新增的布局档不会让本版本误入分组视图
const layout = computed(() =>
  appStore.settings.homeCardLayout === 'grouped' ? 'grouped' : 'grid',
);

async function setCardLayout(value: 'grid' | 'grouped') {
  if (value === layout.value) return;
  await appStore.saveSettings({ ...appStore.settings, homeCardLayout: value });
}

// 分组顺序固定，不随各组项目数量变
const TASK_ORDER: Task[] = ['detect', 'segment', 'obb', 'pose', 'other'];

interface ProjectGroup {
  key: string;
  headerKey: string;
  projects: ProjectConfig[];
  remotes: RemoteProject[];
}

// 分组视图：按任务类型归组，云端独有的项目单列一组（RemoteProject 没有 task）
const groupedProjects = computed<ProjectGroup[]>(() => {
  const groups: ProjectGroup[] = [];
  for (const task of TASK_ORDER) {
    const ps = filteredProjects.value.filter(p => (p.task || 'other') === task);
    if (ps.length) {
      groups.push({ key: task, headerKey: `home.task.${task}`, projects: ps, remotes: [] });
    }
  }
  if (remoteOnly.value.length) {
    groups.push({
      key: 'cloud',
      headerKey: 'home.layout.cloudOnly',
      projects: [],
      remotes: remoteOnly.value,
    });
  }
  return groups;
});

// 折叠状态只活在本次会话，不落盘；默认全展开
const collapsedGroups = ref<Set<string>>(new Set());

function toggleGroup(key: string) {
  const next = new Set(collapsedGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsedGroups.value = next;
}

function formatRelativeTime(iso: string | undefined): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('home.recent.justNow');
  if (mins < 60) return t('home.recent.minutesAgo', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('home.recent.hoursAgo', { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('home.recent.daysAgo', { n: days });
  return formatDateTime(iso, 'date');
}

async function loadProjects() {
  try {
    projects.value = await tauri.listProjects();
  } catch (e) {
    console.error('Failed to load projects:', e);
  }
}

/** 云端已有的项目，按 ID 索引。进首页时异步查询，失败视为没有 */
const remoteNames = ref<Map<string, RemoteProject>>(new Map());

/** ID → 显示名。名字允许重名，界面要认人时用它 */
function displayName(id: string): string {
  return projects.value.find(p => p.id === id)?.name ?? remoteNames.value.get(id)?.name ?? id;
}

/** 正在同步的项目名，同步期间禁止进入该项目 */
const syncing = ref<Set<string>>(new Set());

/** 云端有、本地没有的项目 */
const remoteOnly = computed(() => {
  const local = new Set(projects.value.map(p => p.id));
  return [...remoteNames.value.values()]
    .filter(r => !local.has(r.id))
    .sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
});

/** 各项目的冲突副本数量，为 0 的不显示菜单项 */
const conflictCounts = ref<Map<string, number>>(new Map());

async function loadConflictCounts() {
  const entries = await Promise.all(
    projects.value.map(async p => {
      try {
        return [p.id, (await tauri.syncListProjectConflicts(p.id)).length] as const;
      } catch {
        return [p.id, 0] as const;
      }
    }),
  );
  conflictCounts.value = new Map(entries);
}

/** 冲突副本弹窗 */
const showConflicts = ref(false);
const conflictProject = ref({ id: '', name: '' });

function openConflicts(event: MouseEvent, id: string) {
  event.stopPropagation();
  conflictProject.value = { id, name: displayName(id) };
  showConflicts.value = true;
}

async function loadRemoteNames() {
  if (appStore.settings.syncProvider === 'none') {
    remoteNames.value = new Map();
    return;
  }
  try {
    const list = await tauri.syncListRemoteProjects();
    remoteNames.value = new Map(list.map(r => [r.id, r]));
  } catch (e) {
    // 离线或配置错误都走这条，入口不出现
    console.warn('Failed to list remote projects:', e);
    remoteNames.value = new Map();
  }
}

onMounted(async () => {
  await loadProjects();
  void loadRemoteNames();
  void loadConflictCounts();
});

function openProject(id: string) {
  // 同步期间本地文件正在改写
  if (syncing.value.has(id)) {
    toast.warning(t('home.sync.busy'));
    return;
  }
  router.push({ name: 'project', params: { id } });
}

/** 同步期间锁住该项目，结束后刷新列表 */
async function withSyncLock(id: string, work: () => Promise<void>) {
  syncing.value.add(id);
  try {
    // 工作区卸载时的 flush 未等待，这里再等一次，避免与同步并发写同一个文件
    await useProjectStore().flushPendingSaves();
    await work();
  } finally {
    syncing.value.delete(id);
    await loadProjects();
    await loadRemoteNames();
    void loadConflictCounts();
  }
}

async function runPull(id: string) {
  try {
    await withSyncLock(id, async () => {
      const report = await tauri.syncPullProject(id);
      if (report.errors.length > 0) {
        toast.error(`${t('home.pull.partial')}\n${errorLines(report.errors)}`);
      } else {
        toast.success(t('home.pull.done', { count: report.pulled.length }));
      }
      if (report.needsRelink) toast.warning(t('home.pull.needsRelink'));
    });
  } catch (e) {
    toast.error(`${t('home.pull.failed')}\n${String(e)}`);
  }
}

async function runPush(id: string) {
  try {
    await withSyncLock(id, async () => {
      const report = await tauri.syncPushProject(id);
      if (report.errors.length > 0) {
        toast.error(`${t('home.push.partial')}\n${errorLines(report.errors)}`);
      } else {
        const lines = [t('home.push.done', { count: report.pushed.length })];
        if (report.unchanged.length > 0) {
          lines.push(t('home.push.unchanged', { count: report.unchanged.length }));
        }
        toast.success(lines.join('\n'));
      }
      if (report.overwritten.length > 0) {
        toast.warning(t('home.push.overwritten', { count: report.overwritten.length }));
      }
    });
  } catch (e) {
    toast.error(`${t('home.push.failed')}\n${String(e)}`);
  }
}

/** 拉取会覆盖本地内容，先确认 */
async function pullProject(event: MouseEvent, id: string) {
  event.stopPropagation();
  if (syncing.value.has(id)) return;
  const ok = await confirm({
    title: t('home.pull.title', { name: displayName(id) }),
    message: t('home.pull.message'),
    confirmText: t('home.pull.confirm'),
    danger: true,
  });
  if (!ok) return;
  await runPull(id);
}

/** 推送会覆盖云端已有文件，先确认 */
async function pushProject(event: MouseEvent, id: string) {
  event.stopPropagation();
  if (syncing.value.has(id)) return;
  const ok = await confirm({
    title: t('home.push.title', { name: displayName(id) }),
    message: t('home.push.message'),
    confirmText: t('home.push.confirm'),
    danger: true,
  });
  if (!ok) return;
  await runPush(id);
}

/**
 * 清掉云端上属于已删标注的备份。
 *
 * 清单只在本地台账里，所以先看数量再确认，没有就别弹空确认框。
 */
async function cleanupDeleted(event: MouseEvent, id: string) {
  event.stopPropagation();
  let list: string[];
  try {
    list = await tauri.syncListDeletedRecords(id);
  } catch (e) {
    toast.error(String(e));
    return;
  }
  if (!list.length) {
    toast.info(t('home.cleanupDeleted.none'));
    return;
  }
  const ok = await confirm({
    title: t('home.cleanupDeleted.title', { name: displayName(id) }),
    message: t('home.cleanupDeleted.confirm', { count: list.length }),
    confirmText: t('home.cleanupDeleted.action'),
    danger: true,
  });
  if (!ok) return;
  try {
    const removed = await tauri.syncCleanupDeletedRecords(id);
    toast.success(t('home.cleanupDeleted.done', { count: removed.length }));
  } catch (e) {
    toast.error(String(e));
  }
}

/**
 * 一键清理所有开了云同步的项目。
 *
 * 清单先逐个读本地台账，没有就不弹空确认框；没开云同步的项目会报错，跳过。
 */
async function purgeDeletedAll() {
  const ids = projects.value.filter(p => p.cloudSync).map(p => p.id);
  let total = 0;
  for (const id of ids) {
    try {
      total += (await tauri.syncListDeletedRecords(id)).length;
    } catch {
      // 没开云同步的项目不在这个动作的范围内
    }
  }
  if (!total) {
    toast.info(t('home.cleanupDeleted.none'));
    return;
  }
  const ok = await confirm({
    title: t('home.batch.purgeDeletedTitle'),
    message: t('home.cleanupDeleted.confirm', { count: total }),
    confirmText: t('home.cleanupDeleted.action'),
    danger: true,
  });
  if (!ok) return;
  let removed = 0;
  for (const id of ids) {
    try {
      removed += (await tauri.syncCleanupDeletedRecords(id)).length;
    } catch (e) {
      toast.error(String(e));
    }
  }
  toast.success(t('home.cleanupDeleted.done', { count: removed }));
}

/** 多选模式与勾选结果。退出时清空，下次进入不带上一轮的勾选 */
const multiSelect = ref(false);
const selectedIds = ref<Set<string>>(new Set());

function enterMulti() {
  multiSelect.value = true;
  selectedIds.value = new Set();
}

function exitMulti() {
  multiSelect.value = false;
  selectedIds.value = new Set();
}

function toggleSelect(id: string) {
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}

/** 全选、反选都只作用于当前筛选后显示的这一批 */
function selectAll() {
  selectedIds.value = new Set(filteredProjects.value.map(p => p.id));
}

function invertSelection() {
  const next = new Set<string>();
  for (const p of filteredProjects.value) {
    if (!selectedIds.value.has(p.id)) next.add(p.id);
  }
  selectedIds.value = next;
}

function clearSelection() {
  selectedIds.value = new Set();
}

/** 只对勾选的那批做批量同步。过滤条件与一键推送一致 */
async function runSelected(kind: 'push' | 'pull') {
  if (!selectedIds.value.size) {
    toast.info(t('home.batch.noSelected'));
    return;
  }
  await runBatch(kind, selectedIds.value);
}

/** 批量删除勾选的项目。两问合并成两问，不按项目次数问 */
async function deleteSelected() {
  const ids = [...selectedIds.value];
  if (!ids.length) {
    toast.info(t('home.batch.noSelected'));
    return;
  }
  const ok = await confirm({
    message: t('home.batch.deleteSelectedConfirm', { count: ids.length }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;

  // 云端有副本的那批再问一次：本地误删不应连带删除备份
  const withRemote = ids.filter(id => remoteHas(id));
  const dropRemote = withRemote.length
    ? await confirm({
        title: t('home.batch.deleteSelectedRemoteTitle', { count: withRemote.length }),
        message: t('home.deleteRemote.message'),
        confirmText: t('home.deleteRemote.confirm'),
        cancelText: t('home.deleteRemote.keep'),
        danger: true,
      })
    : false;

  for (const id of ids) {
    try {
      await tauri.deleteProject(id);
      if (dropRemote && remoteHas(id)) await deleteRemoteProject(id);
    } catch (e) {
      console.error('Failed to delete project:', e);
    }
  }
  exitMulti();
  await loadProjects();
}

/** 导入云端项目，本地没有时即为新建 */
async function importProject(id: string) {
  if (syncing.value.has(id)) return;
  const ok = await confirm({
    title: t('home.import.title', { name: displayName(id) }),
    message: t('home.import.message'),
    confirmText: t('home.import.confirm'),
  });
  if (!ok) return;
  await runPull(id);
}

/** 批量同步进度，null 表示没在跑 */
const batch = ref<{ done: number; total: number } | null>(null);

/** 批量同步的项目。一键拉取只动云端已有的，云端独有的项目仍由卡片导入 */
function batchTargets(kind: 'push' | 'pull', only?: Set<string>) {
  return projects.value
    .filter(p => p.cloudSync && !syncing.value.has(p.id))
    .filter(p => !only || only.has(p.id))
    .filter(p => kind === 'push' || remoteNames.value.has(p.id))
    .map(p => p.id);
}

/** 同一条原因归并成一行，避免几百个文件刷出几百行 */
function errorLines(errors: Array<string | ReportError>): string {
  const groups = new Map<string, { count: number; sample: string }>();
  for (const e of errors) {
    // 批量失败里还混着「哪个项目: 原因」这种现成的一行，没有结构可用
    const structured = typeof e !== 'string';
    const sample = structured ? reportLine(e) : e;
    const at = structured ? -1 : e.indexOf(': ');
    const reason = structured ? decodeError(e.error) : at === -1 ? e : e.slice(at + 2);
    const g = groups.get(reason);
    if (g) g.count += 1;
    else groups.set(reason, { count: 1, sample });
  }
  const lines = [...groups.entries()].map(([reason, g]) =>
    g.count === 1 ? g.sample : t('home.sync.sameError', { count: g.count, reason }),
  );
  const max = 5;
  const shown = lines.slice(0, max);
  if (lines.length > max) {
    shown.push(t('home.sync.moreErrors', { count: lines.length - max }));
  }
  return shown.join('\n');
}

/** 一键推送 / 一键拉取。逐个串行跑，期间列表照常可点 */
async function runBatch(kind: 'push' | 'pull', only?: Set<string>) {
  if (batch.value) return;
  const ids = batchTargets(kind, only);
  if (ids.length === 0) {
    toast.info(t(kind === 'push' ? 'home.batch.noPush' : 'home.batch.noPull'));
    return;
  }
  const ok = await confirm({
    title: t(kind === 'push' ? 'home.batch.pushTitle' : 'home.batch.pullTitle', {
      count: ids.length,
    }),
    message: t(kind === 'push' ? 'home.batch.pushMessage' : 'home.batch.pullMessage'),
    confirmText: t(kind === 'push' ? 'home.push.confirm' : 'home.pull.confirm'),
    danger: true,
  });
  if (!ok) return;

  // 工作区卸载时的 flush 未等待，这里先等一次，避免与同步并发写同一个文件
  await useProjectStore().flushPendingSaves();

  const failed: Array<string | ReportError> = [];
  let done = 0;
  let okProjects = 0;
  let files = 0;
  let overwritten = 0;
  batch.value = { done, total: ids.length };

  for (const id of ids) {
    syncing.value.add(id);
    try {
      if (kind === 'push') {
        const report = await tauri.syncPushProject(id);
        files += report.pushed.length;
        overwritten += report.overwritten.length;
        failed.push(...report.errors);
        if (report.errors.length === 0) okProjects += 1;
      } else {
        const report = await tauri.syncPullProject(id);
        files += report.pulled.length;
        failed.push(...report.errors);
        if (report.errors.length === 0) okProjects += 1;
      }
    } catch (e) {
      failed.push(`${displayName(id)}: ${String(e)}`);
    } finally {
      syncing.value.delete(id);
      done += 1;
      batch.value = { done, total: ids.length };
    }
  }
  batch.value = null;
  await loadProjects();
  await loadRemoteNames();
  void loadConflictCounts();

  const lines = [
    t(kind === 'push' ? 'home.batch.pushDone' : 'home.batch.pullDone', {
      ok: okProjects,
      total: ids.length,
      count: files,
    }),
  ];
  if (kind === 'push' && overwritten > 0) {
    lines.push(t('home.push.overwritten', { count: overwritten }));
  }
  if (failed.length > 0) {
    lines.push(`${t('home.batch.failed')}\n${errorLines(failed)}`);
    toast.error(lines.join('\n'));
  } else {
    toast.success(lines.join('\n'));
  }
}

/** 重查本地项目、云端项目与冲突副本数量。
 *
 * 三份要一起换：只换一半就会出现本地与云端对不上的待导入卡片。
 */
async function reloadAll() {
  await loadProjects();
  await loadRemoteNames();
  await loadConflictCounts();
}

async function refreshList() {
  await reloadAll();
  toast.success(t('home.batch.refreshed'));
}
/** 云端有没有这个项目，决定删除本地时要不要追问删云端 */
function remoteHas(id: string) {
  return (
    appStore.settings.syncProvider !== 'none' &&
    projects.value.find(p => p.id === id)?.cloudSync === true &&
    remoteNames.value.has(id)
  );
}

/** 删掉云端的项目目录，本地删除与待导入卡片共用 */
async function deleteRemoteProject(id: string) {
  try {
    await tauri.syncDeleteRemoteProject(id);
    toast.success(t('home.deleteRemote.done', { name: displayName(id) }));
    await loadRemoteNames();
  } catch (e) {
    toast.error(`${t('home.deleteRemote.failed')}\n${String(e)}`);
  }
}

async function deleteProject(event: MouseEvent, id: string) {
  event.stopPropagation();
  const ok = await confirm({
    message: t('home.deleteConfirm', { name: displayName(id) }),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (!ok) return;

  // 云端有副本时再问一次：本地误删不应连带删除备份
  const dropRemote = remoteHas(id)
    ? await confirm({
        title: t('home.deleteRemote.title', { name: displayName(id) }),
        message: t('home.deleteRemote.message'),
        confirmText: t('home.deleteRemote.confirm'),
        cancelText: t('home.deleteRemote.keep'),
        danger: true,
      })
    : false;

  try {
    await tauri.deleteProject(id);
    if (dropRemote) await deleteRemoteProject(id);
    await loadProjects();
  } catch (e) {
    console.error('Failed to delete project:', e);
  }
}

/** 只删云端那份：待导入卡片与本地卡片的「删除云端项目」共用，本地文件不动 */
async function removeRemoteProject(event: MouseEvent, id: string) {
  event.stopPropagation();
  const ok = await confirm({
    title: t('home.deleteRemote.title', { name: displayName(id) }),
    message: t('home.deleteRemote.message'),
    confirmText: t('home.deleteRemote.confirm'),
    danger: true,
  });
  if (!ok) return;
  await deleteRemoteProject(id);
}

async function handleCreate(project: ProjectConfig) {
  try {
    await tauri.createProject(project);
    showModal.value = false;
    await loadProjects();
  } catch (e) {
    // 说不清落到哪个控件上的就走 toast
    toast.error(String(e));
  }
}

function openSettings() {
  router.push({ name: 'settings' });
}

function openProjectSettings(event: MouseEvent, project: ProjectConfig) {
  event.stopPropagation();
  settingsProject.value = project;
  showSettings.value = true;
}

async function handleSettingsSaved(config: ProjectConfig) {
  // 换成存盘后的那一份，否则改了名还拿旧名字去判同名、开云管理
  settingsProject.value = config;
  // 改名会搬走云端目录，只刷本地会留下一张对不上的待导入卡片
  await reloadAll();
}
</script>

<template>
  <div class="relative flex h-full flex-col bg-background">
    <!-- 背景光晕：压在内容之上，几何按设计稿的比例给，跟着容器缩放 -->
    <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <div class="home-glow absolute left-[26.6%] top-[-21.5%] h-[50.1%] w-[54.7%]" />
    </div>
    <TitleBar>
      <template #left>
        <button
          type="button"
          class="-mx-1 rounded-md px-1 py-0.5 transition-colors duration-base hover:bg-hover"
          :title="t('about.title')"
          @click="router.push({ name: 'about' })"
        >
          <h1 class="text-sm font-bold tracking-tight text-primary">
            <span
              v-for="(ch, i) in titleChars"
              :key="i"
              class="title-char"
              :style="{
                '--from': `${120 + i * 2}px`,
                animationDelay: `${charDelay(i)}ms`,
              }"
              >{{ ch }}</span
            >
          </h1>
        </button>
      </template>
      <template #right>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground"
                @click="openSettings"
              >
                <SettingsIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ t('home.settings') }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </template>
    </TitleBar>

    <main class="flex min-h-0 flex-1 flex-col pt-6">
      <Empty v-if="projects.length === 0 && remoteOnly.length === 0" class="min-h-[400px] flex-1 px-6">
        <EmptyHeader>
          <EmptyTitle class="text-lg">{{ t('home.emptyTitle') }}</EmptyTitle>
          <EmptyDescription>{{ t('home.emptyHint') }}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button @click="showModal = true">
            <PlusIcon data-icon="inline-start" />
            {{ t('home.newProject') }}
          </Button>
        </EmptyContent>
      </Empty>

      <template v-else>
        <!-- 首部固定：工具栏与最近项目不随卡片滚动 -->
        <div class="shrink-0 px-6">
          <!-- 工具栏：搜索与排序居左，布局切换与新建居右 -->
          <div v-if="projects.length > 0" class="mb-5 flex items-center gap-2">
            <InputGroup class="h-8 w-[240px]">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                v-model="searchQuery"
                :placeholder="t('home.searchPlaceholder')"
                class="text-xs"
              />
            </InputGroup>
            <Select v-model="sortBy">
              <SelectTrigger class="h-8 w-[120px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="opt in sortOptions" :key="opt.value" :value="opt.value">
                    {{ t(opt.labelKey) }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <div class="ml-auto flex items-center gap-2">
              <div class="flex items-center gap-0.5 rounded-lg border border-border p-0.5">
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        :class="
                          layout === 'grid'
                            ? 'bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:text-foreground'
                        "
                        @click="setCardLayout('grid')"
                      >
                        <LayoutGridIcon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{{ t('home.layout.grid') }}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        :class="
                          layout === 'grouped'
                            ? 'bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:text-foreground'
                        "
                        @click="setCardLayout('grouped')"
                      >
                        <LayoutListIcon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{{ t('home.layout.grouped') }}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
              <Button size="sm" class="h-8 gap-1.5" @click="showModal = true">
                <PlusIcon data-icon="inline-start" />
                {{ t('home.newProject') }}
              </Button>
            </div>
          </div>

          <section
            v-if="appStore.settings.showRecentProjects && recentProjects.length > 0 && !searchQuery"
            class="mb-6"
          >
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {{ t('home.recent.title') }}
            </h3>
            <div class="flex flex-wrap gap-2">
              <Button
                v-for="project in recentProjects"
                :key="project.id"
                variant="outline"
                class="h-auto max-w-[220px] gap-2 px-3.5 py-2 text-muted-foreground hover:border-primary hover:text-foreground"
                @click="openProject(project.id)"
              >
                <FolderIcon data-icon="inline-start" />
                <span class="truncate text-[13px]">{{ project.name }}</span>
                <span class="ml-auto whitespace-nowrap text-[11px] text-muted-foreground">
                  {{ formatRelativeTime(project.lastUsedAt) }}
                </span>
              </Button>
            </div>
          </section>
        </div>

        <!-- 卡片单独滚动：首部工具栏与最近项目保持固定。内边距留在滚动容器内，卡片阴影不被裁 -->
        <div class="min-h-0 flex-1 overflow-y-auto px-6 pb-24 pt-2">
          <TransitionGroup
            v-if="layout === 'grid'"
            v-bind="MOTION_LIST"
            class="relative grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4"
          >
            <ProjectCard
              v-for="project in filteredProjects"
              :key="project.id"
              :project="project"
              :sync-on="appStore.settings.syncProvider !== 'none'"
              :busy="syncing.has(project.id)"
              :conflict-count="conflictCounts.get(project.id)"
              :remote-available="project.cloudSync && remoteNames.has(project.id)"
              :selectable="multiSelect"
              :selected="selectedIds.has(project.id)"
              @open="openProject"
              @delete="deleteProject"
              @settings="openProjectSettings"
              @conflicts="openConflicts"
              @push="pushProject"
              @pull="pullProject"
              @cleanup-deleted="cleanupDeleted"
              @delete-remote="removeRemoteProject"
              @toggle-select="toggleSelect"
            />
            <Card
              v-for="remote in remoteOnly"
              :key="`remote-${remote.id}`"
              class="group relative flex cursor-pointer items-center justify-center border border-dashed border-border ring-0 transition-all hover:border-primary hover:bg-primary/10"
              :class="{ 'pointer-events-none opacity-60': syncing.has(remote.id) }"
              @click="importProject(remote.id)"
            >
              <Button
                variant="ghost"
                size="icon-sm"
                class="absolute right-2 top-2 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                :title="t('home.deleteRemote.action')"
                @click.stop="removeRemoteProject($event, remote.id)"
              >
                <Trash2Icon />
              </Button>
              <CardContent class="flex flex-col items-center gap-2 py-12 text-muted-foreground">
                <CloudIcon class="size-6" />
                <span class="text-sm font-medium text-foreground">{{ remote.name }}</span>
                <span class="text-xs">
                  {{ syncing.has(remote.id) ? t('home.import.importing') : t('home.import.action') }}
                </span>
              </CardContent>
            </Card>
          </TransitionGroup>

          <!-- 分组视图：按任务类型折叠。折叠走 grid-rows 1fr→0fr，不量高度也不卸载卡片 -->
          <div v-else class="flex flex-col gap-1">
            <section v-for="group in groupedProjects" :key="group.key">
              <button
                type="button"
                class="group/hd flex w-full items-center gap-2 py-2.5 text-left"
                @click="toggleGroup(group.key)"
              >
                <ChevronRightIcon
                  class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover/hd:text-foreground"
                  :class="collapsedGroups.has(group.key) ? '' : 'rotate-90'"
                />
                <span class="text-sm font-semibold">{{ t(group.headerKey) }}</span>
                <span class="text-xs text-muted-foreground">
                  {{ t('home.layout.projectCount', { count: group.projects.length + group.remotes.length }) }}
                </span>
              </button>
              <div
                class="grid transition-[grid-template-rows] duration-200 ease-out"
                :class="collapsedGroups.has(group.key) ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'"
              >
                <div class="overflow-hidden">
                  <TransitionGroup
                    v-bind="MOTION_LIST"
                    class="relative grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4 px-1 pb-5 pt-1"
                  >
                    <ProjectCard
                      v-for="project in group.projects"
                      :key="project.id"
                      :project="project"
                      :sync-on="appStore.settings.syncProvider !== 'none'"
                      :busy="syncing.has(project.id)"
                      :conflict-count="conflictCounts.get(project.id)"
                      :remote-available="project.cloudSync && remoteNames.has(project.id)"
                      :selectable="multiSelect"
                      :selected="selectedIds.has(project.id)"
                      @open="openProject"
                      @delete="deleteProject"
                      @settings="openProjectSettings"
                      @conflicts="openConflicts"
                      @push="pushProject"
                      @pull="pullProject"
                      @cleanup-deleted="cleanupDeleted"
                      @delete-remote="removeRemoteProject"
                      @toggle-select="toggleSelect"
                    />
                    <Card
                      v-for="remote in group.remotes"
                      :key="`remote-${remote.id}`"
                      class="group relative flex cursor-pointer items-center justify-center border border-dashed border-border ring-0 transition-all hover:border-primary hover:bg-primary/10"
                      :class="{ 'pointer-events-none opacity-60': syncing.has(remote.id) }"
                      @click="importProject(remote.id)"
                    >
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        class="absolute right-2 top-2 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                        :title="t('home.deleteRemote.action')"
                        @click.stop="removeRemoteProject($event, remote.id)"
                      >
                        <Trash2Icon />
                      </Button>
                      <CardContent class="flex flex-col items-center gap-2 py-12 text-muted-foreground">
                        <CloudIcon class="size-6" />
                        <span class="text-sm font-medium text-foreground">{{ remote.name }}</span>
                        <span class="text-xs">
                          {{ syncing.has(remote.id) ? t('home.import.importing') : t('home.import.action') }}
                        </span>
                      </CardContent>
                    </Card>
                  </TransitionGroup>
                </div>
              </div>
            </section>
          </div>
        </div>
      </template>
    </main>

    <!--
      浮在左下角，不占文档流：进多选时 main 高度不变，卡片不会往上跳一下。
      共享组件本身不带定位（工作区那处要贴在面板里），定位归调用方。
    -->
    <Transition
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="translate-y-2 opacity-0"
      enter-to-class="translate-y-0 opacity-100"
      leave-active-class="transition duration-100 ease-in"
      leave-from-class="translate-y-0 opacity-100"
      leave-to-class="translate-y-1 opacity-0"
    >
      <div v-if="multiSelect" class="absolute bottom-6 left-6 z-40">
        <MultiSelectBar
          :selected-count="selectedIds.size"
          :total-count="filteredProjects.length"
          :busy="batch !== null"
          @select-all="selectAll"
          @invert-selection="invertSelection"
          @clear-selection="clearSelection"
          @exit-multi="exitMulti"
        />
      </div>
    </Transition>

    <ProjectFab
      :sync-on="appStore.settings.syncProvider !== 'none'"
      :busy="batch !== null"
      :progress="batch"
      @push-all="runBatch('push')"
      @pull-all="runBatch('pull')"
      @purge-deleted="purgeDeletedAll"
      :multi="multiSelect"
      :selected-count="selectedIds.size"
      @enter-multi="enterMulti"
      @push-selected="runSelected('push')"
      @pull-selected="runSelected('pull')"
      @delete-selected="deleteSelected"
      @refresh="refreshList"
    />

    <CreateProjectModal :visible="showModal" @close="showModal = false" @create="handleCreate" />
    <ProjectSettingsModal
      :visible="showSettings"
      :project="settingsProject"
      @close="showSettings = false"
      @saved="handleSettingsSaved"
      @cleanup-deleted="cleanupDeleted"
    />
    <ConflictDialog
      :visible="showConflicts"
      :project="conflictProject"
      @close="showConflicts = false"
      @changed="loadConflictCounts"
    />
  </div>
</template>

<style scoped>
/* 标题逐字间歇动画：候场区在标题右侧排成一列（--from 含 i 增量，字距不重叠），
   首字先冒头张望，再逐字实心滚回本位并弹一下，停留后淡出循环。 */
.title-char {
  display: inline-block;
  animation: title-kitten 9s infinite both;
}
@keyframes title-kitten {
  0% {
    opacity: 0;
    transform: translateX(var(--from));
    animation-timing-function: cubic-bezier(0.2, 0, 0, 1);
  }
  4% {
    opacity: 0.55;
    transform: translateX(var(--from));
  }
  7% {
    opacity: 0.55;
    transform: translateX(calc(var(--from) - 6px));
  }
  11% {
    opacity: 0.7;
    transform: translateX(var(--from));
    animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  20% {
    opacity: 1;
    transform: translateX(0);
  }
  84% {
    opacity: 1;
    transform: translateX(0);
    animation-timing-function: cubic-bezier(0.4, 0, 1, 1);
  }
  90% {
    opacity: 0;
    transform: translateX(0);
  }
  100% {
    opacity: 0;
    transform: translateX(var(--from));
  }
}
@media (prefers-reduced-motion: reduce) {
  .title-char {
    animation: none;
  }
}
</style>
