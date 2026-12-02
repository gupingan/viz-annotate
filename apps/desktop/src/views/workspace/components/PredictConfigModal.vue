<script setup lang="ts">
/** 推理配置弹窗，按 backend 分 YOLO ONNX、Ultralytics API、Python 脚本三套表单。 */
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { InfoIcon, PlusIcon, XIcon, Loader2Icon, ListChecksIcon, SearchIcon } from '@lucide/vue';
import { useToast } from '@viz-annotate/composables';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { THUMBNAIL_READY, type ThumbnailReadyEvent } from '@/api/image';
import type { PredictConfig } from '@viz-annotate/types';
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
  Slider,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  ScrollArea,
  ToggleGroup,
  ToggleGroupItem,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@viz-annotate/ui';
import { tauri } from '@/api';
import { PYTHON_SDK_TEMPLATE } from '@/assets/python-sdk-template';
import FileButton from '@/components/shared/FileButton.vue';
import CheckList from '@/components/shared/CheckList.vue';
import PythonEditor from '@/components/shared/PythonEditor.vue';
import ClassNameEditor from './ClassNameEditor.vue';

const { t } = useI18n();
const toast = useToast();

const props = defineProps<{
  visible: boolean;
  projectId: string;
  imageDir: string;
  /** 项目里的图片文件名，选图区用它，不依赖图片列表面板 */
  images: string[];
  /** 当前打开的图，默认只选它 */
  currentImage: string;
  task: string;
  labels: { id: string; name: string; color: string }[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  saved: [config: PredictConfig, images: string[]];
}>();

const config = ref<PredictConfig>(defaultConfig());

// ---- 选图 ----
/** 勾中的图片文件名。默认只勾当前这张，多选是用户自己加的 */
const selectedImages = ref<string[]>([]);
const imageSearch = ref('');

const filteredImages = computed(() => {
  const q = imageSearch.value.trim().toLowerCase();
  if (!q) return props.images;
  return props.images.filter(n => n.toLowerCase().includes(q));
});

function selectAllImages() {
  selectedImages.value = [...filteredImages.value];
}

function invertImages() {
  const on = new Set(selectedImages.value);
  selectedImages.value = filteredImages.value.filter(n => !on.has(n));
}

function clearImages() {
  selectedImages.value = [];
}

// ---- 缩略图 ----
/** 只给窗口里那几张要图：整表上千行，全量取是卡顿的直接来源 */
// CheckList 是泛型组件，InstanceType 套不住它；按用到的那一样描述就够
type ImageListApi = { scrollToIndex: (index: number) => void };
const imageListRef = ref<ImageListApi | null>(null);
const thumbs = ref<Map<string, string>>(new Map());
/** 已经报给后端的文件（含正在生成的），去重用 */
const requested = new Set<string>();
let pending: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const thumbUnlisteners: UnlistenFn[] = [];

function scheduleThumbFlush() {
  if (flushTimer || pending.length === 0) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const batch = pending;
    pending = [];
    if (batch.length > 0) void tauri.requestThumbnails(props.imageDir, batch);
  }, 120);
}

function handleVisible(items: unknown[]) {
  for (const item of items) {
    const file = item as string;
    if (thumbs.value.has(file) || requested.has(file)) continue;
    requested.add(file);
    pending.push(file);
  }
  scheduleThumbFlush();
}

/** 停到当前图那一行。行号按过滤后的列表算，搜索之后和 props.images 的下标不是一回事 */
function scrollToCurrentImage() {
  const index = filteredImages.value.indexOf(props.currentImage);
  if (index >= 0) imageListRef.value?.scrollToIndex(index);
}

/**
 * 弹层内容比 `update:open` 晚一拍挂载，事件那一拍 ref 还是 null。
 * 回调 ref 由 DOM 直接通知，组件一出现就定位，不猜它落在哪一拍。
 */
function bindImageList(el: unknown) {
  imageListRef.value = el as ImageListApi | null;
  if (el) scrollToCurrentImage();
}

/** 弹层把同一份内容留在 DOM 时不会再走挂载，打开事件补一次 */
function handleImageListOpen(open: boolean) {
  if (open) scrollToCurrentImage();
}
const loadingClasses = ref(false);
const showClassEditor = ref(false);
const mappingClassSearch = ref('');
const mappingLabelSearch = ref('');

// ---- Ultralytics API 状态 ----
const ulProjects = ref<{ id: string; owner: string; project: string; name: string }[]>([]);
const ulModels = ref<
  {
    id: string;
    owner: string;
    project: string;
    model: string;
    name: string;
    task: string;
    status: string;
  }[]
>([]);
const ulSelectedProjectId = ref('');
const ulLoading = ref(false);
const ulError = ref('');

async function loadUlProjects() {
  if (!config.value.ultralyticsApi.apiKey.trim()) return;
  ulLoading.value = true;
  ulError.value = '';
  try {
    ulProjects.value = await tauri.ultralyticsListProjects(config.value.ultralyticsApi.apiKey);
    ulModels.value = [];
    ulSelectedProjectId.value = '';
    config.value.ultralyticsApi.modelId = '';
    if (ulProjects.value.length === 0) {
      ulError.value = t('predict.ulNoProjects');
    }
  } catch (e) {
    ulError.value = String(e);
  }
  ulLoading.value = false;
}

async function loadUlModels(projectId: string) {
  const picked = ulProjects.value.find(p => p.id === projectId);
  if (!config.value.ultralyticsApi.apiKey.trim() || !picked) return;
  ulSelectedProjectId.value = projectId;
  ulLoading.value = true;
  ulError.value = '';
  try {
    ulModels.value = await tauri.ultralyticsListModels(
      config.value.ultralyticsApi.apiKey,
      picked.owner,
      picked.project,
    );
    if (ulModels.value.length === 0) {
      ulError.value = t('predict.ulNoModels');
    }
  } catch (e) {
    ulError.value = String(e);
  }
  ulLoading.value = false;
}

function selectUlModel(modelId: string) {
  const m = ulModels.value.find(x => x.id === modelId);
  // 标识存成 owner/project/model，推理时直接当路径段用
  config.value.ultralyticsApi.modelId = m ? `${m.owner}/${m.project}/${m.model}` : '';
}

function defaultConfig(): PredictConfig {
  return {
    backend: 'yolo-onnx',
    common: {
      confThreshold: 0.25,
      iouThreshold: 0.45,
      segSimplify: 0.5,
      classNames: {},
      labelMapping: {},
    },
    yoloOnnx: {
      modelPath: '',
      inputSize: 640,
    },
    ultralyticsApi: {
      mode: 'platform' as 'platform' | 'dedicated',
      apiKey: '',
      modelId: '',
      endpointUrl: '',
    },
    pythonScript: {
      pythonExecutable: '',
      inline: false,
      code: '',
      scriptPath: '',
    },
  };
}

const backendOptions = [
  { value: 'yolo-onnx', label: 'YOLO ONNX' },
  { value: 'ultralytics-api', label: 'Ultralytics API' },
  { value: 'python-script', label: 'Python Script' },
];

const inputSizeOptions = [
  { value: 320, label: '320' },
  { value: 416, label: '416' },
  { value: 640, label: '640' },
  { value: 1280, label: '1280' },
];

const classNameOptions = computed(() =>
  Object.entries(config.value.common.classNames)
    .filter(([, name]) => name.trim().length > 0)
    .map(([id, name]) => ({ value: name, label: `${id}: ${name}` }))
    .sort((a, b) => Number(a.value) - Number(b.value)),
);

const filteredClassNameOptions = computed(() => {
  const q = mappingClassSearch.value.toLowerCase().trim();
  if (!q) return classNameOptions.value;
  return classNameOptions.value.filter(o => o.label.toLowerCase().includes(q));
});

const classNameOptionsMap = computed(() =>
  Object.fromEntries(classNameOptions.value.map(o => [o.value, o.label])),
);

// Sentinel value for "use active label" — Reka UI SelectItem requires non-empty value
const ACTIVE_LABEL_SENTINEL = '__active__';

const labelOptions = computed(() => [
  {
    value: ACTIVE_LABEL_SENTINEL,
    label: t('predict.useActiveLabel'),
    color: '',
  },
  ...props.labels.map(l => ({
    value: l.name,
    label: l.name,
    color: l.color,
  })),
]);

const filteredLabelOptions = computed(() => {
  const q = mappingLabelSearch.value.toLowerCase().trim();
  if (!q) return labelOptions.value;
  return labelOptions.value.filter(o => o.label.toLowerCase().includes(q));
});

/** Display map: includes sentinel → label mapping for SelectValue */
const labelOptionsMap = computed(() =>
  Object.fromEntries(labelOptions.value.map(o => [o.value, { label: o.label, color: o.color }])),
);

/** 存储值转成 Select 可用的值：'' 表示当前激活标签 */
function toSelectVal(stored: string): string {
  return stored === '' ? ACTIVE_LABEL_SENTINEL : stored;
}

/** Select 值转回存储值 */
function fromSelectVal(selectVal: string): string {
  return selectVal === ACTIVE_LABEL_SENTINEL ? '' : selectVal;
}

watch(
  () => props.visible,
  async v => {
    if (v && props.projectId) {
      try {
        config.value = await tauri.loadPredictConfig(props.projectId);
      } catch {
        config.value = defaultConfig();
      }
      selectedImages.value = props.currentImage ? [props.currentImage] : [];
      imageSearch.value = '';
      // ultralytics_mode 为空时默认 'platform'
      if (!config.value.ultralyticsApi.mode) {
        config.value.ultralyticsApi.mode = 'platform';
      }
    }
  },
);

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await tauri.savePredictConfig(props.projectId, config.value);
    } catch (e) {
      console.error('Auto-save predict config failed:', e);
    }
  }, 500);
}

onMounted(async () => {
  thumbUnlisteners.push(
    await listen<ThumbnailReadyEvent>(THUMBNAIL_READY, e => {
      const { file, dataUrl } = e.payload;
      if (dataUrl) thumbs.value.set(file, dataUrl);
    }),
  );
});

onUnmounted(() => {
  if (saveTimer) clearTimeout(saveTimer);
  if (flushTimer) clearTimeout(flushTimer);
  for (const off of thumbUnlisteners) off();
});
watch(config, scheduleSave, { deep: true });

async function handlePredict() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    await tauri.savePredictConfig(props.projectId, { ...config.value });
    emit('saved', config.value, selectedImages.value);
    emit('update:visible', false);
  } catch (e) {
    toast.error(t('predict.saveError', { error: String(e) }));
  }
}

async function loadClassNames() {
  if (!config.value.yoloOnnx.modelPath) {
    toast.error(t('predict.modelPathPlaceholder'));
    return;
  }
  loadingClasses.value = true;
  try {
    const names = await tauri.loadClassNamesFromModel(config.value.yoloOnnx.modelPath);
    config.value.common.classNames = names;
    toast.success(t('predict.classNamesLoaded', { count: Object.keys(names).length }));
  } catch (e) {
    toast.error(t('predict.classNamesLoadError', { error: String(e) }));
  }
  loadingClasses.value = false;
}

function addMapping() {
  config.value.common.labelMapping = { ...config.value.common.labelMapping, '': '' };
}
function removeMapping(key: string) {
  const { [key]: _, ...rest } = config.value.common.labelMapping;
  config.value.common.labelMapping = rest;
}
function updateMappingKey(oldKey: string, newKey: string) {
  const updated: Record<string, string> = {};
  for (const [k, v] of Object.entries(config.value.common.labelMapping))
    updated[k === oldKey ? newKey : k] = v;
  config.value.common.labelMapping = updated;
}
function updateMappingValue(key: string, value: string) {
  config.value.common.labelMapping = { ...config.value.common.labelMapping, [key]: value };
}

const SDK_DOCS = `viz_sdk — Python Detection/Segmentation/OBB/Pose SDK

接口：
  parse_args() → Namespace    # 解析参数：args.image, args.labels, args.project_dir
  submit(results: list[dict]) # 提交结果（自动退出）

输出格式（每个 dict 必须有 label_name，其余字段按任务类型选一）：
  检测 bbox：
    {"label_name": "person", "bbox": [x1, y1, x2, y2]}
  分割 polygon：
    {"label_name": "cat", "polygon": [[x1,y1], [x2,y2], ...]}
  旋转框 obb：
    {"label_name": "ship", "obb": [x1,y1,x2,y2,x3,y3,x4,y4]}
    {"label_name": "ship", "obb": [cx, cy, w, h, angle]}  # angle 为弧度
  姿态估计 pose：
    {"label_name": "person", "bbox": [...], "keypoints": [[x,y,v], ...]}
    v: 0=不可见, 1=遮挡, 2=可见

注意：
  - 所有坐标均为像素坐标
  - confidence 可选（默认 1.0）
  - polygon 和 bbox 可同时提供，polygon 优先

用法：
  from viz_sdk import parse_args, submit
  import json

  def detect(image_path, labels):
      return [{"label_name": "person", "bbox": [100, 50, 300, 400]}]

  if __name__ == "__main__":
      args = parse_args()
      labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
      results = detect(args.image, labels)
      submit(results)`;

const showSdkDocs = ref(false);
function insertSdkTemplate() {
  config.value.pythonScript.code = PYTHON_SDK_TEMPLATE;
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('update:visible', false)">
    <DialogContent class="max-h-[85vh] sm:max-w-[500px]">
      <DialogHeader>
        <DialogTitle>{{ t('predict.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('predict.title') }}</DialogDescription>
      </DialogHeader>

      <!-- 选图：钉在顶部，配置再长也不会把它滚走 -->
      <div class="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
        <ListChecksIcon class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="text-xs text-muted-foreground">{{ t('predict.targetImages') }}</span>
        <Popover @update:open="handleImageListOpen">
          <PopoverTrigger as-child>
            <Button variant="outline" size="xs" class="ml-auto gap-1.5" :disabled="!images.length">
              {{ t('predict.selectedImages', { count: selectedImages.length }) }}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" class="w-[280px] p-0">
            <div class="flex items-center gap-2 border-b p-2">
              <SearchIcon class="size-3.5 shrink-0 text-muted-foreground" />
              <Input
                v-model="imageSearch"
                :placeholder="t('predict.searchImages')"
                class="h-7 flex-1 border-0 px-0 text-xs focus-visible:ring-0"
              />
            </div>
            <CheckList
              :ref="bindImageList"
              v-model:selected="selectedImages"
              :items="filteredImages"
              :key-of="(n: string) => n"
              :row-height="32"
              class="h-[220px]"
              @visible="handleVisible"
            >
              <template #row="{ item }">
                <div class="flex items-center gap-2">
                  <div class="h-[22px] w-7 shrink-0 overflow-hidden rounded-sm">
                    <img
                      v-if="thumbs.has(item)"
                      :src="thumbs.get(item)"
                      class="h-full w-full object-cover"
                    />
                    <span v-else class="block h-full w-full bg-muted"></span>
                  </div>
                  <span class="truncate text-xs">{{ item }}</span>
                </div>
              </template>
              <template #footer>
                <div class="flex items-center gap-1">
                  <Button variant="ghost" size="xs" @click="selectAllImages">
                    {{ t('predict.selectAllImages') }}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    :disabled="!filteredImages.length"
                    @click="invertImages"
                  >
                    {{ t('predict.invertImages') }}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    :disabled="!selectedImages.length"
                    @click="clearImages"
                  >
                    {{ t('predict.clearImages') }}
                  </Button>
                </div>
              </template>
            </CheckList>
          </PopoverContent>
        </Popover>
      </div>

      <ScrollArea class="max-h-[65vh] pr-4">
        <div class="flex flex-col gap-4">
          <!-- 推理提供者 -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.backend')
            }}</Label>
            <Select v-model="config.backend">
              <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="opt in backendOptions" :key="opt.value" :value="opt.value">{{
                    opt.label
                  }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <!-- YOLO ONNX 分支 -->
          <template v-if="config.backend === 'yolo-onnx'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.modelPath')
              }}</Label>
              <div class="flex gap-2">
                <Input
                  v-model="config.yoloOnnx.modelPath"
                  readonly
                  :placeholder="t('predict.modelPathPlaceholder')"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'ONNX Model', extensions: ['onnx'] }]"
                  @change="v => (config.yoloOnnx.modelPath = v as string)"
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.inputSize')
              }}</Label>
              <Select v-model="config.yoloOnnx.inputSize">
                <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem
                      v-for="opt in inputSizeOptions"
                      :key="opt.value"
                      :value="opt.value"
                      >{{ opt.label }}</SelectItem
                    >
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.confThreshold') }} ({{ config.common.confThreshold }})</Label
                >
                <Slider
                  :model-value="[config.common.confThreshold]"
                  :min="0.01"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.common.confThreshold = v[0])"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.iouThreshold') }} ({{ config.common.iouThreshold }})</Label
                >
                <Slider
                  :model-value="[config.common.iouThreshold]"
                  :min="0.1"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.common.iouThreshold = v[0])"
                />
              </div>
            </div>
          </template>

          <!-- 视觉 API 分支 -->
          <template v-if="config.backend === 'ultralytics-api'">
            <!-- 模式切换：平台 / 自部署 -->
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">Mode</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                :model-value="config.ultralyticsApi.mode"
                @update:model-value="
                  (v: any) => {
                    if (v) config.ultralyticsApi.mode = v;
                  }
                "
              >
                <ToggleGroupItem value="platform" class="h-8 text-xs">{{
                  t('predict.ulModePlatform')
                }}</ToggleGroupItem>
                <ToggleGroupItem value="dedicated" class="h-8 text-xs">{{
                  t('predict.ulModeDedicated')
                }}</ToggleGroupItem>
              </ToggleGroup>
            </div>

            <!-- ===== 平台模式 ===== -->
            <template v-if="config.ultralyticsApi.mode === 'platform'">
              <!-- API Key + 加载项目 -->
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ultralyticsApiKey')
                }}</Label>
                <div class="flex gap-2">
                  <Input
                    v-model="config.ultralyticsApi.apiKey"
                    type="password"
                    placeholder="ul_..."
                    class="h-8 min-w-0 flex-1 text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    :disabled="ulLoading || !config.ultralyticsApi.apiKey.trim()"
                    @click="loadUlProjects"
                  >
                    {{ t('predict.ulLoadProjects') }}
                  </Button>
                </div>
              </div>

              <!-- 错误提示 -->
              <div v-if="ulError" class="text-[11px] text-destructive">
                {{ ulError }}
              </div>

              <!-- 加载提示 -->
              <div v-if="ulLoading" class="text-[11px] text-muted-foreground">Loading...</div>

              <!-- Project + Model Select（始终显示，无数据时为空） -->
              <div class="grid grid-cols-2 gap-3">
                <div class="flex flex-col gap-1.5">
                  <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                    t('predict.ulSelectProject')
                  }}</Label>
                  <Select
                    :model-value="ulSelectedProjectId"
                    :disabled="ulProjects.length === 0"
                    @update:model-value="(v: any) => loadUlModels(v)"
                  >
                    <SelectTrigger
                      class="h-8 w-full text-xs"
                      :title="ulProjects.length ? undefined : t('predict.ulLoadProjectsHint')"
                    >
                      <SelectValue :placeholder="t('predict.ulSelectProject')" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem v-for="p in ulProjects" :key="p.id" :value="p.id">
                          {{ p.name }}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div class="flex flex-col gap-1.5">
                  <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                    t('predict.ulSelectModel')
                  }}</Label>
                  <Select
                    :model-value="config.ultralyticsApi.modelId"
                    :disabled="ulModels.length === 0"
                    @update:model-value="(v: any) => selectUlModel(v)"
                  >
                    <SelectTrigger
                      class="h-8 w-full text-xs"
                      :title="ulModels.length ? undefined : t('predict.ulSelectModelHint')"
                    >
                      <SelectValue :placeholder="t('predict.ulSelectModel')" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem v-for="m in ulModels" :key="m.id" :value="m.id">
                          <div class="flex items-center gap-1">
                            <span>{{ m.name }}</span>
                            <span v-if="m.task" class="text-[10px] text-muted-foreground"
                              >({{ m.task }})</span
                            >
                          </div>
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <!-- 选中的模型 ID（可手动修改） -->
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ultralyticsModelId')
                }}</Label>
                <Input
                  v-model="config.ultralyticsApi.modelId"
                  placeholder="modelId"
                  class="h-8 text-xs"
                />
              </div>
            </template>

            <!-- ===== 自部署模式 ===== -->
            <template v-if="config.ultralyticsApi.mode === 'dedicated'">
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ulEndpointUrl')
                }}</Label>
                <span class="text-[11px] text-muted-foreground">{{
                  t('predict.ulEndpointUrlHint')
                }}</span>
                <Input
                  v-model="config.ultralyticsApi.endpointUrl"
                  placeholder="https://predict-abc123.run.app"
                  class="h-8 text-xs"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ultralyticsApiKey')
                }}</Label>
                <span class="text-[11px] text-muted-foreground">{{
                  t('predict.ulDedicatedApiKeyHint')
                }}</span>
                <Input
                  v-model="config.ultralyticsApi.apiKey"
                  type="password"
                  placeholder="ul_... (可选)"
                  class="h-8 text-xs"
                />
              </div>
            </template>

            <!-- Conf / IoU（两种模式共用） -->
            <div class="grid grid-cols-2 gap-4">
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.confThreshold') }} ({{ config.common.confThreshold }})</Label
                >
                <Slider
                  :model-value="[config.common.confThreshold]"
                  :min="0.01"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.common.confThreshold = v[0])"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.iouThreshold') }} ({{ config.common.iouThreshold }})</Label
                >
                <Slider
                  :model-value="[config.common.iouThreshold]"
                  :min="0.1"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.common.iouThreshold = v[0])"
                />
              </div>
            </div>
          </template>

          <!-- Python 脚本分支 -->
          <template v-if="config.backend === 'python-script'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonExecutable')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                t('predict.pythonExecutableHint')
              }}</span>
              <div class="flex gap-2">
                <Input
                  v-model="config.pythonScript.pythonExecutable"
                  readonly
                  :placeholder="t('predict.pythonExecutablePlaceholder')"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'Python', extensions: ['exe', ''] }]"
                  @change="v => (config.pythonScript.pythonExecutable = v as string)"
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonScriptSource')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                config.pythonScript.inline
                  ? t('predict.pythonScriptSourceInlineHint')
                  : t('predict.pythonScriptSourceFileHint')
              }}</span>
              <div class="flex items-center gap-2">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  :model-value="config.pythonScript.inline ? 'inline' : 'file'"
                  @update:model-value="(v: any) => (config.pythonScript.inline = v === 'inline')"
                >
                  <ToggleGroupItem value="file" class="h-8 text-xs">{{
                    t('predict.pythonScriptFile')
                  }}</ToggleGroupItem>
                  <ToggleGroupItem value="inline" class="h-8 text-xs">{{
                    t('predict.pythonScriptInline')
                  }}</ToggleGroupItem>
                </ToggleGroup>
                <Button
                  variant="ghost"
                  size="sm"
                  class="text-xs text-primary"
                  @click="showSdkDocs = !showSdkDocs"
                >
                  <InfoIcon data-icon="inline-start" />
                  {{ showSdkDocs ? t('predict.sdkDocsHide') : t('predict.sdkDocs') }}
                </Button>
              </div>
            </div>
            <div v-if="showSdkDocs">
              <pre
                class="max-h-[280px] overflow-y-auto whitespace-pre-wrap rounded-md border bg-muted p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
                >{{ SDK_DOCS }}</pre>
            </div>
            <div v-if="!config.pythonScript.inline" class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonScriptPath')
              }}</Label>
              <div class="flex gap-2">
                <Input
                  v-model="config.pythonScript.scriptPath"
                  readonly
                  placeholder="/path/to/detect.py"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'Python Script', extensions: ['py'] }]"
                  @change="v => (config.pythonScript.scriptPath = v as string)"
                />
              </div>
            </div>
            <div v-if="config.pythonScript.inline" class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.pythonInlineEditor')
                }}</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  class="text-xs text-primary"
                  @click="insertSdkTemplate"
                >
                  <PlusIcon data-icon="inline-start" />
                  {{ t('predict.insertSdkTemplate') }}
                </Button>
              </div>
              <PythonEditor v-model="config.pythonScript.code" min-height="250px" />
            </div>
          </template>

          <!-- Polygon Detail（segment 任务，ONNX 和 Ultralytics API） -->
          <div
            v-if="
              props.task === 'segment' &&
              (config.backend === 'yolo-onnx' || config.backend === 'ultralytics-api')
            "
            class="flex flex-col gap-1.5"
          >
            <Label class="text-xs text-secondary-foreground"
              >{{ t('predict.segSimplify') }} ({{ config.common.segSimplify.toFixed(2) }})</Label
            >
            <Slider
              :model-value="[config.common.segSimplify]"
              :min="0.01"
              :max="1"
              :step="0.01"
              @update:model-value="(v: any) => (config.common.segSimplify = v[0])"
            />
          </div>

          <!-- 类别名 -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.classNames')
            }}</Label>
            <span class="text-[11px] text-muted-foreground">{{ t('predict.classNamesHint') }}</span>
            <div class="flex gap-2">
              <Button
                v-if="config.backend === 'yolo-onnx'"
                variant="outline"
                size="sm"
                :disabled="loadingClasses || !config.yoloOnnx.modelPath"
                @click="loadClassNames"
              >
                {{ t('predict.loadClassNames') }}
                <Loader2Icon v-if="loadingClasses" class="size-3.5 animate-spin" />
              </Button>
              <Button variant="outline" size="sm" @click="showClassEditor = true">
                {{ t('predict.editClassNames') }}
                <span
                  v-if="Object.keys(config.common.classNames).length"
                  class="ml-1 font-mono text-[11px] text-muted-foreground"
                  >({{ Object.keys(config.common.classNames).length }})</span
                >
              </Button>
            </div>
          </div>

          <!-- 标签映射 -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.labelMapping')
            }}</Label>
            <span class="text-[11px] text-muted-foreground">{{
              t('predict.labelMappingHint')
            }}</span>
            <div class="flex flex-col gap-1.5">
              <div
                v-for="(_, key, idx) in config.common.labelMapping"
                :key="idx"
                class="flex items-center gap-2"
              >
                <div class="min-w-0 flex-1">
                  <Select
                    :model-value="key"
                    @update:model-value="(v: any) => updateMappingKey(key, v)"
                  >
                    <SelectTrigger class="h-7 w-full text-xs"
                      ><SelectValue>{{
                        classNameOptionsMap[key] || key || t('predict.selectClass')
                      }}</SelectValue></SelectTrigger
                    >
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem
                          v-for="opt in filteredClassNameOptions"
                          :key="opt.value"
                          :value="opt.value"
                          >{{ opt.label }}</SelectItem
                        >
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <span class="shrink-0 text-xs text-muted-foreground">→</span>
                <div class="min-w-0 flex-1">
                  <Select
                    :model-value="toSelectVal(config.common.labelMapping[key]!)"
                    @update:model-value="(v: any) => updateMappingValue(key, fromSelectVal(v))"
                  >
                    <SelectTrigger class="h-7 w-full text-xs">
                      <SelectValue>
                        <div class="flex items-center gap-1.5">
                          <span
                            v-if="
                              labelOptionsMap[toSelectVal(config.common.labelMapping[key]!)]?.color
                            "
                            class="size-2 shrink-0 rounded-full"
                            :style="{
                              background:
                                labelOptionsMap[toSelectVal(config.common.labelMapping[key]!)]!
                                  .color,
                            }"
                          />
                          <span>{{
                            labelOptionsMap[toSelectVal(config.common.labelMapping[key]!)]
                              ?.label ?? t('predict.useActiveLabel')
                          }}</span>
                        </div>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem
                          v-for="opt in filteredLabelOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          <div class="flex items-center gap-1.5">
                            <span
                              v-if="opt.color"
                              class="size-2 shrink-0 rounded-full"
                              :style="{ background: opt.color }"
                            />
                            <span>{{ opt.label }}</span>
                          </div>
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                  @click="removeMapping(key)"
                >
                  <XIcon />
                </Button>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="w-fit text-xs text-primary"
              @click="addMapping"
            >
              <PlusIcon data-icon="inline-start" />
              {{ t('predict.addMapping') }}
            </Button>
          </div>
        </div>
      </ScrollArea>

      <DialogFooter>
        <Button variant="outline" @click="emit('update:visible', false)">{{
          t('common.cancel')
        }}</Button>
        <Button @click="handlePredict">{{ t('predict.predictBtn') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 编辑类别名子弹窗 -->
  <Dialog :open="showClassEditor" @update:open="showClassEditor = false">
    <DialogContent class="z-[100] sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>{{ t('predict.classNamesEditor') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('predict.classNamesEditor') }}</DialogDescription>
      </DialogHeader>
      <ClassNameEditor v-model="config.common.classNames" />
    </DialogContent>
  </Dialog>
</template>
