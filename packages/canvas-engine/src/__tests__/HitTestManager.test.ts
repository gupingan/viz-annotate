import { describe, it, expect } from 'vitest';
import { HitTestManager } from '../hittest/HitTestManager';
import type { Shape } from '../shapes/Shape';
import type { IRect } from '../types';

// 轻量 mock Shape
function mockShape(
  opts: {
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    visible?: boolean;
    listening?: boolean;
    parent?: any;
  } = {},
): Shape {
  const x = opts.x ?? 0;
  const y = opts.y ?? 0;
  const w = opts.w ?? 100;
  const h = opts.h ?? 100;
  return {
    _id: Math.random(),
    x: () => x,
    y: () => y,
    visible: () => opts.visible ?? true,
    listening: () => opts.listening ?? true,
    // 镜像 Node.isInteractive（真规则由 ReadOnlyGate.test.ts 锁住）
    isInteractive: () => {
      if (!(opts.listening ?? true)) return false;
      for (let p = opts.parent; p; p = p.parent) if (!p.listening()) return false;
      return true;
    },
    parent: opts.parent ?? null,
    getClientRect: () => ({ x, y, width: w, height: h }),
    getAbsolutePosition: () => ({ x, y }),
    className: 'Rect',
    colorKeyNumber: 1,
  } as any;
}

// 轻量 mock Stage
function mockStage(shapes: Shape[]) {
  return {
    walk(cb: (node: any) => void) {
      for (const s of shapes) cb(s);
    },
    getIntersectionId: () => 0,
    hitTest: null as any,
  } as any;
}

describe('HitTestManager', () => {
  // ---------------------------------------------------------------------------
  // boxSelect
  // ---------------------------------------------------------------------------

  describe('boxSelect', () => {
    it('选中相交的形状', () => {
      const shape = mockShape({ x: 50, y: 50, w: 100, h: 100 });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 80, height: 80 });
      expect(selected.length).toBe(1);
      expect(selected[0]).toBe(shape);
    });

    it('不选中不相交的形状', () => {
      const shape = mockShape({ x: 200, y: 200, w: 100, h: 100 });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 50, height: 50 });
      expect(selected.length).toBe(0);
    });

    it('不选中 visible=false 的形状', () => {
      const shape = mockShape({ x: 10, y: 10, visible: false });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 200, height: 200 });
      expect(selected.length).toBe(0);
    });

    it('不选中 listening=false 的形状', () => {
      const shape = mockShape({ x: 10, y: 10, listening: false });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 200, height: 200 });
      expect(selected.length).toBe(0);
    });

    it('不选中祖先链有 listening=false 容器的形状', () => {
      const parent = {
        listening: () => false,
        parent: null,
      };
      const shape = mockShape({ x: 10, y: 10, parent });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 200, height: 200 });
      expect(selected.length).toBe(0);
    });

    it('选中祖先链全部 listening=true 的形状', () => {
      const grandparent = { listening: () => true, parent: null };
      const parent = { listening: () => true, parent: grandparent };
      const shape = mockShape({ x: 10, y: 10, parent });
      const mgr = new HitTestManager(mockStage([shape]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 200, height: 200 });
      expect(selected.length).toBe(1);
    });

    it('多形状部分选中', () => {
      const s1 = mockShape({ x: 10, y: 10, w: 50, h: 50 });
      const s2 = mockShape({ x: 200, y: 200, w: 50, h: 50 });
      const s3 = mockShape({ x: 30, y: 30, w: 50, h: 50 });
      const mgr = new HitTestManager(mockStage([s1, s2, s3]));
      const selected = mgr.boxSelect({ x: 0, y: 0, width: 60, height: 60 });
      expect(selected.length).toBe(2);
      expect(selected).toContain(s1);
      expect(selected).toContain(s3);
      expect(selected).not.toContain(s2);
    });
  });
});
