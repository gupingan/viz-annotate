<script setup lang="ts">
import { ref, onMounted, nextTick, computed, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  Wand2Icon,
  DownloadIcon,
  Loader2Icon,
} from '@lucide/vue';
import { convertFileSrc } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { tauri } from '@/api';
import { resultsToAnnotations } from '@/lib/predictAnnotations';
import {
  WandTool,
  hitPoints,
  type WandHit,
  type WandPoint,
  type WandShape,
  type WandState,
} from '@/lib/wandTool';
import {
  useConfirm,
  useImagePreload,
  usePanelResize,
  useToast,
  useUndoStack,
  AnnotationPatchCommand,
  AnnotationAddCommand,
  AnnotationRemoveCommand,
  RecordAnnotationsCommand,
  pickBefore,
  type AnnotationMembershipWriter,
  PathTimer,
  type DiagnosticsSnapshot,
  estimateRecordsFootprint,
  estimateNodeFootprint,
  estimateUndoFootprint,
  readJsHeap,
  formatDiagnostics,
  makeDebugAnnotations,
  makeDebugImages,
  makeDebugRecords,
  isDebugId,
  useTaskLock,
} from '@viz-annotate/composables';
import {
  installDebugConsole,
  type SeedAnnotationsOptions,
  type SeedRecordsOptions,
} from '@/lib/debugConsole';
import { useCanvasEngine, type RulerConfig } from '@viz-annotate/canvas-vue';
import {
  BatchCommand,
  PointerTool,
  RectTool,
  PolygonTool,
  PointTool,
  LineTool,
  CircleTool,
  EllipseTool,
  OBBTool,
  FixedRectTool,
  FixedOBBTool,
  LineOBBTool,
  PoseRectTool,
  BackgroundImage,
  Layer,
  Group,
  type Node,
  selectionUnitOf,
  registerDefaultTypes,
  drawGrid,
  DEFAULT_AUXILIARY,
  type AuxiliaryConfig,
  type SceneEvent,
} from '@viz-annotate/canvas-engine';
import {
  annotationToShape,
  applyAnnotationMeta,
  applyAnnotationToShape,
  applyNameLabel,
  buildAnnotationNodeIndex,
  setAnnotationMeta,
  shapeToAnnotation,
  annotationTargets,
  eventTargets,
  removalPlan,
  attachShapes,
  commonEditGroup,
  coveredAnnotationIds,
  exactSelectionNode,
  groupPathOf,
  userGroupOf,
  isUserGroup,
} from '@viz-annotate/composables';
import type {
  Annotation,
  DrawTool,
  LabelDef,
  PredictConfig,
  ExportFormat,
  KeypointInstance,
  SyncConflictItem,
} from '@viz-annotate/types';
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@viz-annotate/ui';
import { changedLabelIds, labelFingerprint } from '@viz-annotate/utils';
import { useProjectStore } from '@/stores/project';
import { useAgentStore } from '@/stores/agent';
import { useAppStore } from '@/stores/app';
import { useTransferStore } from '@/stores/transfer';
import { arrivedLocalImages } from '@/lib/transferRefresh';
import { matchShortcut } from '@/lib/shortcuts';
import { MOTION_ZONE } from '@/lib/motion';
import { tweenViewport, cancelViewportTween } from '@/lib/cameraTween';
import { mergeChanges } from '@/lib/agentTools';
import type { IconName } from '@/components/icons';
import TitleBar from '@/layouts/TitleBar.vue';
import AnnotationCanvas from './components/AnnotationCanvas.vue';
import TaskLockMask from '@/components/shared/TaskLockMask.vue';
import PanelRenderer from './components/PanelRenderer.vue';
import WorkspaceToolbar from './components/WorkspaceToolbar.vue';
import AgentPanel from './components/AgentPanel.vue';
import ExportModal from './components/ExportModal.vue';
import PredictConfigModal from './components/PredictConfigModal.vue';
import ImageDetailModal from './components/ImageDetailModal.vue';
import LabelSearchOverlay from './components/LabelSearchOverlay.vue';
import ShortcutPreviewModal from './components/ShortcutPreviewModal.vue';

// ===================== 核心引擎实例化 =====================

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const store = useProjectStore();
const appStore = useAppStore();
const agentStore = useAgentStore();

// ===================== 工具注册表 =====================

/** 工具定义 */
interface ToolDef {
  tool: DrawTool;
  icon: IconName;
  labelKey: string;
}

/** 所有可用工具（全局注册表） */
const ALL_TOOLS: ToolDef[] = [
  { tool: 'rectangle', icon: 'rectangle', labelKey: 'workspace.tools.rectangle' },
  { tool: 'polygon', icon: 'polygon', labelKey: 'workspace.tools.polygon' },
  { tool: 'point', icon: 'circle-dot', labelKey: 'workspace.tools.point' },
  { tool: 'line', icon: 'diagonal', labelKey: 'workspace.tools.line' },
  { tool: 'fixed_rect', icon: 'maximize', labelKey: 'workspace.tools.fixed_rect' },
  { tool: 'obb', icon: 'rotate-rect', labelKey: 'workspace.tools.obb' },
  { tool: 'circle', icon: 'circle', labelKey: 'workspace.tools.circle' },
  { tool: 'ellipse', icon: 'ellipse', labelKey: 'workspace.tools.ellipse' },
  { tool: 'fixed_obb', icon: 'fixed-obb', labelKey: 'workspace.tools.fixed_obb' },
  { tool: 'line_obb', icon: 'line-obb', labelKey: 'workspace.tools.line_obb' },
  { tool: 'pose', icon: 'cursor', labelKey: 'workspace.tools.pose' },
  { tool: 'wand', icon: 'magic-wand', labelKey: 'workspace.tools.wand' },
];

/** 任务类型 → 可用工具列表（槽位顺序） */
const TASK_TOOLS: Record<string, DrawTool[]> = {
  detect: ['rectangle', 'wand'],
  segment: ['polygon', 'wand'],
  pose: ['pose', 'wand'],
  obb: ['obb', 'wand'],
  other: [
    'rectangle',
    'polygon',
    'point',
    'line',
    'fixed_rect',
    'obb',
    'circle',
    'ellipse',
    'fixed_obb',
    'line_obb',
    'wand',
  ],
};

/** 当前任务的工具列表（带槽位编号） */
const tools = computed(() => {
  const task = store.config?.task || 'other';
  const toolIds = TASK_TOOLS[task] || TASK_TOOLS.other;
  return toolIds!.map((id, i) => {
    const def = ALL_TOOLS.find(t => t.tool === id)!;
    return { ...def, slot: i + 1 };
  });
});

const toast = useToast();
const { confirm } = useConfirm();

// ── 业务命令的落地函数（写 store + 同步画布） ──

/**
 * 锁定的标注在画布上只读：不进引擎选中集，没有句柄可拖可缩放，也不可删。
 * 面板侧照常可选中、照常高亮，那是 store 的事。删除路径与选中集路径各自实现这条规则，
 * 改动时两边都要跟。
 */

/** 标注字段改动落地 */
function _writeAnnotationPatch(annId: string, patch: Partial<Annotation>) {
  store.updateAnnotation(annId, patch);
  // 只翻 hidden / locked 时走轻量路径：为翻一个布尔去拼一个新形状纯属浪费。
  // 两条路径都会刷新节点上的 payload，业务字段不会因此变陈旧。
  const flagOnly = Object.keys(patch).every(k => k === 'hidden' || k === 'locked');
  if (flagOnly) _applyAnnotationMeta(annId);
  else _syncAnnotationToEngine(annId);
  engine.stage.value?.batchDraw();
}

/**
 * 标注增删落地：形状与 store 必须同进退。
 *
 * 移除是「先删记录、再摘形状」，而且只在记录真的删掉时才摘：store 对锁定的标注会拒删，
 * 形状就必须一起留住。反过来先摘形状就是「框没了、列表还在」，得重进项目才恢复。
 * 两边都幂等。命令的 redo 会重放 execute，被拒的操作重放也不能造出重复行。
 */
const _annotationMembership: AnnotationMembershipWriter = {
  add: ann => {
    if (store.currentAnnotations.some(a => a.id === ann.id)) return;
    store.addAnnotation(ann);
    _syncAnnotationToEngine(ann.id);
    engine.stage.value?.batchDraw();
  },
  remove: annId => {
    if (!store.deleteAnnotation(annId)) return;
    _removeShapeFromEngine(annId);
    engine.stage.value?.batchDraw();
  },
};

// ── 连续交互（拖拽数值、滚轮）的撤销合并 ──

/**
 * 同一个合并键的连续改动合成一步撤销。
 *
 * 逐帧入栈会让 undo 一次只回退一格滚轮，等于没法用。这里只在第一步入栈，
 * 后续帧把新值累进那条命令的 after，undo 一次回到整段交互开始前。
 * 换了别的键、或按下 undo/redo，合并窗口即结束。
 */
let hotPatch: {
  key: string;
  cmd: AnnotationPatchCommand;
  after: Partial<Annotation>;
} | null = null;

/** 结束合并窗口：undo/redo 之后的下一次改动一定是新的一步 */
function _endPatchCoalesce() {
  hotPatch = null;
}

/** 锁定的标注只允许改这两项，其余写入一律拦下 */
const LOCK_MUTABLE_FIELDS: ReadonlySet<string> = new Set(['locked', 'hidden']);

/**
 * 这条补丁能否落在锁着的标注上。
 *
 * 锁的含义是「几何与标签都不许动」，不是「不许出现在选中集里」：
 * 面板要能选中它看数值、要能解锁，所以闸门开在字段上，没开在选中上。
 */
function _patchAllowedWhileLocked(annId: string, patch: Partial<Annotation>): boolean {
  const ann = store.currentAnnotations.find(a => a.id === annId);
  if (!ann?.locked) return true;
  return Object.keys(patch).every(k => LOCK_MUTABLE_FIELDS.has(k));
}

/**
 * 改一个标注的字段，面板写路径的统一入口。
 *
 * 抓「改动前」→ 入栈 → 落地。命令的 undo 会把 before 写回去，
 * 与画布命令共用同一个栈，Ctrl+Z 因此能交替撤销面板和画布的改动。
 *
 * 锁着的标注只收 {@link LOCK_MUTABLE_FIELDS} 里的字段，其余直接丢弃。
 *
 * @param name 命令名，撤销日志里会看到
 * @param annId 目标标注的业务 id
 * @param patch 字段补丁
 * @param coalesceKey 合并键，同一键的连续调用合成一步撤销；不传则每步各占一条
 */
function patchAnnotation(
  name: string,
  annId: string,
  patch: Partial<Annotation>,
  coalesceKey?: string,
) {
  if (!_patchAllowedWhileLocked(annId, patch)) return;
  // 合并进上一步：改动照常落地，只是不再新增一步撤销
  if (hotPatch && coalesceKey !== undefined && hotPatch.key === coalesceKey) {
    hotPatch.after = { ...hotPatch.after, ...patch };
    hotPatch.cmd.captureAfter(hotPatch.after);
    _writeAnnotationPatch(annId, patch);
    return;
  }
  const before = pickBefore(
    store.currentAnnotations.find(a => a.id === annId),
    patch,
  );
  const cmd = new AnnotationPatchCommand(name, annId, before, patch, _writeAnnotationPatch);
  // 改动马上落地，这里只登记反操作
  undo.pushUndo(cmd);
  hotPatch = coalesceKey === undefined ? null : { key: coalesceKey, cmd, after: patch };
  _writeAnnotationPatch(annId, patch);
}

/** 新增一条标注（粘贴等） */
function addAnnotation(name: string, ann: Annotation) {
  _endPatchCoalesce();
  undo.execute(new AnnotationAddCommand(name, ann, _annotationMembership));
}

// ── 魔法棒 ──

/**
 * predict.json 那套配置。
 *
 * 每次现读，不做缓存：预测弹窗改完是自动保存的，不点「预测」也不会打招呼，
 * 拿旧缓存会拿错模型包。
 */
async function ensurePredictConfig(): Promise<PredictConfig | null> {
  const projectId = store.config?.id;
  if (!projectId) return null;
  try {
    return await tauri.loadPredictConfig(projectId);
  } catch {
    return null;
  }
}

/**
 * 跑一次分割。模型包与简化精度取 predict.json 那套：
 * 魔法棒和辅助标注共用同一个包，不另立一份配置。
 */
async function runWandSegment(points: WandPoint[]): Promise<WandHit[]> {
  const cfg = await ensurePredictConfig();
  const packId = cfg?.segment.packId;
  if (!packId) {
    toast.error(t('modelPack.select'));
    return [];
  }
  const image = store.images[store.currentImageIndex];
  if (!image || !store.config) return [];
  const imagePath = `${store.config.imageDir}/${image}`;
  try {
    return await taskLock.withLock([image], () =>
      tauri.segmentWithPoints(packId, imagePath, points, cfg.common.segSimplify),
    );
  } catch (e) {
    toast.error(String(e));
    return [];
  }
}

/** 落什么形状跟项目任务走：detect 是外接框，obb 是旋转框，pose 是人体框，其余是轮廓 */
function wandCommitShape(): WandShape {
  switch (store.config?.task || 'detect') {
    case 'detect':
      return 'rectangle';
    case 'obb':
      return 'obb';
    case 'pose':
      return 'pose';
    default:
      return 'polygon';
  }
}

/** 魔法棒给出的掩码落成一条标注 */
function wandHitToAnnotation(hit: WandHit): Annotation | null {
  const shape = wandCommitShape();
  const points = hitPoints(hit, shape);
  const need = shape === 'polygon' ? 3 : shape === 'obb' ? 4 : 2;
  if (points.length < need) return null;
  return {
    id: crypto.randomUUID(),
    annotationType: shape,
    labelId: store.activeLabelId,
    points,
    // 只给框，关键点由人放
    ...(shape === 'pose' ? { keypoints: [] } : {}),
    locked: false,
    hidden: false,
    fromPredict: true,
  };
}

/**
 * 移除一条标注。
 *
 * 拦在这里而不是让落地函数去拒：命令一旦入栈，undo 会把一条本来就还在的标注再加一遍。
 */
function removeAnnotation(name: string, ann: Annotation) {
  if (ann.locked) return;
  _endPatchCoalesce();
  undo.execute(new AnnotationRemoveCommand(name, ann, _annotationMembership));
}

/** 批量改字段（一次撤销全退）。锁着的标注按字段规则被筛掉，其余照常落地 */
function patchAnnotations(name: string, patches: Array<[string, Partial<Annotation>]>) {
  const writable = patches.filter(([annId, patch]) => _patchAllowedWhileLocked(annId, patch));
  if (writable.length === 0) return;
  _endPatchCoalesce();
  undo.execute(
    new BatchCommand(
      name,
      writable.map(
        ([annId, patch]) =>
          new AnnotationPatchCommand(
            name,
            annId,
            pickBefore(
              store.currentAnnotations.find(a => a.id === annId),
              patch,
            ),
            patch,
            _writeAnnotationPatch,
          ),
      ),
    ),
  );
}

/** 批量移除，一次撤销全退 */
function removeAnnotations(name: string, anns: Annotation[]) {
  const removable = anns.filter(a => !a.locked);
  if (removable.length === 0) return;
  _endPatchCoalesce();
  undo.execute(
    new BatchCommand(
      name,
      removable.map(a => new AnnotationRemoveCommand(name, a, _annotationMembership)),
    ),
  );
}

/**
 * 整批写入某个文档的标注列表（AI 预测回填）。
 *
 * 预测期间用户可能已切图，改动落在当时那张图上，撤销栈也归它：
 * `managerAt` 取那张图的栈，不切当前栈、不接管 stage。
 *
 * 写入语义是整份替换（不是追加）：redo 就是再跑一次 execute，
 * 追加会把列表越写越长。labelId 必须在入参里就解析好。命令存的是快照，
 * 让写入函数边写边解析的话，redo 会拿 uuid 当类别名，再造一个 uuid 命名的标签。
 */
function writeRecordAnnotations(
  name: string,
  filename: string,
  before: Annotation[],
  after: Annotation[],
) {
  _endPatchCoalesce();
  const index = store.images.indexOf(filename);
  const cmd = new RecordAnnotationsCommand(name, filename, before, after, _writeRecordAnnotations);
  if (index >= 0) undo.managerAt(index).execute(cmd);
  else undo.execute(cmd);
}

/**
 * 整份替换一张图的标注：落 store、丢掉过期的寄存形状、对齐画布。
 *
 * 对齐之后要逐条就地更新：换标签这类只改字段的改动走「引擎里已经有就跳过」那条路，
 * 旧颜色会留在画布上，看着像没撤销掉。
 */
function _writeRecordAnnotations(key: string, anns: Annotation[]) {
  store.setRecordAnnotations(key, anns);
  if (key !== engineShapesOf) {
    // 目标图可能不在画布上（预测期间用户切走了）：它寄存的形状已经和记录对不上，
    // 丢掉，下次切回去从 store 重建
    _invalidateParked(key);
    return;
  }
  _syncAnnotationsToEngine();
  for (const ann of anns) _syncAnnotationToEngine(ann.id);
}

// ===================== 辅助标注 =====================

const showPredictModal = ref(false);
const predicting = ref(false);
const showShortcutPreview = ref(false);

/** 任务锁：跑批期间这批图蒙上、改不了，别的图照常 */
const taskLock = useTaskLock();
const currentImageLocked = computed(() =>
  taskLock.locked.value.includes(store.images[store.currentImageIndex] ?? ''),
);

/** 打开辅助标注配置弹窗 */
function handleAssistClick() {
  if (!store.config) return;
  showPredictModal.value = true;
}

/** 一批辅助标注的回滚点：记住每张图动手前的标注，撤销时原样写回。 */
interface PredictBatchSnapshot {
  at: number;
  images: { filename: string; before: Annotation[]; after: Annotation[] }[];
}

/** 只留最近几批。回滚点存的是全量标注，攒多了吃内存。 */
const MAX_PREDICT_BATCHES = 10;
const predictBatches = ref<PredictBatchSnapshot[]>([]);

/**
 * 把上一批的每张图写回动手前的样子。跨图也能撤：命令本来就按文件名寻址。
 *
 * 撤销前先看一眼现在的标注还成不成立：跑批到撤销之间有人动过这张图，
 * 盲目写回会把他的一起抹掉。改过的跳过，并把名字报回去。
 */
function revertLastPredictBatch() {
  const batch = predictBatches.value.pop();
  if (!batch) return null;
  const kept: string[] = [];
  for (const { filename, before, after } of batch.images) {
    const now = store.records.find(r => r.imageFilename === filename)?.annotations ?? [];
    if (JSON.stringify(now) !== JSON.stringify(after)) {
      kept.push(filename);
      continue;
    }
    writeRecordAnnotations('revert-predict', filename, now, before);
  }
  return { reverted: batch.images.length - kept.length, kept };
}


/** 标签被新建或补过关键点槽位时的说法 */
function seedNote(s: { name: string; slots: number; created: boolean }): string {
  if (!s.created) return t('workspace.assistLabelGrown', { name: s.name, count: s.slots });
  if (s.slots) return t('workspace.assistLabelCreated', { name: s.name, count: s.slots });
  return t('workspace.assistLabelCreatedEmpty', { name: s.name });
}

/**
 * 配置弹窗中点击「预测」→ 用配置执行推理 → 结果添加为标注。
 *
 * 一张直接上画布；多张逐个跑完一起落地，并记一个批次回滚点。
 * 只追加不覆盖：已有的人工标注原样留着，那是别人的劳动成果。
 */
async function handlePredictRun(config: PredictConfig, images: string[]) {
  if (!store.config || images.length === 0) return;

  showPredictModal.value = false;
  predicting.value = true;

  const task = store.config.task || 'detect';
  const imageDir = store.config.imageDir;
  const touched: { filename: string; before: Annotation[]; after: Annotation[] }[] = [];
  let ok = 0;
  let added = 0;
  let skipped = 0;
  let filtered = 0;
  const seededLabels: { name: string; slots: number; created: boolean }[] = [];
  const failed: string[] = [];

  try {
    await taskLock.withLock(images, async () => {
      for (const filename of images) {
        try {
          const results = await tauri.runPredictWithConfig(
            imageDir + '/' + filename,
            imageDir,
            config,
            task,
          );
          const made = resultsToAnnotations(results, task);
          skipped += made.skipped;
          if (made.annotations.length === 0) continue;

          // 写入预测时的那张图，而非当前图（跑批期间用户可能已切走）；
          // 撤销栈同样归那张图，见 writeRecordAnnotations
          const before = store.records.find(r => r.imageFilename === filename)?.annotations ?? [];
          // labelId 先解析成标签 id：命令存的是整表快照，边写边解析会让 redo 拿 uuid 当类别名
          const { annotations: predicted, seeded } = store.resolvePredictionLabels(
            made.annotations,
            config,
          );
          filtered += made.annotations.length - predicted.length;
          for (const s of seeded) {
            if (!seededLabels.some(x => x.name === s.name)) seededLabels.push(s);
            else seededLabels[seededLabels.findIndex(x => x.name === s.name)] = s;
          }
          if (predicted.length === 0) continue;
          const merged = [...before, ...predicted];
          writeRecordAnnotations('predict', filename, before, merged);
          touched.push({ filename, before, after: merged });
          ok++;
          added += predicted.length;
        } catch (e) {
          failed.push(`${filename}: ${String(e)}`);
        }
      }
    });
  } finally {
    predicting.value = false;
  }

  if (skipped > 0) toast.warning(t('workspace.assistSkipped', { count: skipped }, skipped));
  if (filtered > 0) toast.info(t('workspace.assistFiltered', { count: filtered }, filtered));
  const seedNotes = seededLabels.map(seedNote);
  if (seedNotes.length > 0) toast.info(seedNotes.join('\n'));
  if (failed.length > 0) {
    toast.error(t('workspace.assistError', { error: failed.slice(0, 3).join('\n') }));
  }

  if (ok === 0) {
    // 被过筛挡掉的不算「没识别到」，那句话会把人引去调阈值
    if (failed.length === 0 && seedNotes.length === 0 && filtered === 0) {
      toast.info(t('workspace.assistNoResults'));
    }
    return;
  }

  // 回滚点只记动手过的图，没动的不用占地方
  predictBatches.value.push({ at: Date.now(), images: touched });
  if (predictBatches.value.length > MAX_PREDICT_BATCHES) predictBatches.value.shift();

  // 一张和多张走同一条收尾：回滚点单张也记了，按钮就没有理由区别对待
  const summary =
    images.length === 1
      ? t('workspace.assistSuccess', { count: added })
      : t('workspace.assistBatchDone', { ok, total: images.length, count: added });
  toast.successAction(summary, t('workspace.assistRevertBatch'), () => {
    const r = revertLastPredictBatch();
    if (!r) return;
    if (r.kept.length === 0) {
      toast.info(t('workspace.assistBatchReverted'));
    } else {
      toast.warning(
        t('workspace.assistBatchRevertedKept', { reverted: r.reverted, kept: r.kept.join('、') }),
      );
    }
  });
}

/**
 * 图片预取：让浏览器提前把邻近几张取回来（文件 IO 与解码都在浏览器里做）。
 * 由 loadImage 在每张图片加载完成后主动调用 preloadNeighbors()，
 * 不使用 watch，避免与 goToImage 的 index 变更产生重复入队。
 */
const preload = useImagePreload(
  computed(() => store.currentImageIndex),
  computed(() => store.config?.imageDir ?? ''),
  computed(() => store.images),
  convertFileSrc,
);

// ===================== 画布 & 页面状态 =====================

const canvasAreaRef = ref<HTMLDivElement | null>(null);

/** 项目是否加载完成（控制 container-ready 事件是否触发 loadImage） */
const projectLoaded = ref(false);
const loading = ref(false);

/**
 * 工具栏坐标读数，单位是画布世界坐标 = 图片像素坐标。
 *
 * `null` 表示指针不在画布上。与其留着最后一帧的旧坐标让人误读，
 * 不如让工具栏显示破折号。
 */
const mousePos = ref<{ x: number; y: number } | null>(null);

/**
 * 图片加载计数器，解决快速翻图时的竞态问题。
 *
 * 问题：用户快速按下 A/D 键，loadImage(6) 还在取图，
 * loadImage(7) 就开始了。loadImage(6) 完成后会用旧数据
 * 覆盖画布，导致图片闪烁或标注位置错位。
 *
 * 方案：每次 loadImage 入口递增 loadId，异步点之后检查 thisLoad !== loadId，过期则直接 return。
 */
let loadId = 0;

// ===================== 导出相关状态 =====================

const exporting = ref(false);
const showExportModal = ref(false);
const trainRatio = ref(0.8);
const selectedFormat = ref<ExportFormat>('yolo');

// ===================== UI 交互状态 =====================

const showLabelSearch = ref(false);
const showDetailModal = ref(false);
const detailImageIndex = ref(0);

// ── Phase 3.1：Fixed 工具预设（宽/高/锚点/角度） ──

/** 锚点词表转换：Toolbar 用业务词，引擎 AnchorType 用缩写，直传会让 _calcOrigin 落空返回 undefined */
const ANCHOR_MAP: Record<string, 'center' | 'tl' | 'tr' | 'bl' | 'br'> = {
  center: 'center',
  'top-left': 'tl',
  'top-right': 'tr',
  'bottom-left': 'bl',
  'bottom-right': 'br',
};

/** 需要接收预设配置的固定尺寸工具 */
const FIXED_TOOLS = ['fixed_rect', 'fixed_obb', 'line_obb'] as const;
type FixedTool = (typeof FIXED_TOOLS)[number];

function isFixedTool(tool: string): tool is FixedTool {
  return (FIXED_TOOLS as readonly string[]).includes(tool);
}

const fixedDrawSettings = ref<{
  width: number;
  height: number;
  reference: 'center' | 'top-left' | 'bottom-right';
  rotation: number;
}>({ width: 100, height: 100, reference: 'center', rotation: 0 });

/**
 * 组装单个固定工具的 setConfig 载荷。
 *
 * 各工具字段名不一致，且都是 `ToolConfig = Record<string, unknown>` + `!= null` 守卫，
 * 拼错的键会被静默忽略，所以这里逐工具显式构造：
 * - fixed_rect / fixed_obb：width、height、anchor
 * - fixed_obb 额外吃 `angle`，单位是度（FixedOBBTool.setConfig 内部 ×π/180 存成弧度，
 *   而字段 `this.angle` 是弧度。应用侧必须一直持有度，回读 tool.angle 再喂进去会累积漂移）
 * - line_obb：只吃 height。它的长度由拖拽距离决定（_calcCorners 里 hw = d/2，
 *   rectWidth 字段从未被读取），也没有 anchor 分支，所以 width/anchor 传了也是死键。
 *   Ref 控件在 Toolbar 侧同样对 line_obb 隐藏。
 */
function fixedToolConfig(tool: FixedTool): Record<string, unknown> {
  const s = fixedDrawSettings.value;
  const anchor = ANCHOR_MAP[s.reference] ?? 'center';

  switch (tool) {
    case 'fixed_obb':
      return { width: s.width, height: s.height, anchor, angle: s.rotation };
    case 'line_obb':
      return { height: s.height, axisPosition: 'center' };
    case 'fixed_rect':
    default:
      return { width: s.width, height: s.height, anchor };
  }
}

/** 把当前预设推给引擎里已注册的三个固定工具实例 */
function pushFixedToolConfig() {
  const s = engine.stage.value;
  if (!s) return;
  const tm = s.getToolManager();
  for (const name of FIXED_TOOLS) {
    const tool = tm.getTool(name);
    // setConfig 可在运行时随时调用；FixedRect/FixedOBB 没有 drawPreview，无需重绘
    tool?.setConfig?.(fixedToolConfig(name));
  }
}

/** 图片详情弹窗中展示的标注记录（根据弹窗打开时的 index 查找） */
const detailImageRecord = computed(() => {
  return store.records.find(r => r.imageFilename === store.images[detailImageIndex.value]);
});

// ===================== Canvas 引擎初始化 =====================

// ===================== 标签查询辅助（组件 props 使用） =====================

/** 按 id 查询标签定义 */
function getLabel(labelId: string) {
  return store.config?.labels.find(l => l.id === labelId);
}

/** label → 关键点定义与骨架（名称对），pose 工具与骨架线共用这一套换算 */
function _poseConfigOfLabel(label: LabelDef | undefined) {
  const defs = label?.keypointDefs ?? [];
  return {
    defs,
    skeleton: (label?.skeleton ?? [])
      .map(([i, j]) => [defs[i]?.name ?? `kp${i}`, defs[j]?.name ?? `kp${j}`])
      .filter(([a, b]) => !!a && !!b) as [string, string][],
  };
}

/**
 * pose 工具该用哪套关键点配置：正在编辑的 pose 用它自己 label 的，
 * 否则用当前激活标签的。两者可能不是同一个 label（选中的 pose 标注与激活标签无关），
 * 用错了会导致关键点个数/颜色/骨架与面板对不上。
 */
function _poseToolConfig() {
  const editing = poseTool?.editGroup;
  const annId = editing?.getAttr?.('annotationId') as string | undefined;
  const ann = annId ? store.currentAnnotations.find(a => a.id === annId) : null;
  return _poseConfigOfLabel(ann ? getLabel(ann.labelId) : getLabel(store.activeLabelId));
}

/**
 * 某条 pose 自己的关键点配置，骨架线按它画。
 *
 * 不能复用 `_poseToolConfig`：那套跟着「正在编辑谁 / 激活标签」变，
 * 拿它画所有 pose 会让人一换标签，全画布的骨架线一起消失。
 */
function _poseConfigOf(group: any) {
  const annId = group?.getAttr?.('annotationId') as string | undefined;
  const ann = annId ? store.currentAnnotations.find(a => a.id === annId) : null;
  return _poseConfigOfLabel(ann ? getLabel(ann.labelId) : undefined);
}

/** 画布上所有 pose 组（走整棵树：嵌套在用户组里的 pose 也要画骨架） */
function _poseGroups(): any[] {
  const out: any[] = [];
  engineShapeLayer?.walk((node: any) => {
    if (poseTool?.isPoseGroup(node)) out.push(node);
  });
  return out;
}

/** 是否处于关键点放置模式 */
const placing = ref(false);

/**
 * 把放置状态与关键点配置一起推给工具。
 *
 * PoseRectTool 的 phase / editGroup 是普通属性不是响应式，配置也是构造时的快照，
 * 只能在状态变化时推过去。面板的「放置中」和画布的放置状态靠这一个入口对齐。
 */
function refreshPosePlacing() {
  placing.value = !!poseTool && poseTool.phase === 'keypoints' && !!poseTool.editGroup;
  if (!poseTool) return;
  const { defs, skeleton } = _poseToolConfig();
  poseTool.setKeypointDefs(defs);
  poseTool.skeleton = skeleton;
}

// 标签的关键点定义/骨架被编辑后要跟着换：工具配置要更新，画布上已有的形状
// 也要把新的名字/颜色推下去。否则改了要重进项目才生效。
watch(
  () => [store.activeLabelId, store.config?.labels],
  () => {
    refreshPosePlacing();
    _refreshLabelDrivenShapes();
  },
  { deep: true },
);

let labelFingerprints = new Map<string, string>();
const pendingLabelIds = new Set<string>();
let labelSyncFrame = 0;

/**
 * 摘掉画布上已经没有对应标注的形状。
 *
 * 删标签带删标注走的是 store 那条路，画布自己发现不了，要重进项目才消失。
 * 只认带 annotationId 的节点：草图落库前没有这个属性，不会被误摘。
 */
function _pruneOrphanShapes() {
  const layer = engineShapeLayer;
  if (!layer) return;
  const alive = new Set(store.currentAnnotations.map(a => a.id));
  const stale: string[] = [];
  layer.walk((node: any) => {
    const annId = node.getAttr?.('annotationId') as string | undefined;
    if (annId && !alive.has(annId)) stale.push(annId);
  });
  if (!stale.length) return;
  // 别的图寄存的形状同样带着被删的标注，留着切回去还会挂旧节点
  parkedShapes.clear();
  for (const annId of stale) _removeShapeFromEngine(annId);
  engine.stage.value?.batchDraw();
}

/**
 * 标签改了之后刷新画布上已落地的形状。
 *
 * 合帧 + 只刷受影响标签 + 一批共一张查找表：颜色选择器是拖动连发的，全量重推每条标注
 * 会卡。寄存的形状（切走的图）同时作废，否则切回去还是旧名字。
 */
function _refreshLabelDrivenShapes() {
  const labels = store.config?.labels ?? [];
  const next = new Map(labels.map(l => [l.id, labelFingerprint(l)]));
  for (const id of changedLabelIds(labelFingerprints, next)) pendingLabelIds.add(id);
  labelFingerprints = next;

  if (labelSyncFrame) return;
  labelSyncFrame = requestAnimationFrame(() => {
    labelSyncFrame = 0;
    if (!engineShapeLayer) return;
    const ids = new Set(pendingLabelIds);
    pendingLabelIds.clear();

    _pruneOrphanShapes();

    // pose 组的名字、颜色、骨架都来自标签定义，任何标签改动都整组重推
    if (!ids.size && !store.currentAnnotations.some(a => a.annotationType === 'pose')) return;

    const index = _buildLabelSyncIndex();
    _rebuildPoseShapes(index);
    if (!ids.size) return;

    parkedShapes.clear();
    for (const ann of store.currentAnnotations) {
      // pose 由上面整组重推，这里只管普通形状；一条标注一批只碰一次
      if (ann.annotationType === 'pose') continue;
      if (ids.has(ann.labelId)) _syncAnnotationToEngine(ann.id, index);
    }
    engine.stage.value?.batchDraw();
  });
}

// ===================== 引擎初始化（Phase 1：渲染层替换） =====================

registerDefaultTypes();

/**
 * 快捷键归属：同一个动作不允许在两份状态上各做一遍。
 *
 * InputManager 和 window 各挂着一份 keydown，两边都不 stopPropagation。
 * 真正的问题是「一次按键、两份状态」：Ctrl+C 曾经同时写 store.clipboard 和引擎的
 * ClipboardManager，粘贴时画布上多出幽灵标注。所以按状态归属划分：
 * store 持有的动作一律 disable 掉引擎那份，画布持有的动作才交给引擎；
 * 用户能改的键再从设置流回引擎的 combo。
 *
 * | 动作                                 | 归属       | 说明 |
 * | ------------------------------------ | ---------- | ---- |
 * | delete / backspace                   | 引擎       | 删的是画布节点，removalPlan 决定删零件还是删整条 |
 * | cancel (escape)                      | 引擎+业务  | 引擎取消绘制/退出组编辑，业务清 store 选中，两边幂等 |
 * | group / ungroup / duplicate / zoom-* | 引擎       | 纯画布动作，没有业务语义 |
 * | undo / redo                          | 业务       | 走业务快照栈，引擎命令栈另有一份状态 |
 * | copy / paste / select-all            | 业务       | 剪贴板与选中集合都由 store 持有 |
 * | 其余（切图/切标签/开关…）            | 业务       | 引擎没有对应动作 |
 */
const engine = useCanvasEngine({
  pointerMode: 'coupled',
  // 光标走引擎 CursorManager 的内置 CSS 光标，业务层不再带自定义图形。
  // 只把常态提到十字：标注工具的常态就是「这里可以落点」，
  // 引擎默认给 idle 的是箭头，其余上下文一律用引擎默认值。
  cursorMap: { idle: 'crosshair' },
  auxiliary: auxiliaryForEngine(),
  resizeHandleSize: appStore.settings.workspace.drawing.resizeHandleSize,
  labelFontSize: appStore.settings.workspace.drawing.labelFontSize,
  keyBindings: {
    delete: appStore.settings.shortcuts.delete,
    cancel: appStore.settings.shortcuts.escape,
  },
});

/**
 * 撤销/重做栈，以图片为粒度隔离。
 *
 * 全应用只有一个撤销系统：引擎的 Command + UndoRedoManager。
 * 画布改动由工具自己入栈（AddShapeCommand / MoveShapeCommand…），
 * 面板改动在下面包成业务命令进同一个栈。每张图一份栈，切图时
 * `useUndoStack` 同时接管 `stage.undoManager`，画布命令因此也落到当前这张图上。
 */
const undo = useUndoStack(
  computed(() => store.currentImageIndex),
  100,
  engine.stage,
);

// 云图管理下载到当前项目后重读目录：下载走后台任务，没人通知列表，
// 不接这一下就得用户手动刷新才看得到新图
const transferStore = useTransferStore();
watch(
  () => transferStore.finished.at(-1),
  done => {
    if (!arrivedLocalImages(done, store.config?.id)) return;
    void store.reloadImages();
  },
);

// 引擎侧动作的键位要跟着设置走，否则用户改完键、画布上还是老键
watch(
  () => [appStore.settings.shortcuts.delete, appStore.settings.shortcuts.escape] as const,
  ([del, cancel]) => {
    const km = engine.stage.value?.getToolManager().keyManager;
    km?.setCombo('delete', del);
    km?.setCombo('cancel', cancel);
  },
);

// 类名角标字号与锚点尺寸是舞台级配置，渲染/命中时才读。改完立即重绘，不必重开项目
watch(
  () => appStore.settings.workspace.drawing.labelFontSize,
  v => {
    const s = engine.stage.value;
    if (!s) return;
    s.labelFontSize(v);
    s.draw();
  },
);

watch(
  () => appStore.settings.workspace.drawing.resizeHandleSize,
  v => {
    const s = engine.stage.value;
    if (!s) return;
    s.resizeHandleSize(v);
    s.draw();
  },
);

/**
 * 交给引擎的辅助线配置。
 *
 * 空颜色是设置层的「用预设色」约定（设置默认就是空串，取色器才有重置一说）；
 * 引擎那边 color 是直接赋给 strokeStyle 的值，空串是非法值、画出来什么颜色不确定。
 * 交出去之前补上预设。
 */
function auxiliaryForEngine(): AuxiliaryConfig {
  const a = appStore.settings.workspace.drawing.auxiliary;
  return {
    ...a,
    lineWidth: a.crosshairWidth,
    color: a.color || DEFAULT_AUXILIARY.color,
    contexts: ['idle', 'drawing', 'hover-shape'],
  };
}

// 辅助十字线：设置面板里改完要立刻反映到画布上
watch(
  () => appStore.settings.workspace.drawing.auxiliary,
  () => {
    const s = engine.stage.value;
    if (!s) return;
    s.auxiliary.setConfig(auxiliaryForEngine());
    s.draw();
  },
  { deep: true },
);

/**
 * 把吸附设置推给引擎。
 *
 * 网格画不画由叠加层钩子读设置现算（见 handleContainerReady 里的 `_renderSnapGrid`），
 * 这里只负责吸附规则与重绘。
 */
function applySnap() {
  const s = engine.stage.value;
  if (!s) return;
  const { enabled, gridSnap, edgeSnap, gridSize } = appStore.settings.workspace.drawing.snap;
  s.snapManager.setConfig({ enabled, gridSnap, edgeSnap, gridSize });
  s.draw();
}

watch(() => appStore.settings.workspace.drawing.snap, applySnap, { deep: true });

/**
 * 标尺配置。
 *
 * 关掉时传 undefined，CanvasRenderer 会连标尺带一起不渲染；
 * 开着时刻度间距走 'auto'，按当前缩放挑好读的档位。固定间距在大图上会挤成一片。
 *
 * 颜色一律走主题变量而不是设置项：底色取画布底色（--canvas-backdrop），
 * 标尺才像画布的一部分；文字/轮廓/刻度线跟着前景和边框色随深浅主题翻转。
 * 只有指示线是用户可配的，它要跟内容区分开。
 */
const rulerConfig = computed<RulerConfig | undefined>(() => {
  const { enabled, indicator } = appStore.settings.workspace.drawing.ruler;
  if (!enabled) return undefined;
  return {
    step: 'auto',
    background: 'var(--canvas-backdrop)',
    color: 'color-mix(in oklch, var(--foreground-color) 72%, transparent)',
    borderColor: 'var(--border-color)',
    tickColor: 'color-mix(in oklch, var(--foreground-color) 24%, transparent)',
    indicator: {
      enabled: indicator.enabled,
      ...(indicator.color ? { color: indicator.color } : {}),
    },
  };
});

let engineShapeLayer: Layer | null = null;

// ── shapeConfig 工厂：从当前 activeLabel 读取颜色 ──
function makeShapeConfig() {
  return () => {
    const color = store.getLabelColor(store.activeLabelId);
    return {
      fill: color + '14',
      stroke: color,
      strokeWidth: appStore.settings.workspace.drawing.lineWidth,
    };
  };
}

/** 点工具专用 shapeConfig：与 _annotationToPoint 加载样式一致 */
function makePointShapeConfig() {
  return () => {
    const color = store.getLabelColor(store.activeLabelId);
    return {
      fill: color,
      stroke: '#ffffff',
      strokeWidth: 1.5,
      radius: 5,
    };
  };
}

let poseTool: PoseRectTool | null = null;
let wandTool: WandTool | null = null;

/** 魔法棒的即时状态，画布下方那条提示跟着它走 */
const wandState = ref<WandState>({
  busy: false,
  points: [],
  preview: null,
  hits: [],
  selected: 0,
});

function wandCommit() {
  wandTool?.commit();
}

function wandReset() {
  wandTool?.reset();
}

function wandCycle(delta: number) {
  wandTool?.cycle(delta);
}

/**
 * 把权重与这张图的 embedding 先备好。
 *
 * 第一次点击才载入要等上几十秒，那一下正好落在手指上。
 * 预热失败不打扰：真去分割时会报出能看懂的错。
 */
async function warmupWand() {
  if (store.activeDrawTool !== 'wand') return;
  const cfg = await ensurePredictConfig();
  const packId = cfg?.segment.packId;
  const image = store.images[store.currentImageIndex];
  if (!packId || !image || !store.config) return;
  tauri.segmentWarmup(packId, `${store.config.imageDir}/${image}`).catch(() => {});
}

// 换图要清掉提示：预览轮廓还是上一张图的坐标
watch(() => store.currentImageIndex, () => {
  wandReset();
  void warmupWand();
});
watch(() => store.activeDrawTool, () => void warmupWand());

function handleContainerReady(el: HTMLDivElement) {
  engine.init(el);
  const s = engine.stage.value;
  if (!s) return;

  // 创建标注图层
  engineShapeLayer = new Layer({ name: 'annotations' });
  s.add(engineShapeLayer);

  // 注册所有工具
  const shapeLayer = engineShapeLayer;
  engine.registerTool('pointer', new PointerTool());
  engine.registerTool('rectangle', new RectTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool('polygon', new PolygonTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool('point', new PointTool({ shapeLayer, shapeConfig: makePointShapeConfig() }));
  engine.registerTool('line', new LineTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool('circle', new CircleTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool('ellipse', new EllipseTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool('obb', new OBBTool({ shapeLayer, shapeConfig: makeShapeConfig() }));
  engine.registerTool(
    'fixed_rect',
    new FixedRectTool({ shapeLayer, shapeConfig: makeShapeConfig() }),
  );
  engine.registerTool(
    'fixed_obb',
    new FixedOBBTool({ shapeLayer, shapeConfig: makeShapeConfig() }),
  );
  engine.registerTool('line_obb', new LineOBBTool({ shapeLayer, shapeConfig: makeShapeConfig() }));

  // Pose 工具（需要额外配置）
  poseTool = new PoseRectTool({
    shapeLayer,
    keypointDefs: _poseToolConfig().defs,
    skeleton: _poseToolConfig().skeleton,
    shapeConfig: makeShapeConfig(),
    // 闭包里现取而不是构造时的快照：换标签 / 编辑别的 label 的 pose 都要跟着变
    keypointConfig: i => ({
      fill: _poseToolConfig().defs[i]?.color ?? '#888',
      stroke: '#ffffff',
      strokeWidth: 1.5,
      showTooltip: true,
    }),
  });
  // 工具的 phase / editGroup 不是响应式的，靠回调打点刷新面板的「放置中」状态
  poseTool.onStateChange = refreshPosePlacing;
  // 放完全部关键点、或 Esc 退出放置时，把结果投影回 store
  poseTool.onComplete = group => {
    const annId = group.getAttr?.('annotationId') as string | undefined;
    if (annId) _syncPoseToStore(annId);
    refreshPosePlacing();
  };
  engine.registerTool('pose', poseTool);

  // 魔法棒：提示与预览归工具，落标注走应用层的撤销栈
  wandTool = new WandTool({
    segment: runWandSegment,
    commit: hit => {
      const ann = wandHitToAnnotation(hit);
      if (ann) addAnnotation('wand', ann);
    },
    onStateChange: s => {
      wandState.value = s;
    },
    commitShape: wandCommitShape,
  });
  engine.registerTool('wand', wandTool);

  // ── 叠加层：网格 / 骨架线 / 悬浮光晕 ──
  // 一律走 addPostRender，不碰 Stage.postRender：那是单槽位，网格和骨架线
  // 各赋一次就互相覆盖（现象正是「骨架线莫名其妙没了」）。列表式注册各画各的。
  offOverlays.forEach(off => off());
  offOverlays = [];

  // 网格吸附开着才画网格：吸到看不见的格子上比不吸更让人抓狂。
  // 设置是现读的，改设置只用重绘，不必重新注册。
  offOverlays.push(
    s.addPostRender((ctx, vp) => {
      const { enabled, gridSnap, gridSize } = appStore.settings.workspace.drawing.snap;
      if (!enabled || !gridSnap) return;
      drawGrid(ctx, vp, s.width(), s.height(), {
        gridSize,
        pixelRatio: s.sceneCanvas.pixelRatio,
      });
    }),
  );

  // 骨架线常驻在场景之上，任何工具下都可见（与绘制工具无关）
  offOverlays.push(
    s.addPostRender((ctx, vp) => {
      if (!engineShapeLayer) return;
      const ratio = s.sceneCanvas.pixelRatio;
      const k = vp.scale * ratio;
      ctx.save();
      ctx.setTransform(k, 0, 0, k, vp.offsetX * ratio, vp.offsetY * ratio);
      // 每条 pose 用它自己 label 的骨架，不用工具身上那套（那套跟着激活标签变）
      for (const group of _poseGroups()) {
        poseTool?.drawSkeleton(ctx, group, vp.scale, _poseConfigOf(group));
      }
      _drawKeypointGlow(ctx, vp.scale);
      _drawPointGlow(ctx, vp.scale);
      ctx.restore();
    }),
  );

  // 关键点双向联动：画布扫点 → 列表滚动高亮；列表扫行 → 画布光晕
  _trackKeypointHover();
  // 指针离开画布时收掉光晕，否则最后一个 hover 会一直挂着
  const onLeave = () => {
    setHoveredKp(null);
    setHoveredPointFromPanel(null);
    mousePos.value = null;
  };
  s.sceneCanvas.element.addEventListener('pointerleave', onLeave);
  onUnmounted(() => {
    s.sceneCanvas.element.removeEventListener('pointerleave', onLeave);
    s.off('mousemove', onCanvasPointerMove);
    offOverlays.forEach(off => off());
    offOverlays = [];
    kpHoverSelStop?.();
    kpHoverSelStop = null;
    kpHoverBoundStage = null;
    _invalidateKeypointHoverCache();
  });

  // 设置默认工具
  engine.setActiveTool(store.activeDrawTool || 'pointer');

  // Phase 3.1：工具此时才真正注册，补推一次固定尺寸预设
  pushFixedToolConfig();

  // 剪贴板与「全选」由 store 持有（store.clipboard / store.selectedAnnotationIds）。
  // 引擎这三者的内置动作监听同一个 window 且从不 stopPropagation，不禁用会导致
  // 一次 Ctrl+C/V 同时写两份剪贴板、面板与画布各加一条 → 出现幽灵标注。
  // 撤销/删除的归属属于 Phase 5.1（快捷键迁移），此处不动。
  const km = s.getToolManager().keyManager;
  km.disable('copy');
  km.disable('paste');
  km.disable('select-all');
  // 撤销/重做键位由业务持有（shortcuts.undo/redo 是可改的），引擎那三个内置动作
  // 监听同一个 window 且从不 stopPropagation，不禁用会一次 Ctrl+Z 退两步。
  // 栈本身是同一个（useUndoStack 就是 stage.undoManager），只是派发权不给引擎。
  km.disable('undo');
  km.disable('redo');
  km.disable('redo-alt');

  // 辅助十字线 + 吸附（applySnap 自带一次重绘）
  s.auxiliary.setConfig(auxiliaryForEngine());
  applySnap();

  // ── 引擎场景变化 → 同步到 store ──
  s.on('sceneChange', (e: any) => {
    const eventData = e?.data as SceneEvent;
    if (!eventData) return;

    switch (eventData.type) {
      case 'shapeAdd': {
        // 可撤销性由工具的 AddShapeCommand 负责，这里只把形状投影成标注
        const shapeIds: string[] = eventData.detail.shapeIds ?? [];
        const byId = _shapeIdIndex();
        const knownIds = new Set(store.currentAnnotations.map(a => a.id));
        for (const sid of shapeIds) {
          const shape = byId.get(sid);
          if (!shape) continue;
          // 已经有 id 说明这条标注在 store 里活着（同一形状被重复通知）。不要再加一条幽灵记录
          const known = shape.getAttr('annotationId') as string | undefined;
          if (known && knownIds.has(known)) continue;
          const annId = known ?? crypto.randomUUID();
          shape.setAttr('annotationId', annId);
          shape.setAttr('labelId', store.activeLabelId);
          // 工具产出的形状没有类名角标，补上后才与「按 store 重建」出来的一致
          applyNameLabel(shape, getLabel(store.activeLabelId)?.name);
          const ann = _shapeToAnnotation(shape);
          if (ann) {
            // 盖上 payload：这是唯一一次从渲染形态引导业务字段，之后一律读 payload
            setAnnotationMeta(shape, ann);
            store.addAnnotation(ann);
            knownIds.add(annId);
          }
        }
        break;
      }
      case 'shapeRemove': {
        // 事件在删除前发出，形状还在场景图里。计划按它当前的样子算
        _applyRemoval(eventData.detail.shapeIds ?? []);
        break;
      }
      case 'shapeChange': {
        // 只回写引擎权威的几何与类型；labelId/locked/hidden/fromPredict 是 store 权威
        // （转换器一律输出 locked:false，整条覆盖会让「面板加锁 → 画布一动」就解锁）。
        const shapeIds: string[] = eventData.detail.shapeIds ?? [];
        const byId = _shapeIdIndex();
        const updates: { id: string; changes: Partial<Annotation> }[] = [];
        for (const sid of shapeIds) {
          const shape = byId.get(sid);
          if (!shape) continue;
          // Group 拖动时引擎只改组自身的 transform，事件节点是组、没有 annotationId，
          // 必须下探到子形状，否则组移动完全不落盘；
          // pose 的 bbox / 关键点反过来看不到 annotationId，要归到宿主那条整写回去。
          for (const target of eventTargets(shape)) {
            const ann = _shapeToAnnotation(target.shape);
            if (!ann) continue;
            const changes: Partial<Annotation> = {
              annotationType: ann.annotationType,
              points: ann.points,
            };
            if (ann.keypoints) changes.keypoints = ann.keypoints;
            updates.push({ id: target.annId, changes });
          }
        }
        // 一次写入：逐条 updateAnnotation 每条都付一轮响应式通知和保存调度，几百条时是秒级
        store.updateAnnotations(updates);
        break;
      }
      case 'vertexAdd':
      case 'vertexRemove': {
        // 顶点双击插入 / Delete 删除走的是这两个事件，不是 shapeChange。
        // 漏掉它们会导致顶点编辑只在画布上生效，切图或重载后被 store 里的旧 points 覆盖。
        const sid = (eventData.detail as { shapeId: string }).shapeId;
        const shape = _findShapeById(sid);
        if (!shape) break;
        // 事件节点可能是 pose 组，也可能是组里的关键点，后者不带 annotationId
        const target = eventTargets(shape)[0];
        if (!target) break;
        const ann = _shapeToAnnotation(target.shape);
        if (ann) {
          store.updateAnnotation(target.annId, {
            points: ann.points,
            annotationType: ann.annotationType,
            // pose 的关键点也走这两个事件（PoseRectTool 放点时发 vertexAdd），
            // 漏掉就只落 bbox，重进项目关键点全没了
            ...(ann.keypoints ? { keypoints: ann.keypoints } : {}),
          });
        }
        break;
      }
      case 'undo':
      case 'redo': {
        // 撤销/重做的同步由 _runUndoRedo 统一负责。它必须在命令执行之前抓场景快照，
        // 才能用差集分清「这次动过的」与「本来就没形状的」。这里不做第二次同步。
        break;
      }
      case 'group': {
        // 组合关系要落盘。先给引擎的 Group 盖 groupId，再按场景图重算各标注的 groupId。
        // GroupCommand / UngroupCommand 都复用同一个 Group 对象，这个 attr 因此能穿过
        // undo/redo，重做回组合时 groupId 会原样回来，不会每次换一个新 ID。
        const detail = eventData.detail as { groupId?: string } | undefined;
        const node = detail?.groupId ? _findShapeById(detail.groupId) : null;
        if (node) node.setAttr('groupId', crypto.randomUUID());
        _writeSceneToStore();
        break;
      }
      case 'ungroup': {
        // 子形状回到父容器，groupPathOf 找不到对应的用户组 → 各标注的 groupId 被清空/缩短
        _writeSceneToStore();
        break;
      }
      case 'vertexSelect': {
        // 画布上那个红色选中点 → 详情面板「跳转」的目标
        const { shapeId, vertexIndex } = eventData.detail;
        vertexSelection.value = shapeId ? { shapeId, vertexIndex } : null;
        break;
      }
      default:
        // 未处理的事件类型（zIndexChange / hoverChange …）留痕，
        // 下次漏接持久化时是响的，而不是静默丢失。
        console.debug('[workspace] 未处理的场景事件:', eventData.type);
    }
  });

  // ── 画布选中 → store 选中 ──
  s.on('selectionChange', (e: any) => {
    // 面板同步推进中的回声：store 已是目标集，事件只是确认，不必再解析一遍
    if (_pushingSelection) return;
    const selected: ReadonlySet<string> = (e?.data as any)?.selectedIds ?? new Set<string>();
    // 一次遍历建 id 表：逐条 _findShapeById 是全场景 walk，选中几百条时是平方级开销
    const byId = new Map<string, any>();
    if (selected.size > 0) {
      s.walk((node: any) => {
        const id = String(node._id);
        if (!byId.has(id)) byId.set(id, node);
      });
    }
    const locked = store.lockedAnnotationIds;
    const ids = new Set<string>();
    for (const sid of selected) {
      // 选中一个用户组 = 选中它的全部成员标注（与点击命中一致）；
      // 编辑态里选中 pose 的 bbox / 关键点，同样归到那条 pose，面板才不会跟着空白
      for (const { annId } of eventTargets(byId.get(sid))) {
        // 整组选中会把锁定成员一起带进来，画布不把锁定标注当可选中对象
        if (!locked.has(annId)) ids.add(annId);
      }
    }
    // 先比对再写：反过来的同步走 watch（下一次 flush 才跑），只有相等时收手才不会打转
    if (_sameIdSet(ids, store.selectedAnnotationIds)) return;
    // 画布主动报的事件一律照实覆盖：推送回声已由 _pushingSelection 按时间段挡掉，
    // 再按内容猜回声会把「真点击恰好等于推送结果」误判成回声（点 A 抹不掉面板里的锁定 B）
    store.setSelection(ids);
  });

  // 如果项目已加载完成（loadProject 先于容器就绪），立即加载图片
  if (projectLoaded.value && store.images.length > 0) {
    loadImage(store.currentImageIndex);
  }
}

// ── Undo/Redo 后同步 ──

/** 场景里当前的标注 id 集合（撤销前后各抓一次，差集就是「这次动过的」） */
function _annotationIdsInScene(): Set<string> {
  const ids = new Set<string>();
  engineShapeLayer?.walk((node: any) => {
    const annId = node.getAttr?.('annotationId') as string | undefined;
    if (annId) ids.add(annId);
  });
  return ids;
}

/**
 * 场景里每条标注的当前值，按 id 索引。
 *
 * 业务字段取节点上的 payload（见 `setAnnotationMeta`），几何从节点现读。
 * 所以「删掉再撤销回来」的标注连 locked / hidden / fromPredict 一起原样回来。
 * `groupId` 由场景结构现算（`groupPathOf`）：组合 / 解组 / 它们的撤销重做都靠它。
 */
function _annotationsInScene(): Map<string, Annotation> {
  const live = new Map<string, Annotation>();
  engineShapeLayer?.walk((node: any) => {
    const annId = node.getAttr?.('annotationId') as string | undefined;
    if (!annId || live.has(annId)) return;
    const ann = _shapeToAnnotation(node);
    if (ann) live.set(annId, { ...ann, groupId: groupPathOf(node) });
  });
  return live;
}

/** 取当前图片的标注记录 */
function _currentRecord() {
  const filename = store.images[store.currentImageIndex];
  return filename ? (store.records.find(r => r.imageFilename === filename) ?? null) : null;
}

/**
 * 把场景写回 store，不动 membership。
 *
 * 组合 / 解组走这条：它们只改分组关系，不增删标注。没有形状的记录一概不动。
 * 那些是几何非法、转不成形状的，与本次操作无关，动它们就是静默毁数据。
 */
function _writeSceneToStore() {
  const record = _currentRecord();
  if (!record) return;
  const live = _annotationsInScene();
  record.annotations = record.annotations.map(prev => live.get(prev.id) ?? prev);
  store.saveRecords();
}

/**
 * 跑一次撤销/重做，并把场景同步回 store。
 *
 * 必须在命令执行之前抓场景快照：引擎命令只改场景、不动 store，
 * 事后才知道「哪些 id 被动过」就只剩推断一条路。
 *
 * membership 按差集处理，而不是「引擎里没形状就删」。那种推断会把
 * 「本来就没建出形状」的记录连同 id 一起抹掉，一次 Ctrl+Z 就永久丢数据，
 * 是历史上数据损坏的高发点。差集只认这一次真正加进 / 移出场景的那些 id。
 *
 * @param action 真正执行的撤销或重做
 */
function _runUndoRedo(action: () => boolean) {
  diag.run('undoRedo', () => {
    const before = _annotationIdsInScene();
    if (!action()) return;

    const record = _currentRecord();
    if (!record) return;
    const live = _annotationsInScene();

    const merged: Annotation[] = [];
    const ids = new Set<string>();
    for (const prev of record.annotations) {
      ids.add(prev.id);
      const now = live.get(prev.id);
      if (now) {
        merged.push(now); // 还在场景里：几何与业务字段以场景为准
        continue;
      }
      // 场景里没有它。只有「本次操作之前还在」才算删掉；
      // 本来就没形状的记录与本次操作无关，必须原样留住。
      if (before.has(prev.id)) {
        console.debug('[workspace] undo 同步：该标注已随本次操作离开场景', prev.id);
      } else {
        merged.push(prev);
      }
    }
    // 本次操作加回来的（典型：撤销一次删除），payload 连业务字段一起回来
    for (const [id, ann] of live) if (!before.has(id) && !ids.has(id)) merged.push(ann);

    record.annotations = merged;
    store.saveRecords();
  });
}

// ── store → 引擎（面板侧变更的回推） ──

/**
 * 面板 → 画布批量推进中：期间的 selectionChange 是回声，处理器直接跳过。
 *
 * 回声只能按时间段挡，不能按内容猜：锁定项进不了画布选中集，推送的回声与
 * 「真点击恰好选中了同一批未锁定项」内容完全相同，按内容比会把后者也吞掉
 * （面板选 {A, B(锁)} 时点 A，B 抹不掉）。推进是同步的，标志不会误吞真实用户事件。
 */
let _pushingSelection = false;

/**
 * store 选中 → 画布选中（面板点选时画布要跟着亮）。
 *
 * 判定标准（详见 Group 选中的不变量）：
 * 1. 一致：列表高亮的标注集必须等于画布选中所覆盖的标注集。
 * 2. 整体优先：选中集恰好是某个组的全部成员 → 就是那个组（一个框、一次拖动、一次删除）。
 * 3. 不改写意图：画布已经能表达这批标注就不动。编辑态里框选两个子形状后
 *    仍然停在这一层，不会被「归并成整组」踢出去。
 * 4. 要更细粒度 → 编辑边界取能装下它们的最深组，这样每一层都够得着。
 *
 * 与下面的 selectionChange 反向同步成对；两边都先比对再写，才不会互相触发打转。
 */
function _syncSelectionToEngine(ids: ReadonlySet<string>) {
  const s = engine.stage.value;
  const sel = s?.getSelectionManager();
  if (!sel || !engineShapeLayer) return;

  // 不进引擎选中集就没有句柄，也就不必在每次拖拽里逐个挡。
  // 锁定项只留在面板选中集里，画布侧永远选不中它们。
  const locked = store.lockedAnnotationIds;
  const editable = new Set([...ids].filter(id => !locked.has(id)));

  // 3. 画布已经在表达这批标注 → 收手。按标注比而不是按节点比：
  //    「编辑 A、选中 a1+a2」与「选中 A」覆盖的是同一批标注，但用户的意思不同，
  //    后者是列表上浮得到的，前者是编辑态里框选得到的，都不能被对方顶掉。
  if (
    _sameIdSet(
      editable,
      coveredAnnotationIds(engineShapeLayer, sel.selectedIds, sel.editingGroupId),
    )
  )
    return;

  // 一次遍历建 annotationId 表：逐条 walk 找形状在几百条选中时是平方级开销
  const nodeIndex = buildAnnotationNodeIndex(engineShapeLayer);
  const shapes = [...editable].map(id => nodeIndex.get(id)).filter((n): n is Node => !!n);

  // 用户想选中的那个东西（整组 / 单条）
  const node = exactSelectionNode(editable, engineShapeLayer);

  // 4. 编辑边界 = 直接包含它的那个组。选中 a1（在 A 里）就要编辑 A，
  //    才能让 a1 成为选中单位；否则 selectionUnitOf 只会把它折回整组。
  const owner = node ? userGroupOf(node) : commonEditGroup(shapes);
  const editingGid = owner ? String(owner._id) : null;

  const want = new Set<string>();
  if (node) {
    want.add(String(node._id));
  } else {
    for (const sh of shapes) want.add(String(selectionUnitOf(sh, editingGid)._id));
  }

  if (_sameIdSet(want, sel.selectedIds) && (sel.editingGroupId ?? null) === editingGid) return;

  if (editingGid) sel.enterEditMode(editingGid);
  else sel.exitEditMode();
  // 整体替换只发一个事件；推进期间屏蔽回声，store 这边已经是目标集
  _pushingSelection = true;
  try {
    sel.replaceSelection(want);
  } finally {
    _pushingSelection = false;
  }
  s?.batchDraw();
}

// 选中集变化才推；撤销/重做只动受影响的形状，选中集本身不受影响
watch(
  () => store.selectedAnnotationIds,
  ids => _syncSelectionToEngine(ids),
);

// Agent 的工具直接动 store 里的记录，画布不会自己发现，数一上去就整份重画
watch(
  () => store.annotationsEpoch,
  () => rebuildAnnotationsOnCanvas(),
);

// 工具要求切图时走这条：它自己换不动画布，selectImage 那条路才带得动加载。
watch(
  () => agentStore.lastOpenImage,
  index => {
    if (index === null) return;
    agentStore.lastOpenImage = null;
    selectImage(index);
  },
);

// 撤销栈也只认画布那条路。Agent 动过手就按前后差异登记一条反操作。
// 撤销是按图分栈的：命令落进它写入的那张图的栈，不然就成了「在 A 图上撤掉 B 图的改动」。
// 一张图一条整份替换命令，一轮里同一张图的几件工具合成一步。
// 画布这边按 id 精确同步，不整份重画。整份重画会把这张图的撤销栈一起作废。
watch(
  () => agentStore.lastEdit,
  edits => {
    if (!edits?.length) return;
    agentStore.lastEdit = null;
    for (const e of mergeChanges(edits)) {
      if (e.filename !== engineShapesOf) {
        // 不在画布上的那张：寄存的形状已经和记录对不上，下次切进去重建
        _invalidateParked(e.filename);
      } else {
        const afterIds = new Set(e.after.map(a => a.id));
        for (const ann of e.before) if (!afterIds.has(ann.id)) _removeShapeFromEngine(ann.id);
        for (const ann of e.after) _syncAnnotationToEngine(ann.id);
      }
      const cmd = new RecordAnnotationsCommand(
        'agent',
        e.filename,
        e.before,
        e.after,
        _writeRecordAnnotations,
      );
      const index = store.images.indexOf(e.filename);
      if (index >= 0) undo.managerAt(index).pushUndo(cmd);
      else undo.pushUndo(cmd);
    }
  },
);

/**
 * 按 annotationId 递归找形状。
 *
 * 必须递归：形状可能被包进用户 Group（Ctrl+G）。只在 layer 顶层找的话，
 * 组内的标注会「改不动、删不掉」，重建时还会被再挂一份到顶层变成重复形状。
 */
function _findShapeByAnnotationId(annId: string): any {
  if (!engineShapeLayer) return null;
  let found: any = null;
  engineShapeLayer.walk((node: any) => {
    if (!found && node.getAttr?.('annotationId') === annId) found = node;
  });
  return found;
}

/** 从引擎场景图中移除某个标注对应的形状（面板删除标注时用） */
/**
 * 节点被删掉后同步 store，删除语义的唯一落地点。
 *
 * 计划由 {@link removalPlan} 给：pose 的关键点只空掉自己那个槽位，其余删整条。
 * 锁定的标注不删：引擎已经把节点摘了，这里按 store 重建回来，否则看着删掉了、
 * 切图或重载又复活。真正会改 store 才入撤销栈。锁住的删除不该占用一步撤销。
 */
function _applyRemoval(shapeIds: string[]) {
  // 删除的可撤销性由引擎的 RemoveShapeCommand 负责，这里只把结果投影到 store
  const byId = _shapeIdIndex();
  const annById = new Map(store.currentAnnotations.map(a => [a.id, a]));
  const toDelete: string[] = [];
  for (const sid of shapeIds) {
    const shape = byId.get(sid);
    if (!shape) continue;
    const plan = removalPlan(shape);
    if (!plan) continue;

    if (plan.kind === 'keypoint') {
      const pose = store.currentAnnotations.find(a => a.id === plan.annId);
      if (!pose?.keypoints) continue;
      store.updateAnnotation(plan.annId, {
        keypoints: pose.keypoints.map((k, i) => (i === plan.index ? null : k)),
      });
      continue;
    }

    for (const annId of plan.annIds) {
      const ann = annById.get(annId);
      if (ann?.locked) {
        // 理论上到不了这里：deleteSelected 会跳过自身只读、以及含只读成员的单位
        // （见 PointerMode）。真到了也必须留住记录。形状没了还能靠下次全量
        // 同步重建，记录没了就是永久丢数据。
        console.warn('[workspace] 只读标注出现在删除计划里，已保留记录:', annId);
        continue;
      }
      toDelete.push(annId);
    }
  }
  // 一次删除：逐条 deleteAnnotation 每条都付一轮响应式通知和保存调度，几百条时是秒级
  if (toDelete.length) store.deleteAnnotations(toDelete);
}

function _removeShapeFromEngine(annId: string) {
  const shape = _findShapeByAnnotationId(annId);
  if (!shape) return;
  let parent = shape.parent;
  shape.remove();
  // 组里最后一个成员被摘掉时，空组一路退场。否则场景里会留下一个看不见的容器，
  // 嵌套组还会留下空外壳。要往上走：内层组空了被移除后，外层组可能也跟着空了。
  while (isUserGroup(parent) && parent.getChildren().length === 0) {
    const next = parent.parent;
    parent.remove();
    parent = next;
  }
}

/**
 * 一批同步共用的查找表。
 *
 * `currentAnnotations.find` 与 `layer.walk` 都是线性的，逐条同步就把一次刷新放大成
 * O(M·N)；建一次表（O(N+S)）后每条降到 O(1)。表是建表时刻的快照，所以同一批里一个
 * 标注只同步一次。走了重建分支的话，表里留的是刚被摘掉的旧节点。
 */
interface LabelSyncIndex {
  anns: Map<string, Annotation>;
  nodes: Map<string, any>;
}

function _buildLabelSyncIndex(): LabelSyncIndex {
  const anns = new Map<string, Annotation>();
  // 取第一条，与 currentAnnotations.find 对齐：id 重复时两边必须挑同一个对象
  for (const a of store.currentAnnotations) {
    if (!anns.has(a.id)) anns.set(a.id, a);
  }
  return { anns, nodes: buildAnnotationNodeIndex(engineShapeLayer) };
}

/**
 * 把单条 store 标注重建为引擎形状（存在则替换）。
 * 面板改点数/坐标/关键点后调用。否则 store 与画布分叉，
 * 下一次 undo 合并时会用画布上的旧几何覆盖面板里刚改的值。
 * 直接 layer.add/remove，不经过工具，因此不会触发 shapeAdd/shapeChange 事件（无回环）。
 *
 * 走 attachShapes 而不是直接 add：形状带 groupPath 时要落回它原来的用户组（含嵌套），
 * 否则面板改一次坐标，组内标注就「掉」出组。
 */
function _syncAnnotationToEngine(annId: string, index?: LabelSyncIndex) {
  // 先取一次：闭包里再读 module 级 let，类型收窄会丢
  const layer = engineShapeLayer;
  if (!layer) return;
  diag.run('syncOne', () => {
    _invalidateKeypointHoverCache();
    const ann = index
      ? index.anns.get(annId)
      : store.currentAnnotations.find(a => a.id === annId);
    const labels = store.config?.labels ?? [];
    const existing = index ? index.nodes.get(annId) : _findShapeByAnnotationId(annId);

    // 优先就地更新：撤销栈里的命令持有这个节点（MoveShapeCommand 存的就是它的顶点），
    // 换掉它之后那些命令就全指向死节点，之后的 undo 一步步落空。
    // 只有类型变了、或形状不在标注该在的组里（挪组要走 attachShapes）才退回重建。
    if (
      ann &&
      existing &&
      groupPathOf(existing) === ann.groupId &&
      applyAnnotationToShape(existing, ann, labels)
    ) {
      engine.stage.value?.batchDraw();
      return;
    }

    existing?.remove();
    if (ann) {
      const next = annotationToShape(ann, labels);
      if (next) {
        attachShapes(layer, [next]);
      } else
        console.warn(
          '[workspace] 标注无法转成形状（将不可见）:',
          ann.id,
          ann.annotationType,
          ann.points.length,
        );
    }
    engine.stage.value?.batchDraw();
  });
}

/**
 * 画出当前悬浮关键点的光晕。
 *
 * 只在 postRender 叠加一层，不改节点本身。改 radius/描边会写进场景，
 * 撤销合并时会被当成几何变更写回 store。
 */
function _drawKeypointGlow(ctx: CanvasRenderingContext2D, scale: number) {
  const hk = hoveredKp.value;
  if (!hk) return;
  const grp = _findShapeByAnnotationId(hk.annId);
  if (!grp || !poseTool?.isPoseGroup(grp)) return;
  const pt = (grp.getChildren?.() ?? []).find((c: any) => c.getAttr?.('keypointIndex') === hk.idx);
  if (!pt) return;
  const pos = pt.getAbsolutePosition();
  const r = 12 / scale;
  ctx.beginPath();
  ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(137, 180, 250, 0.22)';
  ctx.fill();
  ctx.lineWidth = 2.5 / scale;
  ctx.strokeStyle = '#89b4fa';
  ctx.stroke();
}

/**
 * 画出详情面板顶点行当前悬浮的那个顶点的光晕。
 *
 * 与关键点光晕同一条路：只在 postRender 叠加，不碰节点本身，
 * 否则改 radius/描边会被写进场景，撤销合并时当成几何变更回写 store。
 * 坐标直接取 store 的 `points[idx]`。顶点的业务真相就在那里，
 * 不必再去场景图里认哪个节点是哪个角。
 */
function _drawPointGlow(ctx: CanvasRenderingContext2D, scale: number) {
  const hp = hoveredPoint.value;
  if (!hp) return;
  const ann = store.currentAnnotations.find(a => a.id === hp.annId);
  const pt = ann?.points?.[hp.idx];
  if (!pt) return;
  const r = 10 / scale;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(137, 180, 250, 0.22)';
  ctx.fill();
  ctx.lineWidth = 2.5 / scale;
  ctx.strokeStyle = '#89b4fa';
  ctx.stroke();
}

// ── Shape ↔ Annotation 转换辅助 ──

/** 两个 ID 集合是否完全相同（选中双向同步用它决定要不要写，避免互相触发） */
function _sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function _findShapeById(id: string): any {
  const s = engine.stage.value;
  if (!s) return null;
  let found: any = null;
  s.walk((node: any) => {
    if (!found && String(node._id) === id) found = node;
  });
  return found;
}

/**
 * 一次遍历建 _id → 节点表。批量事件（几百条一起移动 / 删除）逐条 walk 找 id
 * 是平方级开销；前序先命中的算数，与 _findShapeById 口径一致。
 * 表是建表时刻的快照，同一批里节点被摘掉后不能再拿它当事件源。
 */
function _shapeIdIndex(): Map<string, any> {
  const index = new Map<string, any>();
  engine.stage.value?.walk((node: any) => {
    const id = String(node._id);
    if (!index.has(id)) index.set(id, node);
  });
  return index;
}

function _shapeToAnnotation(shape: any): Annotation | null {
  if (!shape) return null;
  return shapeToAnnotation(shape, store.config?.labels ?? []);
}

/**
 * 将高清图片加载到引擎 Stage（背景图层）。
 * 调用时机：loadImage 完成后，img 已就绪。
 */
/**
 * 切走的图把形状寄存在这里（按文件名），切回来原样挂回。
 *
 * 撤销栈里的命令持有形状对象：`MoveShapeCommand` 存的就是那条 Shape 的点，
 * `AddShapeCommand` 存的是那条 Shape 本身。切图时把形状销毁，等于把那张图的
 * 撤销历史同时作废：切回去按 Ctrl+Z，命令改的是一批已经摘下来的节点，什么都不发生。
 * 寄存而不是销毁，命令手上的对象就一直是活的。
 */
const parkedShapes = new Map<string, any[]>();

/** 引擎里当前挂着的是哪张图的形状（null = 还没载入过） */
let engineShapesOf: string | null = null;

/** 这张图寄存的形状已经和记录对不上（记录被跨图写过），下次进来重建而不是挂回旧节点 */
function _invalidateParked(filename: string) {
  parkedShapes.delete(filename);
}

function _loadImageToEngine(img: HTMLImageElement, filename: string) {
  const s = engine.stage.value;
  if (!s || !engineShapeLayer) return;

  // 上一张图的形状寄存起来。就算一张都没有也要留个空位，
  // 否则切回来会走重建，那张图的撤销栈照样作废
  const oldShapes = engineShapeLayer.getChildren().filter((c: any) => c.name?.() !== 'background');
  if (engineShapesOf !== null) parkedShapes.set(engineShapesOf, oldShapes);
  for (const shape of oldShapes) shape.remove();
  engineShapesOf = filename;

  // 使用 Stage 内置背景图 API
  s.setBackgroundImage(img);

  // 先修复全部记录里历史退化的 OBB，再转换（否则按 polygon 建出普通多边形）
  if (_promoteLegacyObb()) {
    store.saveRecords();
    // 记录被成批改写过，寄存的形状一律过期。这次是首次迁移，只影响当前这一批
    parkedShapes.clear();
    parkedShapes.set(filename, []);
  }

  // 这张图有寄存的形状就原样挂回；没有才从 store 重建
  const parked = parkedShapes.get(filename);
  if (parked) {
    for (const node of parked) engineShapeLayer.add(node);
    parkedShapes.delete(filename);
  } else {
    _syncAnnotationsToEngine();
  }

  // 适配视口
  s.fitBackground();
  s.batchDraw();
}

/**
 * 修复历史数据：迁移期被误存为 polygon 的 OBB。
 *
 * 背景：旧桥接用 `instanceof Polygon` 分派，而 OBB 继承 Polygon，导致 OBB 在创建那一刻
 * 就被写成 annotationType:'polygon'，重进项目按 polygon 还原成普通多边形、失去旋转 handle。
 *
 * 只在 task === 'obb' 时提升。该任务的工具槽位只有 ['obb']（见 TASK_TOOLS），
 * 没有多边形工具，因此 4 点 polygon 必然是退化的 OBB，判定无歧义。
 * segment 任务以 polygon 为主工具、other 任务两种工具并存，都存在真四边形，一律不动。
 *
 * 导出不受影响：Rust 的 YOLO/COCO 把 "polygon" 与 "obb" 放在同一个 match 臂，
 * 几何字节完全相同；仅 CSV/JSON 的 annotationType 标签由 polygon 变回 obb（即修复本身）。
 *
 * @returns 是否有记录被改写（调用方据此决定是否落盘一次）
 */
function _promoteLegacyObb(): boolean {
  if (store.config?.task !== 'obb') return false;

  let changed = false;
  // 遍历全部记录：导出与统计（exportTaskMismatchWarning）都是全库扫描，
  // 只改当前图片会让「切过图才修好」的表现不可预期。
  // saveRecords() 只落当前图片，所以目录里残留的旧文件由下次打开该项目时逐个补写。
  for (const record of store.records) {
    for (const ann of record.annotations) {
      if (ann.annotationType === 'polygon' && ann.points.length === 4) {
        ann.annotationType = 'obb';
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * 从 store.currentAnnotations 同步标注形状到引擎场景图。
 * 每次切换图片后调用。
 *
 * 缺失的形状统一交给 attachShapes 挂载，由它按 groupId 里的路径把形状挂回原来的用户组（含嵌套）。
 */
/**
 * 画布侧的关键点 hover：在 Stage 上挂一个 mousemove，按距离算最近的关键点。
 *
 * 不走命中测试。命中只在指针正好压在点上才成立，而且目标解析跟当前工具走；
 * 自己按距离判，指针工具选中 pose、pose 工具进编辑态两种情况下行为一致，
 * 命中圈还能做成屏幕恒定大小（除以 viewport scale）。
 * 只认「面板正在展示的那条姿态」，扫到别的 pose 的点不会让列表乱跳。
 *
 * 热路径成本契约（hover 是全应用最高频的交互）：
 *  - 不做延时防抖。hover 要的就是即时反馈，延时只让高亮慢半拍，一点计算都省不下来。
 *  - 一帧最多一次解析：InputManager 的 _processMove 已经按 rAF 合并了 mousemove，
 *    这里不再叠一层（多一层就多一帧延迟）。
 *  - 几何走缓存，不在每帧全场景 walk 找 pose 组，那是这里唯一新增的每帧成本。
 *    只缓存节点引用不缓存坐标：拖动 pose 时坐标会变，节点的 getAbsolutePosition() 才准。
 *  - 重绘本身不是新增成本：指针/pose 工具的 mousemove 本来每帧就会 requestRender()。
 */
type KpHoverCache = { annId: string; grp: any; points: { idx: number; node: any }[] };
let kpHoverCache: KpHoverCache | null = null;

/** 标注重建后失效：旧节点已经从场景图上摘掉，再读就是孤儿 */
function _invalidateKeypointHoverCache() {
  kpHoverCache = null;
}

function _keypointHoverCache(annId: string): KpHoverCache | null {
  if (kpHoverCache?.annId === annId) return kpHoverCache;
  kpHoverCache = null;
  const grp = _findShapeByAnnotationId(annId);
  if (!grp || !poseTool?.isPoseGroup(grp)) return null;
  const points: { idx: number; node: any }[] = [];
  for (const node of grp.getChildren?.() ?? []) {
    const idx = node.getAttr?.('keypointIndex');
    if (typeof idx === 'number') points.push({ idx, node });
  }
  kpHoverCache = { annId, grp, points };
  return kpHoverCache;
}

/**
 * 关键点联动两个方向的门槛不一样：
 *
 *  - 画布 → 列表：只在编辑态。选中矩形只是「看看」，鼠标扫过骨骼点是被动暴露，
 *    不该抢注意力，也不该让列表自己跳。逐点作业时（编辑态）才需要这种对照。
 *  - 列表 → 画布：选中即可。用户已经明确指着某一行了，点亮对应的点就是他要的反馈，
 *    是主动意图，不存在抢注意力的问题。
 */
function _kpCanvasHoverEnabled(annId: string): boolean {
  const cache = _keypointHoverCache(annId);
  const gid = engine.stage.value?.getSelectionManager()?.editingGroupId;
  return !!cache && !!gid && String(cache.grp._id) === gid;
}

/** 列表 → 画布：只要画布上认得出这个 pose 组就行（面板能显示它就说明它被选中了） */
function _kpPanelHoverEnabled(annId: string): boolean {
  return !!_keypointHoverCache(annId);
}

function _resolveHoveredKeypoint(world: { x: number; y: number } | null) {
  const ann = store.selectedPoseAnnotation;
  const s = engine.stage.value;
  if (!ann || !world || !s || !_kpCanvasHoverEnabled(ann.id)) {
    setHoveredKp(null);
    return;
  }
  const hitR = 14 / (s.viewport.scale || 1);
  let best: number | null = null;
  let bestD = hitR;
  for (const { idx, node } of _keypointHoverCache(ann.id)!.points) {
    const pos = node.getAbsolutePosition();
    const d = Math.hypot(pos.x - world.x, pos.y - world.y);
    if (d < bestD) {
      bestD = d;
      best = idx;
    }
  }
  setHoveredKp(best === null ? null : { annId: ann.id, idx: best, from: 'canvas' });
}

/**
 * 画布 mousemove 的唯一入口：顺带喂工具栏坐标读数和关键点悬浮。
 *
 * 合成一个处理器而不是各挂各的。引擎每次移动只发一个事件，
 * 拆成两个监听就要各自解析一遍 worldPos，还得各自记得 off 掉。
 */
function onCanvasPointerMove(e: any) {
  const w = e?.worldPos;
  mousePos.value = w ? { x: w.x, y: w.y } : null;
  _resolveHoveredKeypoint(w ? { x: w.x, y: w.y } : null);
}

function _trackKeypointHover() {
  const s = engine.stage.value;
  if (!s || kpHoverBoundStage === s) return;
  kpHoverBoundStage = s;
  s.on('mousemove', onCanvasPointerMove);
  // 选中对象一变就收掉光晕：不等下一次 mousemove，否则切走之后残影会挂到下一次移动为止
  kpHoverSelStop = watch(
    () => store.selectedPoseAnnotation,
    () => setHoveredKp(null),
  );
}

let kpHoverBoundStage: unknown = null;
let kpHoverSelStop: (() => void) | null = null;
/** addPostRender 注册的叠加层注销函数（网格 + 骨架线/光晕） */
let offOverlays: Array<() => void> = [];

/**
 * 把 store 的标注列表整体投影到引擎：补出缺形状的，摘掉多出来的。
 *
 * 必须是双向的。整表写入（预测回填、粘贴）之后画布上会残留上一版的形状，
 * 只加不删的话，紧接着的 `_reconcileAfterUndoRedo` 会按「引擎里多出来的 = redo 新建」
 * 把它们捡回 store，表现就是「预测之后怎么撤都撤不掉」。
 */
function _syncAnnotationsToEngine() {
  // 先取一次：闭包里再读 module 级 let，类型收窄会丢
  const layer = engineShapeLayer;
  if (!layer) return;
  diag.run('syncAll', () => {
    _invalidateKeypointHoverCache();
    const labels = store.config?.labels ?? [];
    const annotations = store.currentAnnotations;
    const alive = new Set(annotations.map(a => a.id));

    // 1) 引擎里有、store 里没有的 → 上一版残留，摘掉（连同因此变空的用户组）
    const stale = new Set<string>();
    layer.walk((node: any) => {
      const annId = node.getAttr?.('annotationId') as string | undefined;
      if (annId && !alive.has(annId)) stale.add(annId);
    });
    for (const annId of stale) _removeShapeFromEngine(annId);

    // 2) store 里有、引擎里没有的 → 补出
    const pending: any[] = [];
    for (const ann of annotations) {
      if (_findShapeByAnnotationId(ann.id)) continue;

      const shape = annotationToShape(ann, labels);
      if (shape) {
        pending.push(shape);
      } else {
        // 静默跳过 = 该标注在画布上不存在 → 任何一次 undo 合并都可能把它从记录里抹掉
        console.warn(
          '[workspace] 标注无法转成引擎形状:',
          ann.id,
          ann.annotationType,
          ann.points.length,
        );
      }
    }

    attachShapes(layer, pending);
    engine.stage.value?.batchDraw();
  });
}

// ===================== 绘图工具双向同步（引擎） =====================

/**
 * store → 引擎：用户通过快捷键/面板切换工具时，同步到引擎 ToolManager
 * 固定尺寸工具顺带把当前预设一起下发（setActive(name, config) 内部会调 setConfig）。
 */
watch(
  () => store.activeDrawTool,
  (newTool: string) => {
    if (newTool && engine.stage.value) {
      engine.setActiveTool(newTool, isFixedTool(newTool) ? fixedToolConfig(newTool) : undefined);
    }
  },
  { immediate: true },
);

/**
 * Phase 3.1：Toolbar 改动预设 → 实时推给引擎里的固定工具实例。
 * deep 是必需的：updateFixedSettings 走的是 Object.assign 原地改字段。
 */
watch(fixedDrawSettings, pushFixedToolConfig, { deep: true });

/**
 * 工具列表变化时，确保当前工具在可用列表中。
 */
watch(
  tools,
  newTools => {
    const current = store.activeDrawTool as DrawTool;
    const available = newTools.map(t => t.tool);
    if (!available.includes(current)) {
      const fallback = available[0] || 'rectangle';
      store.activeDrawTool = fallback;
    }
  },
  { immediate: true },
);

// ===================== 图片加载流水线 =====================

/**
 * 加载项目入口，onMounted 时调用。
 *
 * 流程：store.loadProject → 初始化 canvas 尺寸 → 加载首张图片。
 * loadProject 内部会按文件名恢复上次浏览的位置（找不到才退回索引），
 * 所以 loadImage 的 index 就是上次那张。
 */
async function loadProject() {
  const projectId = route.params.id as string;
  loading.value = true;
  try {
    await tauri.touchProject(projectId);
    const restore = await store.loadProject(projectId);
    projectLoaded.value = true;
    // 记忆里那张图被外部删掉了：如实说一声，别让用户以为是自己记错了
    if (restore.missingImage) {
      toast.info(
        t('workspace.imageGone', { file: restore.missingImage, index: restore.imageIndex + 1 }),
      );
    }
    await nextTick();
    // 引擎：如果已初始化，立即加载图片
    if (engine.stage.value && store.images.length > 0) {
      await loadImage(store.currentImageIndex);
    }
  } catch (e: any) {
    const msg = String(e);
    console.error('Failed to load project:', msg);
    if (msg.includes('Directory does not exist')) {
      toast.error(t('workspace.imageDirMissing', { dir: store.config?.imageDir || '' }));
    } else {
      toast.error(t('workspace.loadProjectError', { error: msg }));
    }
  }
  loading.value = false;
}

/**
 * 加载第 index 张图到画布，所有图片导航的最终入口。
 *
 * 三条触发路径：
 * 1. loadProject → loadImage(恢复上次位置)
 * 2. handleKeyDown(A/D) → goToPrev/NextImage → loadImage
 * 3. selectImage(列表点击) → loadImage
 *
 * 数据流：`convertFileSrc` 让浏览器直接从磁盘取图 → engine setBackgroundImage → draw；
 * 拿不到才退回 IPC 传字节（见 `_loadImage`）。走 asset 协议时整条路径上没有 IPC 搬字节。
 * 那一段实测占了加载的三分之二。
 *
 * 竞态防护：loadId 计数器在每个异步点之后检查 `thisLoad !== loadId`，
 * 确保快速翻图时只有最后一次加载会写入 canvas 和 record。
 *
 * 外面套一层计时：这条路径就是切图体感的全部来源。
 *
 * @param index - 图片在 store.images 中的索引
 */
async function loadImage(index: number) {
  await diag.runAsync('loadImage', () => _loadImage(index));
}

/**
 * 让浏览器取图并解码。
 *
 * 失败返回 null 而不是抛错。asset 协议没生效时，调用方好退回 IPC 传字节的老路。
 */
function decodeImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function _loadImage(index: number) {
  if (!store.config) return;
  const filename = store.images[index];
  if (!filename) return;
  store.goToImage(index);

  const fullPath = store.config.imageDir + '/' + filename;
  const thisLoad = ++loadId;
  try {
    // 优先让浏览器直接从磁盘取（asset 协议）：没有 IPC 搬字节那一段。
    // 实测那条 IPC 占了整条路径的三分之二（348ms / 529ms），是「切图慢」的主因。
    let loaded = await diag.runAsync('loadImage.decode', () =>
      decodeImage(convertFileSrc(fullPath)),
    );

    if (!loaded) {
      // asset 协议不可用（配置未生效等）→ 退回 IPC 传字节，慢但一定能出图
      const bytes = new Uint8Array(
        await diag.runAsync('loadImage.ipc', () => tauri.readImageBytes(fullPath)),
      );
      const objectUrl = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
      loaded = await diag.runAsync('loadImage.decode', () => decodeImage(objectUrl));
      URL.revokeObjectURL(objectUrl);
    }

    // 检查点：取图期间用户可能已翻到其他图
    if (!loaded || thisLoad !== loadId) return;
    const s = engine.stage.value;
    if (!s || !engineShapeLayer) return;
    const img = loaded;

    diag.run('loadImage.engine', () => {
      _loadImageToEngine(img, filename);
      // 换图后上一张的选中框没有形状可挂，留在引擎里就是个看不见的把手。
      // 选中跟着图走，换图就清干净
      s.getSelectionManager()?.clearSelection();

      // 写入图片尺寸到标注记录
      const record = store.getCurrentRecordOrCreate();
      if (record) {
        record.imageWidth = img.naturalWidth;
        record.imageHeight = img.naturalHeight;
      }
    });

    // 后台预取邻近图片
    preload.preloadNeighbors();
  } catch (e) {
    console.error('Failed to load image:', e);
  }
}

// ===================== 全局键盘快捷键调度 =====================

/**
 * Esc 时抢在引擎前面退出「含锁定成员」的组编辑态。
 *
 * 含锁定成员的组不是可整组选中的单位（锁定成员不进画布选中集，见
 * `_syncSelectionToEngine`），但引擎的 `GroupEditor.handleEsc` 不知道业务层的锁定语义，
 * 它会把整组重选回来；store 一变回整组，同步又判定「只选中了子集」把人拽回编辑态，
 * 就再也出不去了。这里先把编辑态退掉，handleEsc 开头那句
 * `if (!isEditingGroup) return false` 就会直接返回，不跟它赛跑。
 *
 * 不含锁定成员的组照旧交给引擎：Esc 后回到整组选中，手感不变。
 */
function _exitUnselectableEditGroup() {
  const sel = engine.stage.value?.getSelectionManager();
  const gid = sel?.editingGroupId;
  if (!sel || !gid) return;
  const members = annotationTargets(_findShapeById(gid));
  const hasLocked = members.some(
    ({ annId }) => store.currentAnnotations.find(a => a.id === annId)?.locked,
  );
  if (hasLocked) sel.exitEditMode();
}

/**
 * 快捷键调度器：将键盘事件分发到对应的业务操作。
 *
 * 设计要点：
 * - 使用 matchShortcut() 做匹配，支持用户自定义快捷键（settings.json）
 * - 每个分支必须 return，防止一个按键触发多个操作
 * - 标注操作（增删改）一律走 patchAnnotation / addAnnotation / removeAnnotation，才能进撤销栈
 * - 最后检查标签自定义快捷键（用户可为每个标签绑定单键）
 */
function handleKeyDown(e: KeyboardEvent) {
  // 任务跑着的图不收按键：蒙版拦得住鼠标，拦不住快捷键
  if (currentImageLocked.value) return;
  // 每次取最新的：重置所有会整体换掉 shortcuts 对象，缓存引用会一直按旧键工作
  const shortcuts = appStore.settings.shortcuts;
  const s = engine.stage.value;

  // 图片多选开着时 Ctrl+A 与 Esc 归选择控制条，这里不能先吃掉
  if (
    store.imageMultiSelect &&
    (matchShortcut(e, shortcuts.selectAll) || matchShortcut(e, shortcuts.escape))
  ) {
    return;
  }

  // 魔法棒的键归工具自己。业务分派器不退让的话，用户在面板里把这些键绑给别的动作，
  // 按一下两边各触发一次
  if (store.activeDrawTool === 'wand' && wandTool) {
    const owned = Object.keys(wandTool.keyBindings).some(c => matchShortcut(e, c));
    if (owned) return;
  }

  // ---- 剪贴板 ----
  if (matchShortcut(e, shortcuts.copy)) {
    store.copySelectedAnnotations();
    return;
  }
  if (matchShortcut(e, shortcuts.paste)) {
    handlePasteAnnotations();
    return;
  }
  if (matchShortcut(e, shortcuts.selectAll)) {
    e.preventDefault();
    store.selectAllAnnotations();
    engine.stage.value?.batchDraw();
    return;
  }

  // ---- 撤销/重做 ----
  if (matchShortcut(e, shortcuts.undo)) {
    // 合并窗口到此为止：接下来的改动一定是新的一步
    _endPatchCoalesce();
    _runUndoRedo(() => undo.undo());
    return;
  }
  if (matchShortcut(e, shortcuts.redo)) {
    _endPatchCoalesce();
    _runUndoRedo(() => undo.redo());
    return;
  }

  // ---- 搜索 ----
  if (matchShortcut(e, shortcuts.toggleSearch)) {
    e.preventDefault();
    store.toggleSearch();
    return;
  }

  // ---- 绘图工具切换（数字键 1-6 → 槽位） ----
  if (e.key >= '1' && e.key <= '6') {
    const slotIndex = parseInt(e.key) - 1;
    const toolDef = tools.value[slotIndex];
    if (toolDef) {
      store.activeDrawTool = toolDef.tool;
    }
    return;
  }

  // ---- 标签切换（Q/E 循环，~ 搜索） ----
  if (matchShortcut(e, shortcuts.prevLabel)) {
    selectPrevLabel();
    return;
  }
  if (matchShortcut(e, shortcuts.nextLabel)) {
    selectNextLabel();
    return;
  }

  // ---- 图片导航（A/D） ----
  // 翻完让图片列表跟上：用户在用键盘连续翻，视野得跟着走
  if (matchShortcut(e, shortcuts.prevImage)) {
    store.goToPrevImage();
    loadImage(store.currentImageIndex);
    store.requestListFollow();
    return;
  }
  if (matchShortcut(e, shortcuts.nextImage)) {
    store.goToNextImage();
    loadImage(store.currentImageIndex);
    store.requestListFollow();
    return;
  }

  // ---- 画布视口控制 ----
  if (matchShortcut(e, shortcuts.fitImage)) {
    if (s) {
      s.fitBackground();
      s.draw();
    }
    return;
  }
  if (matchShortcut(e, shortcuts.centerImage)) {
    if (s) {
      s.fitBackground();
      s.draw();
    }
    return;
  }

  // ---- 标注操作 ----
  if (matchShortcut(e, shortcuts.delete)) {
    // 删除语义统一在引擎：删的是画布上选中的节点，shapeRemove → removalPlan 决定
    // 「删零件」还是「删整条」（pose 的关键点只空槽位，bbox/整条才删标注）。
    // 业务层不抢。抢了就只剩「按标注 id 删」一条语义，删一个关键点会丢掉整条 pose。
    //
    // 这里只兜引擎够不着的一类：store 里选中、画布上却没有对应形状的标注
    // （几何非法转不成形状、同步缺口期留下的脏记录）。有形状的一律交给引擎。
    const orphans = [...store.selectedAnnotationIds].filter(id => {
      const ann = store.currentAnnotations.find(a => a.id === id);
      return !!ann && !ann.locked && !_findShapeByAnnotationId(id);
    });
    if (orphans.length) {
      removeAnnotations(
        'delete-orphans',
        orphans
          .map(id => store.currentAnnotations.find(a => a.id === id))
          .filter((a): a is Annotation => !!a),
      );
    }
    return;
  }
  if (matchShortcut(e, shortcuts.toggleAuxiliary)) {
    e.preventDefault();
    if (s) {
      const current = s.auxiliary.getConfig();
      s.auxiliary.setConfig({ enabled: !current.enabled });
      s.draw();
    }
    return;
  }
  if (matchShortcut(e, shortcuts.labelSearch)) {
    e.preventDefault();
    showLabelSearch.value = true;
    return;
  }
  if (matchShortcut(e, shortcuts.escape)) {
    // 画布那半（取消绘制、退出组编辑）走引擎的 cancel，键位同步见上面的归属表。
    // 这里只清 store 的选中集合：与引擎清的是同一份逻辑状态，两边幂等，
    // 但都不能少。引擎碰不到 store 里没有对应形状的脏 id。
    _exitUnselectableEditGroup();
    store.clearSelection();
    return;
  }
  if (matchShortcut(e, shortcuts.toggleLock)) {
    toggleSelectedLock();
    return;
  }
  if (matchShortcut(e, shortcuts.toggleVisibility)) {
    toggleSelectedVisibility();
    return;
  }
  if (matchShortcut(e, shortcuts.trustSelected)) {
    trustSelected();
    return;
  }
}

// ===================== 派生状态（computed） =====================

const currentImageName = computed(() => store.images[store.currentImageIndex] || '');
const annotationCount = computed(() => store.currentAnnotations.length);

/** 任务类型 → 对应的标注类型 */
const TASK_ANNOTATION_TYPES: Record<string, string[]> = {
  detect: ['rectangle'],
  segment: ['polygon'],
  pose: ['pose'],
  obb: ['obb'],
  other: [],
};

/** 导出时的任务类型不匹配警告（为空表示无问题） */
const exportTaskMismatchWarning = computed(() => {
  const task = store.config?.task || 'other';
  if (task === 'other') return '';
  const allowed = TASK_ANNOTATION_TYPES[task] || [];
  const allAnnotations = store.records.flatMap(r => r.annotations);
  const mismatchedTypes = new Set<string>();
  for (const ann of allAnnotations) {
    if (!allowed.includes(ann.annotationType)) {
      mismatchedTypes.add(ann.annotationType);
    }
  }
  const warnings: string[] = [];
  if (mismatchedTypes.size > 0) {
    warnings.push(
      t('home.create.taskMismatch', {
        task: t(`home.task.${task}`),
        types: [...mismatchedTypes].join(', '),
      }),
    );
  }
  // pose 项目导出到不支持 keypoint 的格式时，提示数据丢失
  if (task === 'pose' && selectedFormat.value === 'voc') {
    const hasKpts = allAnnotations.some(a => a.keypoints && a.keypoints.length > 0);
    if (hasKpts) {
      warnings.push(t('workspace.exportKptLoss'));
    }
  }
  return warnings.join('\n');
});

/**
 * 关键点双向联动的唯一状态：画布悬浮 ↔ 列表悬浮共用一条。
 *
 * 两边都只写它、都只读它，不需要两套方向相反的同步逻辑。
 * 记 annId 而不只是下标：鼠标扫过另一条姿态的点时，面板不该跟着跳。
 */
type HoveredKp = { annId: string; idx: number; from: 'canvas' | 'panel' };
const hoveredKp = ref<HoveredKp | null>(null);

/**
 * 详情面板顶点行的悬浮目标，画布侧据此点亮对应顶点。
 *
 * 与 {@link hoveredKp} 同构但只有一个方向：面板扫行 → 画布高亮。
 * 画布扫点不回传，因为详情面板的行是按业务下标排的，
 * 画布上被组/视口挡住的顶点未必在列表可见范围内，回传只会让列表乱跳。
 */
type HoveredPoint = { annId: string; idx: number };
const hoveredPoint = ref<HoveredPoint | null>(null);

/**
 * 画布上选中的顶点（那个红色高亮点），详情面板「跳转」用它当目标。
 *
 * 和 {@link hoveredPoint} 相反，这条是画布 → 面板。之所以允许：它不是 hover，
 * 不会随鼠标移动回传，也不会自动滚动列表。只在用户点「跳转」时才被读一次，
 * 没有「列表自己乱跳」的反馈回路。
 *
 * 引擎侧的 `vertexSelect` 交互事件负责把它送出来（此前这个状态只活在
 * `VertexEditor` 的字段里，外面看不见）。保留 shapeId 是必须的：换选中对象后
 * 引擎里的选中点可能还挂在上一条标注上，直接用下标会跳到别的多边形的顶点去。
 */
const vertexSelection = ref<{ shapeId: string; vertexIndex: number } | null>(null);

/** 已经按当前选中标注过滤过的下标：不属于这条标注就当没有 */
const selectedVertexIndex = computed<number | null>(() => {
  const sel = vertexSelection.value;
  const ann = store.selectedAnnotation;
  if (!sel || sel.vertexIndex < 0 || !ann) return null;
  const shape = _findShapeById(sel.shapeId);
  return shape?.getAttr('annotationId') === ann.id ? sel.vertexIndex : null;
});

/** 顶点行悬浮 → 画布光晕。`idx < 0` 或 `annId` 为空表示移出，收掉光晕。 */
function setHoveredPointFromPanel(annId: string | null, idx = -1) {
  const next = annId && idx >= 0 ? { annId, idx } : null;
  const cur = hoveredPoint.value;
  if (cur?.annId === next?.annId && cur?.idx === next?.idx) return;
  hoveredPoint.value = next;
  engine.stage.value?.batchDraw();
}

// 换了选中对象就收掉顶点光晕：DetailPanel 的行被卸载时不保证发 mouseleave，
// 不收的话上一条标注的点会一直亮着
watch(
  () => store.selectedAnnotation,
  () => setHoveredPointFromPanel(null),
);

/**
 * 写入悬浮状态并立即重绘。
 *
 * hoveredKp 只是个 ref，画布不会因为 ref 变化自己重画；
 * 漏了这一次 draw() 就会出现「列表高亮了、画布光晕不动」，
 * 上一次画上去的光晕也一直留在画布上，看起来像好几个点同时发亮。
 */
function setHoveredKp(next: HoveredKp | null) {
  const cur = hoveredKp.value;
  if (cur?.annId === next?.annId && cur?.idx === next?.idx && cur?.from === next?.from) return;
  hoveredKp.value = next;
  engine.stage.value?.batchDraw();
}

/**
 * 喂给关键点面板：只回传画布来的悬浮。
 *
 * 列表行自己的高亮本来 CSS 的 :hover 就够了，再回传一次会形成反馈回路：
 * 行 hover → 回传 → watch 触发 scrollIntoView → 列表滚动 → 鼠标落到别的行 → 再 hover → 再滚，
 * 表现就是鼠标在列表上下边缘一蹭，列表自己上下跑。
 */
const hoveredKpIndex = computed(() =>
  hoveredKp.value?.from === 'canvas' ? hoveredKp.value.idx : null,
);

/** 列表行悬浮 → 画布光晕（绘制在 postRender） */
function setHoveredKpFromPanel(idx: number) {
  const ann = store.selectedPoseAnnotation;
  if (idx < 0 || !ann || !_kpPanelHoverEnabled(ann.id)) {
    setHoveredKp(null);
    return;
  }
  setHoveredKp({ annId: ann.id, idx, from: 'panel' });
}

/**
 * 组的业务身份。重建会把节点整批换掉，只有这个对得上。
 * pose 组是整条标注（annotationId），用户组靠自己的 groupId（组合/解组、撤销都复用它）。
 */
function _groupKeyOf(node: any): string | null {
  if (!node) return null;
  const annId = node.getAttr?.('annotationId') as string | undefined;
  if (annId) return `ann:${annId}`;
  const gid = node.getAttr?.('groupId') as string | undefined;
  return gid ? `grp:${gid}` : null;
}

/** 按 {@link _groupKeyOf} 的身份找回重建后的组 */
function _findGroupByKey(key: string): any {
  const sep = key.indexOf(':');
  const kind = key.slice(0, sep);
  const id = key.slice(sep + 1);
  if (kind === 'ann') return _findShapeByAnnotationId(id);
  let found: any = null;
  engineShapeLayer?.walk((n: any) => {
    if (!found && n.getAttr?.('groupId') === id) found = n;
  });
  return found;
}

/** 关键点定义变了 → 该图的 pose 形状按新定义重建（新名字/颜色是新建节点时读的） */
function _rebuildPoseShapes(index?: LabelSyncIndex) {
  if (!engineShapeLayer) return;
  for (const ann of store.currentAnnotations) {
    if (ann.annotationType !== 'pose') continue;
    _syncAnnotationToEngine(ann.id, index);
  }
  engine.stage.value?.batchDraw();
}

/**
 * 把引擎里的 pose Group 读回 store（bbox + keypoints）。
 *
 * 引擎是画布存活期间的权威：关键点放置/删除/可见性都先改场景图，
 * 再用这条路径投影回 store。反过来（直接写 store）会让下一次 undo 合并把它冲掉。
 */
function _syncPoseToStore(annId: string) {
  const ann = _shapeToAnnotation(_findShapeByAnnotationId(annId));
  if (!ann) return;
  store.updateAnnotation(annId, {
    points: ann.points,
    ...(ann.keypoints ? { keypoints: ann.keypoints } : {}),
  });
}

/** 选中 pose 标注对应的引擎 pose Group（不是 pose 组时返回 null） */
function _poseGroupOf(ann: Annotation | null | undefined): any {
  if (!ann) return null;
  const node = _findShapeByAnnotationId(ann.id);
  return node && poseTool?.isPoseGroup(node) ? node : null;
}

/** 切换指定关键点的可见性 (0→1→2→0)。visibility 是三态，不能当布尔翻 */
function toggleKeypointVisibility(kpIndex: number) {
  const ann = store.selectedPoseAnnotation;
  if (!ann?.keypoints?.[kpIndex]) return;
  const keypoints = ann.keypoints.map((k, i) =>
    i === kpIndex && k ? { ...k, visibility: ((k.visibility + 1) % 3) as 0 | 1 | 2 } : k,
  );
  patchAnnotation('keypoints', ann.id, { keypoints }, `${ann.id}:keypoints`);
}

/**
 * 从面板更新关键点坐标。滚动调数值会连发，用合并键收成一步撤销。
 */
function updateKeypointsCoords(keypoints: (KeypointInstance | null)[]) {
  const ann = store.selectedPoseAnnotation;
  if (!ann) return;
  patchAnnotation('keypoints', ann.id, { keypoints }, `${ann.id}:keypoints`);
}

/**
 * 删除指定关键点及其后续所有关键点。
 *
 * 面板的语义是「从这里删」，不是「只删这一个」。槽位留成 `null` 而不是把数组截短：
 * 下标要继续对齐 keypointDefs，截短会让后面读到的下标整体错位。
 */
function handleDeleteKeypoint(kpIndex: number) {
  const ann = store.selectedPoseAnnotation;
  if (!ann?.keypoints) return;
  patchAnnotation(
    'delete-keypoint',
    ann.id,
    { keypoints: ann.keypoints.map((k, i) => (i >= kpIndex ? null : k)) },
    `${ann.id}:keypoints`,
  );
  refreshPosePlacing();
}

/** 进入关键点放置模式（从面板触发） */
function enterKeypointPlacement() {
  const group = _poseGroupOf(store.selectedPoseAnnotation);
  const s = engine.stage.value;
  // 锁着的标注在画布上不可交互，进编辑态等于绕开那道闸门
  if (!group || !s || !poseTool || store.selectedPoseAnnotation?.locked) return;
  // 顺序要紧：setActiveTool 会调 onActivate() 清空编辑上下文，必须之后再 enterEditMode
  engine.setActiveTool('pose');
  if (poseTool.enterEditMode(group)) {
    // 与双击进组同一条路：editingGroupId 让 Esc / 编辑态指示器一起工作
    s.getSelectionManager().enterEditMode(String(group._id));
    s.draw();
  }
  refreshPosePlacing();
}

/** 退出关键点放置模式 */
function cancelKeypointPlacement() {
  const s = engine.stage.value;
  poseTool?.cancel();
  s?.getSelectionManager().exitEditMode();
  s?.batchDraw();
  refreshPosePlacing();
}

// ===================== 生命周期 =====================

// 赶在子组件挂载前清掉上一个项目的浏览状态。图片列表在它自己的 setup 里就读 store，
// 而 loadProject 要到下面的 onMounted 才跑，中间那段窗口里它看到的是上一个项目。
// 不清的话「滚到上次那张」会照着旧列表算行号，重进项目就再也不跟了。
store.resetBrowseState();

onMounted(loadProject);

/**
 * 全局键盘监听：捕获阶段绑定在 window 上而非 canvas 上，
 * 确保用户焦点在任意面板时快捷键仍然生效。
 * 过滤掉 input/textarea/select 中的按键，避免干扰表单输入。
 *
 * 用捕获阶段：要在引擎那份 window 监听之前决定要不要派发，
 * 引擎的 InputManager 也挂在 window，晚一步就来不及让它停手。
 * 捕获阶段只做判定、不 stopPropagation，弹窗自己监听的 Escape 照样收得到。
 */

/** 浮层接管键盘的判定：弹窗 / 菜单 / 下拉打开时，用户根本看不到画布 */
const OVERLAY_SELECTOR = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';

function overlayOwnsKeyboard(target: EventTarget | null): boolean {
  return (
    !!(target as HTMLElement | null)?.closest?.(OVERLAY_SELECTOR) ||
    !!document.querySelector(OVERLAY_SELECTOR)
  );
}

/**
 * 快捷键一览浮层的按键处理。它是「键盘开、键盘关」的浮层，得自己收 Alt 和 Esc。
 *
 * - Alt 切换：开着时也能关（走 handleKeyDown 的话会被 overlay 让位规则挡在外面）
 * - Esc 关闭：在这里收掉，不给 handleKeyDown 的 escape 分支机会去吞按键清 store 选中
 * - 开着时其余按键一律不吃：正对着清单按 Delete 把标注删了就晚了
 *
 * `e.repeat` 挡掉长按 Alt 触发的自动重复，一次按下只切一次。
 *
 * @param overlayOpen 是否已有别的弹窗占着键盘（此时 Alt 归那个弹窗，不抢）
 * @returns true = 本次按键已消费，调用方不要再往下派发
 */
function handleShortcutPreviewKey(e: KeyboardEvent, overlayOpen: boolean): boolean {
  if (showShortcutPreview.value) {
    if (e.key === 'Alt' && !e.repeat) {
      e.preventDefault();
      showShortcutPreview.value = false;
    } else if (e.key === 'Escape') {
      showShortcutPreview.value = false;
    }
    return true;
  }
  if (e.key !== 'Alt' || e.repeat || overlayOpen) return false;
  e.preventDefault();
  showShortcutPreview.value = true;
  return true;
}

/**
 * 画布的撤销/重做这一路按键。
 *
 * 处理完必须挡掉浏览器那一下：原生撤销会去找页面上某个有编辑历史的输入框做，
 * 还把焦点一起送过去，表现为按 Ctrl+Z 反而聚焦了输入框。
 * 没绑定的 Ctrl+Z / Ctrl+Y 也一起挡掉，同一个道理。
 */
function isUndoRedoKey(e: KeyboardEvent): boolean {
  const shortcuts = appStore.settings.shortcuts;
  if (matchShortcut(e, shortcuts.undo) || matchShortcut(e, shortcuts.redo)) return true;
  if (!e.ctrlKey && !e.metaKey) return false;
  const key = e.key.toLowerCase();
  return key === 'z' || key === 'y';
}

function globalKeyDown(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  const tag = el?.tagName;
  // 跳过输入控件和 contenteditable（CodeMirror 等编辑器）
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (el?.isContentEditable) return;

  // 快捷键一览自己管 Alt / Esc，必须排在 overlay 让位规则之前：
  // 1. 它开着时 overlayOwnsKeyboard 为真，后面整个 handleKeyDown 都不跑，Alt 就关不掉它；
  // 2. 它的 Esc 也不能落到 handleKeyDown 的 escape 分支。那里会静默丢弃按键去清 store 选中，
  //    而 dialog 的 role 是 Portal 异步挂载的，快速连按 Alt 后存在「状态已开、DOM 还没挂上」
  //    的窗口，这时的 Esc 被吃掉，就成了「要按两次 Esc」。
  const overlay = overlayOwnsKeyboard(el);
  // 弹窗开着就让引擎键盘整体让位：用户看不见画布，这时删掉画布上的形状是事故。
  // 一览浮层也算弹窗，但它自己的 Alt / Esc 由上面收掉，不受这里影响。
  engine.stage.value
    ?.getToolManager()
    .keyManager.setSuspended(overlay || showShortcutPreview.value);

  if (handleShortcutPreviewKey(e, overlay)) return;
  if (overlay) return;

  // 这一下归画布，浏览器不能再拿去对某个输入框做原生撤销
  if (isUndoRedoKey(e)) e.preventDefault();

  handleKeyDown(e);
}
window.addEventListener('keydown', globalKeyDown, true);
onUnmounted(() => window.removeEventListener('keydown', globalKeyDown, true));

/** 画布容器尺寸变化时重绘（引擎自动 fitBackground） */
const resizeObserver = new ResizeObserver(() => {
  engine.stage.value?.batchDraw();
});

onMounted(() => {
  if (canvasAreaRef.value) {
    resizeObserver.observe(canvasAreaRef.value);
  }
  // 上次没推出去的改动在这里补上；云端有别的设备推的东西也会顺带提一句
  void store.autoPushNow();
});

onUnmounted(() => {
  resizeObserver.disconnect();
  engine.stage.value?.destroy();
  // 合并窗口里还没落盘的记录，离开前写掉，再把没推出去的送走
  void store.flushPendingSaves().then(() => store.autoPushNow());
});

// ===================== 导出 =====================

/**
 * 导出标注数据：支持 YOLO / COCO / VOC / CSV / JSON 五种格式。
 * 导出由 Rust 后端完成（打包成 zip），前端只负责弹窗选择路径和触发。
 */
async function handleExport() {
  if (!store.config) return;
  const outputPath = await save({
    defaultPath: store.config.name + '.zip',
    filters: [{ name: t('common.fileTypes.zip'), extensions: ['zip'] }],
  });
  if (!outputPath) return;

  exporting.value = true;
  try {
    // 导出在 Rust 侧从磁盘读记录：待写盘的先落掉，否则导出去的不是最新标注
    await store.flushPendingSaves();
    const projectId = store.config.id;
    switch (selectedFormat.value) {
      case 'yolo':
        await tauri.exportYolo(projectId, outputPath, trainRatio.value);
        break;
      case 'coco':
        await tauri.exportCoco(projectId, outputPath);
        break;
      case 'voc':
        await tauri.exportVoc(projectId, outputPath);
        break;
      case 'csv':
        await tauri.exportCsv(projectId, outputPath);
        break;
      case 'json':
        await tauri.exportJson(projectId, outputPath);
        break;
    }
    toast.success(t('workspace.exportComplete'));
  } catch (e) {
    toast.error(t('workspace.exportFailed', { error: String(e) }));
  }
  exporting.value = false;
  showExportModal.value = false;
}

// ===================== 页面级操作（非 canvas 相关） =====================

function goBack() {
  router.push({ name: 'home' });
}

function handleShowDetail(index: number) {
  detailImageIndex.value = index;
  showDetailModal.value = true;
}

/** 图片详情弹窗里这张图的冲突副本 */
const detailConflicts = computed(() =>
  store.conflictsOf(store.images[detailImageIndex.value] ?? ''),
);

async function handleRestoreConflict(item: SyncConflictItem) {
  try {
    await store.restoreConflict(item);
    if (item.kind === 'record') {
      const filename = item.imageFilename ?? '';
      // 写回的是磁盘上的标注，画布上那份要整个重建
      if (store.images[store.currentImageIndex] === filename) {
        rebuildAnnotationsOnCanvas();
      }
      clearUndoOf(filename);
    }
    toast.success(t('workspace.imageDetail.conflictRestored'));
  } catch (e) {
    toast.error(`${t('workspace.imageDetail.conflictFailed')}\n${String(e)}`);
  }
}

async function handleDeleteConflict(item: SyncConflictItem) {
  try {
    await store.deleteConflict(item.relativePath);
    toast.success(t('workspace.imageDetail.conflictDeleted'));
  } catch (e) {
    toast.error(`${t('workspace.imageDetail.conflictFailed')}\n${String(e)}`);
  }
}

async function handleDeleteConflicts(paths: string[]) {
  try {
    await store.deleteConflicts(paths);
    toast.success(t('workspace.imageDetail.conflictDeleted'));
  } catch (e) {
    toast.error(`${t('workspace.imageDetail.conflictFailed')}\n${String(e)}`);
  }
}

async function handleClearConflicts() {
  const ok = await confirm({
    title: t('common.checkList.clearAll'),
    message: t('workspace.imageDetail.clearAllMsg'),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  try {
    await store.clearConflicts();
    toast.success(t('workspace.imageDetail.conflictCleared'));
  } catch (e) {
    toast.error(`${t('workspace.imageDetail.conflictFailed')}\n${String(e)}`);
  }
}

/** 清掉某张图的撤销历史。记录被整体换掉后，旧命令指向的已经不是现在这份 */
function clearUndoOf(filename: string) {
  const idx = store.images.indexOf(filename);
  if (idx === -1) return;
  // 只有当前文档的 clear 会刷新 canUndo / canRedo
  if (idx === store.currentImageIndex) undo.clear();
  else undo.managerAt(idx).clear();
}

/**
 * 记录被整体换掉后重建画布上的形状。
 *
 * 不能只调 `_syncAnnotationsToEngine`：冲突副本是同一份记录的旧快照，标注 id 大多没变，
 * 那里的「引擎里已经有就跳过」会把换掉之前的几何留在画布上。
 */
function rebuildAnnotationsOnCanvas() {
  const s = engine.stage.value;
  const layer = engineShapeLayer;
  if (!s || !layer) return;

  // 整体换掉的那些（回滚、删图）可能动过任何一张图，寄存的形状一律过期。
  // 留着的话下次切图再回来还会把旧节点挂回去
  parkedShapes.clear();
  for (const node of layer.getChildren().filter((c: any) => c.name?.() !== 'background')) {
    node.remove();
  }

  const labels = store.config?.labels ?? [];
  const pending: any[] = [];
  for (const ann of store.currentAnnotations) {
    const shape = annotationToShape(ann, labels);
    if (shape) pending.push(shape);
  }
  attachShapes(layer, pending);

  const sel = s.getSelectionManager();
  sel?.exitEditMode();
  sel?.clearSelection();
  s.batchDraw();
}

/**
 * 在系统资源管理器中打开当前图片。
 * Windows 路径分隔符统一为反斜杠（Tauri open_in_explorer 要求）。
 */
async function handleOpenImageInExplorer() {
  if (!store.config || !currentImageName.value) return;
  const imageDir = store.config.imageDir.replace(/[\\/]+$/, '');
  const fullPath = `${imageDir}\\${currentImageName.value}`.replace(/\//g, '\\');
  try {
    await tauri.openInExplorer(fullPath);
  } catch (e) {
    console.error('Failed to open in explorer:', e);
  }
}

/** 复制项目数据目录（cfg.json 与 records/ 所在那层），不是图片目录 */
async function copyProjectDir() {
  const projectId = store.config?.id;
  if (!projectId) return;
  try {
    const dir = await tauri.getProjectDataDir(projectId);
    await writeText(dir);
    toast.success(t('workspace.projectDirCopied', { dir }));
  } catch (e) {
    toast.error(t('workspace.projectDirCopyFailed', { error: String(e) }));
  }
}

// ===================== 标注操作桥接 =====================
// 这些函数是模板事件和 store 之间的薄桥接层。
// 涉及数据变更的走 patchAnnotation / addAnnotation / removeAnnotation，自动进撤销栈。

/** 复制标签 */
function handleCopy() {
  store.copySelectedAnnotations();
}

/**
 * 粘贴剪贴板里的标注（面板按钮与 Ctrl+V 共用）。
 *
 * 粘贴是批量动作，用户对它的心智就是一步撤销。按新增条数各记一条命令，
 * 比整份列表快照省，也比「一步一条」更符合预期。
 */
function handlePasteAnnotations() {
  _endPatchCoalesce();
  const before = [...store.currentAnnotations];
  store.pasteAnnotations();
  // 粘贴只写 store，必须补出引擎形状，否则画布上看不到
  _syncAnnotationsToEngine();
  engine.stage.value?.batchDraw();

  const added = store.currentAnnotations.filter(a => !before.some(b => b.id === a.id));
  if (added.length === 0) return;
  // 已经生效，这里只登记反操作
  undo.pushUndo(
    new BatchCommand(
      'paste',
      added.map(a => new AnnotationAddCommand('paste', a, _annotationMembership)),
    ),
  );
}

/**
 * 删除选中标签（面板按钮）：按行删标注，与 Delete 键「删画布上选中的节点」是两件事：
 * 编辑态里选中关键点时，面板高亮的是那条 pose，按钮删的就是整条 pose。
 */
function handleDeleteSelected() {
  // 先过滤再动手（removeAnnotations 里还有一道同样的闸）
  const ids = [...store.selectedAnnotationIds].filter(id => {
    const ann = store.currentAnnotations.find(a => a.id === id);
    return !!ann && !ann.locked;
  });
  if (!ids.length) return;

  removeAnnotations(
    'delete-annotations',
    ids
      .map(id => store.currentAnnotations.find(a => a.id === id))
      .filter((a): a is Annotation => !!a),
  );
}

/** 选择工具 */
function selectTool(tool: DrawTool) {
  store.activeDrawTool = tool;
}

/** 设置缩放比 */
function handleZoomSet(scale: number) {
  const s = engine.stage.value;
  if (!s) return;
  const vp = s.viewport;
  const factor = scale / vp.scale;
  // 按钮触发才缓动；滚轮那份保持即时，手势不等动画
  tweenViewport(s, () => vp.zoom(factor, s.width(), s.height()));
}

/** 缩放适配画布（Fit） */
function handleZoomFit() {
  const s = engine.stage.value;
  if (s) tweenViewport(s, () => s.fitBackground());
}

/** 选择标签 */
function selectLabel(id: string) {
  store.activeLabelId = id;
}

/**
 * 标签循环切换，支持首尾循环。
 * idx <= 0 时跳到末尾，实现环形导航。
 */
function selectPrevLabel() {
  const labels = store.config?.labels;
  if (!labels || labels.length === 0) return;
  const idx = labels.findIndex(l => l.id === store.activeLabelId);
  store.activeLabelId = labels[(idx <= 0 ? labels.length : idx) - 1]!.id;
}

function selectNextLabel() {
  const labels = store.config?.labels;
  if (!labels || labels.length === 0) return;
  const idx = labels.findIndex(l => l.id === store.activeLabelId);
  store.activeLabelId = labels[(idx + 1) % labels.length]!.id;
}

/**
 * 按下画布就把输入框的焦点让出来。
 *
 * 引擎只在事件目标正好是 canvas 时才聚焦它；尺规遮罩这类挡在上面时点不中，
 * 光标就一直留在说话框里，快捷键也跟着落进它。
 */
function releaseInputFocus() {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
    el.blur();
  }
}

/** 从图片列表面板点击跳转 */
function selectImage(index: number) {
  if (store.images.length === 0) return;
  loadImage(index);
}

/**
 * 更新标注坐标（面板写回）。
 *
 * @param coalesceKey 合并键：拖 stepper 会连发，同一个键合成一步撤销；
 *   面板在失焦/Enter/Esc 时发 `endEdit` 关掉合并窗口，所以下一次编辑一定是新的一步。
 */
function handleUpdatePoints(id: string, points: { x: number; y: number }[], coalesceKey?: string) {
  patchAnnotation('points', id, { points }, coalesceKey ?? `${id}:points`);
}

/** 面板一次编辑结束：关掉撤销合并窗口，避免两次独立编辑被并成一步 */
function handleEndEdit() {
  _endPatchCoalesce();
}

/** 更新标签 */
function handleUpdateLabel(id: string, labelId: string) {
  // 颜色和类名角标都从 label 派生，落地函数会把形状重建一遍
  patchAnnotation('relabel', id, { labelId: labelId });
}

/** 删除多边形单个顶点 */
function handleDeletePoint(id: string, pointIndex: number) {
  const ann = store.currentRecord?.annotations.find(a => a.id === id);
  if (!ann) return;
  // OBB 定义上恒为 4 点：删一个就不再是 OBB，而 annotationToShape 对点数 != 4 的 obb
  // 返回 null → 该标注在画布上直接消失、且不可再选中修复。
  // 引擎侧 VertexEditor 同样拒绝对 className 'OBB' 删顶点，这里保持一致。
  if (ann.annotationType === 'obb') return;
  if (ann.points.length <= 3) return;
  const newPts = ann.points.filter((_: any, i: number) => i !== pointIndex);
  patchAnnotation('delete-point', id, { points: newPts });
}

/** 标注点击选中：支持 Ctrl 多选和 Shift 范围选。*/
function handleAnnotationClick(id: string, e: MouseEvent) {
  store.selectAnnotation(id, e.ctrlKey || e.metaKey, e.shiftKey);
  engine.stage.value?.batchDraw();
}

/** 删除单个标注 */
function handleDeleteAnnotation(id: string) {
  const ann = store.currentAnnotations.find(a => a.id === id);
  if (ann) removeAnnotation('delete-annotation', ann);
}

/**
 * 把 store 上的业务字段与展示/保护标记投影到画布节点。
 *
 * 走轻量路径而不是 `_syncAnnotationToEngine`：翻个开关没必要再拼一个新形状出来比对。
 * payload 与标记一起写，所以走哪条路，节点上的业务字段都不会陈旧。
 */
function _applyAnnotationMeta(annId: string) {
  const ann = store.currentAnnotations.find(a => a.id === annId);
  const shape = _findShapeByAnnotationId(annId);
  if (!ann || !shape) return;
  applyAnnotationMeta(shape, ann);
  // 加锁后从画布选中集里摘掉：先选中再加锁的形状会留在集里，句柄照旧可拖。
  if (ann.locked) engine.stage.value?.getSelectionManager().deselect(String(shape._id));
}

/** 切换单个标注的锁定状态 */
function toggleAnnotationLock(id: string) {
  const ann = store.currentAnnotations.find(a => a.id === id);
  if (!ann) return;
  patchAnnotation('toggle-lock', id, { locked: !ann.locked });
  _syncSelectionToEngine(store.selectedAnnotationIds);
}

/** 切换单个标注的显示/隐藏 */
function toggleAnnotationVisibility(id: string) {
  const ann = store.currentAnnotations.find(a => a.id === id);
  if (!ann) return;
  patchAnnotation('toggle-visibility', id, { hidden: !ann.hidden });
}

/** 批量切换选中标注的显示/隐藏 */
function toggleSelectedVisibility() {
  if (store.selectedAnnotationIds.size === 0) return;
  patchAnnotations(
    'toggle-visibility',
    [...store.selectedAnnotationIds].map(id => {
      const ann = store.currentAnnotations.find(a => a.id === id);
      return [id, { hidden: !ann?.hidden }] as [string, Partial<Annotation>];
    }),
  );
}

/** 批量切换选中标注的锁定状态 */
function toggleSelectedLock() {
  if (store.selectedAnnotationIds.size === 0) return;
  patchAnnotations(
    'toggle-lock',
    [...store.selectedAnnotationIds].map(id => {
      const ann = store.currentAnnotations.find(a => a.id === id);
      return [id, { locked: !ann?.locked }] as [string, Partial<Annotation>];
    }),
  );
  _syncSelectionToEngine(store.selectedAnnotationIds);
}

/** 批量修改选中标注的标签（用于快速重标注） */
function handleRelabelSelected(labelId: string) {
  // 落地函数会重建形状，颜色和角标跟着换
  patchAnnotations(
    'relabel',
    [...store.selectedAnnotationIds].map(
      id => [id, { labelId: labelId }] as [string, Partial<Annotation>],
    ),
  );
}

/** 将选中标注的 fromPredict 标记为已信任（消除辅助标注警告） */
function trustSelected() {
  const targets = [...store.selectedAnnotationIds]
    .map(id => store.currentAnnotations.find(a => a.id === id))
    .filter((a): a is Annotation => !!a?.fromPredict);
  if (targets.length === 0) return;
  patchAnnotations(
    'trust',
    targets.map(a => [a.id, { fromPredict: false }] as [string, Partial<Annotation>]),
  );
}

/** 面板拖拽调整大小 */
const panelSettings = ref(appStore.settings.workspace.panel);

/** 保存设置并重新同步 panelSettings 引用（saveSettings 会替换整个 settings 对象） */
function saveAndSync() {
  const s = { ...appStore.settings };
  appStore
    .saveSettings(s)
    .then(() => {
      panelSettings.value = appStore.settings.workspace.panel;
    })
    .catch(e => console.error('[saveAndSync] error:', e));
}

const {
  leftWidth,
  rightWidth,
  onHorizontalResize,
  resetZoneWidth,
  panelFlex,
  onPanelResize,
  resetPanelResize,
} = usePanelResize(panelSettings, saveAndSync);

/** 面板折叠状态追踪 */
const collapsedPanels = ref<Record<string, boolean>>({});
function isPanelCollapsed(pk: string) {
  return collapsedPanels.value[pk] ?? false;
}

const isPose = computed(() => store.config?.task === 'pose');

const leftPanels = computed(() =>
  appStore.currentLayout.left.filter(k => isPose.value || (k !== 'keypoints' && k !== 'kp_config')),
);
const rightPanels = computed(() =>
  appStore.currentLayout.right.filter(
    k => isPose.value || (k !== 'keypoints' && k !== 'kp_config'),
  ),
);
const leftExpanded = computed(() => leftPanels.value.filter(k => !isPanelCollapsed(k)));
const rightExpanded = computed(() => rightPanels.value.filter(k => !isPanelCollapsed(k)));

/** L/R 面板可见性（v-show，不销毁子树） */
const leftPanelVisible = ref(true);
const rightPanelVisible = ref(true);
function toggleLeftPanel() {
  leftPanelVisible.value = !leftPanelVisible.value;
}
function toggleRightPanel() {
  rightPanelVisible.value = !rightPanelVisible.value;
}

// ===================== 开发期诊断（只读采样，不参与业务） =====================

/**
 * 关键路径计时。只做观测，不改任何行为。
 *
 * 阈值按回归定，不按正常开销定：切图整条路 ~40ms 里有 ~35ms 是浏览器解 JPEG
 * （几千像素大图的固有开销，降采样会毁掉标注坐标，省不掉也不该省），
 * 所以线画在 150ms：再出现当年 IPC 搬字节那种几百毫秒的回归，这里照样会叫；
 * 而正常切图不会再刷屏。prod 完全静音，只记数。
 */
const diag = new PathTimer(import.meta.env.DEV ? { slowMs: 150 } : {});

/** 场景图里的形状节点数 */
function _sceneNodeCount(): number {
  let n = 0;
  engineShapeLayer?.walk(() => n++);
  return n;
}

/** 切走的图寄存的形状节点总数 */
function _parkedShapeCount(): number {
  let n = 0;
  for (const nodes of parkedShapes.values()) n += nodes.length;
  return n;
}

/**
 * 采一次样。
 *
 * 分项用估算（见 diagnostics 的常数），JS 堆用 `performance.memory` 的真值。
 * 堆回答「总共多少」，估算回答「谁占的」。
 */
function collectDiagnostics(): DiagnosticsSnapshot {
  return {
    at: new Date().toISOString(),
    jsHeapBytes: readJsHeap(),
    records: estimateRecordsFootprint(store.records),
    scene: estimateNodeFootprint(_sceneNodeCount()),
    parked: { ...estimateNodeFootprint(_parkedShapeCount()), images: parkedShapes.size },
    undo: estimateUndoFootprint(undo.stats()),
  };
}

/** 把采样与路径计时一起打到控制台（`__viz.report()`） */
function printDiagnostics() {
  console.log(formatDiagnostics(collectDiagnostics(), diag.snapshot()));
}

let diagTimer: ReturnType<typeof setInterval> | null = null;

/** 周期打印报表（`__viz.start(ms)`） */
function startAutoReport(ms: number) {
  stopAutoReport();
  printDiagnostics();
  diagTimer = setInterval(printDiagnostics, ms);
}

function stopAutoReport() {
  if (diagTimer) clearInterval(diagTimer);
  diagTimer = null;
}

// ===================== 开发期调试数据 =====================

/**
 * 往当前图片注入 n 条标注。
 *
 * 默认生成临时数据：id 带 `__dbg-` 并被 store 标记，落盘前剔除。
 * `options.persist = true` 则不加标记并立刻写盘。
 */
async function seedDebugAnnotations(
  count = 500,
  options: SeedAnnotationsOptions = {},
): Promise<number> {
  const record = store.getCurrentRecordOrCreate();
  if (!record) return 0;
  const labels = store.config?.labels ?? [];
  const persist = options.persist === true;
  const anns = makeDebugAnnotations({
    count,
    types: options.types,
    seed: options.seed,
    labels: labels.length ? labels : undefined,
    // 落盘用的数据不能带 __dbg-，否则写盘前会被剔除
    idPrefix: persist ? 'seed-' : undefined,
  });
  record.annotations.push(...anns);
  if (!persist) store.markEphemeral(anns.map(a => a.id));
  if (options.onCanvas === false) engine.stage.value?.batchDraw();
  else _syncAnnotationsToEngine();

  if (persist) {
    store.saveRecords();
    await store.flushPendingSaves();
    console.info(`[viz-debug] 注入 ${anns.length} 条标注，已写盘`);
  } else {
    console.info(`[viz-debug] 注入 ${anns.length} 条临时标注（不落盘）`);
  }
  return anns.length;
}

/** 本会话已写入的调试记录数，用于让重复调用继续往后编号 */
let debugRecordsWritten = 0;

/**
 * 往 `records/` 写 n 个记录文件。
 *
 * 图片名为虚拟名（`debug-img-` 开头），本地没有对应文件；记录本身会真的落盘。
 */
async function seedDebugRecords(count = 200, options: SeedRecordsOptions = {}): Promise<number> {
  const name = store.config?.id;
  if (!name) return 0;
  const labels = store.config?.labels ?? [];
  const from = options.from ?? debugRecordsWritten;
  const records = makeDebugRecords({
    count,
    annotationsPerRecord: options.annotationsPerRecord,
    types: options.types,
    seed: options.seed,
    from,
    labels: labels.length ? labels : undefined,
  });

  let written = 0;
  for (const record of records) {
    try {
      await tauri.saveCurrentRecord(name, record);
      written++;
    } catch (e) {
      console.error(`[viz-debug] 写 ${record.imageFilename} 失败:`, e);
    }
  }
  debugRecordsWritten = from + written;
  console.info(`[viz-debug] 写入 ${written}/${count} 条记录到 records/（真文件）`);
  return written;
}

/**
 * 往图片列表注入 n 个虚拟文件名。
 *
 * 不是真实文件，缩略图为空、打开会失败，只用于列表类的规模测试。
 */
function seedDebugImages(count = 200): number {
  const start = store.images.filter(n => isDebugId(n)).length;
  const names = makeDebugImages(count, start);
  store.images.push(...names);
  console.info(`[viz-debug] 注入 ${names.length} 个虚拟图片名（不是真文件，点开会加载失败）`);
  return names.length;
}

/** 清掉临时数据 */
function clearDebugData(): void {
  const record = store.currentRecord;
  const had = record ? record.annotations.filter(a => isDebugId(a.id)).length : 0;
  if (record) record.annotations = record.annotations.filter(a => !isDebugId(a.id));
  store.clearEphemeralMarks();
  const imgsBefore = store.images.length;
  store.images = store.images.filter(n => !isDebugId(n));
  _syncAnnotationsToEngine();
  console.info(
    `[viz-debug] 已清除 ${had} 条临时标注、${imgsBefore - store.images.length} 个虚拟图片名`,
  );
}

/** 当前有多少临时数据 */
function debugDataStats() {
  const record = store.currentRecord;
  console.log({
    annotations: record ? record.annotations.filter(a => isDebugId(a.id)).length : 0,
    images: store.images.filter(n => isDebugId(n)).length,
    note: '临时数据不落盘，__viz.clear() 可清掉；seedRecords 写的文件需自行删除',
  });
}

/** `window.__viz` 的卸载函数 */
let uninstallDebugConsole: (() => void) | null = null;

onMounted(() => {
  if (!import.meta.env.DEV) return;
  // 命令面见 @/lib/debugConsole
  uninstallDebugConsole = installDebugConsole({
    snapshot: collectDiagnostics,
    timings: () => diag.snapshot(),
    resetTimings: () => diag.clear(),
    startAutoReport,
    stopAutoReport,
    seedAnnotations: seedDebugAnnotations,
    seedRecords: seedDebugRecords,
    seedImages: seedDebugImages,
    dataStats: debugDataStats,
    clearData: clearDebugData,
  });
});

onUnmounted(() => {
  stopAutoReport();
  cancelViewportTween();
  uninstallDebugConsole?.();
  uninstallDebugConsole = null;
});
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden bg-[--background-color]">
    <!-- Header -->
    <TitleBar :border="false">
      <template #left>
        <Button
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground"
          @click="goBack"
          :title="t('workspace.backToProjects')"
        >
          <ArrowLeftIcon />
        </Button>
        <button
          type="button"
          class="tap -mx-1 max-w-[160px] cursor-pointer overflow-hidden rounded px-1 text-ellipsis whitespace-nowrap text-sm font-semibold text-[color:var(--foreground-color)] hover:bg-accent hover:text-primary"
          :title="t('workspace.copyProjectDir')"
          @click="copyProjectDir"
          >{{ store.config?.name ?? t('workspace.untitled') }}</button
        >
      </template>
      <template #center>
        <Button
          variant="link"
          class="max-w-[300px] text-[oklch(var(--muted-foreground))]"
          @click="handleOpenImageInExplorer"
          :title="currentImageName"
          >{{ currentImageName }}</Button
        >
      </template>
      <template #right>
        <Button
          variant="outline"
          size="sm"
          class="gap-1 border-primary/30 bg-primary/10 text-[11px] text-primary hover:border-primary/50 hover:bg-primary/20"
          :class="{ 'animate-pulse': predicting }"
          :disabled="predicting"
          @click="handleAssistClick"
          :title="t('workspace.assist')"
        >
          <Wand2Icon data-icon="inline-start" />
          {{ t('workspace.assist') }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="gap-1 border-primary/30 bg-primary/10 text-[11px] text-primary hover:border-primary/50 hover:bg-primary/20"
          @click="showExportModal = true"
          :title="t('workspace.export_')"
        >
          <DownloadIcon data-icon="inline-start" />
          {{ t('workspace.export_') }}
        </Button>
      </template>
    </TitleBar>

    <!-- Main content -->
    <div class="relative flex min-h-0 flex-1 overflow-hidden">
      <!-- Left sidebar -->
      <Transition v-bind="MOTION_ZONE">
        <div
          v-show="leftPanelVisible"
          class="flex min-h-0 shrink-0 origin-left flex-col"
          :style="{ width: leftWidth + 'px', maxWidth: leftWidth + 'px' }"
        >
        <template v-for="(pk, idx) in leftPanels" :key="pk">
          <PanelRenderer
            v-model:collapsed="collapsedPanels[pk]"
            :pk="pk"
            :hovered-kp-index="hoveredKpIndex"
            :placing="placing"
            :selected-vertex-index="selectedVertexIndex"
            :style="{ flex: panelFlex(pk, isPanelCollapsed(pk), leftExpanded.length) }"
            @select="selectImage"
            @show-detail="handleShowDetail"
            @select-label="selectLabel"
            @select-annotation="handleAnnotationClick"
            @delete-annotation="handleDeleteAnnotation"
            @toggle-lock="toggleAnnotationLock"
            @toggle-visibility="toggleAnnotationVisibility"
            @toggle-lock-selected="toggleSelectedLock"
            @toggle-visibility-selected="toggleSelectedVisibility"
            @copy="handleCopy"
            @paste="handlePasteAnnotations"
            @delete-selected="handleDeleteSelected"
            @relabel-selected="handleRelabelSelected"
            @trust-selected="trustSelected"
            @toggle-keypoint-visibility="toggleKeypointVisibility"
            @enter-placement="enterKeypointPlacement"
            @cancel-placement="cancelKeypointPlacement"
            @delete-keypoint="handleDeleteKeypoint"
            @hover-kp="setHoveredKpFromPanel"
            @update-keypoints="updateKeypointsCoords"
            @update-points="handleUpdatePoints"
            @update-label="handleUpdateLabel"
            @delete-point="handleDeletePoint"
            @hover-point="setHoveredPointFromPanel"
            @end-edit="handleEndEdit"
          />
          <div
            v-if="
              idx < leftPanels.length - 1 &&
              !isPanelCollapsed(pk) &&
              leftExpanded.indexOf(pk) < leftExpanded.length - 1
            "
            class="resize-handle resize-handle-h"
            @pointerdown="
              (e: PointerEvent) =>
                onPanelResize(pk, leftExpanded[leftExpanded.indexOf(pk) + 1]!, e)
            "
            @dblclick="() => resetPanelResize(pk, leftExpanded[leftExpanded.indexOf(pk) + 1]!)"
          />
        </template>
      </div>
      </Transition>

      <!-- Left resize bar -->
      <div
        class="resize-handle resize-handle-v border-y"
        @pointerdown="
          (e: PointerEvent) => {
            leftPanelVisible = true;
            onHorizontalResize('left', e);
          }
        "
        @dblclick="() => resetZoneWidth('left')"
      />

      <!-- Center: Canvas area -->
      <main
        ref="canvasAreaRef"
        class="canvas-bg relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-y"
        @pointerdown="releaseInputFocus"
      >
        <AnnotationCanvas :ruler-config="rulerConfig" @container-ready="handleContainerReady" />
        <TaskLockMask v-if="currentImageLocked" :label="t('workspace.assistRunning')" />

        <!-- 魔法棒提示条：状态与落盘按钮都在这，手势说明收进 tooltip，条子只占一行 -->
        <div
          v-if="store.activeDrawTool === 'wand'"
          class="pointer-events-none absolute bottom-3 left-1/2 z-[40] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border bg-card/95 px-2 py-1.5 text-[11px] text-muted-foreground shadow-sm"
        >
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  size="xs"
                  variant="ghost"
                  class="pointer-events-auto h-6 w-6 p-0"
                  :aria-label="t('workspace.wand.helpLabel')"
                  @pointerdown.stop
                >
                  <CircleHelpIcon class="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{{ t('workspace.wand.hint') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <span v-if="wandState.busy" class="flex items-center gap-1 text-foreground">
            <Loader2Icon class="size-3 animate-spin" />
            {{ t('workspace.wand.working') }}
          </span>
          <template v-else-if="wandState.preview">
            <span v-if="wandState.hits.length > 1" class="flex items-center gap-1 text-foreground">
              <Button
                size="xs"
                variant="ghost"
                class="pointer-events-auto h-6 w-6 p-0"
                @pointerdown.stop
                @click="wandCycle(-1)"
              >
                <ChevronLeftIcon class="size-3" />
              </Button>
              <span class="tabular-nums">
                {{ t('workspace.wand.candidates') }} {{ wandState.selected + 1 }}/{{
                  wandState.hits.length
                }}
              </span>
              <Button
                size="xs"
                variant="ghost"
                class="pointer-events-auto h-6 w-6 p-0"
                @pointerdown.stop
                @click="wandCycle(1)"
              >
                <ChevronRightIcon class="size-3" />
              </Button>
            </span>
            <Button
              size="xs"
              class="pointer-events-auto h-6"
              @pointerdown.stop
              @click="wandCommit()"
            >
              {{ t('workspace.wand.commit') }}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              class="pointer-events-auto h-6"
              @pointerdown.stop
              @click="wandReset()"
            >
              {{ t('workspace.wand.reset') }}
            </Button>
          </template>
          <span v-else-if="wandState.points.length" class="text-foreground">
            {{ t('workspace.wand.noHit') }}
          </span>
          <span v-else class="text-foreground">{{ t('workspace.wand.hintShort') }}</span>
        </div>
      </main>

      <!-- Right resize bar -->
      <div
        class="resize-handle resize-handle-v border-y"
        @pointerdown="
          (e: PointerEvent) => {
            rightPanelVisible = true;
            onHorizontalResize('right', e);
          }
        "
        @dblclick="() => resetZoneWidth('right')"
      />

      <!-- Right sidebar -->
      <Transition v-bind="MOTION_ZONE">
        <div
          v-show="rightPanelVisible"
          class="flex min-h-0 shrink-0 origin-right flex-col"
          :style="{ width: rightWidth + 'px', maxWidth: rightWidth + 'px' }"
        >
        <template v-for="(pk, idx) in rightPanels" :key="pk">
          <PanelRenderer
            v-model:collapsed="collapsedPanels[pk]"
            :pk="pk"
            :hovered-kp-index="hoveredKpIndex"
            :placing="placing"
            :selected-vertex-index="selectedVertexIndex"
            :style="{ flex: panelFlex(pk, isPanelCollapsed(pk), rightExpanded.length) }"
            @select="selectImage"
            @show-detail="handleShowDetail"
            @select-label="selectLabel"
            @select-annotation="handleAnnotationClick"
            @delete-annotation="handleDeleteAnnotation"
            @toggle-lock="toggleAnnotationLock"
            @toggle-visibility="toggleAnnotationVisibility"
            @toggle-lock-selected="toggleSelectedLock"
            @toggle-visibility-selected="toggleSelectedVisibility"
            @copy="handleCopy"
            @paste="handlePasteAnnotations"
            @delete-selected="handleDeleteSelected"
            @relabel-selected="handleRelabelSelected"
            @trust-selected="trustSelected"
            @toggle-keypoint-visibility="toggleKeypointVisibility"
            @enter-placement="enterKeypointPlacement"
            @cancel-placement="cancelKeypointPlacement"
            @delete-keypoint="handleDeleteKeypoint"
            @hover-kp="setHoveredKpFromPanel"
            @update-keypoints="updateKeypointsCoords"
            @update-points="handleUpdatePoints"
            @update-label="handleUpdateLabel"
            @delete-point="handleDeletePoint"
            @hover-point="setHoveredPointFromPanel"
            @end-edit="handleEndEdit"
          />
          <div
            v-if="
              idx < rightPanels.length - 1 &&
              !isPanelCollapsed(pk) &&
              rightExpanded.indexOf(pk) < rightExpanded.length - 1
            "
            class="resize-handle resize-handle-h"
            @pointerdown="
              (e: PointerEvent) =>
                onPanelResize(pk, rightExpanded[rightExpanded.indexOf(pk) + 1]!, e)
            "
            @dblclick="() => resetPanelResize(pk, rightExpanded[rightExpanded.indexOf(pk) + 1]!)"
          />
        </template>
      </div>
      </Transition>

      <!-- Agent 面板：盖在右侧区上，不参与布局 -->
      <AgentPanel v-show="agentStore.panelVisible" @open-image="selectImage" />
    </div>

    <!-- Bottom toolbar -->
    <WorkspaceToolbar
      :tools="tools"
      :active-tool="store.activeDrawTool as DrawTool"
      :current-image-index="store.currentImageIndex"
      :image-count="store.images.length"
      :canvas-scale="engine.viewportState.value.scale"
      :annotation-count="annotationCount"
      :selected-count="store.selectedCount"
      :active-label-name="store.activeLabelName"
      :active-label-color="store.getLabelColor(store.activeLabelId)"
      :mouse-pos="mousePos"
      :fixed-settings="fixedDrawSettings"
      :left-panel-visible="leftPanelVisible"
      :right-panel-visible="rightPanelVisible"
      :agent-panel-visible="agentStore.panelVisible"
      @select-tool="selectTool"
      @update-fixed-settings="(s: any) => Object.assign(fixedDrawSettings, s)"
      @zoom-set="handleZoomSet"
      @zoom-to-100="() => handleZoomSet(1)"
      @zoom-fit="handleZoomFit"
      @toggle-left-panel="toggleLeftPanel"
      @toggle-right-panel="toggleRightPanel"
      @toggle-agent-panel="agentStore.panelVisible = !agentStore.panelVisible"
    />

    <!-- Export modal -->
    <ExportModal
      v-model:visible="showExportModal"
      v-model:format="selectedFormat"
      v-model:train-ratio="trainRatio"
      :project-name="store.config?.name ?? ''"
      :image-count="store.images.length"
      :exporting="exporting"
      :task-mismatch-warning="exportTaskMismatchWarning"
      @export="handleExport"
    />

    <!-- Predict config modal -->
    <PredictConfigModal
      v-model:visible="showPredictModal"
      :project-id="store.config?.id ?? ''"
      :image-dir="store.config?.imageDir ?? ''"
      :images="store.images"
      :current-image="store.images[store.currentImageIndex] ?? ''"
      :task="store.task"
      :labels="store.labels"
      @saved="handlePredictRun"
    />

    <!-- Shortcut preview modal (Tab) -->
    <ShortcutPreviewModal
      v-model:visible="showShortcutPreview"
      :shortcuts="appStore.settings.shortcuts"
      :tools="tools"
    />

    <!-- Label search overlay -->
    <LabelSearchOverlay
      v-if="showLabelSearch"
      :labels="store.labels"
      :active-label-id="store.activeLabelId"
      @select="selectLabel"
      @close="showLabelSearch = false"
    />

    <!-- Image Stats Modal -->
    <ImageDetailModal
      :visible="showDetailModal"
      :filename="store.images[detailImageIndex] ?? ''"
      :annotations="detailImageRecord?.annotations ?? []"
      :image-width="detailImageRecord?.imageWidth ?? 0"
      :image-height="detailImageRecord?.imageHeight ?? 0"
      :labels="store.labels"
      :conflicts="detailConflicts"
      @close="showDetailModal = false"
      @restore="handleRestoreConflict"
      @delete="handleDeleteConflict"
      @delete-many="handleDeleteConflicts"
      @clear-all="handleClearConflicts"
      @refresh="() => store.reloadConflicts()"
    />
  </div>
</template>

<style scoped>
.image-filename {
  font-family: var(--font-mono);
  font-size: 11px;
  color: oklch(var(--muted-foreground));
  max-width: 200px;
  overflow: hidden;
  cursor: pointer;
  text-overflow: ellipsis;
  -webkit-app-region: no-drag;
  white-space: nowrap;
  transition: color 150ms ease;
}
.image-filename:hover {
  color: var(--foreground-color);
  text-decoration: underline;
}

.canvas-bg {
  background: color-mix(in oklch, var(--muted-color) 30%, transparent);
}
</style>
