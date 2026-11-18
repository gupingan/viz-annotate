import type { Annotation, LabelDef } from '@viz-annotate/types';
import { clonePlain } from '@viz-annotate/composables';
import { tauri } from '@/api';
import type { useProjectStore } from '@/stores/project';

type ProjectStore = ReturnType<typeof useProjectStore>;

/**
 * 一件工具动过的那张图，前后各是什么样。
 *
 * 撤销栈照它登记反操作：整份替换是最省事也最不会漏的差量表达，
 * 逐字段的增删改在跨图时要按图分组，反而容易记漏。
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
 * 一次可以带好几张图，`image` 不写就只能是正在看的那张 —— 猜错就是改到别的图上，
 * 所以多图时必须点名。
 */
function targetImage(store: ProjectStore, body: Record<string, unknown>): string {
  const named = typeof body.image === 'string' ? body.image.trim() : '';
  const filename = named || (store.images[store.currentImageIndex] ?? '');
  if (!filename) throw new Error('没有指定图片，现在也没有正在看的那张');
  if (named && !store.images.includes(named)) throw new Error(`项目里没有这张图：${named}`);
  return filename;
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
  store.touchAnnotations();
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

/** expect 里出现的字段都要与当前值相等，少一条都不放行 */
function matches(current: Annotation, expect: Record<string, unknown>): boolean {
  const now = current as unknown as Record<string, unknown>;
  return Object.entries(expect).every(
    ([key, want]) => JSON.stringify(now[key]) === JSON.stringify(want),
  );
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
  store.touchAnnotations();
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
  store.touchAnnotations();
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

/**
 * 删图片，连它名下的标注记录一起删。
 *
 * 必须点名，没有「全部」：删掉的图找不回来，回滚点也只记标注不记图片本身。
 */
async function imageDelete(store: ProjectStore, input: unknown): Promise<ToolResult> {
  const body = asObject(input, '入参');
  const names = asArray(body.images, 'images').map(n => String(n ?? '').trim());
  if (!names.length) throw new Error('images 要点名，不接受空列表');
  const removed: string[] = [];
  for (const name of names) {
    const index = store.images.indexOf(name);
    if (index < 0) throw new Error(`项目里没有这张图：${name}`);
    await store.deleteImage(index);
    removed.push(name);
  }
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
