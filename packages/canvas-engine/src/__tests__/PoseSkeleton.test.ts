import { describe, it, expect } from 'vitest';
import { Group } from '../core/Group';
import { Layer } from '../core/Layer';
import { Rect } from '../shapes/Rect';
import { Point } from '../shapes/Point';
import { PoseRectTool } from '../interaction/tools/PoseRectTool';

/** 记录连线的最小 ctx（Node 环境无 DOM） */
function mockCtx() {
  const strokes: Array<[number, number, number, number]> = [];
  let cursor: [number, number] | null = null;
  const ctx = {
    lineWidth: 0,
    strokeStyle: '',
    save() {},
    restore() {},
    beginPath() {
      cursor = null;
    },
    moveTo(x: number, y: number) {
      cursor = [x, y];
    },
    lineTo(x: number, y: number) {
      if (cursor) strokes.push([cursor[0], cursor[1], x, y]);
    },
    stroke() {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes };
}

/** 造一个 pose Group：bbox + n 个关键点（都盖上 keypointIndex） */
function poseGroup(defNames: string[]): { group: Group; points: Point[] } {
  const layer = new Layer();
  const group = new Group({ name: 'pose', locked: true });
  group.add(new Rect({ x: 0, y: 0, width: 40, height: 60, name: 'bbox' }));
  const points = defNames.map(
    (name, i) =>
      new Point({ x: 10 + i * 10, y: 10 + i * 10, name }).setAttr('keypointIndex', i) as Point,
  );
  for (const p of points) group.add(p);
  layer.add(group);
  return { group, points };
}

const A_DEFS = [
  { name: 'head', color: '#f38ba8' },
  { name: 'hand', color: '#a6e3a1' },
  { name: 'foot', color: '#89b4fa' },
];

const B_DEFS = [
  { name: 'nose', color: '#fab387' },
  { name: 'tail', color: '#94e2d5' },
];

function edge(points: Point[], i: number, j: number): [number, number, number, number] {
  const a = points[i]!.getAbsolutePosition();
  const b = points[j]!.getAbsolutePosition();
  return [a.x, a.y, b.x, b.y];
}

describe('PoseRectTool.drawSkeleton（骨架线按哪套关键点定义画）', () => {
  it('不传 config 时用工具身上那套', () => {
    const { group, points } = poseGroup(['head', 'hand', 'foot']);
    const tool = new PoseRectTool({ keypointDefs: A_DEFS, skeleton: [['head', 'hand']] });
    const { ctx, strokes } = mockCtx();

    tool.drawSkeleton(ctx, group, 1);

    expect(strokes).toEqual([edge(points, 0, 1)]);
  });

  it('传了 config 就用 config，工具身上那套不参与', () => {
    const { group, points } = poseGroup(['head', 'hand', 'foot']);
    // 工具身上挂的是另一套：若被用上，画出来的会是 head→hand
    const tool = new PoseRectTool({
      keypointDefs: A_DEFS,
      skeleton: [
        ['head', 'hand'],
        ['hand', 'foot'],
      ],
    });
    const { ctx, strokes } = mockCtx();

    tool.drawSkeleton(ctx, group, 1, {
      defs: A_DEFS,
      skeleton: [['hand', 'foot']],
    });

    expect(strokes).toEqual([edge(points, 1, 2)]);
  });

  it('同一画布上两条 pose 各画各的骨架（换标签不会一起消失）', () => {
    const a = poseGroup(['head', 'hand', 'foot']);
    const b = poseGroup(['nose', 'tail']);
    const tool = new PoseRectTool({ keypointDefs: A_DEFS, skeleton: [] });
    const { ctx, strokes } = mockCtx();

    tool.drawSkeleton(ctx, a.group, 1, { defs: A_DEFS, skeleton: [['head', 'foot']] });
    tool.drawSkeleton(ctx, b.group, 1, { defs: B_DEFS, skeleton: [['nose', 'tail']] });

    expect(strokes).toEqual([edge(a.points, 0, 2), edge(b.points, 0, 1)]);
  });

  it('任一端点隐藏（visibility 0）就不画这条线', () => {
    const { group, points } = poseGroup(['head', 'hand']);
    points[1]!.visibility(0);
    const tool = new PoseRectTool({ keypointDefs: A_DEFS, skeleton: [['head', 'hand']] });
    const { ctx, strokes } = mockCtx();

    tool.drawSkeleton(ctx, group, 1);

    expect(strokes).toEqual([]);
  });

  it('骨架为空、或关键点不足两个时不画', () => {
    const tool = new PoseRectTool({ keypointDefs: A_DEFS, skeleton: [['head', 'hand']] });
    const { ctx, strokes } = mockCtx();

    tool.drawSkeleton(ctx, poseGroup(['head', 'hand']).group, 1, { defs: A_DEFS, skeleton: [] });
    tool.drawSkeleton(ctx, poseGroup(['head']).group, 1, {
      defs: A_DEFS,
      skeleton: [['head', 'hand']],
    });

    expect(strokes).toEqual([]);
  });
});
