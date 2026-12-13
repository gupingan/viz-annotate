import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { Annotation, PredictConfig } from '@viz-annotate/types';

const { saveProjectConfig } = vi.hoisted(() => ({ saveProjectConfig: vi.fn(async () => {}) }));
vi.mock('@/api', () => ({ tauri: { saveProjectConfig, saveCurrentRecord: vi.fn(async () => {}) } }));
vi.mock('@/lib/syncPause', () => ({ announcePause: vi.fn() }));
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ settings: {} }) }));

import { useProjectStore } from '../project';

/** 预测结果里的 labelId 是类别名，不是标签 id */
function hit(className: string, keypoints: Array<[number, number, number]> = []): Annotation {
  return {
    id: `a-${className}-${keypoints.length}`,
    labelId: className,
    annotationType: 'pose',
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    keypoints: keypoints.map(([x, y, visibility]) => ({ x, y, visibility })),
    locked: false,
    hidden: false,
    fromPredict: true,
  } as Annotation;
}

function setup(task: string, labels: unknown[]) {
  const store = useProjectStore();
  store.config = { id: 'p1', task, labels } as any;
  return store;
}

/** 过筛只读 `resultFilter` 与后端，其余字段填个能用的默认值 */
function predictConfig(
  resultFilter: 'all' | 'existing' | 'mapped',
  backend: PredictConfig['backend'] = 'yolo-onnx',
): PredictConfig {
  return {
    backend,
    common: {
      confThreshold: 0.25,
      iouThreshold: 0.45,
      segSimplify: 0.5,
      classNames: {},
      labelMapping: {},
      resultFilter,
    },
    yoloOnnx: { modelPath: '', inputSize: 640 },
    ultralyticsApi: { mode: 'platform', apiKey: '', modelId: '', endpointUrl: '' },
    pythonScript: { pythonExecutable: '', inline: false, code: '', scriptPath: '' },
    segment: { packId: '', prompts: [] },
  };
}

/** 三个关键点的预测结果 */
const THREE = [
  [1, 2, 2],
  [3, 4, 1],
  [5, 6, 0],
] as Array<[number, number, number]>;

describe('预测结果解析成标签', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    saveProjectConfig.mockClear();
  });

  it('普通项目认不出的类别就建标签，不带关键点定义', () => {
    const store = setup('detect', []);
    const { annotations } = store.resolvePredictionLabels([hit('car')]);
    expect(annotations).toHaveLength(1);
    expect(store.config!.labels).toHaveLength(1);
    expect(store.config!.labels[0]!.keypointDefs).toBeUndefined();
    expect(annotations[0]!.labelId).toBe(store.config!.labels[0]!.id);
  });

  it('pose 项目没标签就建，并按预测的个数补槽', () => {
    const store = setup('pose', []);
    const { annotations, seeded } = store.resolvePredictionLabels([hit('person', THREE)]);
    expect(annotations).toHaveLength(1);
    expect(seeded).toEqual([{ name: 'person', slots: 3, created: true }]);
    const defs = store.config!.labels[0]!.keypointDefs!;
    // 槽位一开始就存在，日后改名换序才不会把已落下的关键点抹掉
    expect(defs.map(d => d.name)).toEqual(['#1', '#2', '#3']);
    expect(store.config!.labels[0]!.skeleton).toEqual([]);
  });

  it('有标签但定义为空，同样补到预测的个数', () => {
    const store = setup('pose', [{ id: 'L1', name: 'person', keypointDefs: [] }]);
    const { seeded } = store.resolvePredictionLabels([hit('person', THREE)]);
    expect(seeded).toEqual([{ name: 'person', slots: 3, created: false }]);
    expect(store.config!.labels[0]!.keypointDefs).toHaveLength(3);
  });

  it('槽位少了就补，多了不动', () => {
    const store = setup('pose', [
      {
        id: 'L1',
        name: 'person',
        keypointDefs: [{ name: 'nose' }, { name: 'eye' }],
      },
    ]);
    store.resolvePredictionLabels([hit('person', THREE)]);
    const defs = store.config!.labels[0]!.keypointDefs!;
    expect(defs).toHaveLength(3);
    // 已有的名字不覆盖，新增的接在后面编号
    expect(defs.map(d => d.name)).toEqual(['nose', 'eye', '#3']);

    store.resolvePredictionLabels([hit('person', [[1, 2, 2]])]);
    expect(store.config!.labels[0]!.keypointDefs).toHaveLength(3);
  });

  it('名字为空的旧槽也补序号', () => {
    const store = setup('pose', [
      { id: 'L1', name: 'person', keypointDefs: [{ name: '', color: '#fff' }] },
    ]);
    store.resolvePredictionLabels([hit('person', [[1, 2, 2]])]);
    expect(store.config!.labels[0]!.keypointDefs![0]!.name).toBe('#1');
  });

  it('预测不带关键点就不补槽，标签照建', () => {
    const store = setup('pose', []);
    const { annotations, seeded } = store.resolvePredictionLabels([hit('person')]);
    expect(annotations).toHaveLength(1);
    expect(seeded).toEqual([{ name: 'person', slots: 0, created: true }]);
    expect(store.config!.labels[0]!.keypointDefs).toEqual([]);
  });

  it('同名的多条只报一次', () => {
    const store = setup('pose', []);
    const { seeded } = store.resolvePredictionLabels([
      hit('person', THREE),
      hit('person', [[1, 2, 2]]),
    ]);
    expect(seeded).toHaveLength(1);
    expect(seeded[0]!.slots).toBe(3);
  });

  it('不动入参', () => {
    const store = setup('pose', []);
    const input = [hit('person', THREE)];
    store.resolvePredictionLabels(input);
    expect(input[0]!.labelId).toBe('person');
  });
});

describe('落标注前的过筛', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    saveProjectConfig.mockClear();
  });

  it('不传辅助标注配置就不过筛', () => {
    const store = setup('detect', []);
    const { annotations } = store.resolvePredictionLabels([hit('bus')]);
    expect(annotations).toHaveLength(1);
    expect(store.config!.labels.map(l => l.name)).toEqual(['bus']);
  });

  it('全部：认不出的类别照旧建标签', () => {
    const store = setup('detect', []);
    const { annotations } = store.resolvePredictionLabels(
      [hit('person'), hit('bus')],
      predictConfig('all'),
    );
    expect(annotations).toHaveLength(2);
    expect(store.config!.labels).toHaveLength(2);
  });

  it('现有标签：只留标签集里已有的，缺的不建', () => {
    const store = setup('detect', [{ id: 'l-person', name: 'person', color: '#fff' }]);
    const { annotations, seeded } = store.resolvePredictionLabels(
      [hit('person'), hit('ice_skate')],
      predictConfig('existing'),
    );
    expect(annotations).toHaveLength(1);
    expect(annotations[0]!.labelId).toBe('l-person');
    expect(store.config!.labels).toHaveLength(1);
    expect(seeded).toHaveLength(0);
  });

  it('分割不参与过筛，认不出的类别照旧建标签', () => {
    const store = setup('detect', [{ id: 'l-person', name: 'person', color: '#fff' }]);
    const { annotations } = store.resolvePredictionLabels(
      [hit('person'), hit('ice_skate')],
      predictConfig('existing', 'segment'),
    );
    expect(annotations).toHaveLength(2);
    expect(store.config!.labels).toHaveLength(2);
  });

  it('已映射不在这里筛：那一步在 Rust 认模型类别名', () => {
    const store = setup('detect', []);
    const { annotations } = store.resolvePredictionLabels([hit('bus')], predictConfig('mapped'));
    expect(annotations).toHaveLength(1);
    expect(store.config!.labels.map(l => l.name)).toEqual(['bus']);
  });
});
