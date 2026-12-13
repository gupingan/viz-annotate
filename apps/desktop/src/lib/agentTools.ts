import type { Annotation, KeypointDef, LabelDef } from '@viz-annotate/types';
import { clonePlain } from '@viz-annotate/composables';
import { arg, CLAUSE_SEP, INPUT_WORD, LIST_SEP, out, SENTENCE_SEP } from '@/lib/agentCopy';
import { tauri } from '@/api';
import { reportLine } from '@/api/invoke';
import type { useProjectStore } from '@/stores/project';
import { resultsToAnnotations } from '@/lib/predictAnnotations';
import { withSlotPositions } from '@/lib/keypointLayout';
import {
  annotationToWire,
  asArray,
  assertKeypointsFitDefs,
  assertKeypointsOnlyPose,
  assertPointsMatch,
  assertTypeFitsTask,
  asCoord,
  asObject,
  firstMismatch,
  mergeChanges,
  parseKeypoints,
  PATCHABLE_FIELDS,
  parsePoints,
  TASK_ANNOTATION_TYPES,
  TOOL_ANNOTATION_TYPES,
  WIRE_TO_FIELD,
  type ToolChange,
} from '@/lib/annotationInput';

type ProjectStore = ReturnType<typeof useProjectStore>;

export { mergeChanges };
export type { ToolChange };

/** 按当前语言拼接并列项与分句 */
function joinList(items: string[]): string {
  return items.join(LIST_SEP);
}

function joinClauses(items: string[]): string {
  return items.filter(Boolean).join(CLAUSE_SEP);
}

function joinSentences(items: string[]): string {
  return items.filter(Boolean).join(SENTENCE_SEP);
}

/**
 * 一件工具的执行结果，回给模型的那句话。
 */
export interface ToolResult {
  ok: boolean;
  output: string;
  /** 动过标注的那些图。没动过就不带 */
  changes?: ToolChange[];
}

/**
 * 工具要动到 store 之外的两件事，由调用方接过去。
 *
 * 这两件都牵着工作区和会话：一个要走工作区的 selectImage 才画得出来，
 * 一个要走会话的回滚点写盘。收成两个回调，这一层就不必认识它们。
 */
export interface ToolContext {
  /** 切到哪张图 */
  openImage(index: number): void;
  /** 撤掉一个回滚点。`at` 不给就撤最新那个 */
  revertSnapshot(at?: string): Promise<{ ok: boolean; message: string }>;
}


/**
 * 跑一件工具。
 *
 * 改动一律走 store 的命令层，撤销栈和画布才跟着走。`annotation_patch` 的
 * `expect` 逐字段比对当前值，对不上就拒。改人工标过的标注之前必须先读，
 * 这是唯一能强制住的地方。
 *
 * 删图、导出、预测、回滚是异步的，所以整件工具都在 async 里跑。
 */
export async function runToolCall(
  store: ProjectStore,
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    switch (name) {
      case 'annotation_read':
        return read(store, input);
      case 'annotation_add':
        return add(store, input);
      case 'annotation_patch':
        return patch(store, input);
      case 'annotation_remove':
        return remove(store, input);
      case 'label_add':
        return labelAdd(store, input);
      // 下面这几件是 async。`return promise` 在 async 函数里不会被同一层的 catch
      // 接住，必须 await：否则报错穿过整轮，已经算好的工具结果一起丢
      case 'label_rename':
        return await labelRename(store, input);
      case 'label_delete':
        return labelDelete(store, input);
      case 'image_list':
        return imageList(store, input);
      case 'image_open':
        return imageOpen(store, input, ctx);
      case 'image_delete':
        return await imageDelete(store, input);
      case 'sync_push':
        return await syncPush(store);
      case 'export_data':
        return await exportData(store, input);
      case 'predict_run':
        return await predictRun(store, input);
      case 'segment_image':
        return await segmentImage(store, input);
      case 'count_instances':
        return await countInstances(store, input);
      case 'revert_changes':
        return await revertChanges(input, ctx);
      default:
        return { ok: false, output: out('unknownTool', { name }) };
    }
  } catch (e) {
    return { ok: false, output: String(e) };
  }
}


/**
 * 这一件工具要动哪张图。
 *
 * 一次可以带好几张图，`image` 不写就只能是正在看的那张。猜错就是改到别的图上。
 * 文件名对不上就报错，顺带让它去查准，而不是挑一条看起来像的动手。
 */
function targetImage(store: ProjectStore, body: Record<string, unknown>): string {
  const named = typeof body.image === 'string' ? body.image.trim() : '';
  return resolveImage(store, named);
}

/**
 * 这次要动哪几张图。`images` 或 `image` 二选一。
 *
 * 文件名对不上就报错，顺带让它去查准，而不是挑一条看起来像的动手。
 */
function targetImages(store: ProjectStore, body: Record<string, unknown>): string[] {
  const named = Array.isArray(body.images)
    ? body.images.map(n => String(n ?? '').trim())
    : [targetImage(store, body)];
  for (const name of named) {
    if (!name || !store.images.includes(name)) throw new Error(noSuchImage(name));
  }
  return named;
}

/** 文件名不写就是当前那张；写了就要逐字符对上 */
function resolveImage(store: ProjectStore, named: string): string {
  const filename = named || (store.images[store.currentImageIndex] ?? '');
  if (!filename) throw new Error(arg('noImage'));
  if (named && !store.images.includes(named)) throw new Error(noSuchImage(named));
  return filename;
}

/** 文件名对不上时的提示：要求模型查准，不接受近似猜测 */
function noSuchImage(name: string): string {
  return arg('noSuchImage', { name });
}

function annotationsOf(store: ProjectStore, filename: string): Annotation[] {
  return store.records.find(r => r.imageFilename === filename)?.annotations ?? [];
}

function read(store: ProjectStore, input: unknown): ToolResult {
  const filename = targetImage(store, asObject(input, INPUT_WORD));
  const record = store.records.find(r => r.imageFilename === filename);
  // 选中只活在当前图：切图就把上一张的选中清掉了，画布也不留它的高亮。
  // 所以只报当前图的，不跨图找。跨图找只会把上一张的残留报成「还选着」
  const currentImage = store.images[store.currentImageIndex] ?? '';
  // 还没建过记录就是「一张标注都没有」，不是错误
  return {
    ok: true,
    // 这份 JSON 是给模型看的，键名跟着工具 schema 走 snake_case，不跟 Annotation 的驼峰
    output: JSON.stringify({
      image: filename,
      // 0 表示这张图还没在工作区打开过，尺寸没量出来
      image_width: record?.imageWidth ?? 0,
      image_height: record?.imageHeight ?? 0,
      annotations: (record?.annotations ?? []).map(annotationToWire),
      current_image: currentImage,
      // 只在 current_image 与 image 是同一张时才有意义。
      // 用户说「选中的这条」「我框的这个」指的就是它们
      selected: clonePlain(store.selectedAnnotations).map(annotationToWire),
      labels: store.labels.map(l => ({ id: l.id, name: l.name })),
    }),
  };
}

/** add 的两份入参：`targets` 多图各标各的，`image`+`annotations` 单图 */
function addTargets(store: ProjectStore, body: Record<string, unknown>): [string, unknown[]][] {
  if ('targets' in body) {
    if ('annotations' in body) throw new Error(arg('targetsExclusive'));
    return asArray(body.targets, 'targets').map(raw => {
      const target = asObject(raw, 'targets[]');
      const image = typeof target.image === 'string' ? target.image.trim() : '';
      return [resolveImage(store, image), asArray(target.annotations, 'annotations')] as [
        string,
        unknown[],
      ];
    });
  }
  return [[targetImage(store, body), asArray(body.annotations, 'annotations')]];
}

function add(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const targets = addTargets(store, body);
  const changes: ToolChange[] = [];
  const said: string[] = [];
  // 先整批解析完再动手：解析到一半报错的话，前面那几张已经落了盘
  const task = store.config?.task || '';
  const parsed = targets.map(
    ([filename, items]) =>
      [filename, items.map(raw => parseAddItem(raw, store.labels, task))] as const,
  );
  for (const [filename, items] of parsed) {
    // 一张都没解析出东西就别登记改动，空命令会让撤销多出一步没动过的
    if (!items.length) continue;
    const before = clonePlain(annotationsOf(store, filename));
    for (const annotation of items) store.addAnnotationAt(filename, annotation);
    changes.push(changeOf(store, filename, before));
    said.push(
      out('addedOn', {
        image: filename,
        count: items.length,
        list: joinList(items.map(describeAdded)),
      }),
    );
  }
  return {
    ok: true,
    output: said.length ? joinClauses(said) : out('addedNone'),
    changes: changes.length ? changes : undefined,
  };
}

function parseAddItem(raw: unknown, knownLabels: LabelDef[], task: string): Annotation {
  const item = asObject(raw, 'annotations[]');
  // 入参键名是工具 schema 定的 snake_case，落进 Annotation 才是驼峰
  const labelId = String(item.label_id ?? '');
  const label = knownLabels.find(l => l.id === labelId);
  if (!label) {
    throw new Error(arg('unknownLabelId', { id: labelId }));
  }
  const annotationType = String(item.annotation_type ?? 'point');
  assertTypeFitsTask(task, annotationType);
  const annotation: Annotation = {
    id: crypto.randomUUID(),
    annotationType: annotationType as Annotation['annotationType'],
    labelId,
    points: parsePoints(item.points, 'points'),
    locked: false,
  };
  const keypoints = parseKeypoints(item.keypoints);
  if (keypoints) {
    assertKeypointsOnlyPose(annotationType);
    assertKeypointsFitDefs(keypoints, label.keypointDefs?.length ?? 0, label.name);
    annotation.keypoints = keypoints;
  }
  assertPointsMatch(annotationType, annotation.points);
  return annotation;
}



/**
 * 落盘的 id 之外再报一句几何。
 *
 * 0~1 归一化当成像素交过来、两点重合这类错，光看 id 看不出来，模型也就没机会察觉。
 */
function describeAdded(annotation: Annotation): string {
  const [a, b] = annotation.points;
  const box =
    a && b
      ? out('boxFromTo', { ax: a.x, ay: a.y, bx: b.x, by: b.y })
      : out('pointCount', { count: annotation.points.length });
  const placed = annotation.keypoints?.filter(Boolean).length ?? 0;
  const tail = placed ? out('keypointCount', { count: placed }) : '';
  return `${annotation.id}${box}${tail}`;
}

function patch(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const filename = targetImage(store, body);
  const id = String(body.id ?? '');
  const before = clonePlain(annotationsOf(store, filename));
  const current = before.find(a => a.id === id);
  if (!current) throw new Error(arg('noAnnotation', { image: filename, id }));

  const set = asObject(body.set, 'set');
  const setKeys = Object.keys(set);
  // 认不出的键当场拒。放过去的话一条改动都落不下来，却照样报「改好了」
  const bad = setKeys.filter(k => !(PATCHABLE_FIELDS as readonly string[]).includes(k));
  if (bad.length) {
    return {
      ok: false,
      output: out('unknownSetFields', {
        bad: joinList(bad),
        fields: joinList([...PATCHABLE_FIELDS]),
      }),
    };
  }
  if (!setKeys.length) return { ok: false, output: out('emptySet') };

  // 锁着的标注只让动 locked / hidden 两态，几何、标签、类型、分组一律拒。
  // 画布靠 isInteractive 挡，面板靠 patchAnnotation 里同一份字段白名单，这里是第三个写入口。
  if (current.locked) {
    const allowed = ['locked', 'hidden'];
    const refused = setKeys.filter(k => !allowed.includes(k));
    if (refused.length) {
      return {
        ok: false,
        output: out('lockedFields', {
          id,
          image: filename,
          allowed: joinList(allowed),
          refused: joinList(refused),
        }),
      };
    }
  }

  const mismatch = firstMismatch(current, asObject(body.expect, 'expect'));
  if (mismatch !== null) {
    return {
      ok: false,
      output: out('expectMismatch', {
        field: mismatch,
        current: JSON.stringify(annotationToWire(current)),
      }),
    };
  }

  const updates: Partial<Annotation> = {};
  for (const wire of setKeys) {
    const field = WIRE_TO_FIELD[wire as keyof typeof WIRE_TO_FIELD];
    if (wire === 'points') updates.points = parsePoints(set.points, 'points');
    // keypoints 的槽位要按下标对齐，先过一遍解析，别把裸数组直接落进去
    else if (wire === 'keypoints') updates.keypoints = parseKeypoints(set.keypoints);
    else if (wire === 'group_id')
      updates.groupId = set.group_id ? String(set.group_id) : undefined;
    else (updates as Record<string, unknown>)[field] = set[wire];
  }
  if ('labelId' in updates) {
    const known = new Set(store.labels.map(l => l.id));
    if (!known.has(updates.labelId!))
      throw new Error(arg('unknownLabelIdShort', { id: updates.labelId! }));
  }
  // 只在这次动了类型或点的时候判：改个锁定、隐藏不该被历史遗留的坏几何拦住
  if ('annotationType' in updates) {
    assertTypeFitsTask(store.config?.task || '', updates.annotationType!);
  }
  if ('keypoints' in updates) {
    assertKeypointsOnlyPose(updates.annotationType ?? current.annotationType);
    const label = store.labels.find(l => l.id === (updates.labelId ?? current.labelId));
    if (label) {
      assertKeypointsFitDefs(updates.keypoints, label.keypointDefs?.length ?? 0, label.name);
    }
  }
  if ('annotationType' in updates || 'points' in updates) {
    assertPointsMatch(
      updates.annotationType ?? current.annotationType,
      updates.points ?? current.points,
    );
  }
  store.updateAnnotationAt(filename, id, updates);
  return {
    ok: true,
    output: out('patched', { image: filename, id, set: JSON.stringify(set) }),
    changes: [changeOf(store, filename, before)],
  };
}

function remove(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const filename = targetImage(store, body);
  const id = String(body.id ?? '');
  const before = clonePlain(annotationsOf(store, filename));
  if (!store.deleteAnnotationAt(filename, id)) {
    throw new Error(arg('cannotDelete', { image: filename, id }));
  }
  return {
    ok: true,
    output: out('deleted', { image: filename, id }),
    changes: [changeOf(store, filename, before)],
  };
}

function changeOf(store: ProjectStore, filename: string, before: Annotation[]): ToolChange {
  return { filename, before, after: clonePlain(annotationsOf(store, filename)) };
}

// ==================== 标签 ====================

/** pose 的关键点定义与骨架连线。只在 pose 任务上才有意义 */
function parseKeypointDefs(value: unknown, what: string): KeypointDef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  // 补摆位：模型给的定义多半只有名字和颜色，缺坐标就全落在 (0.5, 0.5)，预览成一坨
  return withSlotPositions(
    value.map(raw => {
      const item = asObject(raw, `${what}[]`);
      const name = String(item.name ?? '').trim();
      if (!name) throw new Error(arg('keypointNameRequired', { what }));
      const def: KeypointDef = {
        name,
        color: typeof item.color === 'string' && item.color ? item.color : '#22d3ee',
      };
      const x = asCoord(item.x);
      const y = asCoord(item.y);
      if (Number.isFinite(x)) def.x = x;
      if (Number.isFinite(y)) def.y = y;
      return def;
    }),
  );
}

/** 骨架连线是关键点下标对，越界那条连不上，报出来好过画错 */
function parseSkeleton(value: unknown, defs?: KeypointDef[]): [number, number][] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map(raw => {
    const pair = asArray(raw, 'skeleton[]');
    const a = asCoord(pair[0]);
    const b = asCoord(pair[1]);
    if (!Number.isInteger(a) || !Number.isInteger(b))
      throw new Error(arg('skeletonPair'));
    if (defs && (a < 0 || b < 0 || a >= defs.length || b >= defs.length)) {
      throw new Error(arg('skeletonOutOfRange', { a, b, count: defs.length }));
    }
    return [a, b] as [number, number];
  });
}

function labelAdd(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const name = String(body.name ?? '').trim();
  if (!name) throw new Error(arg('nameEmpty'));
  // 关键点定义只在 pose 项目上有对象可依：pose 少了它无处放点，
  // 别的项目带上它则纯属没用的配置
  const task = store.config?.task || '';
  const hasDefs = Array.isArray(body.keypoint_defs) && body.keypoint_defs.length > 0;
  const hasSkeleton = Array.isArray(body.skeleton) && body.skeleton.length > 0;
  if (task === 'pose' && !hasDefs) throw new Error(arg('labelNeedsKeypointDefs', { task }));
  if (task !== 'pose' && (hasDefs || hasSkeleton)) {
    throw new Error(arg('keypointDefsWrongTask', { task }));
  }
  const defs = parseKeypointDefs(body.keypoint_defs, 'keypoint_defs');
  const label: LabelDef = {
    id: crypto.randomUUID(),
    name,
    color: typeof body.color === 'string' && body.color ? body.color : '#ef4444',
    keypointDefs: defs,
    skeleton: parseSkeleton(body.skeleton, defs),
  };
  if (!store.addLabel(label)) throw new Error(out('labelAddFailed'));
  return {
    ok: true,
    output: defs
      ? out('labelAddedKeypoints', { name, id: label.id, count: defs.length })
      : out('labelAdded', { name, id: label.id }),
  };
}

async function labelRename(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const id = String(body.id ?? '');
  const found = store.labels.find(l => l.id === id);
  if (!found) throw new Error(arg('noSuchLabel', { id }));
  const name = 'name' in body ? String(body.name ?? '').trim() : found.name;
  const color = 'color' in body && body.color ? String(body.color) : found.color;
  if (!name) throw new Error(arg('nameEmpty'));
  // renameLabel 会整份换掉 config，得等它落定再动关键点定义
  await store.renameLabel(id, name, color);
  // 关键点定义整份另存：只改一个字段也要整份给，不然骨架连线不知道照谁的
  const defs = parseKeypointDefs(body.keypoint_defs, 'keypoint_defs');
  if (defs) {
    const skeleton = parseSkeleton(body.skeleton, defs) ?? found.skeleton;
    store.updateLabelPoseDefs(id, defs, skeleton);
    return {
      ok: true,
      output: out('labelRenamedKeypoints', { id, name, color, count: defs.length }),
    };
  }
  return { ok: true, output: out('labelRenamed', { id, name, color }) };
}

function labelDelete(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const id = String(body.id ?? '');
  const found = store.labels.find(l => l.id === id);
  if (!found) throw new Error(arg('noSuchLabel', { id }));
  const deleteAnnotations = body.delete_annotations === true;
  void store.deleteLabel(id, deleteAnnotations);
  return {
    ok: true,
    output: deleteAnnotations
      ? out('labelDeletedWith', { name: found.name })
      : out('labelDeletedKept', { name: found.name }),
  };
}

// ==================== 图片 ====================

/** 一次最多报这么多条，再多会把上下文撑爆 */
const IMAGE_LIST_CAP = 200;

/**
 * 查项目里到底有哪些图片。
 *
 * 文件名要逐字符对上才能动手。用户口述的写法（分隔符、大小写）常常和盘上不同，
 * 「a_b.jpg」和「a.b.jpg」就是两张图，所以动手前先来查一次。
 */
function imageList(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const query = typeof body.query === 'string' ? body.query.trim().toLowerCase() : '';
  const matched = query
    ? store.images.filter(n => n.toLowerCase().includes(query))
    : store.images.slice();
  const shown = matched.slice(0, IMAGE_LIST_CAP);
  // with_status 一次问清「哪些还没标」，不必逐张读过来
  const withStatus = body.with_status === true;
  return {
    ok: true,
    output: JSON.stringify({
      total: matched.length,
      returned: shown.length,
      truncated: matched.length > shown.length,
      images: withStatus
        ? shown.map(name => {
            const anns = annotationsOf(store, name);
            return {
              name,
              annotations: anns.length,
              labels: [...new Set(anns.map(a => a.labelId))],
            };
          })
        : shown,
    }),
  };
}

/** 切到哪张图。走工作区的选图路子，不在这里自己换当前图 */
function imageOpen(store: ProjectStore, input: unknown, ctx: ToolContext): ToolResult {
  const body = asObject(input, INPUT_WORD);
  const named = typeof body.image === 'string' ? body.image.trim() : '';
  let index = -1;
  if (named) {
    index = store.images.indexOf(named);
    if (index < 0) throw new Error(noSuchImage(named));
  } else if (Number.isInteger(Number(body.index))) {
    index = Number(body.index);
    if (index < 0 || index >= store.images.length) {
      throw new Error(arg('indexOutOfRange', { index, count: store.images.length }));
    }
  } else {
    throw new Error(arg('imageOrIndex'));
  }
  ctx.openImage(index);
  return {
    ok: true,
    output: out('imageOpened', { number: index + 1, name: store.images[index]! }),
  };
}

/**
 * 删图片，连它名下的标注记录一起删。
 *
 * 必须点名，没有「全部」：删掉的图找不回来，回滚点也只记标注不记图片本身。
 * 先整批对完名字再动手。一半删掉了才发现后面有一条不认识，比一次都不删更糟。
 */
async function imageDelete(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const names = asArray(body.images, 'images').map(n => String(n ?? '').trim());
  if (!names.length) throw new Error(arg('imagesRequired'));
  for (const name of names) {
    if (!name || !store.images.includes(name)) throw new Error(noSuchImage(name));
  }
  const removed: string[] = [];
  for (const name of names) {
    await store.deleteImage(store.images.indexOf(name));
    removed.push(name);
  }
  // 图和记录都没了，寄存的形状跟着作废
  store.touchAnnotations();
  return {
    ok: true,
    output: out('imagesDeleted', {
      count: removed.length,
      list: joinList(removed),
    }),
  };
}

// ==================== 同步、导出、预测、回滚 ====================

/** 推一次云同步。没配远端时命令自己会报错，原样带给模型 */
async function syncPush(store: ProjectStore): Promise<ToolResult> {
  const projectId = store.config?.id ?? '';
  if (!projectId) throw new Error(arg('noProject'));
  const report = await tauri.syncPushProject(projectId);
  const parts = [
    out('syncWrote', { count: report.pushed.length }),
    out('syncOverwritten', { count: report.overwritten.length }),
    out('syncUnchanged', { count: report.unchanged.length }),
  ];
  if (report.remoteChanged.length) {
    parts.push(
      out('syncRemoteChanged', {
        count: report.remoteChanged.length,
        list: joinList(report.remoteChanged),
      }),
    );
  }
  if (report.errors.length)
    // 这句随会话落盘，换语言不会重写旧记录，所以取固定的英文那份
    parts.push(
      out('syncErrors', {
        count: report.errors.length,
        list: joinList(report.errors.map(e => reportLine(e, 'en'))),
      }),
    );
  return { ok: true, output: joinClauses(parts) };
}

/**
 * 导出标注包。
 *
 * `path` 给了就写那儿（绝对路径），不给就落在项目的 exports/ 下。
 * 已存在的文件一律不覆盖。模型给错一个名字就抹掉别人的东西，赔不起。
 */
async function exportData(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const projectId = store.config?.id ?? '';
  if (!projectId) throw new Error(arg('noProject'));
  const format = String(body.format ?? '').trim().toLowerCase();
  const name = String(body.name ?? '').trim() || 'export';
  const output = typeof body.path === 'string' ? body.path.trim() : '';
  // 导出在 Rust 侧从磁盘读记录：待写盘的先落掉，否则导出去的不是最新标注
  await store.flushPendingSaves();
  const ratio = Number(body.train_ratio ?? 0.8);
  const path = await tauri.exportProject(projectId, format, name, ratio, output || undefined);
  return { ok: true, output: out('exported', { format, path }) };
}

/**
 * 这次推理走的是哪条路。
 *
 * 预测是花钱花时间的事，跑完不说是哪条路、哪个模型，用户没法判断结果可不可信。
 */
function predictRoute(config: Awaited<ReturnType<typeof tauri.loadPredictConfig>>): string {
  switch (config.backend) {
    case 'yolo-onnx':
      return out('routeModel', {
        route: 'yolo-onnx',
        value: config.yoloOnnx.modelPath || out('notConfigured'),
      });
    case 'ultralytics-api':
      return out('routeModel', {
        route: 'ultralytics-api',
        value: config.ultralyticsApi.modelId || out('notConfigured'),
      });
    case 'python-script':
      return out('routeScript', {
        route: 'python-script',
        value: config.pythonScript.scriptPath || out('notConfigured'),
      });
    default:
      return String(config.backend);
  }
}

/** 预测过程中新建或补过关键点槽位的标签 */
type Seed = { name: string; slots: number; created: boolean };

/** 多张图各报一次，同名的以后一次为准 */
function collectSeeds(into: Seed[], got: Seed[]) {
  for (const s of got) {
    const at = into.findIndex(x => x.name === s.name);
    if (at < 0) into.push(s);
    else into[at] = s;
  }
}

function seedSentences(seeds: Seed[]): string[] {
  return seeds.map(s => {
    if (!s.created) return out('labelGrown', { name: s.name, count: s.slots });
    return s.slots
      ? out('labelCreated', { name: s.name, count: s.slots })
      : out('labelCreatedEmpty', { name: s.name });
  });
}

/**
 * 跑一遍辅助标注的推理，结果追加到图上。
 *
 * 只追加不覆盖：已有的人工标注原样留着。预测标出来的 `labelId` 是类别名，
 * 落盘前先解析成标签 id。边写边解析会让 redo 拿 uuid 当类别名再建一个。
 */
async function predictRun(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const projectId = store.config?.id ?? '';
  if (!projectId) throw new Error(arg('noProject'));
  const imageDir = store.config!.imageDir;
  const task = store.config!.task || 'detect';
  const named = targetImages(store, body);
  const config = await tauri.loadPredictConfig(projectId);
  const route = predictRoute(config);
  const changes: ToolChange[] = [];
  const said: string[] = [];
  const seeds: Seed[] = [];
  let skipped = 0;
  let filtered = 0;
  const failed: string[] = [];
  for (const filename of named) {
    try {
      const results = await tauri.runPredictWithConfig(
        imageDir + '/' + filename,
        imageDir,
        config,
        task,
      );
      const made = resultsToAnnotations(results, task);
      skipped += made.skipped;
      if (!made.annotations.length) {
        said.push(out('predictNone', { image: filename }));
        continue;
      }
      const before = clonePlain(annotationsOf(store, filename));
      const { annotations: predicted, seeded } = store.resolvePredictionLabels(
        made.annotations,
        config,
      );
      if (predicted.length) {
        for (const ann of predicted) store.addAnnotationAt(filename, ann);
        changes.push(changeOf(store, filename, before));
        said.push(out('predictAdded', { image: filename, count: predicted.length }));
      }
      filtered += made.annotations.length - predicted.length;
      collectSeeds(seeds, seeded);
    } catch (e) {
      failed.push(`${filename}: ${String(e)}`);
    }
  }
  const parts = [out('predictRoute', { route }), joinClauses(said)];
  if (skipped) parts.push(out('predictSkipped', { count: skipped }));
  if (filtered) parts.push(out('predictFiltered', { count: filtered }));
  parts.push(...seedSentences(seeds));
  if (failed.length) parts.push(out('predictFailed', { list: joinClauses(failed) }));
  return {
    ok: failed.length === 0,
    output: joinSentences(parts),
    changes: changes.length ? changes : undefined,
  };
}

/** 模型包 id → 名字。一份会话里只读一次：包是机器级登记，跑着的时候不会变 */
let packNames: Promise<Map<string, string>> | null = null;

async function packNameOf(packId: string): Promise<string> {
  packNames ??= tauri
    .listModelPacks()
    .then(list => new Map(list.map(p => [p.id, p.name])))
    .catch(() => new Map<string, string>());
  return (await packNames).get(packId) || packId;
}

/**
 * 分割那两件工具的共同前置：概念短语与模型包。
 *
 * 模型包取 predict.json 那套，与魔法棒、辅助标注共用一份配置。
 */
async function segmentSetup(store: ProjectStore, body: Record<string, unknown>) {
  const projectId = store.config?.id ?? '';
  if (!projectId) throw new Error(arg('noProject'));
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) throw new Error(arg('promptRequired'));
  const config = await tauri.loadPredictConfig(projectId);
  const packId = config.segment.packId;
  if (!packId) throw new Error(out('packNotConfigured'));
  return { prompt, config, packId, packName: await packNameOf(packId) };
}

/** 一次概念分割的命中换成推理结果形状，好过现成的落标注转换 */
function hitToResult(
  labelName: string,
  hit: { score: number; bbox: [number, number, number, number]; polygon: [number, number][] },
) {
  return {
    labelName,
    confidence: hit.score,
    bbox: hit.bbox,
    polygon: hit.polygon,
    obb: [],
    keypoints: [],
  };
}

/**
 * 按概念切出图里的所有实例，逐条追加为标注。
 *
 * 只追加不覆盖：已有的人工标注原样留着。落标签优先用 `label`，
 * 不给就拿概念短语当标签名。
 */
async function segmentImage(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const { prompt, config, packId, packName } = await segmentSetup(store, body);
  const imageDir = store.config!.imageDir;
  const task = store.config!.task || 'detect';
  // other 这种自由项目没有固定形状，折不出「该任务的那种标注」
  if (!TASK_ANNOTATION_TYPES[task]) {
    throw new Error(out('segmentTaskUnsupported', { task }));
  }
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const labelName = label || prompt;
  const named = targetImages(store, body);
  const changes: ToolChange[] = [];
  const said: string[] = [];
  const seeds: Seed[] = [];
  const failed: string[] = [];
  let skipped = 0;
  for (const filename of named) {
    try {
      const result = await tauri.segmentWithText(
        packId,
        `${imageDir}/${filename}`,
        prompt,
        config.common.confThreshold,
        config.common.segSimplify,
      );
      const made = resultsToAnnotations(
        result.hits.map(h => hitToResult(labelName, h)),
        task,
      );
      skipped += made.skipped;
      if (!made.annotations.length) {
        // 找到了但一条都落不成，和压根没找到是两回事，不能都说成「没有」
        said.push(
          result.hits.length
            ? out('segmentUnusable', { image: filename, count: result.hits.length, prompt })
            : out('segmentNone', { image: filename, prompt }),
        );
        continue;
      }
      const before = clonePlain(annotationsOf(store, filename));
      // 分割只按概念提示找，不参与结果过筛
      const { annotations: predicted, seeded } = store.resolvePredictionLabels(made.annotations);
      if (predicted.length) {
        for (const ann of predicted) store.addAnnotationAt(filename, ann);
        changes.push(changeOf(store, filename, before));
        said.push(
          out('segmentAdded', { image: filename, count: predicted.length, prompt }),
        );
      }
      collectSeeds(seeds, seeded);
    } catch (e) {
      failed.push(`${filename}: ${String(e)}`);
    }
  }
  said.push(...seedSentences(seeds));
  return segmentOutcome(packName, said, failed, changes, skipped);
}

/**
 * 数一数图里有几个这个概念的实例，不动任何标注。
 *
 * 只要个数：worker 那边连掩码都不摊开，数个数用不上轮廓。
 */
async function countInstances(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const { prompt, config, packId, packName } = await segmentSetup(store, body);
  const imageDir = store.config!.imageDir;
  const named = targetImages(store, body);
  const said: string[] = [];
  const failed: string[] = [];
  for (const filename of named) {
    try {
      const count = await tauri.segmentCount(
        packId,
        `${imageDir}/${filename}`,
        prompt,
        config.common.confThreshold,
      );
      said.push(out('segmentCount', { image: filename, count, prompt }));
    } catch (e) {
      failed.push(`${filename}: ${String(e)}`);
    }
  }
  return segmentOutcome(packName, said, failed);
}

/** 分割两件工具的收尾：报出用的是哪个包，再逐图说结果 */
function segmentOutcome(
  packName: string,
  said: string[],
  failed: string[],
  changes?: ToolChange[],
  skipped = 0,
): ToolResult {
  const parts = [out('segmentPack', { value: packName }), joinClauses(said)];
  if (skipped) parts.push(out('predictSkipped', { count: skipped }));
  if (failed.length) parts.push(out('predictFailed', { list: joinClauses(failed) }));
  return {
    ok: failed.length === 0,
    output: joinSentences(parts),
    changes: changes?.length ? changes : undefined,
  };
}

/** 撤回滚点。`at` 不给就撤最新的那个 */
async function revertChanges(input: unknown, ctx: ToolContext): Promise<ToolResult> {
  const body = asObject(input, INPUT_WORD);
  const at = typeof body.at === 'string' ? body.at.trim() : '';
  // 没撤成就要报失败：回一句「这个会话还没有可回滚点」却带 ok，
  // 模型会当它做完了
  const done = await ctx.revertSnapshot(at || undefined);
  return { ok: done.ok, output: done.message };
}
