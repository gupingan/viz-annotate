import { describe, expect, it } from 'vitest';
import { arg } from '../agentCopy';
import type { Annotation } from '@viz-annotate/types';
import {
  annotationToWire,
  asCoord,
  assertPointsMatch,
  firstMismatch,
  matches,
  mergeChanges,
  parseKeypoints,
  parsePoints,
  visibilityOf,
} from '../annotationInput';

function ann(id: string, labelId = 'l1'): Annotation {
  return { id, annotationType: 'point', labelId, points: [{ x: 1, y: 2 }], locked: false };
}

describe('asCoord', () => {
  it('只认数字与数字串', () => {
    expect(asCoord(12)).toBe(12);
    expect(asCoord('12')).toBe(12);
    expect(asCoord(' 12 ')).toBe(12);
    expect(asCoord(-3.5)).toBe(-3.5);
  });

  it('空值一律当不成数字，不许悄悄变成原点', () => {
    // Number(null) 是 0、Number('') 是 0、Number([]) 是 0，直接套就是漏
    for (const bad of [null, undefined, '', '  ', [], [1], true, {}, NaN]) {
      expect(Number.isFinite(asCoord(bad)), String(bad)).toBe(false);
    }
  });
});

describe('parsePoints', () => {
  it('数字坐标照收', () => {
    expect(parsePoints([{ x: 1, y: 2 }, { x: 3.5, y: -4 }], 'points')).toEqual([
      { x: 1, y: 2 },
      { x: 3.5, y: -4 },
    ]);
  });

  it('非数字坐标当场拒掉，不许落进记录', () => {
    // patch 曾经原样落盘 set.points，脏数据一路躺到导出才炸
    expect(() => parsePoints([{ x: 'abc', y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: null, y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: NaN, y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: '', y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: [], y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
    expect(() => parsePoints([{ x: true, y: 1 }], 'points')).toThrow(
      arg('pointNeedsXY', { what: 'points' }),
    );
  });

  it('形状不对当场拒掉', () => {
    expect(() => parsePoints('nope', 'points')).toThrow(
      arg('wantArray', { what: 'points' }),
    );
    expect(() => parsePoints(['nope'], 'points')).toThrow(
      arg('wantObject', { what: 'points[]' }),
    );
    expect(() => parsePoints(null, 'points')).toThrow(
      arg('wantArray', { what: 'points' }),
    );
  });

  it('字符串数字也算数字：模型的 JSON 里数字常常带引号', () => {
    expect(parsePoints([{ x: '12', y: '30' }], 'points')).toEqual([{ x: 12, y: 30 }]);
  });
});

describe('parseKeypoints', () => {
  it('没给就是没有，不是空数组', () => {
    expect(parseKeypoints(undefined)).toBeUndefined();
    expect(parseKeypoints('nope')).toBeUndefined();
  });

  it('中间的洞是 null，按下标留着位置', () => {
    expect(parseKeypoints([{ x: 1, y: 2 }, null, { x: 3, y: 4 }])).toEqual([
      { x: 1, y: 2, visibility: 2 },
      null,
      { x: 3, y: 4, visibility: 2 },
    ]);
  });

  it('非数字坐标当场拒掉', () => {
    expect(() => parseKeypoints([{ x: 'a', y: 1 }])).toThrow(arg('keypointNeedsXY'));
    expect(() => parseKeypoints(['x'])).toThrow(
      arg('wantObject', { what: 'keypoints[]' }),
    );
  });
});

describe('visibilityOf', () => {
  it('越界值夹进 0~2', () => {
    expect(visibilityOf(-1)).toBe(0);
    expect(visibilityOf(0)).toBe(0);
    expect(visibilityOf(1)).toBe(1);
    expect(visibilityOf(2)).toBe(2);
    expect(visibilityOf(9)).toBe(2);
    expect(visibilityOf(undefined)).toBe(2);
    expect(visibilityOf(0.6)).toBe(0);
  });
});

describe('matches', () => {
  const current = ann('a');

  it('只比 expect 里给的字段', () => {
    expect(matches(current, { label_id: 'l1' })).toBe(true);
    expect(matches(current, { label_id: 'l2' })).toBe(false);
  });

  it('数字按半像素容差比', () => {
    const rect: Annotation = {
      ...ann('a'),
      annotationType: 'rectangle',
      points: [
        { x: 100.25, y: 50 },
        { x: 200, y: 150.4 },
      ],
    };
    expect(matches(rect, { points: [{ x: 100, y: 50 }, { x: 200, y: 150.5 }] })).toBe(true);
    expect(matches(rect, { points: [{ x: 101, y: 50 }, { x: 200, y: 150 }] })).toBe(false);
  });

  it('坐标差半像素以内不算改动，超出就算', () => {
    const rect: Annotation = { ...ann('a'), points: [{ x: 10, y: 10 }] };
    expect(matches(rect, { points: [{ x: 10.5, y: 10 }] })).toBe(true);
    expect(matches(rect, { points: [{ x: 10.51, y: 10 }] })).toBe(false);
  });

  it('双方都没有的字段按相等算', () => {
    expect(matches(current, { hidden: undefined })).toBe(true);
  });

  it('结构对不上就是对不上', () => {
    expect(matches(current, { points: [] })).toBe(false);
    expect(matches(current, { points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] })).toBe(false);
  });

  it('expect 用工具键名比驼峰字段，键名对值不对要拒', () => {
    expect(matches(current, { label_id: 'l1', annotation_type: 'point' })).toBe(true);
    // 驼峰键不在表里，落到字段原名上也能命中
    expect(matches(current, { labelId: 'l1' })).toBe(true);
    expect(matches(current, { label_id: 'l2', annotation_type: 'rectangle' })).toBe(false);
  });

  it('read 的出参原样当 expect 写回来必须全命中', () => {
    const wire = annotationToWire(ann('a'));
    expect(matches(ann('a'), wire)).toBe(true);
  });

  it('firstMismatch 点名第一条对不上的字段', () => {
    expect(firstMismatch(current, { label_id: 'l1' })).toBeNull();
    expect(firstMismatch(current, { label_id: 'l2', points: [] })).toBe('label_id');
    expect(firstMismatch(current, { points: [] })).toBe('points');
  });
});

describe('annotationToWire', () => {
  it('驼峰字段换成工具键名，read 出参与 patch 入参同一套', () => {
    const wire = annotationToWire({
      ...ann('a'),
      fromPredict: true,
      groupId: 'g1',
    });
    expect(wire.annotation_type).toBe('point');
    expect(wire.label_id).toBe('l1');
    expect(wire.from_predict).toBe(true);
    expect(wire.group_id).toBe('g1');
    expect(wire).not.toHaveProperty('annotationType');
    expect(wire).not.toHaveProperty('labelId');
  });
});

describe('mergeChanges', () => {
  it('同一张图的几次改动合成一步：before 取最早，after 取最晚', () => {
    const merged = mergeChanges([
      { filename: 'a.jpg', before: [ann('1')], after: [ann('1'), ann('2')] },
      { filename: 'a.jpg', before: [ann('1'), ann('2')], after: [ann('1')] },
      { filename: 'b.jpg', before: [], after: [ann('9')] },
    ]);

    expect(merged).toHaveLength(2);
    const a = merged.find(c => c.filename === 'a.jpg')!;
    expect(a.before.map(x => x.id)).toEqual(['1']);
    expect(a.after.map(x => x.id)).toEqual(['1']);
    expect(merged.find(c => c.filename === 'b.jpg')!.after.map(x => x.id)).toEqual(['9']);
  });

  it('没动过就返回空', () => {
    expect(mergeChanges([])).toEqual([]);
  });
});

describe('assertPointsMatch', () => {
  it('pose 与 rectangle 少了对角两点就拒，只给 keypoints 会留下没框的标注', () => {
    expect(() => assertPointsMatch('pose', [])).toThrow(arg('rule.diagonal'));
    expect(() => assertPointsMatch('pose', [{ x: 1, y: 2 }])).toThrow(
      arg('rule.diagonal'),
    );
    expect(() => assertPointsMatch('rectangle', [{ x: 1, y: 2 }])).toThrow(
      arg('rule.diagonal'),
    );
    expect(() => assertPointsMatch('pose', [{ x: 1, y: 2 }, { x: 9, y: 9 }])).not.toThrow();
  });

  it('每种类型按自己的点数判', () => {
    const p = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: i }));
    expect(() => assertPointsMatch('point', p(1))).not.toThrow();
    expect(() => assertPointsMatch('point', p(2))).toThrow(arg('rule.one'));
    expect(() => assertPointsMatch('line', p(2))).not.toThrow();
    expect(() => assertPointsMatch('obb', p(4))).not.toThrow();
    expect(() => assertPointsMatch('obb', p(2))).toThrow(arg('rule.fourCorners'));
    expect(() => assertPointsMatch('polygon', p(3))).not.toThrow();
    expect(() => assertPointsMatch('polygon', p(2))).toThrow(arg('rule.threePlus'));
  });

  it('表外的类型不判：工具建不出来的那些不该拦住已有标注的改动', () => {
    expect(() => assertPointsMatch('circle', [])).not.toThrow();
    expect(() => assertPointsMatch('', [{ x: 1, y: 1 }])).not.toThrow();
  });

  it('两点重合或同横同纵也拒：围不出面积的框等于没有标注', () => {
    expect(() => assertPointsMatch('pose', [{ x: 5, y: 5 }, { x: 5, y: 5 }])).toThrow(
      arg('zeroArea', { type: 'pose', ax: 5, ay: 5, bx: 5, by: 5 }),
    );
    expect(() => assertPointsMatch('pose', [{ x: 5, y: 5 }, { x: 5, y: 40 }])).toThrow(
      arg('zeroArea', { type: 'pose', ax: 5, ay: 5, bx: 5, by: 40 }),
    );
    expect(() => assertPointsMatch('pose', [{ x: 5, y: 5 }, { x: 60, y: 70 }])).not.toThrow();
    // 0~1 归一化当成像素交过来时两点多半重合，这条就是把它拦下来的地方
    expect(() => assertPointsMatch('pose', [{ x: 0.4, y: 0.4 }, { x: 0.4, y: 0.4 }])).toThrow(
      arg('zeroArea', { type: 'pose', ax: 0.4, ay: 0.4, bx: 0.4, by: 0.4 }),
    );
  });

  it('裸数组的点要说清正确写法，光讲「要是一个对象」修不动', () => {
    expect(() => parsePoints([[1, 2]], 'points')).toThrow(/\[x, y\]/);
    expect(() => parseKeypoints([[1, 2, 2]])).toThrow(/\[x, y\]/);
  });
});
