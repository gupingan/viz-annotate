<script setup lang="ts">
/** 推理配置弹窗，按 backend 分 YOLO ONNX、Ultralytics API、Python 脚本、SAM 分割四套表单。 */
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { InfoIcon, PlusIcon, XIcon, Loader2Icon, ListChecksIcon, SearchIcon } from '@lucide/vue';
import { useToast } from '@viz-annotate/composables';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { THUMBNAIL_READY, type ThumbnailReadyEvent } from '@/api/image';
import type { Lang, ModelPack, PredictConfig } from '@viz-annotate/types';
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
import { sdkDocs } from '@/assets/python-sdk-docs';
import FileButton from '@/components/shared/FileButton.vue';
import LabelHint from '@/components/shared/LabelHint.vue';
import Markdown from '@/components/shared/Markdown.vue';
import CheckList from '@/components/shared/CheckList.vue';
import PythonEditor from '@/components/shared/PythonEditor.vue';
import ClassNameEditor from './ClassNameEditor.vue';
import ModelPackModal from './ModelPackModal.vue';

const { t, locale } = useI18n();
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

/** 推理用的标识是 owner/project/model，predict 直接把它当路径段 */
function ulModelTriple(m: { owner: string; project: string; model: string }): string {
  return `${m.owner}/${m.project}/${m.model}`;
}

/**
 * Select 的选项值。接口偶发不返回 id，空值会让 SelectItem 选不中，
 * 退回三段标识：同一项目下 owner/project/model 唯一。
 */
function ulModelValue(m: {
  id: string;
  owner: string;
  project: string;
  model: string;
}): string {
  return m.id || ulModelTriple(m);
}

/**
 * 选择框显示哪一项由模型 ID 反查得出，不另存一份选中态。
 * 手输的三段标识命中列表时选择框跟着亮，选下拉项时输入框跟着变。
 */
const ulSelectedModelValue = computed(() => {
  const hit = ulModels.value.find(m => ulModelTriple(m) === config.value.ultralyticsApi.modelId);
  return hit ? ulModelValue(hit) : '';
});

async function loadUlProjects() {
  if (!config.value.ultralyticsApi.apiKey.trim()) return;
  ulLoading.value = true;
  ulError.value = '';
  try {
    ulProjects.value = await tauri.ultralyticsListProjects(config.value.ultralyticsApi.apiKey);
    // 已选项目不在新列表里才连带清模型列表；模型 ID 归输入框和两个选择框管，加载不参与
    if (!ulProjects.value.some(p => p.id === ulSelectedProjectId.value)) {
      ulSelectedProjectId.value = '';
      ulModels.value = [];
    }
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
  ulModels.value = [];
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

function selectUlModel(value: string) {
  const m = ulModels.value.find(x => ulModelValue(x) === value);
  if (m) config.value.ultralyticsApi.modelId = ulModelTriple(m);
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
      resultFilter: 'all',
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
    segment: {
      packId: '',
      prompts: [],
    },
  };
}

const backendOptions = [
  { value: 'yolo-onnx', label: 'YOLO ONNX' },
  { value: 'ultralytics-api', label: 'Ultralytics API' },
  { value: 'python-script', label: 'Python Script' },
  { value: 'segment', label: 'SAM Segment' },
];

const filterOptions = [
  { value: 'all', labelKey: 'predict.filterAll' },
  { value: 'existing', labelKey: 'predict.filterExisting' },
  { value: 'mapped', labelKey: 'predict.filterMapped' },
] as const;

// ---- 模型包 ----
const packs = ref<ModelPack[]>([]);
const showPackModal = ref(false);

/** 只列出完整的包：缺一条路径的登记项配了也跑不起来 */
const usablePacks = computed(() => packs.value.filter(p => p.modelPath && p.pythonPath));

const selectedPack = computed(() => packs.value.find(p => p.id === config.value.segment.packId));

/** 没选是「去选一个」，选了但查不到是另一回事，两句不能混 */
const packDisplay = computed(() => {
  if (selectedPack.value) return packLabel(selectedPack.value);
  return config.value.segment.packId ? t('modelPack.unresolved') : t('modelPack.select');
});

function packLabel(p: ModelPack) {
  return p.name || p.modelPath.split(/[\\/]/).pop() || p.id;
}

/** 模型包弹窗改完清单，这边的选择器要跟着换 */
function onPacksChanged(next: ModelPack[]) {
  packs.value = next;
}

/** Select 的选项值不能是空串，这个哨兵代表「拿概念提示当标签名」 */
const PROMPT_AS_LABEL = '__prompt__';

const segmentLabelOptions = computed(() => [
  { value: PROMPT_AS_LABEL, label: t('predict.segmentUsePrompt'), color: '' },
  ...props.labels.map(l => ({ value: l.name, label: l.name, color: l.color })),
]);

function toSegLabelVal(stored: string): string {
  return stored === '' ? PROMPT_AS_LABEL : stored;
}

function fromSegLabelVal(value: string): string {
  return value === PROMPT_AS_LABEL ? '' : value;
}

function addPrompt() {
  config.value.segment.prompts.push({ text: '', label: '' });
}

function removePrompt(index: number) {
  config.value.segment.prompts.splice(index, 1);
  ensurePromptRow();
}

/** 概念行至少留一条空白的，空列表在界面上没地方打字 */
function ensurePromptRow() {
  if (config.value.backend === 'segment' && config.value.segment.prompts.length === 0) {
    config.value.segment.prompts.push({ text: '', label: '' });
  }
}

watch(() => config.value.backend, ensurePromptRow);

/**
 * 多边形细节管轮廓的简化精度。落下去的形状由轮廓折出来时才看得见：
 * segment 的多边形、obb 的旋转框、other 里魔法棒的轮廓。
 * detect 落 bbox、pose 落人体框，多边形当场丢掉，调它没效果。
 *
 * 两条来源都要认：预测按后端出轮廓，魔法棒按模型包切轮廓。
 */
const showSegSimplify = computed(() => {
  // 脚本给什么多边形就是什么多边形，这条路不经过简化
  if (config.value.backend === 'python-script') return false;
  if (!['segment', 'obb', 'other'].includes(props.task)) return false;
  const predictGivesPolygon = ['segment', 'yolo-onnx', 'ultralytics-api'].includes(
    config.value.backend,
  );
  return predictGivesPolygon || !!config.value.segment.packId;
});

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

// 空目标的哨兵：Reka UI 的 SelectItem 不接受空 value，存回配置时换回空串
const UNMAPPED_SENTINEL = '__unmapped__';

const labelOptions = computed(() => [
  {
    value: UNMAPPED_SENTINEL,
    label: t('predict.labelMappingUnset'),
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

/** 存储值转成 Select 可用的值：'' 表示没映射 */
function toSelectVal(stored: string): string {
  return stored === '' ? UNMAPPED_SENTINEL : stored;
}

/** Select 值转回存储值 */
function fromSelectVal(selectVal: string): string {
  return selectVal === UNMAPPED_SENTINEL ? '' : selectVal;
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
      // 老 predict.json 没有 segment 分组
      config.value.segment ??= { packId: '', prompts: [] };
      ensurePromptRow();
      try {
        packs.value = await tauri.listModelPacks();
      } catch (e) {
        toast.error(String(e));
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
  if (config.value.backend === 'segment') {
    if (!config.value.segment.packId) {
      toast.error(t('modelPack.select'));
      return;
    }
    if (!config.value.segment.prompts.some(p => p.text.trim())) {
      toast.error(t('predict.segmentNeedPrompt'));
      return;
    }
  }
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


const sdkDocsText = computed(() => sdkDocs(locale.value as Lang));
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
      <!-- 两边都跟下面的表单齐：表单那边让了滑块与聚焦光晕的宽度，这边也让 -->
      <div class="mx-1.5 flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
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
                class="h-7 flex-1 border-0 text-xs focus-visible:ring-0"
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

      <ScrollArea class="max-h-[65vh]">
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
                  :filters="[{ name: t('common.fileTypes.onnx'), extensions: ['onnx'] }]"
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
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.ulMode')
              }}</Label>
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
                  <!-- 与左边输入框同高：size=sm 给的是 h-7 -->
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-8"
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
              <div v-if="ulLoading" class="text-[11px] text-muted-foreground">{{
                t('predict.ulLoading')
              }}</div>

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
                    :model-value="ulSelectedModelValue"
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
                        <SelectItem v-for="m in ulModels" :key="ulModelValue(m)" :value="ulModelValue(m)">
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
                <LabelHint
                  :label="t('predict.ulEndpointUrl')"
                  :hint="t('predict.ulEndpointUrlHint')"
                />
                <Input
                  v-model="config.ultralyticsApi.endpointUrl"
                  placeholder="https://predict-abc123.run.app"
                  class="h-8 text-xs"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <LabelHint
                  :label="t('predict.ultralyticsApiKey')"
                  :hint="t('predict.ulDedicatedApiKeyHint')"
                />
                <Input
                  v-model="config.ultralyticsApi.apiKey"
                  type="password"
                  :placeholder="t('predict.ulApiKeyOptionalPlaceholder')"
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
              <div class="flex gap-2">
                <Input
                  v-model="config.pythonScript.pythonExecutable"
                  readonly
                  :placeholder="t('predict.pythonExecutablePlaceholder')"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: t('common.fileTypes.python'), extensions: ['exe', ''] }]"
                  @change="v => (config.pythonScript.pythonExecutable = v as string)"
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonScriptSource')
              }}</Label>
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
                  @click="showSdkDocs = true"
                >
                  <InfoIcon data-icon="inline-start" />
                  {{ t('predict.sdkDocs') }}
                </Button>
              </div>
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
                  :filters="[{ name: t('common.fileTypes.pythonScript'), extensions: ['py'] }]"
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

          <!-- SAM 分割分支 -->
          <template v-if="config.backend === 'segment'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.segmentPack')
              }}</Label>
              <div class="flex gap-2">
                <div class="min-w-0 flex-1">
                  <Select v-model="config.segment.packId">
                    <SelectTrigger class="h-8 w-full text-xs">
                      <SelectValue>{{ packDisplay }}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem v-for="p in usablePacks" :key="p.id" :value="p.id">
                          {{ packLabel(p) }}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-8 whitespace-nowrap text-xs"
                  @click="showPackModal = true"
                >
                  {{ t('predict.managePacks') }}
                </Button>
              </div>
            </div>

          </template>

          <!-- 概念分割的置信度阈值：低于它的实例不返回。这条路没有 NMS，只有这一条 -->
          <div v-if="config.backend === 'segment'" class="flex flex-col gap-1.5">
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

          <!--
            多边形细节排在 NMS 与置信度下面：它改的是同一份检测结果的输出形状。
            detect 项目按 bbox 落标注，多边形当场丢掉，调它没效果。
          -->
          <div v-if="showSegSimplify" class="flex flex-col gap-1.5">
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

          <!--
            一条概念短语一行。SAM 一次只认一个概念短语，多个概念要分开问。
            行数会变，排在两条进度条下面。
          -->
          <div v-if="config.backend === 'segment'" class="flex flex-col gap-1.5">
            <LabelHint
              :label="t('predict.segmentTextPrompt')"
              :hint="t('predict.segmentPromptsHint')"
            />
            <div class="flex flex-col gap-1.5">
              <div
                v-for="(row, idx) in config.segment.prompts"
                :key="idx"
                class="flex items-center gap-2"
              >
                <Input
                  v-model="row.text"
                  :placeholder="t('predict.segmentTextPlaceholder')"
                  class="h-7 min-w-0 flex-1 text-xs"
                />
                <div class="min-w-0 flex-1">
                  <Select
                    :model-value="toSegLabelVal(row.label)"
                    @update:model-value="(v: any) => (row.label = fromSegLabelVal(v))"
                  >
                    <SelectTrigger class="h-7 w-full text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem
                          v-for="opt in segmentLabelOptions"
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
                  @click="removePrompt(idx)"
                >
                  <XIcon />
                </Button>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="w-fit text-xs text-primary"
              @click="addPrompt"
            >
              <PlusIcon data-icon="inline-start" />
              {{ t('predict.addPrompt') }}
            </Button>
          </div>

          <!-- 类别名。分割模型认的是概念不是类别，这一块对它没用 -->
          <div v-if="config.backend !== 'segment'" class="flex flex-col gap-1.5">
            <LabelHint :label="t('predict.classNames')" :hint="t('predict.classNamesHint')" />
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

          <!-- 落标注前的过筛。分割与魔法棒都不参与 -->
          <div v-if="config.backend !== 'segment'" class="flex flex-col gap-1.5">
            <LabelHint :label="t('predict.resultFilter')" :hint="t('predict.resultFilterHint')" />
            <ToggleGroup
              type="single"
              variant="outline"
              class="w-full gap-1.5"
              :model-value="config.common.resultFilter"
              @update:model-value="
                (v: any) => {
                  if (v) config.common.resultFilter = v;
                }
              "
            >
              <ToggleGroupItem
                v-for="opt in filterOptions"
                :key="opt.value"
                :value="opt.value"
                class="flex-1 text-xs"
              >
                {{ t(opt.labelKey) }}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <!-- 标签映射。分割分支有自己的落标签，这里给它让位 -->
          <div v-if="config.backend !== 'segment'" class="flex flex-col gap-1.5">
            <LabelHint
              :label="t('predict.labelMapping')"
              :hint="t('predict.labelMappingHint')"
            />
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
                          <span class="min-w-0 truncate">{{
                            labelOptionsMap[toSelectVal(config.common.labelMapping[key]!)]
                              ?.label ?? t('predict.labelMappingUnset')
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

      <!-- 让掉滑块与聚焦光晕的宽度，按钮两端才跟表单齐 -->
      <DialogFooter class="px-1.5">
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

  <!-- SDK 说明子弹窗 -->
  <Dialog :open="showSdkDocs" @update:open="showSdkDocs = false">
    <DialogContent class="z-[100] sm:max-w-[620px]">
      <DialogHeader>
        <DialogTitle>{{ t('predict.sdkDocs') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('predict.sdkDocs') }}</DialogDescription>
      </DialogHeader>
      <ScrollArea class="max-h-[68vh]">
        <!-- #app 默认不给选中文本，文档要能复制 -->
        <div class="selectable">
          <Markdown :text="sdkDocsText" />
        </div>
      </ScrollArea>
    </DialogContent>
  </Dialog>

  <!-- 模型包子弹窗 -->
  <ModelPackModal v-model:visible="showPackModal" @changed="onPacksChanged" />
</template>
