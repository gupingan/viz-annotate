import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { Annotation, AnnotationRecord } from '@viz-annotate/types';

const { saveCurrentRecord } = vi.hoisted(() => ({ saveCurrentRecord: vi.fn(async () => {}) }));
vi.mock('@/api', () => ({ tauri: { saveCurrentRecord } }));
vi.mock('@/lib/syncPause', () => ({ announcePause: vi.fn() }));
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ settings: {} }) }));

import { useProjectStore } from '../project';

/**
 * 批量写回 store 的语义。
 *
 * 整批移动 / 删除几百条时逐条 updateAnnotation / deleteAnnotation 是平方级开销
 * （每条一轮响应式通知 + 保存调度），批量路径必须一次写入、一次保存。
 */

function ann(i: number, locked = false): Annotation {
  return {
    id: `a${i}`,
    labelId: 'l1',
    annotationType: 'rectangle',
    points: [
      { x: i, y: i },
      { x: i + 10, y: i + 10 },
    ],
    locked,
    hidden: false,
    fromPredict: false,
  } as Annotation;
}

function seed(n: number, lockedEvery = 0): AnnotationRecord[] {
  return [
    {
      imageFilename: 'a.jpg',
      annotations: Array.from({ length: n }, (_, i) => ann(i, lockedEvery > 0 && i % lockedEvery === 0)),
    } as AnnotationRecord,
  ];
}

describe('project store 批量标注写入', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    saveCurrentRecord.mockClear();
    const store = useProjectStore();
    store.config = { id: 'p1', labels: [] } as any;
    store.images = ['a.jpg'];
    store.currentImageIndex = 0;
    store.records = seed(5);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('updateAnnotations 一次改多条，只保存一次', async () => {
    const store = useProjectStore();
    store.updateAnnotations([
      { id: 'a1', changes: { points: [{ x: 99, y: 99 }] } },
      { id: 'a3', changes: { points: [{ x: 77, y: 77 }] } },
    ]);
    expect(store.records[0]!.annotations[1]!.points[0]).toEqual({ x: 99, y: 99 });
    expect(store.records[0]!.annotations[3]!.points[0]).toEqual({ x: 77, y: 77 });
    await vi.advanceTimersByTimeAsync(250);
    expect(saveCurrentRecord).toHaveBeenCalledTimes(1);
  });

  it('updateAnnotations 未改动的条保持原对象引用', () => {
    const store = useProjectStore();
    const before = store.records[0]!.annotations[2];
    store.updateAnnotations([{ id: 'a1', changes: { points: [{ x: 1, y: 1 }] } }]);
    expect(store.records[0]!.annotations[2]).toBe(before);
  });

  it('updateAnnotations 同一 id 多次按顺序叠加', () => {
    const store = useProjectStore();
    store.updateAnnotations([
      { id: 'a1', changes: { points: [{ x: 1, y: 1 }] } },
      { id: 'a1', changes: { hidden: true } },
    ]);
    const a = store.records[0]!.annotations[1]!;
    expect(a.points[0]).toEqual({ x: 1, y: 1 });
    expect(a.hidden).toBe(true);
  });

  it('updateAnnotations 全部未命中不写不保存', async () => {
    const store = useProjectStore();
    const before = store.records[0]!.annotations;
    store.updateAnnotations([{ id: 'nope', changes: { hidden: true } }]);
    expect(store.records[0]!.annotations).toBe(before);
    await vi.advanceTimersByTimeAsync(250);
    expect(saveCurrentRecord).not.toHaveBeenCalled();
  });

  it('deleteAnnotations 跳过锁定，返回实际删除数，选中集一次换掉', async () => {
    const store = useProjectStore();
    store.records = seed(5, 2); // a0 a2 a4 锁定
    store.setSelection(['a0', 'a1', 'a2', 'a3']);
    const n = store.deleteAnnotations(['a0', 'a1', 'a2', 'a3', 'a4']);
    expect(n).toBe(2);
    expect(store.records[0]!.annotations.map(a => a.id)).toEqual(['a0', 'a2', 'a4']);
    expect([...store.selectedAnnotationIds]).toEqual(['a0', 'a2']);
    await vi.advanceTimersByTimeAsync(250);
    expect(saveCurrentRecord).toHaveBeenCalledTimes(1);
  });

  it('deleteAnnotations 全锁定不删不保存', async () => {
    const store = useProjectStore();
    store.records = seed(3, 1);
    const before = store.records[0]!.annotations;
    expect(store.deleteAnnotations(['a0', 'a1', 'a2'])).toBe(0);
    expect(store.records[0]!.annotations).toBe(before);
    await vi.advanceTimersByTimeAsync(250);
    expect(saveCurrentRecord).not.toHaveBeenCalled();
  });

  it('单条 updateAnnotation / deleteAnnotation 语义不变', async () => {
    const store = useProjectStore();
    store.updateAnnotation('a2', { hidden: true });
    expect(store.records[0]!.annotations[2]!.hidden).toBe(true);
    expect(store.deleteAnnotation('a2')).toBe(true);
    expect(store.records[0]!.annotations.map(a => a.id)).toEqual(['a0', 'a1', 'a3', 'a4']);
    await vi.advanceTimersByTimeAsync(250);
    expect(saveCurrentRecord).toHaveBeenCalled();
  });
});
