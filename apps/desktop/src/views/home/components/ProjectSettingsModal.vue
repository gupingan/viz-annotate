<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Trash2Icon } from '@lucide/vue';
import { tauri } from '@/api';
import type { ProjectConfig, LabelDef, Task } from '@viz-annotate/types';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { useAppStore } from '@/stores/app';
import { useTransferStore } from '@/stores/transfer';
import LabelEditor from '@/components/shared/LabelEditor.vue';
import KeypointEditDialog from '@/views/workspace/components/KeypointEditDialog.vue';
import FileButton from '@/components/shared/FileButton.vue';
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
const { confirm } = useConfirm();
const toast = useToast();
const appStore = useAppStore();
const transfer = useTransferStore();

const props = defineProps<{
  visible: boolean;
  project: ProjectConfig | null;
  existingNames?: string[];
}>();
const emit = defineEmits<{ close: []; saved: [config: ProjectConfig] }>();

const editName = ref('');
const editTask = ref<Task>('detect');
const editImageDir = ref('');
const editLabels = ref<LabelDef[]>([]);
const editCloudSync = ref(false);
const editSyncPredict = ref(false);
const saving = ref(false);
const nameError = ref('');
const otherError = ref('');

// KeypointEditDialog 状态
const kptEditVisible = ref(false);
const kptEditIndex = ref(0);

function openKptEdit(idx: number) {
  kptEditIndex.value = idx;
  kptEditVisible.value = true;
}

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

watch(
  () => props.visible,
  v => {
    if (v && props.project) {
      editName.value = props.project.name;
      editTask.value = props.project.task || 'detect';
      editImageDir.value = props.project.image_dir;
      editLabels.value = JSON.parse(JSON.stringify(props.project.labels));
      editCloudSync.value = props.project.cloud_sync ?? false;
      editSyncPredict.value = props.project.sync_predict ?? false;
      nameError.value = '';
      void refreshRemotePredict();
    }
  },
);

// 项目同步一关，云端那份就与本机无关，删除按钮不显示
watch(editCloudSync, () => void refreshRemotePredict());

const hasChanges = computed(() => {
  if (!props.project) return false;
  return (
    editName.value !== props.project.name ||
    editTask.value !== (props.project.task || 'detect') ||
    editImageDir.value !== props.project.image_dir ||
    editCloudSync.value !== (props.project.cloud_sync ?? false) ||
    editSyncPredict.value !== (props.project.sync_predict ?? false) ||
    JSON.stringify(editLabels.value) !== JSON.stringify(props.project.labels)
  );
});

function nameExists() {
  if (!props.existingNames) return false;
  const trimmed = editName.value.trim().toLowerCase();
  return props.existingNames.some(n => n.toLowerCase() === trimmed && n !== props.project?.name);
}

/** 云管理的入口：总开关开着，且这个项目的云同步是存盘开着的 */
const canManageCloudImages = computed(
  () =>
    appStore.settings.syncProvider !== 'none' &&
    editCloudSync.value &&
    (props.project?.cloud_sync ?? false),
);

function openCloudImages() {
  const name = props.project?.name;
  if (name) transfer.openFor = name;
}

/** 云端那份 predict.json 在不在。只有同步链路都开着才有意义 */
const remotePredict = ref(false);
const droppingPredict = ref(false);

async function refreshRemotePredict() {
  remotePredict.value = false;
  const name = props.project?.name;
  if (!name || appStore.settings.syncProvider === 'none') return;
  if (!editCloudSync.value || !(props.project?.sync_predict ?? false)) return;
  try {
    remotePredict.value = await tauri.syncRemoteHasPredict(name);
  } catch {
    remotePredict.value = false;
  }
}

async function dropRemotePredict() {
  const name = props.project?.name;
  if (!name) return;
  const ok = await confirm({
    title: t('home.projectSettings.dropPredict.title'),
    message: t('home.projectSettings.dropPredict.message'),
    confirmText: t('home.projectSettings.dropPredict.confirm'),
    cancelText: t('home.projectSettings.dropPredict.keep'),
    danger: true,
  });
  if (!ok) return;
  droppingPredict.value = true;
  try {
    await tauri.syncDeleteRemotePredict(name);
    remotePredict.value = false;
    toast.success(t('home.projectSettings.dropPredict.done'));
  } catch (e) {
    toast.error(`${t('home.projectSettings.dropPredict.failed')}\n${String(e)}`);
  }
  droppingPredict.value = false;
}
async function handleSave() {
  if (!props.project) return;
  nameError.value = '';
  otherError.value = '';
  const trimmedName = editName.value.trim();
  if (!trimmedName) {
    nameError.value = t('home.projectSettings.nameRequired');
    return;
  }
  if (nameExists()) {
    nameError.value = t('home.create.nameExists');
    return;
  }

  // Warn if task type changed
  const taskChanged = editTask.value !== (props.project.task || 'detect');
  if (taskChanged) {
    const ok = await confirm({
      message: t('home.task.changeWarning'),
      danger: true,
      confirmText: t('common.confirm'),
    });
    if (!ok) return;
  }

  saving.value = true;
  // 改名的失败出在名字上，报到名字框下面；配置写失败才留在页脚
  if (trimmedName !== props.project.name) {
    try {
      await tauri.renameProject(props.project.name, trimmedName);
    } catch (e) {
      nameError.value = String(e);
      saving.value = false;
      return;
    }
  }
  try {
    const updated: ProjectConfig = {
      ...props.project,
      name: trimmedName,
      task: editTask.value,
      image_dir: editImageDir.value,
      // 深拷一份：弹窗不关，共用一份数组就再也比不出标签改动
      labels: JSON.parse(JSON.stringify(editLabels.value)),
      cloud_sync: editCloudSync.value,
      sync_predict: editSyncPredict.value,
    };
    await tauri.saveProjectConfig(trimmedName, updated);
    // 名字收过尾，回填一次，否则弹窗不关就一直显示还有改动
    editName.value = trimmedName;
    emit('saved', updated);
    // 保存不关弹窗
    toast.success(t('home.projectSettings.saved'));
  } catch (e) {
    otherError.value = String(e);
  }
  saving.value = false;
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ t('home.projectSettings.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('home.projectSettings.title') }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col">
        <div class="flex flex-col gap-2">
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.projectSettings.projectName') }}</Label>
            <Input
              v-model="editName"
              :placeholder="t('home.projectSettings.projectNamePlaceholder')"
              class="h-8 text-xs"
              :class="{ 'border-destructive': nameError }"
            />
            <span v-if="nameError" class="text-[11px] text-destructive">{{ nameError }}</span>
          </div>

          <!-- Task type -->
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.create.task') }}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              class="w-full gap-1.5"
              :model-value="editTask"
              @update:model-value="
                (v: any) => {
                  if (v) editTask = v;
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
            <Label>{{ t('home.projectSettings.imageDir') }}</Label>
            <div class="flex gap-2">
              <Input
                v-model="editImageDir"
                :placeholder="t('home.projectSettings.selectFolder')"
                readonly
                class="h-8 min-w-0 flex-1 text-xs"
              />
              <FileButton directory @change="v => (editImageDir = v as string)" />
              <Button
                v-if="canManageCloudImages"
                variant="outline"
                size="sm"
                class="h-8 whitespace-nowrap text-xs"
                :title="t('home.projectSettings.cloudImagesHint')"
                @click="openCloudImages"
              >
                {{ t('home.projectSettings.cloudImages') }}
              </Button>
            </div>
          </div>
          <div class="flex items-center justify-between gap-3">
            <div class="flex flex-col gap-0.5">
              <Label>{{ t('home.projectSettings.cloudSync') }}</Label>
              <span class="text-[11px] text-muted-foreground">
                {{ t('home.projectSettings.cloudSyncHint') }}
              </span>
            </div>
            <Switch v-model="editCloudSync" class="shrink-0" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <div class="flex flex-col gap-0.5">
              <Label>{{ t('home.projectSettings.syncPredict') }}</Label>
              <span class="text-[11px] text-muted-foreground">
                {{ t('home.projectSettings.syncPredictHint') }}
              </span>
            </div>
            <div class="flex shrink-0 items-center gap-4">
              <Button
                v-if="remotePredict"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground hover:text-destructive"
                :title="t('home.projectSettings.dropPredict.action')"
                :disabled="droppingPredict"
                @click="dropRemotePredict"
              >
                <Trash2Icon />
              </Button>
              <Switch v-model="editSyncPredict" />
            </div>
          </div>
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('common.labels') }}</Label>
            <LabelEditor v-model="editLabels" :task="editTask" @edit-keypoint="openKptEdit" />
          </div>
        </div>

        <!-- 项目元信息（只读） -->
        <div
          v-if="project"
          class="flex flex-col gap-1 border-t pt-3 text-[11px] text-muted-foreground"
        >
          <span
            >{{ t('home.projectSettings.createdAt') }}：{{
              project.created_at ? new Date(project.created_at).toLocaleString() : '—'
            }}</span
          >
          <span
            >{{ t('home.projectSettings.lastUsedAt') }}：{{
              project.last_used_at ? new Date(project.last_used_at).toLocaleString() : '—'
            }}</span
          >
        </div>
      </div>

      <DialogFooter>
        <span v-if="otherError" class="text-[11px] text-destructive">{{ otherError }}</span>
        <Button variant="outline" @click="emit('close')">{{ t('common.cancel') }}</Button>
        <Button :disabled="!hasChanges || saving" @click="handleSave">{{
          saving ? t('common.saving') : t('common.save')
        }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 关键点编辑弹窗 -->
  <KeypointEditDialog
    v-if="editLabels[kptEditIndex]"
    v-model:visible="kptEditVisible"
    :label-id="editLabels[kptEditIndex]!.id"
    :label-name="editLabels[kptEditIndex]!.name || `#${kptEditIndex}`"
    :label-color="editLabels[kptEditIndex]!.color"
    :keypoint-defs="editLabels[kptEditIndex]!.keypoint_defs ?? []"
    :skeleton="editLabels[kptEditIndex]!.skeleton ?? []"
  />
</template>
