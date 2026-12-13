import { describe, expect, it } from 'vitest';
import { obbToPoints } from '@viz-annotate/canvas-engine';
import type { PredictResult } from '@viz-annotate/types';
import { resultsToAnnotations } from '../predictAnnotations';

/** 分割给的是掩码轮廓与外接框，旋转框与关键点一律空着 */
function segHit(
  polygon: [number, number][],
  bbox: [number, number, number, number],
): PredictResult {
  return { labelName: 'x', confidence: 0.9, bbox, polygon, obb: [], keypoints: [] };
}

const SQUARE: [number, number][] = [
  [10, 10],
  [50, 10],
  [50, 30],
  [10, 30],
];

describe('推理结果按任务折成标注', () => {
  it('detect 只要外接矩形，多边形丢掉', () => {
    const { annotations } = resultsToAnnotations([segHit(SQUARE, [10, 10, 50, 30])], 'detect');
    expect(annotations).toHaveLength(1);
    expect(annotations[0]!.annotationType).toBe('rectangle');
    expect(annotations[0]!.points).toEqual([
      { x: 10, y: 10 },
      { x: 50, y: 30 },
    ]);
  });

  it('segment 取轮廓', () => {
    const { annotations } = resultsToAnnotations([segHit(SQUARE, [10, 10, 50, 30])], 'segment');
    expect(annotations[0]!.annotationType).toBe('polygon');
    expect(annotations[0]!.points).toHaveLength(4);
  });

  it('obb 折成旋转框，不把多边形坐标塞进去', () => {
    const { annotations } = resultsToAnnotations([segHit(SQUARE, [10, 10, 50, 30])], 'obb');
    expect(annotations).toHaveLength(1);
    const ann = annotations[0]!;
    expect(ann.annotationType).toBe('obb');
    // 四个角是矩形角，不是轮廓顶点的原样照抄
    expect(ann.points).toHaveLength(4);
    for (const p of ann.points) {
      expect(SQUARE.some(([x, y]) => x === p.x && y === p.y)).toBe(true);
    }
  });

  it('obb 后端给了旋转框就直接用', () => {
    const source = { cx: 0, cy: 0, width: 10, height: 4, angle: 0.3 };
    const corners = obbToPoints(source);
    const r: PredictResult = {
      labelName: 'x',
      confidence: 1,
      bbox: [-5, -5, 5, 5],
      polygon: [],
      obb: corners.flatMap(p => [p.x, p.y]),
      keypoints: [],
    };
    const { annotations } = resultsToAnnotations([r], 'obb');
    expect(annotations[0]!.points.map(p => [p.x, p.y])).toEqual(corners.map(p => [p.x, p.y]));
  });

  it('obb 既没旋转框又没轮廓就跳过', () => {
    const { annotations, skipped } = resultsToAnnotations(
      [{ labelName: 'x', confidence: 1, bbox: [0, 0, 1, 1], obb: [], keypoints: [] }],
      'obb',
    );
    expect(annotations).toHaveLength(0);
    expect(skipped).toBe(1);
  });

  it('pose 取外接框当人体框，关键点留空由人放', () => {
    const { annotations } = resultsToAnnotations([segHit(SQUARE, [10, 10, 50, 30])], 'pose');
    const ann = annotations[0]!;
    expect(ann.annotationType).toBe('pose');
    expect(ann.points).toEqual([
      { x: 10, y: 10 },
      { x: 50, y: 30 },
    ]);
    expect(ann.keypoints).toEqual([]);
  });

  it('pose 关键点的第三位是置信度，按阈值折成 0/1/2', () => {
    const r: PredictResult = {
      labelName: 'x',
      confidence: 1,
      bbox: [0, 0, 10, 10],
      keypoints: [
        [1, 2, 0.92],
        [3, 4, 0.4],
        [5, 6, 0.05],
      ],
    };
    const { annotations } = resultsToAnnotations([r], 'pose');
    expect(annotations[0]!.keypoints).toEqual([
      { x: 1, y: 2, visibility: 2 },
      { x: 3, y: 4, visibility: 1 },
      { x: 5, y: 6, visibility: 0 },
    ]);
  });
});
