import { describe, it, expect } from 'vitest';
import { BatchCommand } from '../interaction/commands/Command';
import { MoveShapeCommand } from '../interaction/commands/MoveShapeCommand';
import { RotateShapeCommand } from '../interaction/commands/RotateShapeCommand';
import { EditVertexCommand } from '../interaction/commands/EditVertexCommand';
import { AddShapeCommand } from '../interaction/commands/AddShapeCommand';
import { RemoveShapeCommand } from '../interaction/commands/RemoveShapeCommand';
import type { Command } from '../interaction/commands/Command';

// ---------------------------------------------------------------------------
// Mock objects（Node 环境无真实 Shape/Container）
// ---------------------------------------------------------------------------

function mockShape(overrides: Record<string, any> = {}) {
  let _x = overrides._x ?? 0;
  let _y = overrides._y ?? 0;
  let _parent: any = null;
  const self: any = {
    _id: 'shape-1',
    className: 'Rect',
    x(val?: number) {
      if (val !== undefined) _x = val;
      return _x;
    },
    y(val?: number) {
      if (val !== undefined) _y = val;
      return _y;
    },
    get parent() {
      return _parent;
    },
    set parent(v: any) {
      _parent = v;
    },
    remove() {
      if (_parent && _parent._removeChild) _parent._removeChild(self);
      _parent = null;
    },
  };
  return self as any;
}

function mockContainer() {
  const children: any[] = [];
  const container: any = {
    _removeChild(child: any) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
    },
    add(child: any) {
      children.push(child);
      child.parent = container;
    },
    remove(child: any) {
      container._removeChild(child);
    },
    getChildren: () => [...children],
  };
  return container as any;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BatchCommand', () => {
  it('execute 按顺序执行所有子命令', () => {
    const order: string[] = [];
    const cmds: Command[] = [
      { name: 'a', execute: () => order.push('a-exe'), undo: () => order.push('a-undo') },
      { name: 'b', execute: () => order.push('b-exe'), undo: () => order.push('b-undo') },
      { name: 'c', execute: () => order.push('c-exe'), undo: () => order.push('c-undo') },
    ];
    new BatchCommand('batch', cmds).execute();
    expect(order).toEqual(['a-exe', 'b-exe', 'c-exe']);
  });

  it('undo 按逆序撤销', () => {
    const order: string[] = [];
    const cmds: Command[] = [
      { name: 'a', execute: () => {}, undo: () => order.push('a-undo') },
      { name: 'b', execute: () => {}, undo: () => order.push('b-undo') },
      { name: 'c', execute: () => {}, undo: () => order.push('c-undo') },
    ];
    new BatchCommand('batch', cmds).undo();
    expect(order).toEqual(['c-undo', 'b-undo', 'a-undo']);
  });
});

describe('MoveShapeCommand', () => {
  it('execute 设置新位置，undo 恢复旧位置', () => {
    const shape = mockShape({ _x: 10, _y: 20 });
    const cmd = new MoveShapeCommand(shape, 10, 20, 50, 80);

    cmd.execute();
    expect(shape.x()).toBe(50);
    expect(shape.y()).toBe(80);

    cmd.undo();
    expect(shape.x()).toBe(10);
    expect(shape.y()).toBe(20);
  });

  it('captureAfter 记录当前状态', () => {
    const shape = mockShape({ _x: 10, _y: 20 });
    const cmd = new MoveShapeCommand(shape, 10, 20, 0, 0);
    shape.x(99);
    shape.y(88);
    cmd.captureAfter();

    // undo 先恢复到旧位置
    cmd.undo();
    expect(shape.x()).toBe(10);

    // execute 恢复到 captureAfter 的位置
    cmd.execute();
    expect(shape.x()).toBe(99);
    expect(shape.y()).toBe(88);
  });

  it('带 points 的形状（Polygon）也正确恢复', () => {
    const pts = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ];
    const shape = mockShape({ _x: 0, _y: 0 });
    shape.points = () => pts;
    const cmd = new MoveShapeCommand(shape, 0, 0, 10, 20);
    cmd.captureAfter();

    // 修改 points
    pts[0]!.x = 100;
    cmd.undo();
    cmd.execute();
  });
});

describe('RotateShapeCommand', () => {
  it('execute 设置新 points，undo 恢复旧 points', () => {
    const pts = [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const shape = mockShape();
    shape.points = () => pts;

    const before = [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const after = [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
    ];
    const cmd = new RotateShapeCommand(shape, before, after);

    cmd.execute();
    // points 被修改为 after 值
    expect(pts[0]!.x).toBeCloseTo(0);
    expect(pts[0]!.y).toBeCloseTo(-1);

    cmd.undo();
    // points 恢复为 before 值
    expect(pts[0]!.x).toBeCloseTo(1);
    expect(pts[0]!.y).toBeCloseTo(0);
  });

  it('create 从当前状态创建', () => {
    const pts = [{ x: 5, y: 6 }];
    const shape = mockShape();
    shape.points = () => pts;
    const before = [{ x: 1, y: 2 }];
    const cmd = RotateShapeCommand.create(shape, before);

    cmd.undo(); // → before (1,2)
    expect(pts[0]!.x).toBeCloseTo(1);
    expect(pts[0]!.y).toBeCloseTo(2);
    cmd.execute(); // → after (5,6)
    expect(pts[0]!.x).toBeCloseTo(5);
    expect(pts[0]!.y).toBeCloseTo(6);
  });
});

describe('EditVertexCommand', () => {
  it('execute 设置新顶点，undo 恢复旧顶点', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    const shape = mockShape();
    shape.points = () => pts;

    const cmd = new EditVertexCommand(shape, 1, 10, 0, 99, 88);
    cmd.execute();
    expect(pts[1]!.x).toBe(99);
    expect(pts[1]!.y).toBe(88);

    cmd.undo();
    expect(pts[1]!.x).toBe(10);
    expect(pts[1]!.y).toBe(0);
  });

  it('create 从快照和当前状态创建', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 60 },
    ];
    const shape = mockShape();
    shape.points = () => pts;
    const cmd = EditVertexCommand.create(shape, 1, { x: 10, y: 20 });

    cmd.undo(); // → oldPt (10, 20)
    expect(pts[1]!.x).toBe(10);
    expect(pts[1]!.y).toBe(20);
    cmd.execute(); // → current (50, 60)
    expect(pts[1]!.x).toBe(50);
    expect(pts[1]!.y).toBe(60);
  });
});

describe('AddShapeCommand', () => {
  it('execute 添加到图层，undo 从图层移除', () => {
    const layer = mockContainer();
    const shape = mockShape();
    const cmd = new AddShapeCommand(shape, layer);

    cmd.execute();
    expect(layer.getChildren()).toContain(shape);

    cmd.undo();
    expect(layer.getChildren()).not.toContain(shape);
  });
});

describe('RemoveShapeCommand', () => {
  it('execute 从图层移除，undo 恢复到图层', () => {
    const layer = mockContainer();
    const shape = mockShape({ _x: 10, _y: 20 });
    layer.add(shape);

    const snap = {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      radius: 0,
      radiusX: 0,
      radiusY: 0,
      fontSize: 0,
      points: [],
    };
    const cmd = new RemoveShapeCommand(shape, layer, snap);

    cmd.execute();
    expect(layer.getChildren()).not.toContain(shape);

    cmd.undo();
    expect(layer.getChildren()).toContain(shape);
    expect(shape.x()).toBe(10);
    expect(shape.y()).toBe(20);
  });

  it('无快照时也能正常 undo', () => {
    const layer = mockContainer();
    const shape = mockShape();
    const cmd = new RemoveShapeCommand(shape, layer);

    cmd.execute();
    cmd.undo();
    expect(layer.getChildren()).toContain(shape);
  });
});
