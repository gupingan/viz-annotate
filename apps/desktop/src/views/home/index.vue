<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { SearchIcon, SettingsIcon, PlusIcon, FolderIcon } from '@lucide/vue';
import { useConfirm } from '@viz-annotate/composables';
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

onMounted(loadProjects);

function openProject(name: string) {
  router.push({ name: 'project', params: { name } });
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
            @open="openProject"
            @delete="deleteProject"
            @settings="openProjectSettings"
          />
          <Card
            class="flex cursor-pointer items-center justify-center border-dashed transition-all hover:border-primary hover:bg-primary/10"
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
