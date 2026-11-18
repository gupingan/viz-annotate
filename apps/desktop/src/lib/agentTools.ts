import type { Annotation, LabelDef } from '@viz-annotate/types';
import type { useProjectStore } from '@/stores/project';

type ProjectStore = ReturnType<typeof useProjectStore>;

/**
 * 一件工具的执行结果，回给模型的那句话。
 */
export interface ToolResult {
  ok: boolean;
  output: string;
}

/**
 * 跑一件工具。
 *
 * 改动一律走 store 的命令层，撤销栈和画布才跟着走。`annotation_patch` 的
 * `expect` 逐字段比对当前值，对不上就拒 —— 改人工标过的标注之前必须先读，
 * 这是唯一能强制住的地方。
 */
export function runToolCall(store: ProjectStore, name: string, input: unknown): ToolResult {
  try {
    switch (name) {
      case 'annotation_read':
        return read(store);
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
      default:
        return { ok: false, output: `没有这件工具：${name}` };
    }
  } catch (e) {
    return { ok: false, output: String(e) };
  }
}

/** 改动类的工具才要求记录已经存在 */
function recordOf(store: ProjectStore) {
  const record = store.currentRecord;
  if (!record) throw new Error('这张图还没有标注记录');
  return record;
}

function read(store: ProjectStore): ToolResult {
  // 还没建过记录就是「一张标注都没有」，不是错误
  const record = store.currentRecord;
  return {
    ok: true,
    output: JSON.stringify({
      annotations: record?.annotations ?? [],
      labels: store.labels.map(l => ({ id: l.id, name: l.name })),
    }),
  };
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

function add(store: ProjectStore, input: unknown): ToolResult {
  const body = asObject(input, '入参');
  const items = asArray(body.annotations, 'annotations');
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
    store.addAnnotation(annotation);
    store.touchAnnotations();
    added.push(annotation.id);
  }
  return { ok: true, output: `加了 ${added.length} 条：${added.join(', ')}` };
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
  const id = String(body.id ?? '');
  const current = recordOf(store).annotations.find(a => a.id === id);
  if (!current) throw new Error(`找不到标注：${id}。先读一次`);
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
  store.updateAnnotation(id, updates);
  store.touchAnnotations();
  return { ok: true, output: `改好了：${JSON.stringify(updates)}` };
}

function remove(store: ProjectStore, input: unknown): ToolResult {
  const id = String(asObject(input, '入参').id ?? '');
  if (!store.deleteAnnotation(id)) throw new Error(`找不到标注：${id}。先读一次`);
  store.touchAnnotations();
  return { ok: true, output: `删掉了 ${id}` };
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
