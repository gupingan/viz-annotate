<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { InfoIcon, PlusIcon, XIcon, Loader2Icon } from '@lucide/vue';
import { useToast } from '@viz-annotate/composables';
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
  Textarea,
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
} from '@viz-annotate/ui';
import { tauri } from '@/api';
import { PYTHON_SDK_TEMPLATE } from '@/assets/python-sdk-template';
import FileButton from '@/components/shared/FileButton.vue';
import PythonEditor from '@/components/shared/PythonEditor.vue';
import ClassNameEditor from './ClassNameEditor.vue';

const { t } = useI18n();
const toast = useToast();

const props = defineProps<{
  visible: boolean;
  /** 项目 ID */
  projectId: string;
  imageDir: string;
  task: string;
  labels: { id: string; name: string; color: string }[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  saved: [config: PredictConfig, prompt: string];
}>();

const config = ref<PredictConfig>(defaultConfig());
const loadingClasses = ref(false);
const showClassEditor = ref(false);
const mappingClassSearch = ref('');
const mappingLabelSearch = ref('');

// ---- Ultralytics API 状态 ----
const ulProjects = ref<{ id: string; name: string; slug: string }[]>([]);
const ulModels = ref<{ id: string; name: string; task: string; status: string }[]>([]);
const ulSelectedProjectId = ref('');
const ulLoading = ref(false);
const ulError = ref('');

/** 按任务类型加载默认 prompt（不持久化，每次打开弹窗重置） */
const PROMPT_DETECT =
  '检测图片中的{targets}，以JSON数组输出每个物体的bbox_2d和label。格式：[{"bbox_2d":[x1,y1,x2,y2],"label":"名称"}]，坐标归一化到[0,1000]整数。bbox_2d为物体外接矩形的左上角和右下角坐标。仅返回JSON。';
const PROMPT_SEGMENT =
  '检测图片中的{targets}，以JSON数组输出每个物体的bbox_2d和label。格式：[{"bbox_2d":[x1,y1,x2,y2],"label":"名称"}]，坐标归一化到[0,1000]整数。bbox_2d为物体外接矩形的左上角和右下角坐标。仅返回JSON。';
const PROMPT_POSE =
  '检测图片中的{targets}，以JSON数组输出每个物体的bbox_2d、label和keypoints。格式：[{"bbox_2d":[x1,y1,x2,y2],"label":"名称","keypoints":[[x,y,v],...]}]，bbox坐标归一化到[0,1000]整数，keypoints为像素坐标，v为可见性(0=不可见,1=遮挡,2=可见)。仅返回JSON。';

function getPromptForTask(task: string): string {
  if (task === 'segment') return PROMPT_SEGMENT;
  if (task === 'pose') return PROMPT_POSE;
  return PROMPT_DETECT;
}

async function loadUlProjects() {
  if (!config.value.ultralytics_api_key.trim()) return;
  ulLoading.value = true;
  ulError.value = '';
  try {
    ulProjects.value = await tauri.ultralyticsListProjects(config.value.ultralytics_api_key);
    ulModels.value = [];
    ulSelectedProjectId.value = '';
    config.value.ultralytics_model_id = '';
    if (ulProjects.value.length === 0) {
      ulError.value = t('predict.ulNoProjects');
    }
  } catch (e) {
    ulError.value = String(e);
  }
  ulLoading.value = false;
}

async function loadUlModels(projectId: string) {
  if (!config.value.ultralytics_api_key.trim() || !projectId) return;
  ulSelectedProjectId.value = projectId;
  ulLoading.value = true;
  ulError.value = '';
  try {
    ulModels.value = await tauri.ultralyticsListModels(config.value.ultralytics_api_key, projectId);
    if (ulModels.value.length === 0) {
      ulError.value = t('predict.ulNoModels');
    }
  } catch (e) {
    ulError.value = String(e);
  }
  ulLoading.value = false;
}

function selectUlModel(modelId: string) {
  config.value.ultralytics_model_id = modelId;
}

/** 本地 prompt（不持久化，每次按任务类型重置） */
const visionPrompt = ref(PROMPT_DETECT);

function defaultConfig(): PredictConfig {
  return {
    provider: 'yolo-onnx',
    model_path: '',
    input_size: 640,
    conf_threshold: 0.25,
    iou_threshold: 0.45,
    seg_simplify: 0.5,
    label_mapping: {},
    class_names: {},
    api_endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    api_key: '',
    vision_model: '',
    vision_targets: '',
    ultralytics_mode: 'platform' as 'platform' | 'dedicated',
    ultralytics_api_key: '',
    ultralytics_model_id: '',
    ultralytics_endpoint_url: '',
    python_executable: '',
    python_inline: false,
    python_script: '',
    python_code: '',
  };
}

const providerOptions = [
  { value: 'yolo-onnx', label: 'YOLO ONNX' },
  { value: 'vision-api', label: 'Vision API' },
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
  Object.entries(config.value.class_names)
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

/** Convert stored value ('' for active label) to Select-compatible value */
function toSelectVal(stored: string): string {
  return stored === '' ? ACTIVE_LABEL_SENTINEL : stored;
}

/** Convert Select value back to stored value */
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
      // prompt 不持久化，每次按任务类型重置（用户可临时修改）
      visionPrompt.value = getPromptForTask(props.task);
      // 旧配置迁移：ultralytics_mode 为空时默认 'platform'
      if (!config.value.ultralytics_mode) {
        config.value.ultralytics_mode = 'platform';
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

onUnmounted(() => {
  if (saveTimer) clearTimeout(saveTimer);
});
watch(config, scheduleSave, { deep: true });

// 切换到 vision-api 时提示仅支持目标检测
watch(
  () => config.value.provider,
  p => {
    if (p === 'vision-api') {
      toast.warning(t('predict.visionDetectOnly'));
    }
  },
);

async function handlePredict() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    await tauri.savePredictConfig(props.projectId, { ...config.value });
    emit('saved', config.value, visionPrompt.value);
    emit('update:visible', false);
  } catch (e) {
    toast.error(t('predict.saveError', { error: String(e) }));
  }
}

async function loadClassNames() {
  if (!config.value.model_path) {
    toast.error(t('predict.modelPathPlaceholder'));
    return;
  }
  loadingClasses.value = true;
  try {
    const names = await tauri.loadClassNamesFromModel(config.value.model_path);
    config.value.class_names = names;
    toast.success(t('predict.classNamesLoaded', { count: Object.keys(names).length }));
  } catch (e) {
    toast.error(t('predict.classNamesLoadError', { error: String(e) }));
  }
  loadingClasses.value = false;
}

function addMapping() {
  config.value.label_mapping = { ...config.value.label_mapping, '': '' };
}
function removeMapping(key: string) {
  const { [key]: _, ...rest } = config.value.label_mapping;
  config.value.label_mapping = rest;
}
function updateMappingKey(oldKey: string, newKey: string) {
  const updated: Record<string, string> = {};
  for (const [k, v] of Object.entries(config.value.label_mapping))
    updated[k === oldKey ? newKey : k] = v;
  config.value.label_mapping = updated;
}
function updateMappingValue(key: string, value: string) {
  config.value.label_mapping = { ...config.value.label_mapping, [key]: value };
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
  config.value.python_code = PYTHON_SDK_TEMPLATE;
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('update:visible', false)">
    <DialogContent class="max-h-[85vh] sm:max-w-[500px]">
      <DialogHeader>
        <DialogTitle>{{ t('predict.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('predict.title') }}</DialogDescription>
      </DialogHeader>

      <ScrollArea class="max-h-[65vh] pr-4">
        <div class="flex flex-col gap-4">
          <!-- Provider -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.provider')
            }}</Label>
            <Select v-model="config.provider">
              <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="opt in providerOptions" :key="opt.value" :value="opt.value">{{
                    opt.label
                  }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <!-- YOLO ONNX -->
          <template v-if="config.provider === 'yolo-onnx'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.modelPath')
              }}</Label>
              <div class="flex gap-2">
                <Input
                  v-model="config.model_path"
                  readonly
                  :placeholder="t('predict.modelPathPlaceholder')"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'ONNX Model', extensions: ['onnx'] }]"
                  @change="v => (config.model_path = v as string)"
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.inputSize')
              }}</Label>
              <Select v-model="config.input_size">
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
                  >{{ t('predict.confThreshold') }} ({{ config.conf_threshold }})</Label
                >
                <Slider
                  :model-value="[config.conf_threshold]"
                  :min="0.01"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.conf_threshold = v[0])"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.iouThreshold') }} ({{ config.iou_threshold }})</Label
                >
                <Slider
                  :model-value="[config.iou_threshold]"
                  :min="0.1"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.iou_threshold = v[0])"
                />
              </div>
            </div>
          </template>

          <!-- Vision API -->
          <template v-if="config.provider === 'vision-api'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.apiEndpoint')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                t('predict.apiEndpointHint')
              }}</span>
              <Input
                v-model="config.api_endpoint"
                :placeholder="t('predict.apiEndpointPlaceholder')"
                class="h-8 text-xs"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.apiKey')
              }}</Label>
              <Input
                v-model="config.api_key"
                type="password"
                placeholder="sk-..."
                class="h-8 text-xs"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.visionModel')
              }}</Label>
              <Input
                v-model="config.vision_model"
                :placeholder="t('predict.visionModelPlaceholder')"
                class="h-8 text-xs"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs text-secondary-foreground">{{
                t('predict.confThreshold')
              }}</Label>
              <Slider
                :model-value="[config.conf_threshold]"
                :min="0"
                :max="1"
                :step="0.05"
                @update:model-value="(v: any) => (config.conf_threshold = v[0])"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.visionTargets')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                t('predict.visionTargetsHint')
              }}</span>
              <Input
                v-model="config.vision_targets"
                :placeholder="t('predict.visionTargetsPlaceholder')"
                class="h-8 text-xs"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.visionPrompt')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                t('predict.visionPromptHint')
              }}</span>
              <Textarea v-model="visionPrompt" rows="3" class="font-mono text-xs" />
            </div>
          </template>

          <!-- Ultralytics API -->
          <template v-if="config.provider === 'ultralytics-api'">
            <!-- 模式切换：平台 / 自部署 -->
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">Mode</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                :model-value="config.ultralytics_mode"
                @update:model-value="
                  (v: any) => {
                    if (v) config.ultralytics_mode = v;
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
            <template v-if="config.ultralytics_mode === 'platform'">
              <!-- API Key + 加载项目 -->
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ultralyticsApiKey')
                }}</Label>
                <div class="flex gap-2">
                  <Input
                    v-model="config.ultralytics_api_key"
                    type="password"
                    placeholder="ul_..."
                    class="h-8 min-w-0 flex-1 text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    :disabled="ulLoading || !config.ultralytics_api_key.trim()"
                    @click="loadUlProjects"
                  >
                    {{ t('predict.ulLoadProjects') }}
                  </Button>
                </div>
              </div>

              <!-- Error -->
              <div v-if="ulError" class="text-[11px] text-destructive">
                {{ ulError }}
              </div>

              <!-- Loading -->
              <div v-if="ulLoading" class="text-[11px] text-muted-foreground">Loading...</div>

              <!-- Project + Model Select（始终显示，无数据时为空） -->
              <div class="grid grid-cols-2 gap-3">
                <div class="flex flex-col gap-1.5">
                  <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                    t('predict.ulSelectProject')
                  }}</Label>
                  <Select
                    :model-value="ulSelectedProjectId"
                    @update:model-value="(v: any) => loadUlModels(v)"
                  >
                    <SelectTrigger class="h-8 w-full text-xs">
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
                    :model-value="config.ultralytics_model_id"
                    @update:model-value="(v: any) => selectUlModel(v)"
                  >
                    <SelectTrigger class="h-8 w-full text-xs">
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
                  v-model="config.ultralytics_model_id"
                  placeholder="model_id"
                  class="h-8 text-xs"
                />
              </div>
            </template>

            <!-- ===== 自部署模式 ===== -->
            <template v-if="config.ultralytics_mode === 'dedicated'">
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                  t('predict.ulEndpointUrl')
                }}</Label>
                <span class="text-[11px] text-muted-foreground">{{
                  t('predict.ulEndpointUrlHint')
                }}</span>
                <Input
                  v-model="config.ultralytics_endpoint_url"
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
                  v-model="config.ultralytics_api_key"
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
                  >{{ t('predict.confThreshold') }} ({{ config.conf_threshold }})</Label
                >
                <Slider
                  :model-value="[config.conf_threshold]"
                  :min="0.01"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.conf_threshold = v[0])"
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <Label class="text-xs text-secondary-foreground"
                  >{{ t('predict.iouThreshold') }} ({{ config.iou_threshold }})</Label
                >
                <Slider
                  :model-value="[config.iou_threshold]"
                  :min="0.1"
                  :max="0.95"
                  :step="0.01"
                  @update:model-value="(v: any) => (config.iou_threshold = v[0])"
                />
              </div>
            </div>
          </template>

          <!-- Python Script -->
          <template v-if="config.provider === 'python-script'">
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonExecutable')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                t('predict.pythonExecutableHint')
              }}</span>
              <div class="flex gap-2">
                <Input
                  v-model="config.python_executable"
                  readonly
                  :placeholder="t('predict.pythonExecutablePlaceholder')"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'Python', extensions: ['exe', ''] }]"
                  @change="v => (config.python_executable = v as string)"
                />
              </div>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonScriptSource')
              }}</Label>
              <span class="text-[11px] text-muted-foreground">{{
                config.python_inline
                  ? t('predict.pythonScriptSourceInlineHint')
                  : t('predict.pythonScriptSourceFileHint')
              }}</span>
              <div class="flex items-center gap-2">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  :model-value="config.python_inline ? 'inline' : 'file'"
                  @update:model-value="(v: any) => (config.python_inline = v === 'inline')"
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
            <div v-if="!config.python_inline" class="flex flex-col gap-1.5">
              <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
                t('predict.pythonScriptPath')
              }}</Label>
              <div class="flex gap-2">
                <Input
                  v-model="config.python_script"
                  readonly
                  placeholder="/path/to/detect.py"
                  class="h-8 min-w-0 flex-1 text-xs"
                />
                <FileButton
                  :filters="[{ name: 'Python Script', extensions: ['py'] }]"
                  @change="v => (config.python_script = v as string)"
                />
              </div>
            </div>
            <div v-if="config.python_inline" class="flex flex-col gap-1.5">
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
              <PythonEditor v-model="config.python_code" min-height="250px" />
            </div>
          </template>

          <!-- Polygon Detail（segment 任务，ONNX 和 Ultralytics API） -->
          <div
            v-if="
              props.task === 'segment' &&
              (config.provider === 'yolo-onnx' || config.provider === 'ultralytics-api')
            "
            class="flex flex-col gap-1.5"
          >
            <Label class="text-xs text-secondary-foreground"
              >{{ t('predict.segSimplify') }} ({{ config.seg_simplify.toFixed(2) }})</Label
            >
            <Slider
              :model-value="[config.seg_simplify]"
              :min="0.01"
              :max="1"
              :step="0.01"
              @update:model-value="(v: any) => (config.seg_simplify = v[0])"
            />
          </div>

          <!-- Class Names -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.classNames')
            }}</Label>
            <span class="text-[11px] text-muted-foreground">{{ t('predict.classNamesHint') }}</span>
            <div class="flex gap-2">
              <Button
                v-if="config.provider === 'yolo-onnx'"
                variant="outline"
                size="sm"
                :disabled="loadingClasses || !config.model_path"
                @click="loadClassNames"
              >
                {{ t('predict.loadClassNames') }}
                <Loader2Icon v-if="loadingClasses" class="size-3.5 animate-spin" />
              </Button>
              <Button variant="outline" size="sm" @click="showClassEditor = true">
                {{ t('predict.editClassNames') }}
                <span
                  v-if="Object.keys(config.class_names).length"
                  class="ml-1 font-mono text-[11px] text-muted-foreground"
                  >({{ Object.keys(config.class_names).length }})</span
                >
              </Button>
            </div>
          </div>

          <!-- Label Mapping -->
          <div class="flex flex-col gap-1.5">
            <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
              t('predict.labelMapping')
            }}</Label>
            <span class="text-[11px] text-muted-foreground">{{
              t('predict.labelMappingHint')
            }}</span>
            <div class="flex flex-col gap-1.5">
              <div
                v-for="(_, key, idx) in config.label_mapping"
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
                    :model-value="toSelectVal(config.label_mapping[key]!)"
                    @update:model-value="(v: any) => updateMappingValue(key, fromSelectVal(v))"
                  >
                    <SelectTrigger class="h-7 w-full text-xs">
                      <SelectValue>
                        <div class="flex items-center gap-1.5">
                          <span
                            v-if="labelOptionsMap[toSelectVal(config.label_mapping[key]!)]?.color"
                            class="size-2 shrink-0 rounded-full"
                            :style="{
                              background:
                                labelOptionsMap[toSelectVal(config.label_mapping[key]!)]!.color,
                            }"
                          />
                          <span>{{
                            labelOptionsMap[toSelectVal(config.label_mapping[key]!)]?.label ??
                            t('predict.useActiveLabel')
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

  <!-- Class Names Editor sub-dialog -->
  <Dialog :open="showClassEditor" @update:open="showClassEditor = false">
    <DialogContent class="z-[100] sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>{{ t('predict.classNamesEditor') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('predict.classNamesEditor') }}</DialogDescription>
      </DialogHeader>
      <ClassNameEditor v-model="config.class_names" />
    </DialogContent>
  </Dialog>
</template>
