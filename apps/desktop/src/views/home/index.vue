<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { SearchIcon, SettingsIcon, PlusIcon, FolderIcon, CloudIcon } from '@lucide/vue';
import { useConfirm, useToast } from '@viz-annotate/composables';
import type { ProjectConfig } from '@viz-annotate/types';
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
import { tauri } from '@/api';
import { useAppStore } from '@/stores/app';
import { useProjectStore } from '@/stores/project';
import TitleBar from '@/layouts/TitleBar.vue';
import ProjectCard from './components/ProjectCard.vue';
import CreateProjectModal from './components/CreateProjectModal.vue';
import ProjectSettingsModal from './components/ProjectSettingsModal.vue';

const { t } = useI18n();
const router = useRouter();
const appStore = useAppStore();

const projects = ref<ProjectConfig[]>([]);
const showModal = ref(false);
const createError = ref('');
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
    if (sortBy.value === 'name') return a.name.localeCompare(b.name);
    if (sortBy.value === 'created') return (b.created_at ?? '').localeCompare(a.created_at ?? '');
    const da = a.last_used_at || a.created_at || '';
    const db = b.last_used_at || b.created_at || '';
    return db.localeCompare(da);
  });
});

const recentProjects = computed(() =>
  [...projects.value]
    .filter(p => p.last_used_at)
    .sort((a, b) => b.last_used_at!.localeCompare(a.last_used_at!))
    .slice(0, 5),
);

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
  return new Date(iso).toLocaleDateString();
}

async function loadProjects() {
  try {
    projects.value = await tauri.listProjects();
  } catch (e) {
    console.error('Failed to load projects:', e);
  }
}

/** 云端已有的项目名。进首页时异步查询，失败视为没有 */
const remoteNames = ref<Set<string>>(new Set());

/** 正在拉取的项目名，拉取期间禁止进入该项目 */
const pulling = ref<Set<string>>(new Set());

/** 云端有、本地没有的项目 */
const remoteOnly = computed(() => {
  const local = new Set(projects.value.map(p => p.name));
  return [...remoteNames.value].filter(n => !local.has(n)).sort();
});

async function loadRemoteNames() {
  if (appStore.settings.syncProvider === 'none') {
    remoteNames.value = new Set();
    return;
  }
  try {
    remoteNames.value = new Set(await tauri.syncListRemoteProjects());
  } catch (e) {
    // 离线或配置错误都走这条，入口不出现
    console.warn('Failed to list remote projects:', e);
    remoteNames.value = new Set();
  }
}

onMounted(async () => {
  await loadProjects();
  void loadRemoteNames();
});

function openProject(name: string) {
  // 拉取期间本地文件正在改写
  if (pulling.value.has(name)) {
    toast.warning(t('home.pull.busy'));
    return;
  }
  router.push({ name: 'project', params: { name } });
}

/** 拉取与导入共用的落地流程 */
async function runPull(name: string) {
  pulling.value.add(name);
  try {
    // 工作区卸载时的 flush 未等待，这里再等一次，避免与拉取并发写同一个文件
    await useProjectStore().flushPendingSaves();
    const report = await tauri.syncPullProject(name);
    if (report.errors.length > 0) {
      toast.error(`${t('home.pull.partial')}\n${report.errors.join('\n')}`);
    } else {
      toast.success(t('home.pull.done', { count: report.pulled.length }));
    }
    if (report.needsRelink) toast.warning(t('home.pull.needsRelink'));
  } catch (e) {
    toast.error(`${t('home.pull.failed')}\n${String(e)}`);
  } finally {
    pulling.value.delete(name);
    await loadProjects();
    await loadRemoteNames();
  }
}

/** 拉取会覆盖本地内容，先确认 */
async function pullProject(event: MouseEvent, name: string) {
  event.stopPropagation();
  if (pulling.value.has(name)) return;
  const ok = await confirm({
    title: t('home.pull.title', { name }),
    message: t('home.pull.message'),
    confirmText: t('home.pull.confirm'),
    danger: true,
  });
  if (!ok) return;
  await runPull(name);
}

/** 导入云端项目，本地没有时即为新建 */
async function importProject(name: string) {
  if (pulling.value.has(name)) return;
  const ok = await confirm({
    title: t('home.import.title', { name }),
    message: t('home.import.message'),
    confirmText: t('home.import.confirm'),
  });
  if (!ok) return;
  await runPull(name);
}

async function deleteProject(event: MouseEvent, name: string) {
  event.stopPropagation();
  const ok = await confirm({
    message: t('home.deleteConfirm', { name }),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (!ok) return;
  try {
    await tauri.deleteProject(name);
    await loadProjects();
  } catch (e) {
    console.error('Failed to delete project:', e);
  }
}

async function handleCreate(project: ProjectConfig) {
  createError.value = '';
  try {
    await tauri.createProject(project);
    showModal.value = false;
    await loadProjects();
  } catch (e) {
    createError.value = String(e);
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

async function handleSettingsSaved() {
  showSettings.value = false;
  await loadProjects();
}
</script>

<template>
  <div class="flex h-full flex-col bg-background">
    <TitleBar>
      <template #left>
        <h1 class="text-sm font-bold tracking-tight text-primary">
          {{ t('home.appTitle') }}
        </h1>
      </template>
      <template #center>
        <div
          v-if="projects.length > 0"
          class="flex items-center gap-2"
          style="-webkit-app-region: no-drag"
        >
          <InputGroup class="h-8 w-[200px]">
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
            <SelectTrigger class="h-8 w-[110px] text-xs">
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
        </div>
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

    <main class="flex-1 overflow-y-auto p-6">
      <Empty v-if="projects.length === 0" class="h-full min-h-[400px]">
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
              :key="project.name"
              variant="outline"
              class="h-auto max-w-[220px] gap-2 px-3.5 py-2 text-muted-foreground hover:border-primary hover:text-foreground"
              @click="openProject(project.name)"
            >
              <FolderIcon data-icon="inline-start" />
              <span class="truncate text-[13px]">{{ project.name }}</span>
              <span class="ml-auto whitespace-nowrap text-[11px] text-muted-foreground">
                {{ formatRelativeTime(project.last_used_at) }}
              </span>
            </Button>
          </div>
        </section>

        <div class="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          <ProjectCard
            v-for="project in filteredProjects"
            :key="project.name"
            :project="project"
            :pulling="pulling.has(project.name)"
            :remote-available="project.cloud_sync && remoteNames.has(project.name)"
            @open="openProject"
            @delete="deleteProject"
            @settings="openProjectSettings"
            @pull="pullProject"
          />
          <Card
            v-for="name in remoteOnly"
            :key="`remote-${name}`"
            class="flex cursor-pointer items-center justify-center border border-dashed border-border ring-0 transition-all hover:border-primary hover:bg-primary/10"
            :class="{ 'pointer-events-none opacity-60': pulling.has(name) }"
            @click="importProject(name)"
          >
            <CardContent class="flex flex-col items-center gap-2 py-12 text-muted-foreground">
              <CloudIcon class="size-6" />
              <span class="text-sm font-medium text-foreground">{{ name }}</span>
              <span class="text-xs">
                {{ pulling.has(name) ? t('home.import.importing') : t('home.import.action') }}
              </span>
            </CardContent>
          </Card>
          <Card
            class="flex cursor-pointer items-center justify-center border border-dashed border-border ring-0 transition-all hover:border-primary hover:bg-primary/10"
            @click="showModal = true"
          >
            <CardContent class="flex flex-col items-center gap-2 py-12 text-muted-foreground">
              <PlusIcon class="size-6" />
              <span class="text-sm font-medium">{{ t('home.newProject') }}</span>
            </CardContent>
          </Card>
        </div>
      </template>
    </main>

    <CreateProjectModal
      :visible="showModal"
      :error="createError"
      :existing-names="projects.map(p => p.name)"
      @close="showModal = false"
      @create="handleCreate"
    />
    <ProjectSettingsModal
      :visible="showSettings"
      :project="settingsProject"
      :existing-names="projects.map(p => p.name)"
      @close="showSettings = false"
      @saved="handleSettingsSaved"
    />
  </div>
</template>
