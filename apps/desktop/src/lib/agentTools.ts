import type { Annotation, LabelDef } from '@viz-annotate/types';
import { clonePlain } from '@viz-annotate/composables';
import { tauri } from '@/api';
import type { useProjectStore } from '@/stores/project';

type ProjectStore = ReturnType<typeof useProjectStore>;

/**
 * 一件工具动过的那张图，前后各是什么样。
 *
 * 撤销栈照它登记反操作，画布照它刷新：整份替换是最省事也最不会漏的差量表达，
 * 逐字段的增删改在跨图时要按图分组，反而容易记漏。
 * 不在这里喊 `touchAnnotations` —— 那条路会整份重画，把这张图的撤销栈一起作废。
 */
export interface ToolChange {
  filename: string;
  before: Annotation[];
  after: Annotation[];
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
 * 把一轮的改动按图合并成一步。
 *
 * 一轮里同一张图可能被好几件工具碰过。回滚点要的是「发言之前」到「发言之后」，
 * 撤销要的是一步，两者都按图合并：before 取最早那次，after 取最晚那次。
 */
export function mergeChanges(changes: ToolChange[]): ToolChange[] {
  const byFile = new Map<string, ToolChange>();
  for (const change of changes) {
    const prev = byFile.get(change.filename);
    byFile.set(change.filename, {
      filename: change.filename,
      before: prev?.before ?? change.before,
      after: change.after,
    });
  }
  return [...byFile.values()];
}

/**
 * 跑一件工具。
 *
 * 改动一律走 store 的命令层，撤销栈和画布才跟着走。`annotation_patch` 的
 * `expect` 逐字段比对当前值，对不上就拒 —— 改人工标过的标注之前必须先读，
 * 这是唯一能强制住的地方。
 *
 * 删图与推送是异步的，所以整件工具都在 async 里跑。
 */
export async function runToolCall(
  store: ProjectStore,
  name: string,
  input: unknown,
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
      case 'label_rename':
        return labelRename(store, input);
      case 'label_delete':
        return labelDelete(store, input);
      case 'image_list':
        return imageList(store, input);
      case 'image_delete':
        return await imageDelete(store, input);
      case 'sync_push':
        return await syncPush(store);
      default:
        return { ok: false, output: `没有这件工具：${name}` };
    }
  } catch (e) {
    return { ok: false, output: String(e) };
  }
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${what} 要是一个对象`);
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} 要是一个数组`);
  return value;
}

/**
 * 这一件工具要动哪张图。
 *
 * 一次可以带好几张图，`image` 不写就只能是正在看的那张 —— 猜错就是改到别的图上。
 * 文件名对不上就报错，顺带让它去查准，而不是挑一条看起来像的动手。
 */
function targetImage(store: ProjectStore, body: Record<string, unknown>): string {
  const named = typeof body.image === 'string' ? body.image.trim() : '';
  const filename = named || (store.images[store.currentImageIndex] ?? '');
  if (!filename) throw new Error('没有指定图片，现在也没有正在看的那张');
  if (named && !store.images.includes(named)) throw new Error(noSuchImage(store, named));
  return filename;
}

/** 文件名对不上时的那句。要它去查准，别顺手挑一条像的 */
function noSuchImage(store: ProjectStore, name: string): string {
  return `项目里没有这张图：${name}。先调 image_list 按关键字查一次，照返回的那条原样抄。`;
}

function annotationsOf(store: ProjectStore, filename: string): Annotation[] {
  return store.records.find(r => r.image_filename === filename)?.annotations ?? [];
}

function read(store: ProjectStore, input: unknown): ToolResult {
  const filename = targetImage(store, asObject(input, '入参'));
  // 还没建过记录就是「一张标注都没有」，不是错误
  return {
    ok: true,
    output: JSON.stringify({
      image: filename,
      annotations: annotationsOf(store, filename),
      labels: store.labels.map(l => ({ id: l.id, name: l.name })),
    }),
  };
}

function add(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const filename = targetImage(store, body);
  const items = asArray(body.annotations, 'annotations');
  const before = clonePlain(annotationsOf(store, filename));
  const known = new Set(store.labels.map(l => l.id));
  const added: string[] = [];
  for (const raw of items) {
    const item = asObject(raw, 'annotations[]');
    const labelId = String(item.label_id ?? '');
    if (!known.has(labelId)) {
      throw new Error(`label_id 不认识：${labelId}。先读一次拿标签表`);
    }
    const points = asArray(item.points, 'points').map(p => {
      const pt = asObject(p, 'points[]');
      return { x: Number(pt.x), y: Number(pt.y) };
    });
    if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
      throw new Error('points 里要有数字的 x 与 y');
    }
    const annotation: Annotation = {
      id: crypto.randomUUID(),
      annotation_type: String(item.annotation_type ?? 'point') as Annotation['annotation_type'],
      label_id: labelId,
      points,
      locked: false,
    };
    const keypoints = parseKeypoints(item.keypoints);
    if (keypoints) annotation.keypoints = keypoints;
    store.addAnnotationAt(filename, annotation);
    added.push(annotation.id);
  }
  return {
    ok: true,
    output: `在 ${filename} 上加了 ${added.length} 条：${added.join(', ')}`,
    changes: [changeOf(store, filename, before)],
  };
}

/**
 * pose 的关键点按下标对齐，中间的洞是 `null`。
 *
 * 只存「已放的前 N 个」的话，未放置只能表示成尾巴，
 * 把未放置的定义调到前面就会让别人的坐标整体前移顶到它的槽上。
 */
function parseKeypoints(value: unknown): Annotation['keypoints'] {
  if (!Array.isArray(value)) return undefined;
  return value.map(entry => {
    if (entry === null || entry === undefined) return null;
    const point = asObject(entry, 'keypoints[]');
    const x = Number(point.x);
    const y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error('keypoints 里要有数字的 x 与 y');
    }
    return { x, y, visibility: visibilityOf(point.visibility) };
  });
}

/** 0=不可见 1=遮挡 2=可见。模型给的越界值夹进这个范围 */
function visibilityOf(value: unknown): 0 | 1 | 2 {
  const n = Math.min(2, Math.max(0, Math.trunc(Number(value ?? 2))));
  return n === 0 ? 0 : n === 1 ? 1 : 2;
}

/**
 * expect 里出现的字段都要与当前值相等，少一条都不放行。
 *
 * 数字按容差比：坐标要穿一次模型的文本输出，小数点后十几位原样回来几乎不可能，
 * 逐位卡死等于逼它只敢比对 label_id，读后再写就退化成摆设。半像素以内不算改动 ——
 * 真人动一下框至少是一个像素。
 */
function matches(current: Annotation, expect: Record<string, unknown>): boolean {
  const now = current as unknown as Record<string, unknown>;
  return Object.entries(expect).every(([key, want]) => valueMatches(now[key], want));
}

function valueMatches(now: unknown, want: unknown): boolean {
  if (typeof now === 'number' && typeof want === 'number') {
    return Math.abs(now - want) <= 0.5;
  }
  if (Array.isArray(now) && Array.isArray(want)) {
    return now.length === want.length && now.every((v, i) => valueMatches(v, want[i]));
  }
  if (now && want && typeof now === 'object' && typeof want === 'object') {
    const a = now as Record<string, unknown>;
    const b = want as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k =>
      valueMatches(a[k], b[k]),
    );
  }
  // 双方都没有的字段按相等算：读出来的记录不一定带全所有字段
  return JSON.stringify(now ?? null) === JSON.stringify(want ?? null);
}

function patch(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const filename = targetImage(store, body);
  const id = String(body.id ?? '');
  const before = clonePlain(annotationsOf(store, filename));
  const current = before.find(a => a.id === id);
  if (!current) throw new Error(`在 ${filename} 上找不到标注：${id}。先读一次`);
  if (!matches(current, asObject(body.expect, 'expect'))) {
    return {
      ok: false,
      output: `expect 对不上，这条已经不是你读到的样子了。当前值：${JSON.stringify(current)}`,
    };
  }
  const set = asObject(body.set, 'set');
  const updates: Partial<Annotation> = {};
  for (const key of ['annotation_type', 'label_id', 'points', 'locked', 'hidden'] as const) {
    if (key in set) (updates as Record<string, unknown>)[key] = set[key];
  }
  if ('label_id' in updates) {
    const known = new Set(store.labels.map(l => l.id));
    if (!known.has(updates.label_id!)) throw new Error(`label_id 不认识：${updates.label_id}`);
  }
  // keypoints 的槽位要按下标对齐，先过一遍解析，别把裸数组直接落进去
  if ('keypoints' in set) {
    updates.keypoints = parseKeypoints(set.keypoints);
  }
  store.updateAnnotationAt(filename, id, updates);
  return {
    ok: true,
    output: `改好了 ${filename} 上的 ${id}：${JSON.stringify(updates)}`,
    changes: [changeOf(store, filename, before)],
  };
}

function remove(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const filename = targetImage(store, body);
  const id = String(body.id ?? '');
  const before = clonePlain(annotationsOf(store, filename));
  if (!store.deleteAnnotationAt(filename, id)) {
    throw new Error(`在 ${filename} 上删不掉 ${id}：要么没有这条，要么它被锁住了`);
  }
  return {
    ok: true,
    output: `删掉了 ${filename} 上的 ${id}`,
    changes: [changeOf(store, filename, before)],
  };
}

function changeOf(store: ProjectStore, filename: string, before: Annotation[]): ToolChange {
  return { filename, before, after: clonePlain(annotationsOf(store, filename)) };
}

// ==================== 标签 ====================

function labelAdd(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const name = String(body.name ?? '').trim();
  if (!name) throw new Error('name 不能为空');
  const label: LabelDef = {
    id: crypto.randomUUID(),
    name,
    color: typeof body.color === 'string' && body.color ? body.color : '#ef4444',
  };
  if (!store.addLabel(label)) throw new Error('加标签没成功，多半是名字或颜色不合法');
  return { ok: true, output: `加了标签 ${name}（id ${label.id}）` };
}

function labelRename(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const id = String(body.id ?? '');
  const found = store.labels.find(l => l.id === id);
  if (!found) throw new Error(`找不到标签：${id}。先读一次拿标签表`);
  const name = 'name' in body ? String(body.name ?? '').trim() : found.name;
  const color = 'color' in body && body.color ? String(body.color) : found.color;
  if (!name) throw new Error('name 不能为空');
  void store.renameLabel(id, name, color);
  return { ok: true, output: `标签 ${id} 改成 ${name} / ${color}` };
}

function labelDelete(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const id = String(body.id ?? '');
  const found = store.labels.find(l => l.id === id);
  if (!found) throw new Error(`找不到标签：${id}。先读一次拿标签表`);
  const deleteAnnotations = body.delete_annotations === true;
  void store.deleteLabel(id, deleteAnnotations);
  return {
    ok: true,
    output: `删了标签 ${found.name}${deleteAnnotations ? '，连它名下的标注一起删了' : '，名下的标注留着但没了标签'}`,
  };
}

// ==================== 图片与同步 ====================

/** 一次最多报这么多条，免得把上下文撑爆 */
const IMAGE_LIST_CAP = 200;

/**
 * 查项目里到底有哪些图片。
 *
 * 文件名要逐字符对上才能动手。用户口述的写法（分隔符、大小写）常常和盘上不同，
 * 「a_b.jpg」和「a.b.jpg」就是两张图，所以动手前先来查一次。
 */
function imageList(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const query = typeof body.query === 'string' ? body.query.trim().toLowerCase() : '';
  const matched = query
    ? store.images.filter(n => n.toLowerCase().includes(query))
    : store.images.slice();
  const shown = matched.slice(0, IMAGE_LIST_CAP);
  return {
    ok: true,
    output: JSON.stringify({
      total: matched.length,
      returned: shown.length,
      truncated: matched.length > shown.length,
      images: shown,
    }),
  };
}

/**
 * 删图片，连它名下的标注记录一起删。
 *
 * 必须点名，没有「全部」：删掉的图找不回来，回滚点也只记标注不记图片本身。
 * 先整批对完名字再动手 —— 一半删掉了才发现后面有一条不认识，比一次都不删更糟。
 */
async function imageDelete(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, '入参');
  const names = asArray(body.images, 'images').map(n => String(n ?? '').trim());
  if (!names.length) throw new Error('images 要点名，不接受空列表');
  for (const name of names) {
    if (!name || !store.images.includes(name)) throw new Error(noSuchImage(store, name));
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
    output: `删了 ${removed.length} 张图，标注记录一并删了：${removed.join('、')}`,
  };
}

/** 推一次云同步。没配远端时命令自己会报错，原样带给模型 */
async function syncPush(store: ProjectStore): Promise<ToolResult> {
  const projectId = store.config?.id ?? '';
  if (!projectId) throw new Error('还没有打开项目');
  const report = await tauri.syncPushProject(projectId);
  const parts = [
    `写了 ${report.pushed.length} 份`,
    `覆盖 ${report.overwritten.length} 份`,
    `没变 ${report.unchanged.length} 份`,
  ];
  if (report.remoteChanged.length) {
    parts.push(
      `云端被别的设备改过 ${report.remoteChanged.length} 份，这次没覆盖：${report.remoteChanged.join('、')}`,
    );
  }
  if (report.errors.length)
    parts.push(`出错 ${report.errors.length} 处：${report.errors.join('；')}`);
  return { ok: true, output: parts.join('，') };
}
