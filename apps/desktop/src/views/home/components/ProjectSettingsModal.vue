<script setup lang="ts">
/** 项目设置弹窗：改名、换任务类型、编辑标签集与同步开关。 */
import { ref, watch, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Trash2Icon } from '@lucide/vue';
import { tauri } from '@/api';
import type { ProjectConfig, LabelDef, Task } from '@viz-annotate/types';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import { duplicateLabelNames } from '@viz-annotate/utils';
import { useAppStore } from '@/stores/app';
import { useTransferStore } from '@/stores/transfer';
import LabelEditor from '@/components/shared/LabelEditor.vue';
import LabelHint from '@/components/shared/LabelHint.vue';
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
}>();
const emit = defineEmits<{
  close: [];
  saved: [config: ProjectConfig];
  cleanupDeleted: [event: MouseEvent, projectId: string];
}>();

const editName = ref('');
const editTask = ref<Task>('detect');
const editImageDir = ref('');
const editLabels = ref<LabelDef[]>([]);
const editCloudSync = ref(false);
const editSyncPredict = ref(false);
const saving = ref(false);
const nameError = ref('');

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
      editImageDir.value = props.project.imageDir;
      editLabels.value = JSON.parse(JSON.stringify(props.project.labels));
      editCloudSync.value = props.project.cloudSync ?? false;
      editSyncPredict.value = props.project.syncPredict ?? false;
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
    editImageDir.value !== props.project.imageDir ||
    editCloudSync.value !== (props.project.cloudSync ?? false) ||
    editSyncPredict.value !== (props.project.syncPredict ?? false) ||
    JSON.stringify(editLabels.value) !== JSON.stringify(props.project.labels)
  );
});

/** 名字允许重名，只挡空白 */

/** 云管理的入口：总开关开着，且这个项目的云同步是存盘开着的 */
const canManageCloudImages = computed(
  () =>
    appStore.settings.syncProvider !== 'none' &&
    editCloudSync.value &&
    (props.project?.cloudSync ?? false),
);

function openCloudImages() {
  const p = props.project;
  if (p) transfer.openFor = { id: p.id, name: p.name };
}

function onCleanupDeleted(event: MouseEvent) {
  const p = props.project;
  if (p) emit('cleanupDeleted', event, p.id);
}

/** 云端那份 predict.json 在不在。只有同步链路都开着才有意义 */
const remotePredict = ref(false);
const droppingPredict = ref(false);

async function refreshRemotePredict() {
  remotePredict.value = false;
  const id = props.project?.id;
  if (!id || appStore.settings.syncProvider === 'none') return;
  if (!editCloudSync.value || !(props.project?.syncPredict ?? false)) return;
  try {
    remotePredict.value = await tauri.syncRemoteHasPredict(id);
  } catch {
    remotePredict.value = false;
  }
}

async function dropRemotePredict() {
  const id = props.project?.id;
  if (!id) return;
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
    await tauri.syncDeleteRemotePredict(id);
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
  const trimmedName = editName.value.trim();
  if (!trimmedName) {
    nameError.value = t('home.projectSettings.nameRequired');
    return;
  }
  const dupes = duplicateLabelNames(editLabels.value);
  if (dupes.length) {
    toast.error(t('workspace.labels.nameExists', { name: dupes.join(', ') }));
    return;
  }
  // 任务类型有变更时先确认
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
  try {
    const updated: ProjectConfig = {
      ...props.project,
      name: trimmedName,
      task: editTask.value,
      imageDir: editImageDir.value,
      // 深拷一份：弹窗不关，共用一份数组就再也比不出标签改动
      labels: JSON.parse(JSON.stringify(editLabels.value)),
      cloudSync: editCloudSync.value,
      syncPredict: editSyncPredict.value,
    };
    await tauri.saveProjectConfig(props.project.id, updated);
    // 名字收过尾，回填一次，否则弹窗不关就一直显示还有改动
    editName.value = trimmedName;
    emit('saved', updated);
    // 保存不关弹窗
    toast.success(t('home.projectSettings.saved'));
  } catch (e) {
    // 说不清落到哪个控件上的就走 toast
    toast.error(String(e));
  }
  saving.value = false;
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="flex max-h-[85vh] flex-col sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ t('home.projectSettings.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('home.projectSettings.title') }}</DialogDescription>
      </DialogHeader>

      <!-- 滚动只发生在表单区：外壳带滚动条时，条的方端会露在圆角外 -->
      <!-- 滚动容器贴边那一列会被浮层滑块与聚焦光晕吃掉，两侧各让一圈 -->
      <div class="flex min-h-0 flex-col overflow-y-auto overflow-x-hidden px-1.5">
        <div class="flex flex-col gap-2">
          <div class="flex flex-col gap-1.5">
            <Label>{{ t('home.projectSettings.projectName') }}</Label>
            <Input
              v-model="editName"
              :placeholder="t('home.projectSettings.projectNamePlaceholder')"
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
                      class="flex-1 text-xs"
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
              <Button
                v-if="canManageCloudImages"
                variant="outline"
                size="sm"
                class="h-8 whitespace-nowrap text-xs"
                :title="t('home.cleanupDeleted.hint')"
                @click="onCleanupDeleted"
              >
                {{ t('home.cleanupDeleted.label') }}
              </Button>
            </div>
          </div>
          <div class="flex items-center justify-between gap-3">
            <LabelHint
              :label="t('home.projectSettings.cloudSync')"
              :hint="t('home.projectSettings.cloudSyncHint')"
              label-class="text-sm font-medium"
            />
            <Switch v-model="editCloudSync" class="shrink-0" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <LabelHint
              :label="t('home.projectSettings.syncPredict')"
              :hint="t('home.projectSettings.syncPredictHint')"
              label-class="text-sm font-medium"
            />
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
        <!-- 上下同一段留白，这条线才读作分隔而不是贴在按钮下 -->
        <div
          v-if="project"
          class="mt-3 flex flex-col gap-1 border-t pt-3 text-[11px] text-muted-foreground"
        >
          <span
            >{{ t('home.projectSettings.createdAt') }}：{{
              project.createdAt ? formatDateTime(project.createdAt, 'full') : '—'
            }}</span
          >
          <span
            >{{ t('home.projectSettings.lastUsedAt') }}：{{
              project.lastUsedAt ? formatDateTime(project.lastUsedAt, 'full') : '—'
            }}</span
          >
        </div>
      </div>

      <!-- 表单区两侧各让 0.375rem，这里补上同一圈才与表单同列 -->
      <DialogFooter class="px-[calc(1rem+0.375rem)]">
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
    :keypoint-defs="editLabels[kptEditIndex]!.keypointDefs ?? []"
    :skeleton="editLabels[kptEditIndex]!.skeleton ?? []"
  />
</template>
