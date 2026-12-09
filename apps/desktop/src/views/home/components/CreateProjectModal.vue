<script setup lang="ts">
/** 新建项目弹窗：名称、存储位置、任务类型与初始标签集。 */
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import LabelEditor from '@/components/shared/LabelEditor.vue';
import KeypointEditDialog from '@/views/workspace/components/KeypointEditDialog.vue';
import FileButton from '@/components/shared/FileButton.vue';
import type { ProjectConfig, Task } from '@viz-annotate/types';
import { useToast } from '@viz-annotate/composables';
import { duplicateLabelNames } from '@viz-annotate/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
  Button,
  Input,
  Label,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@viz-annotate/ui';

const { t } = useI18n();
const toast = useToast();

const props = defineProps<{
  visible: boolean;
}>();
const emit = defineEmits<{ close: []; create: [project: ProjectConfig] }>();

const project = ref<ProjectConfig>(emptyProject());
const nameError = ref('');
const folderError = ref('');

// KeypointEditDialog 状态
const kptEditVisible = ref(false);
const kptEditIndex = ref(0);

function openKptEdit(idx: number) {
  kptEditIndex.value = idx;
  kptEditVisible.value = true;
}

watch(
  () => props.visible,
  v => {
    if (v) project.value = emptyProject();
  },
);

const taskOptions: { value: Task; labelKey: string; descKey: string }[] = [
  {
    value: 'detect',
    labelKey: 'home.task.detect',
    descKey: 'home.task.detectDesc',
  },
  {
    value: 'segment',
    labelKey: 'home.task.segment',
    descKey: 'home.task.segmentDesc',
  },
  { value: 'pose', labelKey: 'home.task.pose', descKey: 'home.task.poseDesc' },
  { value: 'obb', labelKey: 'home.task.obb', descKey: 'home.task.obbDesc' },
  {
    value: 'other',
    labelKey: 'home.task.other',
    descKey: 'home.task.otherDesc',
  },
];

function emptyProject(): ProjectConfig {
  return {
    // id 由后端生成
    id: '',
    name: '',
    task: 'detect',
    labels: [{ id: crypto.randomUUID(), name: 'object', color: '#ef4444' }],
    imageDir: '',
    createdAt: '',
    lastActiveImageIndex: 0,
    // 默认不上云
    cloudSync: false,
    syncPredict: false,
  };
}

function handleCreate() {
  nameError.value = '';
  if (!project.value.name.trim()) {
    nameError.value = t('home.projectSettings.nameRequired');
    return;
  }
  if (!project.value.imageDir) {
    folderError.value = t('home.projectSettings.folderRequired');
    return;
  }
  const dupes = duplicateLabelNames(project.value.labels);
  if (dupes.length) {
    toast.error(t('workspace.labels.nameExists', { name: dupes.join(', ') }));
    return;
  }

  project.value.createdAt = new Date().toISOString();
  emit('create', { ...project.value, labels: [...project.value.labels] });
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="flex max-h-[85vh] flex-col sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ t('home.create.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('home.create.title') }}</DialogDescription>
      </DialogHeader>

      <!-- 滚动只发生在表单区：外壳带滚动条时，条的方端会露在圆角外 -->
      <div class="flex min-h-0 flex-col gap-4 overflow-y-auto overflow-x-hidden">
        <div class="flex flex-col gap-2">
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.create.projectName') }}</Label>
            <Input
              v-model="project.name"
              :placeholder="t('home.create.projectNamePlaceholder')"
              class="h-8 text-xs"
              :aria-invalid="!!nameError"
            />
            <span v-if="nameError" class="text-[11px] text-destructive">{{ nameError }}</span>
          </div>

          <!-- 任务类型 -->
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.create.task') }}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              class="w-full gap-1.5"
              :model-value="project.task"
              @update:model-value="
                (v: any) => {
                  if (v) project.task = v;
                }
              "
            >
              <TooltipProvider v-for="opt in taskOptions" :key="opt.value">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <ToggleGroupItem
                      :value="opt.value"
                      class="flex-1 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10"
                    >
                      {{ t(opt.labelKey) }}
                    </ToggleGroupItem>
                  </TooltipTrigger>
                  <TooltipContent>{{ t(opt.descKey) }}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </ToggleGroup>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.create.imageDir') }}</Label>
            <div class="flex gap-2">
              <Input
                v-model="project.imageDir"
                :placeholder="t('home.create.selectFolder')"
                readonly
                class="h-8 min-w-0 flex-1 text-xs"
                :aria-invalid="!!nameError"
              />
              <FileButton directory @change="v => (project.imageDir = v as string)" />
            </div>
            <span v-if="folderError" class="text-[11px] text-destructive">{{ folderError }}</span>
          </div>
          <div class="flex items-center justify-between gap-3">
            <div class="flex flex-col gap-0.5">
              <Label>{{ t('home.projectSettings.cloudSync') }}</Label>
              <span class="text-[11px] text-muted-foreground">
                {{ t('home.projectSettings.cloudSyncHint') }}
              </span>
            </div>
            <Switch v-model="project.cloudSync" class="shrink-0" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <div class="flex flex-col gap-0.5">
              <Label>{{ t('home.projectSettings.syncPredict') }}</Label>
              <span class="text-[11px] text-muted-foreground">
                {{ t('home.projectSettings.syncPredictHint') }}
              </span>
            </div>
            <Switch v-model="project.syncPredict" class="shrink-0" />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('common.labels') }}</Label>
            <LabelEditor
              v-model="project.labels"
              :task="project.task"
              @edit-keypoint="openKptEdit"
            />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="emit('close')">{{ t('common.cancel') }}</Button>
        <Button @click="handleCreate">{{ t('home.create.createBtn') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 关键点编辑弹窗 -->
  <KeypointEditDialog
    v-if="project.labels[kptEditIndex]"
    v-model:visible="kptEditVisible"
    :label-id="project.labels[kptEditIndex]!.id"
    :label-name="project.labels[kptEditIndex]!.name || `#${kptEditIndex}`"
    :label-color="project.labels[kptEditIndex]!.color"
    :keypoint-defs="project.labels[kptEditIndex]!.keypointDefs ?? []"
    :skeleton="project.labels[kptEditIndex]!.skeleton ?? []"
  />
</template>
