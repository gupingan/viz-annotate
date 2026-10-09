import { describe, it, expect } from 'vitest';
import { Group } from '../core/Group';
import { Layer } from '../core/Layer';
import { Rect } from '../shapes/Rect';
import { Point } from '../shapes/Point';
import { PoseRectTool } from '../interaction/tools/PoseRectTool';
import type { Command } from '../interaction/commands/Command';

/** 最小可用的 UndoRedoManager（Node 环境，无 DOM） */
function mockUndo() {
  const executed: Command[] = [];
  return {
    executed,
    execute(cmd: Command) {
      cmd.execute();
      executed.push(cmd);
    },
    pushUndo(cmd: Command) {
      executed.push(cmd);
    },
  } as any;
}

/** 造一个 pose Group：bbox + n 个关键点（都盖上 keypointIndex） */
function poseGroup(defNames: string[]): { layer: Layer; group: Group; points: Point[] } {
  const layer = new Layer();
  const group = new Group({ name: 'pose', locked: true });
  group.add(new Rect({ x: 0, y: 0, width: 40, height: 60, name: 'bbox' }));
  const points = defNames.map(
    (name, i) =>
      new Point({ x: 10 + i * 10, y: 10 + i * 10, name }).setAttr(
        'keypointIndex',
        i,
      ) as unknown as Point,
  );
  for (const p of points) group.add(p);
  layer.add(group);
  return { layer, group, points };
}

const DEFS = [
  { name: 'head', color: '#f38ba8' },
  { name: 'hand', color: '#a6e3a1' },
  { name: 'foot', color: '#89b4fa' },
];

describe('PoseRectTool.deleteKeypointsFrom（面板「从这里删」）', () => {
  it('删掉 index 及其之后的全部关键点，一次命令搞定', () => {
    const { group, points } = poseGroup(['head', 'hand', 'foot']);
    const undo = mockUndo();
    const tool = new PoseRectTool({ keypointDefs: DEFS });

    expect(tool.deleteKeypointsFrom(group, 1, undo)).toBe(true);

    // head 保留，hand/foot 没了
    expect(group.getChildren().filter(c => c instanceof Point)).toHaveLength(1);
    expect(points[0]!.parent).toBe(group);
    expect(points[1]!.parent).toBeNull();
    expect(points[2]!.parent).toBeNull();
    expect(undo.executed).toHaveLength(1);
  });

  it('撤销一次就把删掉的全部放回去（不是逐个撤销）', () => {
    const { group, points } = poseGroup(['head', 'hand', 'foot']);
    const undo = mockUndo();
    const tool = new PoseRectTool({ keypointDefs: DEFS });

    tool.deleteKeypointsFrom(group, 1, undo);
    undo.executed[0]!.undo();

    expect(group.getChildren().filter(c => c instanceof Point)).toHaveLength(3);
    expect(points[1]!.parent).toBe(group);
    expect(points[2]!.parent).toBe(group);
  });

  it('关键点少于 index 时不动，也不产生撤销条目', () => {
    const { group } = poseGroup(['head']);
    const undo = mockUndo();
    const tool = new PoseRectTool({ keypointDefs: DEFS });

    expect(tool.deleteKeypointsFrom(group, 5, undo)).toBe(false);
    expect(undo.executed).toHaveLength(0);
    expect(group.getChildren().filter(c => c instanceof Point)).toHaveLength(1);
  });

  it('deleteLastKeypoint 等价于从最后一个开始删', () => {
    const { group } = poseGroup(['head', 'hand', 'foot']);
    const undo = mockUndo();
    const tool = new PoseRectTool({ keypointDefs: DEFS });

    expect(tool.deleteLastKeypoint(group, undo)).toBe(true);
    expect(group.getChildren().filter(c => c instanceof Point)).toHaveLength(2);
    // 只删最后一个
    expect(group.getChildren().some(c => (c as Point).name?.() === 'foot')).toBe(false);
    expect(group.getChildren().some(c => (c as Point).name?.() === 'hand')).toBe(true);
  });
});
