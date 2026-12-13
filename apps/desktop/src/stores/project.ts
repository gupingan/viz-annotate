import { defineStore, acceptHMRUpdate } from 'pinia';
import { ref, computed, watch } from 'vue';
import { outermostGroupMemberIds, remapKeypoints, useToast } from '@viz-annotate/composables';
import { i18n } from '@viz-annotate/i18n';
import { tauri } from '@/api';
import { keypointColor } from '@/lib/keypointPalette';
import { announcePause } from '@/lib/syncPause';
import { useAppStore } from '@/stores/app';
import type {
  ProjectConfig,
  AnnotationRecord,
  Annotation,
  Point,
  LabelDef,
  KeypointDef,
  PredictConfig,
  SyncConflictItem,
} from '@viz-annotate/types';

/** 预设调色板（12 色，视觉区分度高） */
const LABEL_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
  '#f43f5e',
  '#a855f7',
];
let colorIndex = 0;

/** 从预设调色板循环分配标签颜色 */
function randomColor(): string {
  const color = LABEL_COLORS[colorIndex % LABEL_COLORS.length];
  colorIndex++;
  return color!;
}

/**
 * 上次浏览位置的恢复方式。
 *
 * 分开存，UI 才能如实告诉用户「上次那张图已经不在了」。
 * 静默落到另一张图上，用户只会以为是自己记错了。
 */
export type ImageRestoreKind = 'name' | 'index' | 'start';

/** {@link useProjectStore} 的 `loadProject` 恢复结果 */
export interface ProjectRestore {
  /** 恢复到的图片下标（0 起） */
  imageIndex: number;
  /** 是怎么定位到它的 */
  restoredFrom: ImageRestoreKind;
  /** 记忆里那张图的文件名（`restoredFrom` 不是 `name` 时才有） */
  missingImage?: string;
}

/** 标注列表面板的筛选条件 */
export interface AnnotationFilter {
  /** 勾选的标签 ID，空数组表示不限 */
  labels: string[];
  /** 来源：人工、辅助（模型预测）或不限 */
  source: 'all' | 'manual' | 'assist';
  /** 锁定状态：已锁定、未锁定或不限 */
  lock: 'all' | 'locked' | 'unlocked';
}

/**
 * 项目状态管理 store。
 *
 * 职责：
 * - 项目配置（ProjectConfig）的加载与持久化
 * - 标注记录（AnnotationRecord）的 CRUD 操作
 * - 标签（LabelDef）的增删改查
 * - 图片列表管理与导航
 * - 选中状态管理（单选/多选/全选/框选）
 * - 剪贴板（复制/粘贴标注）
 * - 自动保存活跃标签、图片索引、绘图工具到项目配置（防抖 300ms）
 */
export const useProjectStore = defineStore('project', () => {
  const config = ref<ProjectConfig | null>(null);
  const records = ref<AnnotationRecord[]>([]);
  const currentImageIndex = ref(0);
  /**
   * 画布之外改了标注的次数。
   *
   * 画布只跟着增量改动走（`patchAnnotation` 那条路），Agent 的工具直接动 store
   * 里的记录，画布自己发现不了，靠这个数上去重画。
   */
  const annotationsEpoch = ref(0);
  function touchAnnotations() {
    annotationsEpoch.value++;
  }
  const images = ref<string[]>([]);
  const clipboard = ref<Annotation[]>([]);
  const selectedAnnotationIds = ref<Set<string>>(new Set());
  const activeLabelId = ref<string>('');
  const activeDrawTool = ref<string>('rectangle');
  const imageFilter = ref<'all' | 'annotated' | 'unannotated'>('all');
  const showSearch = ref(false);
  const searchQuery = ref('');

  /**
   * 图片列表的跟随请求：递增一次 = 「把当前图滚进视野」。
   *
   * 只在进项目和快捷键翻图时发。手动点列表里的行时那行本来就在眼前，
   * 外部增删图片让行号整体位移时更不该把视口拽走。那两次都会无谓地跳一下。
   */
  const listFollowRequest = ref(0);

  /** 请求图片列表把当前图滚进视野 */
  function requestListFollow(): void {
    listFollowRequest.value++;
  }

  /** 当前激活标签的名称（响应式计算） */
  const activeLabelName = computed(() => {
    if (!config.value) return '';
    const label = config.value.labels.find(l => l.id === activeLabelId.value);
    return label?.name ?? '';
  });

  /** 项目标签列表；还没有配置时为空数组，调用方不必再写 `?? []` */
  const labels = computed(() => config.value?.labels ?? []);

  /** 任务类型；还没有配置时按 detect 处理，与绘图工具的默认值一致 */
  const task = computed(() => config.value?.task ?? 'detect');

  /** 当前图片的标注记录（根据 currentImageIndex 查找） */
  const currentRecord = computed(() => {
    const filename = images.value[currentImageIndex.value];
    if (!filename) return null;
    return records.value.find(r => r.imageFilename === filename) || null;
  });

  /** 当前图片的所有标注列表 */
  const currentAnnotations = computed(() => {
    return currentRecord.value?.annotations || [];
  });

  /**
   * 面板列表筛选条件，画布不受影响。
   *
   * labels 空数组 = 不限标签；source/lock 用 'all' 表示不限。
   * 只住内存：labelId 是项目内的 ID，换项目后条件没有意义。
   */
  const annotationFilter = ref<AnnotationFilter>({ labels: [], source: 'all', lock: 'all' });

  /** 按筛选条件过一遍当前图的标注，顺序与 currentAnnotations 一致 */
  const visibleAnnotations = computed(() => {
    const { labels: picked, source, lock } = annotationFilter.value;
    return currentAnnotations.value.filter(a => {
      if (picked.length > 0 && !picked.includes(a.labelId)) return false;
      if (source === 'manual' && a.fromPredict) return false;
      if (source === 'assist' && !a.fromPredict) return false;
      if (lock === 'locked' && !a.locked) return false;
      if (lock === 'unlocked' && a.locked) return false;
      return true;
    });
  });

  /** 锁定标注的 ID 集合：面板可选中、画布不可选中，两处判定都读它 */
  const lockedAnnotationIds = computed(
    () => new Set(currentAnnotations.value.filter(a => a.locked).map(a => a.id)),
  );

  /** 是否有任一筛选条件生效 */
  const annotationFilterActive = computed(() => {
    const { labels: picked, source, lock } = annotationFilter.value;
    return picked.length > 0 || source !== 'all' || lock !== 'all';
  });

  /** 标签维度取反：已选中的取消勾选，未选中的加入 */
  function toggleAnnotationFilterLabel(labelId: string) {
    const cur = annotationFilter.value.labels;
    annotationFilter.value.labels = cur.includes(labelId)
      ? cur.filter(id => id !== labelId)
      : [...cur, labelId];
  }

  function resetAnnotationFilter() {
    annotationFilter.value = { labels: [], source: 'all', lock: 'all' };
  }

  /** 当前选中的标注，按标注列表顺序排列（不是点选顺序） */
  const selectedAnnotations = computed(() =>
    currentAnnotations.value.filter(a => selectedAnnotationIds.value.has(a.id)),
  );

  /** 仅当恰好选中一条时返回它；多选与未选都是 null */
  const selectedAnnotation = computed(() => {
    const list = selectedAnnotations.value;
    return list.length === 1 ? list[0]! : null;
  });

  /** 选中条数 */
  const selectedCount = computed(() => selectedAnnotationIds.value.size);

  /**
   * 选中的 pose 标注。
   *
   * 仅在 `task === 'pose'` 且选中的确实是 pose 类型时才有值。
   * 关键点面板靠它决定「显示谁」，两个条件缺一不可。
   */
  const selectedPoseAnnotation = computed(() => {
    if (task.value !== 'pose') return null;
    const ann = selectedAnnotation.value;
    return ann && ann.annotationType === 'pose' ? ann : null;
  });

  /**
   * 选中 pose 的关键点定义。
   *
   * 取自该标注所属标签的 `keypointDefs`；没有选中 pose 时为空数组。
   */
  const selectedPoseKeypoints = computed(() => {
    const ann = selectedPoseAnnotation.value;
    if (!ann) return [];
    return config.value?.labels.find(l => l.id === ann.labelId)?.keypointDefs ?? [];
  });

  /** 已标注的文件名集合 */
  const annotatedFilenames = computed(
    () => new Set(records.value.filter(r => r.annotations.length > 0).map(r => r.imageFilename)),
  );

  /** 筛选后的图片原始索引列表 */
  const filteredImageIndices = computed(() => {
    return images.value
      .map((_, i) => i)
      .filter(i => {
        // 标注筛选
        if (imageFilter.value !== 'all') {
          const annotated = annotatedFilenames.value.has(images.value[i]!);
          if (imageFilter.value === 'annotated' ? !annotated : annotated) return false;
        }
        // 搜索筛选
        if (searchQuery.value) {
          if (!images.value[i]!.toLowerCase().includes(searchQuery.value.toLowerCase()))
            return false;
        }
        return true;
      });
  });

  /** 判断图片是否已标注 */
  function isImageAnnotated(filename: string): boolean {
    return annotatedFilenames.value.has(filename);
  }

  /** 切换到筛选列表中的下一张图 */
  function goToNextImage() {
    const list = filteredImageIndices.value;
    if (list.length === 0) return;
    const pos = list.indexOf(currentImageIndex.value);
    if (pos < list.length - 1) goToImage(list[pos + 1]!);
  }

  /** 切换到筛选列表中的上一张图 */
  function goToPrevImage() {
    const list = filteredImageIndices.value;
    if (list.length === 0) return;
    const pos = list.indexOf(currentImageIndex.value);
    if (pos > 0) goToImage(list[pos - 1]!);
  }

  /**
   * 换项目前同步清空浏览状态。
   *
   * 必须赶在子组件挂载之前调用：图片列表在它自己的 `setup` 里就会读 store，
   * 而 `loadProject` 要到父组件的 `onMounted` 才跑。中间那段窗口里它看到的是
   * 上一个项目的图片。于是「滚到上次那张」会照着旧列表算出一个行号，把跟随
   * 请求白白消费掉还滚错了地方：重进项目就不跟了，第一次进程序才准。
   */
  function resetBrowseState(): void {
    images.value = [];
    records.value = [];
    // 图片列表的搜索/过滤是单次浏览的临时状态，不能漏进下一个项目：
    // 上个项目搜过「img_1」，下个项目一进来就是空列表
    searchQuery.value = '';
    imageFilter.value = 'all';
    showSearch.value = false;
    resetAnnotationFilter();
    currentImageIndex.value = 0;
    selectedAnnotationIds.value = new Set();
    exitImageMulti();
  }

  /**
   * 加载项目：读取配置、标注记录、图片列表，并恢复上次的活跃状态
   * @param projectId - 项目 ID
   * @returns 上次浏览位置是怎么恢复的
   */
  async function loadProject(projectId: string): Promise<ProjectRestore> {
    // 换项目前先把上一个项目的待写盘记录落掉：flush 走的是 config.value.id，
    // 趁它还是旧项目时写，才不会写到新项目去
    await flushPendingSaves();
    resetBrowseState();
    // 进项目重新计一次提示：进出一轮说一遍，不是整个软件生命周期只说一遍
    warnedRemote.delete(projectId);
    config.value = await tauri.getProjectConfig(projectId);
    records.value = await tauri.getProjectRecords(projectId);
    await reloadConflicts();
    if (config.value) {
      images.value = await tauri.listImagesInDir(config.value.imageDir);
      if (config.value.labels.length > 0) {
        // Use last active label if exists and is valid, otherwise use first label
        const lastActiveId = config.value.lastActiveLabelId;
        if (lastActiveId && config.value.labels.some(l => l.id === lastActiveId)) {
          activeLabelId.value = lastActiveId;
        } else {
          activeLabelId.value = config.value.labels[0]!.id;
        }
      }

      // Restore last active draw tool if exists
      if (config.value.lastActiveDrawTool) {
        activeDrawTool.value = config.value.lastActiveDrawTool;
      }

      // 恢复上次浏览的图片，先按文件名找。
      // 索引只在图片列表一成不变时才对得上：外部删掉前面任何一张，它就错位到
      // 另一张图上，而且因为还在范围内，连「越界回退」都不会触发。
      const lastImage = config.value.lastActiveImage;
      const lastIndex = config.value.lastActiveImageIndex;
      const byName = lastImage ? images.value.indexOf(lastImage) : -1;
      if (byName !== -1) {
        currentImageIndex.value = byName;
        selectedAnnotationIds.value = new Set();
        return { imageIndex: byName, restoredFrom: 'name' };
      }
      // 文件名没了（被外部删除/改名）：退回索引并夹到有效范围，
      // 尽量停在原来那一带，而不是硬跳回第一张。
      if (images.value.length > 0 && lastIndex !== undefined && lastIndex >= 0) {
        const fallback = Math.min(lastIndex, images.value.length - 1);
        currentImageIndex.value = fallback;
        selectedAnnotationIds.value = new Set();
        return {
          imageIndex: fallback,
          restoredFrom: 'index',
          missingImage: lastImage,
        };
      }
      currentImageIndex.value = 0;
      selectedAnnotationIds.value = new Set();
      return { imageIndex: 0, restoredFrom: 'start', missingImage: lastImage };
    }
    currentImageIndex.value = 0;
    selectedAnnotationIds.value = new Set();
    return { imageIndex: 0, restoredFrom: 'start' };
  }

  // ── 落盘（合并窗口） ──
  //
  // 拖拽数值是逐帧改字段的，以前每帧都走一次 IPC + 整条记录序列化 + 文件写。
  // 这里合并：同一张图在窗口内的连续改动只写最后一次。
  //
  // 任何要让 Rust 侧读写记录的命令（导出、改名/删除标签、重读记录）之前，
  // 必须先 {@link flushPendingSaves}。否则那边读到的是旧数据，更糟的是我们这份旧记录
  // 会把它在磁盘上的改动盖掉。例如删除标签时，把本该一起删掉的标注又写回去。
  const pendingSaves = new Map<string, AnnotationRecord>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 连续改动的合并窗口。拖拽中每帧都会进，窗口一到落一次盘 */
  const SAVE_DEBOUNCE_MS = 200;

  /**
   * 调试注入的临时标注 id。它们只活在内存里，落盘前一律剔掉。
   * 否则随便一次加锁就会把几百条假数据写进真实的项目文件。
   */
  const ephemeralIds = new Set<string>();

  /** 标记一批标注为临时（调试注入），永远不会写进文件 */
  function markEphemeral(ids: Iterable<string>): void {
    for (const id of ids) ephemeralIds.add(id);
  }

  /** 清掉临时标记（调试数据被移除后调用） */
  function clearEphemeralMarks(): void {
    ephemeralIds.clear();
  }

  /** 剔掉临时标注后的副本；没有临时数据时原样返回，不白拷一份 */
  function withoutEphemeral(record: AnnotationRecord): AnnotationRecord {
    if (ephemeralIds.size === 0) return record;
    return { ...record, annotations: record.annotations.filter(a => !ephemeralIds.has(a.id)) };
  }

  function scheduleSave(record: AnnotationRecord) {
    pendingSaves.set(record.imageFilename, withoutEphemeral(record));
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flushPendingSaves();
    }, SAVE_DEBOUNCE_MS);
  }

  /**
   * 把待写盘的记录立刻写掉。
   * @remarks 给「接下来要让 Rust 读/改记录」的那些路径用，见 {@link scheduleSave}
   */
  async function flushPendingSaves(): Promise<void> {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const batch = [...pendingSaves.values()];
    pendingSaves.clear();
    const name = config.value?.id;
    if (!name) return;
    for (const record of batch) {
      await tauri.saveCurrentRecord(name, record);
    }
    scheduleAutoPush();
  }

  /** 将当前图片的标注记录持久化到磁盘（按图片分文件存储，200ms 内的连续改动合并成一次写） */
  function saveRecords() {
    if (!config.value) return;
    const filename = images.value[currentImageIndex.value];
    if (!filename) return;
    const record = records.value.find(r => r.imageFilename === filename);
    if (!record) return;
    scheduleSave(record);
  }

  /** 将项目配置持久化到磁盘 */
  async function saveConfig() {
    if (!config.value) return;
    await tauri.saveProjectConfig(config.value.id, config.value);
    scheduleAutoPush();
  }

  /** 改完项目静默多久才自动推送 */
  const AUTO_PUSH_DELAY = 5000;

  /** 项目自动推送的计时器，重复保存就重新计时 */
  let autoPushTimer: ReturnType<typeof setTimeout> | undefined;

  // 静默之后推一次。连续编辑时每次都推只是重写同样的字节
  function scheduleAutoPush() {
    clearTimeout(autoPushTimer);
    autoPushTimer = setTimeout(() => void autoPushNow(), AUTO_PUSH_DELAY);
  }

  /**
   * 立刻自动推一次。进入项目与离开项目用它，不等静默。
   *
   * 内容没变的文件会被脏标记挡掉，所以推一个没动过的项目只花两个列表请求。
   */
  /** 各项目本轮进项目后提示过的那批云端改动。同一批不重复提，云端又干净了就复位 */
  const warnedRemote = new Map<string, string>();

  async function autoPushNow(): Promise<void> {
    // 立刻推就别让静默那次再跑一遍，一次改动不该有两次提示
    clearTimeout(autoPushTimer);
    autoPushTimer = undefined;
    const id = config.value?.id;
    if (!id) return;
    const s = useAppStore().settings;
    if (!s.autoPushProject || s.syncProvider === 'none') return;
    if (!config.value?.cloudSync) return;
    // 限流暂停中不发请求，改动攒着等恢复
    const paused = await tauri.syncRateLimitState().catch(() => null);
    if (paused) {
      announcePause(paused.until);
      return;
    }
    try {
      const report = await tauri.syncAutoPushProject(id);
      const changed = report.remoteChanged;
      if (!changed.length) {
        warnedRemote.delete(id);
        return;
      }
      const key = [...changed].sort().join('\n');
      if (warnedRemote.get(id) === key) return;
      warnedRemote.set(id, key);
      useToast().warning(
        i18n.global.t('settings.sync.projectRemoteChanged', {
          name: config.value?.name || id,
          count: changed.length,
        }),
      );
    } catch (e) {
      console.error('[project] 自动推送失败:', e);
    }
  }

  // ============ 标签 CRUD ============

  /**
   * 添加新标签（名称不允许重复）
   * @returns 是否添加成功
   */
  function addLabel(label: LabelDef): boolean {
    if (!config.value) return false;
    if (config.value.labels.some(l => l.name === label.name)) return false;
    config.value.labels.push(label);
    saveConfig();
    return true;
  }

  /** 检查标签名称是否已被占用（可排除指定 ID） */
  function isLabelNameTaken(name: string, excludeId?: string): boolean {
    return !!config.value?.labels.some(l => l.id !== excludeId && l.name === name);
  }

  /** 重命名标签并更新颜色 */
  async function renameLabel(labelId: string, newName: string, newColor: string) {
    if (!config.value) return;
    // rename_label 只写 cfg.json，记录里也不带标签名，落盘不是它的前提；
    // 留着让改名与合并窗口里的标注改动赶同一次推送。Rust 侧只标脏，
    // 真正排推送的那条计时器在这条 flush 里
    await flushPendingSaves();
    config.value = await tauri.renameLabel(config.value.id, labelId, newName, newColor);
  }

  /**
   * 换一个标签的关键点定义与骨架连线。
   *
   * 只动 config，不碰标注记录：改的是「以后关键点按什么顺序落」，
   * 已经落下的坐标不跟着重排。重排等于替用户改数据。
   */
  function updateLabelPoseDefs(
    labelId: string,
    keypointDefs: LabelDef['keypointDefs'],
    skeleton: LabelDef['skeleton'],
  ) {
    const label = config.value?.labels.find(l => l.id === labelId);
    if (!label) return;
    label.keypointDefs = keypointDefs;
    label.skeleton = skeleton;
    saveConfig();
  }

  /**
   * 删除标签
   * @param labelId - 要删除的标签 ID
   * @param deleteAnnotations - 是否同时删除该标签下的所有标注
   * @returns 受影响的标注数量
   */
  async function deleteLabel(labelId: string, deleteAnnotations: boolean) {
    if (!config.value) return;
    // 同上：delete_label 会级联改磁盘记录，必须先落盘
    await flushPendingSaves();
    const result = await tauri.deleteLabel(config.value.id, labelId, deleteAnnotations);
    config.value = result.config;
    if (deleteAnnotations) {
      for (const record of records.value) {
        record.annotations = record.annotations.filter(a => a.labelId !== labelId);
      }
    }
    if (activeLabelId.value && !config.value.labels.some(l => l.id === activeLabelId.value)) {
      activeLabelId.value = config.value.labels[0]?.id ?? '';
    }
    return result.affectedAnnotations;
  }

  /** 根据标签 ID 获取标签名称 */
  function getLabelName(labelId: string): string {
    return config.value?.labels.find(l => l.id === labelId)?.name ?? '';
  }

  /**
   * 根据标签 ID 获取标签颜色。
   *
   * 查不到时给画布角标同款的默认色，面板和 `shapeConfig` 工厂共用一个口径。
   * 两处各写一个 fallback 迟早会岔开。
   */
  function getLabelColor(labelId: string): string {
    return config.value?.labels.find(l => l.id === labelId)?.color ?? '#89b4fa';
  }

  /** 更新标签颜色 */
  function updateLabelColor(labelId: string, color: string) {
    if (!config.value) return;
    const label = config.value.labels.find(l => l.id === labelId);
    if (label) {
      label.color = color;
      saveConfig();
    }
  }

  /** 通用标签属性更新（keypointDefs, skeleton 等） */
  function updateLabelDef(labelId: string, updates: Partial<LabelDef>) {
    if (!config.value) return;
    const idx = config.value.labels.findIndex(l => l.id === labelId);
    if (idx >= 0) {
      config.value.labels[idx] = { ...config.value.labels[idx]!, ...updates };
      saveConfig();
    }
  }

  /** 按图片文件名逐个落盘。saveRecords() 只落当前图片，跨图片的批量改动要靠它 */
  function saveRecordsFor(filenames: Iterable<string>) {
    if (!config.value) return;
    for (const filename of filenames) {
      const record = records.value.find(r => r.imageFilename === filename);
      if (record) scheduleSave(record);
    }
  }

  /**
   * 整体替换某个 label 的 keypointDefs / skeleton，并按 origins 把标注里的 keypoints 重排。
   *
   * `keypoints[i]` 对齐 `keypointDefs[i]`（见 types/annotation.ts）：删一个、换个顺序，
   * 标注不同步的话坐标就整体错位到别的关节上。删定义丢数据就是这么来的。
   * 重排产出与新 defs 等长，没对应的槽位是 `null` 空洞，不压缩。
   *
   * @param origins 新列表第 i 项来自旧列表第几个；新建的填 -1。
   *   旧下标没出现在 origins 里的 = 被删掉。
   */
  function updateKeypointDefs(
    labelId: string,
    keypointDefs: KeypointDef[],
    skeleton: [number, number][],
    origins: number[] = [],
  ) {
    const oldDefs = config.value?.labels.find(l => l.id === labelId)?.keypointDefs ?? [];
    if (origins.length === 0) {
      updateLabelDef(labelId, { keypointDefs, skeleton });
      return;
    }

    // 闸门：origins 必须是「新第 i 项 ← 旧第几个」，长度要与新 defs 一致，取值要在旧 defs 范围内。
    // 对不上就整笔作废（定义也不改）：宁可这个操作没生效，也不能按错的映射把
    // keypoints 改成只剩一条、位置还挂在别的关节上。
    const sane =
      origins.length === keypointDefs.length &&
      origins.every(o => o === -1 || (o >= 0 && o < oldDefs.length));
    if (!sane) {
      console.error('[project] 关键点定义变更被拒绝：origins 与定义对不上', {
        labelId,
        origins,
        oldDefCount: oldDefs.length,
        newDefCount: keypointDefs.length,
      });
      return;
    }

    // 先迁标注，再改定义：反过来的话，中间任何一次「按新定义读画布」都会把
    // keypoints 截断甚至清空（定义已经变短、标注还没跟上），再写回就是静默丢数据。
    const touched = new Set<string>();
    for (const record of records.value) {
      for (const ann of record.annotations) {
        if (ann.annotationType !== 'pose' || ann.labelId !== labelId) continue;
        const kps = ann.keypoints;
        if (!kps || kps.length === 0) continue;
        const next = remapKeypoints(kps, origins);
        // 留痕：删定义时 keypoints 只会少「被删槽位落在已放置区间内」的那些，多掉就是映射错了
        console.warn('[project] keypoints 迁移', {
          annId: ann.id,
          before: kps.filter(Boolean).length,
          after: next.filter(Boolean).length,
          origins,
          oldDefCount: oldDefs.length,
          newDefCount: keypointDefs.length,
        });
        if (next.length === kps.length && next.every((k, i) => k === kps[i])) continue;
        ann.keypoints = next;
        touched.add(record.imageFilename);
      }
    }
    void saveRecordsFor(touched);
    updateLabelDef(labelId, { keypointDefs, skeleton });
  }

  /** 按文件名取标注记录，不存在则建空记录。文件名为空时返回 null */
  function recordAtOrCreate(filename: string): AnnotationRecord | null {
    if (!filename) return null;
    let record = records.value.find(r => r.imageFilename === filename);
    if (!record) {
      record = {
        imageFilename: filename,
        imageWidth: 0,
        imageHeight: 0,
        annotations: [],
      };
      records.value.push(record);
    }
    return record;
  }

  /** 获取当前图片的标注记录，不存在则创建空记录。无图片时返回 null。 */
  function getCurrentRecordOrCreate(): AnnotationRecord | null {
    return recordAtOrCreate(images.value[currentImageIndex.value] ?? '');
  }

  /** 在指定图片上加一条标注并自动保存。目标不必是正在看的那张 */
  function addAnnotationAt(filename: string, ann: Annotation) {
    const record = recordAtOrCreate(filename);
    if (!record) return;
    record.annotations.push(ann);
    saveRecordsFor([filename]);
  }

  /** 添加标注到当前图片并自动保存 */
  function addAnnotation(ann: Annotation) {
    addAnnotationAt(images.value[currentImageIndex.value] ?? '', ann);
  }

  /**
   * 解析预测结果的 `labelId`（预测里放的是类别名，如 "person"）并确保标签存在。
   *
   * 不改入参，返回副本。预测结果会进撤销栈当快照，解析若就地改写，
   * redo 时拿到的就是已经解析过的 uuid，会被当成类别名再建一个以 uuid 命名的标签
   * （现象：重做之后标签名变成一长串 id）。
   *
   * pose 项目顺带把标签的关键点槽位补齐到这批结果的个数：`keypoints[i]` 对齐
   * `keypointDefs[i]`，定义为空时日后补定义，已落下的关键点会被当成多余槽位抹掉。
   * 槽位只增不减，名字先给 `#1` 起的序号，由用户改成语义名。
   *
   * `predict` 传进来就按它的 `resultFilter` 过筛，被筛掉的类别既不落标注也不建标签。
   * 不传就不过筛。`mapped` 在 Rust 那层就筛完了，它认的是模型类别名；这里只管
   * `existing`。分割与魔法棒都不参与过筛。
   *
   * @param predictions 原始预测标注（labelId 为类别名）
   * @param predict 辅助标注配置，只读它的过筛策略
   * @returns labelId 已解析为标签 id 的新数组，外加这次新建或补过槽位的标签
   */
  function resolvePredictionLabels(
    predictions: Annotation[],
    predict?: PredictConfig,
  ): {
    annotations: Annotation[];
    seeded: { name: string; slots: number; created: boolean }[];
  } {
    if (!config.value) {
      return { annotations: predictions.map(p => ({ ...p })), seeded: [] };
    }
    const pose = config.value.task === 'pose';
    const filter = predict && predict.backend !== 'segment' ? predict.common.resultFilter : 'all';
    const allowed = filter === 'existing' ? new Set(config.value.labels.flatMap(l => [l.name, l.id])) : null;
    const seeded = new Map<string, { name: string; slots: number; created: boolean }>();
    let dirty = false;
    const resolved: Annotation[] = [];
    for (const pred of predictions) {
      const className = pred.labelId;
      if (allowed && !allowed.has(className)) continue;
      let label = config.value.labels.find(l => l.name === className || l.id === className);
      let fresh = false;
      if (!label) {
        const made: LabelDef = {
          id: crypto.randomUUID(),
          name: className,
          color: randomColor(),
        };
        if (pose) {
          made.keypointDefs = [];
          made.skeleton = [];
        }
        config.value.labels.push(made);
        label = made;
        fresh = true;
        dirty = true;
      }
      if (pose) {
        const defs = label.keypointDefs ?? [];
        const before = defs.length;
        for (let i = before; i < (pred.keypoints?.length ?? 0); i++) {
          defs.push({ name: '', color: keypointColor(i) });
        }
        // 名字为空的槽按序号补上；界面的 `#idx` 回退是 0 起的，跟人读的序号差一
        let named = false;
        for (let i = 0; i < defs.length; i++) {
          if (!defs[i]!.name) {
            defs[i]!.name = `#${i + 1}`;
            named = true;
          }
        }
        if (defs.length > before) {
          label.keypointDefs = defs;
          dirty = true;
        }
        if (named) dirty = true;
        if (fresh || defs.length > before) {
          seeded.set(label.id, { name: label.name, slots: defs.length, created: fresh });
        }
      }
      resolved.push({ ...pred, labelId: label.id });
    }
    if (dirty) saveConfig();
    return { annotations: resolved, seeded: [...seeded.values()] };
  }

  /**
   * 整份替换某张图的标注列表并持久化。
   *
   * 预测回填、批量导入、以及它们的撤销/重做共用这一条。语义必须是替换，
   * 追加会让 undo/redo 越写越长。目标图可能不是当前正在看的那张，
   * 所以按文件名保存，而不是 saveRecords()。
   *
   * @param targetFilename 目标图片文件名
   * @param annotations 新的完整标注列表（调用方已深拷贝，这里直接接管）
   */
  function setRecordAnnotations(targetFilename: string, annotations: Annotation[]) {
    let record = records.value.find(r => r.imageFilename === targetFilename);
    if (!record) {
      record = { imageFilename: targetFilename, imageWidth: 0, imageHeight: 0, annotations: [] };
      records.value.push(record);
    }
    record.annotations = annotations;
    saveRecordsFor([targetFilename]);
  }

  /** 改指定图片上一条标注的部分字段并自动保存 */
  function updateAnnotationAt(filename: string, id: string, updates: Partial<Annotation>) {
    const record = records.value.find(r => r.imageFilename === filename);
    const idx = record?.annotations.findIndex(a => a.id === id) ?? -1;
    if (!record || idx < 0) return;
    record.annotations[idx] = {
      ...record.annotations[idx],
      ...updates,
    } as Annotation;
    saveRecordsFor([filename]);
  }

  /** 更新指定标注的部分字段并自动保存 */
  function updateAnnotation(id: string, updates: Partial<Annotation>) {
    updateAnnotationAt(images.value[currentImageIndex.value] ?? '', id, updates);
  }

  /**
   * 一次改多条标注。整批移动落盘这类批量路径走这里：逐条 updateAnnotation
   * 每条都触发一轮响应式通知和保存调度，几百条时开销随数量平方增长。
   * 未命中的 id 跳过；同一 id 出现多次按顺序叠加；一条都没命中不写不保存。
   */
  function updateAnnotationsAt(
    filename: string,
    list: { id: string; changes: Partial<Annotation> }[],
  ) {
    if (list.length === 0) return;
    const record = records.value.find(r => r.imageFilename === filename);
    if (!record) return;
    const index = new Map(record.annotations.map((a, i) => [a.id, i]));
    const next = record.annotations.slice();
    let changed = false;
    for (const { id, changes } of list) {
      const i = index.get(id);
      if (i === undefined) continue;
      next[i] = { ...next[i], ...changes } as Annotation;
      changed = true;
    }
    if (!changed) return;
    record.annotations = next;
    saveRecordsFor([filename]);
  }

  /** 一次改当前图片的多条标注 */
  function updateAnnotations(list: { id: string; changes: Partial<Annotation> }[]) {
    updateAnnotationsAt(images.value[currentImageIndex.value] ?? '', list);
  }

  /** 切换标注的锁定状态 */
  function toggleAnnotationLock(id: string) {
    const record = currentRecord.value;
    if (!record) return;
    const ann = record.annotations.find(a => a.id === id);
    if (ann) {
      ann.locked = !ann.locked;
      saveRecords();
    }
  }

  /** 切换单个标注的显示/隐藏（持久化） */
  function toggleAnnotationVisibility(id: string) {
    const record = currentRecord.value;
    if (!record) return;
    const ann = record.annotations.find(a => a.id === id);
    if (ann) {
      ann.hidden = !ann.hidden;
      saveRecords();
    }
  }

  /** 批量切换选中标注的显示/隐藏（持久化） */
  function toggleSelectedVisibility() {
    const record = currentRecord.value;
    if (!record) return;
    for (const id of selectedAnnotationIds.value) {
      const ann = record.annotations.find(a => a.id === id);
      if (ann) ann.hidden = !ann.hidden;
    }
    saveRecords();
  }

  /**
   * 删除指定图片上的一条标注（跳过锁定标注）。
   * @returns 是否真的删掉了；锁定的标注不可删，返回 false
   */
  function deleteAnnotationAt(filename: string, id: string): boolean {
    const record = records.value.find(r => r.imageFilename === filename);
    if (!record) return false;
    const ann = record.annotations.find(a => a.id === id);
    if (ann?.locked) return false;
    record.annotations = record.annotations.filter(a => a.id !== id);
    selectedAnnotationIds.value.delete(id);
    saveRecordsFor([filename]);
    return true;
  }

  /**
   * 删除单个标注（跳过锁定标注）。
   * @returns 是否真的删掉了；锁定的标注不可删，返回 false
   */
  function deleteAnnotation(id: string): boolean {
    return deleteAnnotationAt(images.value[currentImageIndex.value] ?? '', id);
  }

  /**
   * 一次删多条标注（跳过锁定）。整批删除走这里，理由同 updateAnnotationsAt。
   * 选中集只在真的删掉了选中项时整体换一次，不逐条 mutate。
   * @returns 实际删掉的条数
   */
  function deleteAnnotationsAt(filename: string, ids: Iterable<string>): number {
    const remove = new Set(ids);
    if (remove.size === 0) return 0;
    const record = records.value.find(r => r.imageFilename === filename);
    if (!record) return 0;
    const removedIds = new Set(
      record.annotations.filter(a => remove.has(a.id) && !a.locked).map(a => a.id),
    );
    if (removedIds.size === 0) return 0;
    record.annotations = record.annotations.filter(a => !removedIds.has(a.id));
    const sel = selectedAnnotationIds.value;
    if ([...sel].some(id => removedIds.has(id))) {
      selectedAnnotationIds.value = new Set([...sel].filter(id => !removedIds.has(id)));
    }
    saveRecordsFor([filename]);
    return removedIds.size;
  }

  /** 一次删当前图片的多条标注 */
  function deleteAnnotations(ids: Iterable<string>): number {
    return deleteAnnotationsAt(images.value[currentImageIndex.value] ?? '', ids);
  }

  /** 删除所有选中的标注（跳过锁定标注） */
  function deleteSelectedAnnotations() {
    const record = currentRecord.value;
    if (!record) return;
    record.annotations = record.annotations.filter(
      a => !selectedAnnotationIds.value.has(a.id) || a.locked,
    );
    selectedAnnotationIds.value.clear();
    saveRecords();
  }

  /** 将选中标注深拷贝到剪贴板 */
  function copySelectedAnnotations() {
    const record = currentRecord.value;
    if (!record) return;
    clipboard.value = record.annotations
      .filter(a => selectedAnnotationIds.value.has(a.id))
      .map(a => ({
        ...a,
        points: a.points.map(p => ({ ...p })),
        keypoints: a.keypoints?.map(k => (k ? { ...k } : null)),
      }));
  }

  /** 从剪贴板粘贴标注（生成新 ID，自动选中粘贴结果） */
  function pasteAnnotations() {
    if (clipboard.value.length === 0) return;
    const record = getCurrentRecordOrCreate();
    if (!record) return;
    const newIds: string[] = [];
    for (const ann of clipboard.value) {
      const newAnn: Annotation = {
        ...ann,
        id: crypto.randomUUID(),
        points: ann.points.map(p => ({ x: p.x + 20, y: p.y + 20 })),
        keypoints: ann.keypoints?.map(k => (k ? { ...k, x: k.x + 20, y: k.y + 20 } : null)),
        locked: false,
      };
      record.annotations.push(newAnn);
      newIds.push(newAnn.id);
    }
    selectedAnnotationIds.value = new Set(newIds);
    saveRecords();
  }

  /** 上次选中的标注 ID（用于范围选择） */
  const lastSelectedId = ref<string | null>(null);

  /**
   * 选中标注
   * @param id - 标注 ID
   * @param addToSelection - 是否追加到当前选中（Ctrl/Cmd 模式）
   * @param rangeSelect - 是否范围选择（Shift 模式）
   */
  function selectAnnotation(id: string, addToSelection = false, rangeSelect = false) {
    // 范围取面板里看得见的连续一段，锚点被筛掉时退化成单选
    const list = visibleAnnotations.value;
    if (rangeSelect && lastSelectedId.value) {
      const startIdx = list.findIndex(a => a.id === lastSelectedId.value);
      const endIdx = list.findIndex(a => a.id === id);
      if (startIdx !== -1 && endIdx !== -1) {
        const from = Math.min(startIdx, endIdx);
        const to = Math.max(startIdx, endIdx);
        selectedAnnotationIds.value = new Set(list.slice(from, to + 1).map(a => a.id));
        lastSelectedId.value = id;
        return;
      }
    }
    if (addToSelection) {
      const next = new Set(selectedAnnotationIds.value);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      selectedAnnotationIds.value = next;
    } else {
      const cur = selectedAnnotationIds.value;
      const ann = currentAnnotations.value.find(a => a.id === id);
      // 再点同一条已单独选中的组内标注 = 上浮到整个组（最外层，与画布点选同粒度）。
      // 没有组可上浮的散标注才走取消选中，与一般列表的点击习惯一致。
      if (cur.size === 1 && cur.has(id) && ann?.groupId) {
        selectedAnnotationIds.value = new Set(
          outermostGroupMemberIds(currentAnnotations.value, id),
        );
      } else {
        // Toggle: if this is the only selected item, deselect it
        selectedAnnotationIds.value = cur.has(id) && cur.size === 1 ? new Set() : new Set([id]);
      }
    }
    lastSelectedId.value = id;
  }

  /** 清除所有标注的选中状态 */
  function clearSelection() {
    selectedAnnotationIds.value = new Set();
    lastSelectedId.value = null;
  }

  /**
   * 整体替换选中集（画布选中 → store 同步用）。
   *
   * 必须换掉整个 Set 而不是原地增删：watch 盯的是 ref 本身，原地改不会触发，
   * 画布与面板的选中就会各走各的。锚点跟着走，否则画布选中之后再 Shift 点面板，
   * 范围会从上一次面板点击的位置算起。
   */
  function setSelection(ids: Iterable<string>) {
    const next = new Set(ids);
    selectedAnnotationIds.value = next;
    lastSelectedId.value = next.size === 1 ? [...next][0]! : null;
  }

  /** 选中当前图片筛选后可见的全部标注 */
  function selectAllAnnotations() {
    const record = currentRecord.value;
    if (!record) return;
    selectedAnnotationIds.value = new Set(visibleAnnotations.value.map(a => a.id));
    lastSelectedId.value =
      selectedAnnotationIds.value.size === 1 ? [...selectedAnnotationIds.value][0]! : null;
  }

  // 筛掉的行没地方取消勾选，批量操作也会打到看不见的标注：选中集跟着列表走
  watch(visibleAnnotations, list => {
    const ids = [...selectedAnnotationIds.value];
    if (ids.length === 0) return;
    const visible = new Set(list.map(a => a.id));
    if (ids.every(id => visible.has(id))) return;
    setSelection(ids.filter(id => visible.has(id)));
  });

  // ---- 图片多选 ----
  /**
   * 勾中的图片按文件名记，不按下标。
   *
   * 删一张图后面所有下标就前移一位，按下标存就得跟着重排。文件名在图片目录里唯一。
   */
  const imageMultiSelect = ref(false);
  const selectedImageFilenames = ref<Set<string>>(new Set());
  /** 上次勾中的文件名，范围选择的锚点 */
  const lastSelectedImage = ref<string | null>(null);
  const selectedImageCount = computed(() => selectedImageFilenames.value.size);

  function enterImageMulti() {
    imageMultiSelect.value = true;
  }

  function exitImageMulti() {
    imageMultiSelect.value = false;
    selectedImageFilenames.value = new Set();
    lastSelectedImage.value = null;
  }

  /** 勾选或取消一张图，并把它设为范围锚点 */
  function toggleImageSelected(index: number) {
    const name = images.value[index];
    if (!name) return;
    const next = new Set(selectedImageFilenames.value);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    selectedImageFilenames.value = next;
    lastSelectedImage.value = name;
  }

  /**
   * 从锚点到这一张整段勾选，段按过滤后的顺序取。
   *
   * 锚点不动，连续 Shift 点几处都从同一起点铺开；没有锚点就退化成单张勾选。
   */
  function selectImageRange(index: number) {
    const list = filteredImageIndices.value;
    const end = list.indexOf(index);
    const start = lastSelectedImage.value
      ? list.findIndex(i => images.value[i] === lastSelectedImage.value)
      : -1;
    if (start === -1 || end === -1) {
      toggleImageSelected(index);
      return;
    }
    const [from, to] = start < end ? [start, end] : [end, start];
    selectedImageFilenames.value = new Set(list.slice(from, to + 1).map(i => images.value[i]!));
  }

  /** 全选与反选都只作用于当前筛选后显示的这一批 */
  function selectAllImages() {
    selectedImageFilenames.value = new Set(filteredImageIndices.value.map(i => images.value[i]!));
    lastSelectedImage.value = null;
  }

  function invertImageSelection() {
    const next = new Set<string>();
    for (const i of filteredImageIndices.value) {
      const name = images.value[i]!;
      if (!selectedImageFilenames.value.has(name)) next.add(name);
    }
    selectedImageFilenames.value = next;
    lastSelectedImage.value = null;
  }

  function clearImageSelection() {
    selectedImageFilenames.value = new Set();
    lastSelectedImage.value = null;
  }

  /** 图片列表变动后丢掉已经不在的勾选，计数才不会虚高 */
  function pruneImageSelection() {
    const alive = new Set(images.value);
    selectedImageFilenames.value = new Set(
      [...selectedImageFilenames.value].filter(n => alive.has(n)),
    );
    if (lastSelectedImage.value && !alive.has(lastSelectedImage.value)) {
      lastSelectedImage.value = null;
    }
  }

  /**
   * 跳转到指定图片
   * @param index - 目标图片索引
   */
  function goToImage(index: number) {
    if (index >= 0 && index < images.value.length) {
      currentImageIndex.value = index;
      selectedAnnotationIds.value.clear();
    }
  }

  /** 跳转到下一张图片（循环） */
  function nextImage() {
    if (images.value.length === 0) return;
    const nextIdx = (currentImageIndex.value + 1) % images.value.length;
    goToImage(nextIdx);
  }

  /** 跳转到上一张图片（循环） */
  function prevImage() {
    if (images.value.length === 0) return;
    const prevIdx =
      currentImageIndex.value === 0 ? images.value.length - 1 : currentImageIndex.value - 1;
    goToImage(prevIdx);
  }

  /** 重新加载图片列表和标注记录（同步外部变更） */
  async function reloadImages() {
    if (!config.value) return;
    // 接下来要从磁盘重读记录，先把待写盘的落掉，否则读回来的是旧的
    await flushPendingSaves();
    const currentFilename = images.value[currentImageIndex.value];

    const newImages = await tauri.listImagesInDir(config.value.imageDir);
    images.value = newImages;
    pruneImageSelection();
    // Reload latest annotation records from disk to sync with external changes
    records.value = await tauri.getProjectRecords(config.value.id);

    if (currentFilename) {
      const newIndex = newImages.indexOf(currentFilename);
      if (newIndex !== -1) {
        currentImageIndex.value = newIndex;
      } else {
        currentImageIndex.value = Math.max(0, newImages.length - 1);
      }
    } else {
      currentImageIndex.value = 0;
    }
    selectedAnnotationIds.value.clear();
  }

  // ── 冲突副本 ──

  /** 本项目的冲突副本，由推送覆盖前留底产生 */
  const conflicts = ref<SyncConflictItem[]>([]);

  /** 有冲突副本的图片文件名，缩略图据此打标记 */
  const conflictImages = computed(
    () => new Set(conflicts.value.map(c => c.imageFilename).filter((n): n is string => !!n)),
  );

  /** 某张图的冲突副本 */
  function conflictsOf(filename: string): SyncConflictItem[] {
    return conflicts.value.filter(c => c.imageFilename === filename);
  }

  /** 重查冲突副本。读不到就当作没有，不影响项目本身 */
  async function reloadConflicts() {
    const id = config.value?.id;
    if (!id) return;
    try {
      conflicts.value = await tauri.syncListProjectConflicts(id);
    } catch {
      conflicts.value = [];
    }
  }

  /** 把副本写回原文件，并把内存里那份重读 */
  async function restoreConflict(item: SyncConflictItem) {
    const id = config.value?.id;
    if (!id) return;
    await flushPendingSaves();
    await tauri.syncRestoreProjectConflict(id, item.relativePath);
    if (item.kind === 'record') {
      await reloadRecords();
    } else {
      // 配置类副本写回的是 cfg 与 predict，内存里那份也要更新
      config.value = await tauri.getProjectConfig(id);
    }
    await reloadConflicts();
  }

  /** 删掉一个副本 */
  async function deleteConflict(relativePath: string) {
    const id = config.value?.id;
    if (!id) return;
    await tauri.syncDeleteProjectConflict(id, relativePath);
    await reloadConflicts();
  }

  /** 删掉一批副本 */
  async function deleteConflicts(relativePaths: string[]) {
    const id = config.value?.id;
    if (!id) return;
    for (const path of relativePaths) {
      await tauri.syncDeleteProjectConflict(id, path);
    }
    await reloadConflicts();
  }

  /** 删掉全部副本 */
  async function clearConflicts() {
    const id = config.value?.id;
    if (!id) return;
    await tauri.syncClearProjectConflicts(id);
    await reloadConflicts();
  }

  /** 重读项目配置。标签表被外部改过（比如 Agent 回滚）之后用它 */
  async function reloadConfig() {
    if (!config.value) return;
    config.value = await tauri.getProjectConfig(config.value.id);
  }

  /** 从磁盘重读标注记录，不重列图片 */
  async function reloadRecords() {
    if (!config.value) return;
    // 接下来要从磁盘重读记录，先把待写盘的落掉，否则读回来的是旧的
    await flushPendingSaves();
    records.value = await tauri.getProjectRecords(config.value.id);
    selectedAnnotationIds.value.clear();
  }

  /**
   * 删除指定图片及其标注记录
   * @param index - 要删除的图片索引
   */
  async function deleteImage(index: number) {
    if (!config.value || index < 0 || index >= images.value.length) return;
    const filename = images.value[index];
    if (!filename) return;
    const filePath = `${config.value.imageDir}/${filename}`;
    await tauri.deleteFile(filePath);
    // 记录跟着图走，留在盘上会变成孤儿一路同步到云
    await tauri.deleteProjectRecord(config.value.id, filename);
    images.value.splice(index, 1);
    records.value = records.value.filter(r => r.imageFilename !== filename);
    pruneImageSelection();
    saveRecords();
    if (currentImageIndex.value === index) {
      if (currentImageIndex.value >= images.value.length) {
        currentImageIndex.value = Math.max(0, images.value.length - 1);
      }
      selectedAnnotationIds.value.clear();
    } else if (currentImageIndex.value > index) {
      currentImageIndex.value -= 1;
    }
  }

  /** 清空搜索框输入的内容 */
  function clearSearchQuery() {
    searchQuery.value = '';
  }

  /** 切换搜索状态显示 */
  function toggleSearch() {
    if (showSearch.value) {
      closeSearch();
    } else {
      openSearch();
    }
  }

  /** 展开搜索 */
  function openSearch() {
    showSearch.value = true;
  }

  /** 关闭搜索 */
  function closeSearch() {
    showSearch.value = false;
  }

  // Persist last active label to project config
  let saveLabelTimeout: number | null = null;
  watch(activeLabelId, newId => {
    if (!config.value) return;

    // Debounce save to avoid frequent disk writes
    if (saveLabelTimeout) clearTimeout(saveLabelTimeout);
    saveLabelTimeout = window.setTimeout(async () => {
      if (!config.value) return;
      config.value.lastActiveLabelId = newId;
      await saveConfig();
    }, 300);
  });

  // 选中只活在当前图。换图就作废：不清的话上一张的 id 还留在集合里，
  // Delete 会照着它删到别的图上，画布也会留着没有形状可挂的选中框
  watch(currentImageIndex, () => clearSelection());

  // Persist last active image index to project config
  let saveImageTimeout: number | null = null;
  watch(currentImageIndex, newIndex => {
    if (!config.value) return;

    // Debounce save to avoid frequent disk writes
    if (saveImageTimeout) clearTimeout(saveImageTimeout);
    saveImageTimeout = window.setTimeout(async () => {
      if (!config.value) return;
      config.value.lastActiveImageIndex = newIndex;
      // 一起记下文件名：索引在外部增删图片后会错位，恢复时以它为准
      config.value.lastActiveImage = images.value[newIndex];
      await saveConfig();
    }, 300);
  });

  // Persist last active draw tool to project config
  let saveDrawToolTimeout: number | null = null;
  watch(activeDrawTool, newTool => {
    if (!config.value) return;

    // Debounce save to avoid frequent disk writes
    if (saveDrawToolTimeout) clearTimeout(saveDrawToolTimeout);
    saveDrawToolTimeout = window.setTimeout(async () => {
      if (!config.value) return;
      config.value.lastActiveDrawTool = newTool;
      await saveConfig();
    }, 300);
  });

  return {
    config,
    labels,
    task,
    records,
    currentImageIndex,
    annotationsEpoch,
    touchAnnotations,
    images,
    clipboard,
    selectedAnnotationIds,
    activeLabelId,
    activeLabelName,
    activeDrawTool,
    imageFilter,
    showSearch,
    searchQuery,
    listFollowRequest,
    requestListFollow,
    resetBrowseState,
    currentRecord,
    currentAnnotations,
    visibleAnnotations,
    lockedAnnotationIds,
    annotationFilter,
    annotationFilterActive,
    toggleAnnotationFilterLabel,
    resetAnnotationFilter,
    selectedAnnotations,
    selectedAnnotation,
    selectedCount,
    selectedPoseAnnotation,
    selectedPoseKeypoints,
    annotatedFilenames,
    filteredImageIndices,
    goToNextImage,
    goToPrevImage,
    loadProject,
    saveRecords,
    flushPendingSaves,
    autoPushNow,
    markEphemeral,
    clearEphemeralMarks,
    saveConfig,
    getCurrentRecordOrCreate,
    addLabel,
    isLabelNameTaken,
    getLabelName,
    getLabelColor,
    renameLabel,
    updateLabelPoseDefs,
    deleteLabel,
    updateLabelColor,
    updateLabelDef,
    updateKeypointDefs,
    addAnnotation,
    addAnnotationAt,
    resolvePredictionLabels,
    setRecordAnnotations,
    updateAnnotation,
    updateAnnotationAt,
    updateAnnotations,
    updateAnnotationsAt,
    toggleAnnotationLock,
    toggleAnnotationVisibility,
    toggleSelectedVisibility,
    deleteAnnotation,
    deleteAnnotationAt,
    deleteAnnotations,
    deleteAnnotationsAt,
    deleteSelectedAnnotations,
    copySelectedAnnotations,
    pasteAnnotations,
    selectAnnotation,
    clearSelection,
    setSelection,
    selectAllAnnotations,
    imageMultiSelect,
    selectedImageFilenames,
    selectedImageCount,
    enterImageMulti,
    exitImageMulti,
    toggleImageSelected,
    selectImageRange,
    selectAllImages,
    invertImageSelection,
    clearImageSelection,
    goToImage,
    nextImage,
    prevImage,
    reloadImages,
    reloadConfig,
    reloadRecords,
    deleteImage,
    conflicts,
    conflictImages,
    conflictsOf,
    reloadConflicts,
    restoreConflict,
    deleteConflict,
    deleteConflicts,
    clearConflicts,
    isImageAnnotated,
    clearSearchQuery,
    toggleSearch,
    openSearch,
    closeSearch,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useProjectStore, import.meta.hot));
}
