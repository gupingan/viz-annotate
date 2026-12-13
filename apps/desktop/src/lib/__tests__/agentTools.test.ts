import { describe, expect, it } from 'vitest';
import type { Annotation } from '@viz-annotate/types';
import { runToolCall } from '../agentTools';

/** 只喂被测路径真正读到的成员 */
function makeStore(
  task: string,
  labels: Array<Record<string, unknown>> = [
    { id: 'L1', name: 'car', color: '#ffffff', keypointDefs: [], skeleton: [] },
  ],
) {
  const records: { imageFilename: string; annotations: Annotation[] }[] = [
    { imageFilename: 'a.jpg', annotations: [] },
  ];
  const store = {
    config: { id: 'p1', task, imageDir: '/img', labels },
    labels,
    images: ['a.jpg'],
    currentImageIndex: 0,
    records,
    addAnnotationAt(_f: string, a: Annotation) {
      records[0]!.annotations.push(a);
    },
    updateAnnotationAt(_f: string, id: string, updates: Partial<Annotation>) {
      const i = records[0]!.annotations.findIndex(x => x.id === id);
      if (i >= 0) records[0]!.annotations[i] = { ...records[0]!.annotations[i]!, ...updates };
    },
    deleteAnnotationAt(_f: string, id: string) {
      const i = records[0]!.annotations.findIndex(x => x.id === id);
      if (i < 0) return false;
      records[0]!.annotations.splice(i, 1);
      return true;
    },
    addLabel() {
      return true;
    },
    resolvePredictionLabels(list: Annotation[]) {
      return { annotations: list, seeded: [] as { name: string; slots: number; created: boolean }[] };
    },
  };
  return store as never;
}

function addInput(annotationType: string, points: Array<{ x: number; y: number }>) {
  return {
    image: 'a.jpg',
    annotations: [{ label_id: 'L1', annotation_type: annotationType, points }],
  };
}

const BOX = [
  { x: 0, y: 0 },
  { x: 10, y: 10 },
];
const CORNERS = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

async function call(store: never, name: string, input: unknown) {
  return runToolCall(store, name, input, {} as never);
}

describe('标注类型要对得上项目任务', () => {
  it('OBB 项目里加 rectangle 被拒，一条都不落', async () => {
    const store = makeStore('obb');
    const res = await call(store, 'annotation_add', addInput('rectangle', BOX));
    expect(res.ok).toBe(false);
    expect(res.output).toContain('obb');
    expect((store as any).records[0].annotations).toHaveLength(0);
  });

  it('OBB 项目里加 obb 才放行', async () => {
    const store = makeStore('obb');
    const res = await call(store, 'annotation_add', addInput('obb', CORNERS));
    expect(res.ok).toBe(true);
    expect((store as any).records[0].annotations).toHaveLength(1);
  });

  it('detect 项目里加 polygon 被拒', async () => {
    const store = makeStore('detect');
    const res = await call(store, 'annotation_add', addInput('polygon', CORNERS));
    expect(res.ok).toBe(false);
    expect((store as any).records[0].annotations).toHaveLength(0);
  });

  it('schema 外的类型一律拒，别开新建的口子', async () => {
    const store = makeStore('other');
    const res = await call(store, 'annotation_add', addInput('circle', BOX));
    expect(res.ok).toBe(false);
  });

  it('非 pose 标注不许带 keypoints', async () => {
    const store = makeStore('obb');
    const input = addInput('obb', CORNERS);
    (input.annotations[0] as Record<string, unknown>).keypoints = [{ x: 1, y: 1, visibility: 2 }];
    const res = await call(store, 'annotation_add', input);
    expect(res.ok).toBe(false);
    expect((store as any).records[0].annotations).toHaveLength(0);
  });

  it('patch 把类型改成任务不认的，同样拒', async () => {
    const store = makeStore('obb');
    await call(store, 'annotation_add', addInput('obb', CORNERS));
    const id = (store as any).records[0].annotations[0].id as string;
    const res = await call(store, 'annotation_patch', {
      image: 'a.jpg',
      id,
      set: { annotation_type: 'rectangle', points: BOX },
    });
    expect(res.ok).toBe(false);
  });
});

describe('标签的关键点定义跟任务走', () => {
  it('pose 项目必须带 keypoint_defs', async () => {
    const store = makeStore('pose');
    const res = await call(store, 'label_add', { name: 'person' });
    expect(res.ok).toBe(false);
  });

  it('pose 项目带了定义才放行', async () => {
    const store = makeStore('pose');
    const res = await call(store, 'label_add', {
      name: 'person',
      keypoint_defs: [{ name: 'nose' }, { name: 'left_eye' }],
    });
    expect(res.ok).toBe(true);
  });

  it('别的项目带 keypoint_defs 或 skeleton 一律拒', async () => {
    const store = makeStore('detect');
    const res = await call(store, 'label_add', {
      name: 'car',
      keypoint_defs: [{ name: 'wheel' }],
    });
    expect(res.ok).toBe(false);

    const res2 = await call(store, 'label_add', {
      name: 'car',
      skeleton: [[0, 1]],
    });
    expect(res2.ok).toBe(false);
  });
});

describe('关键点个数跟标签定义走', () => {
  const K = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ x: i + 1, y: i + 1, visibility: 2 }));

  function poseStore() {
    return makeStore('pose', [
      {
        id: 'L1',
        name: 'person',
        color: '#ffffff',
        keypointDefs: [{ name: 'a' }, { name: 'b' }],
        skeleton: [],
      },
    ]);
  }

  it('给的点比定义多就拒，一条都不落', async () => {
    const store = poseStore();
    const input = addInput('pose', BOX);
    (input.annotations[0] as Record<string, unknown>).keypoints = K(3);
    const res = await call(store, 'annotation_add', input);
    expect(res.ok).toBe(false);
    expect(res.output).toContain('person');
    expect((store as any).records[0].annotations).toHaveLength(0);
  });

  it('少给可以，尾部算未放置', async () => {
    const store = poseStore();
    const input = addInput('pose', BOX);
    (input.annotations[0] as Record<string, unknown>).keypoints = K(1);
    const res = await call(store, 'annotation_add', input);
    expect(res.ok).toBe(true);
    expect((store as any).records[0].annotations[0].keypoints).toHaveLength(1);
  });

  it('patch 里把点加多了同样拒', async () => {
    const store = poseStore();
    const input = addInput('pose', BOX);
    (input.annotations[0] as Record<string, unknown>).keypoints = K(2);
    await call(store, 'annotation_add', input);
    const id = (store as any).records[0].annotations[0].id as string;
    const res = await call(store, 'annotation_patch', {
      image: 'a.jpg',
      id,
      set: { keypoints: K(3) },
    });
    expect(res.ok).toBe(false);
    expect((store as any).records[0].annotations[0].keypoints).toHaveLength(2);
  });
});
