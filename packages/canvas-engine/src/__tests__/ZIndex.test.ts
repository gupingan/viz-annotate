import { describe, it, expect } from 'vitest';
import { Node } from '../core/Node';
import { Container } from '../core/Container';
import type { IRect } from '../types';

/** 测试用具体 Container */
class TestContainer extends Container {
  get className(): string {
    return 'TestContainer';
  }
  getClientRect(): IRect {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
}

/** 测试用具体 Node */
class TestNode extends Node {
  get className(): string {
    return 'TestNode';
  }
  getClientRect(): IRect {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  renderScene(): void {}
  renderHit(): void {}
}

describe('z-index 层级调整', () => {
  function makeNodes(n: number): TestNode[] {
    return Array.from({ length: n }, () => new TestNode());
  }

  /** 提取 children 的内部 ID，用于稳定的快照比较 */
  function ids(container: TestContainer): number[] {
    return container.children.map(c => (c as any)._id as number);
  }

  /** 浅比较 children 数组（引用相等，避免 circular ref 问题） */
  function expectChildren(container: TestContainer, expected: Node[]) {
    expect(container.children.length).toBe(expected.length);
    for (let i = 0; i < expected.length; i++) {
      expect(container.children[i]).toBe(expected[i]);
    }
  }

  describe('Node.moveToTop / moveToBottom', () => {
    it('moveToTop 移到数组末尾', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);
      expectChildren(container, [a, b, c]);

      a.moveToTop();
      expectChildren(container, [b, c, a]);
    });

    it('moveToBottom 移到数组开头', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      c.moveToBottom();
      expectChildren(container, [c, a, b]);
    });

    it('已在最顶层时 moveToTop 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      c.moveToTop();
      expectChildren(container, [a, b, c]);
    });

    it('已在最底层时 moveToBottom 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      a.moveToBottom();
      expectChildren(container, [a, b, c]);
    });

    it('无父节点时 moveToTop 不报错', () => {
      const node = new TestNode();
      expect(() => node.moveToTop()).not.toThrow();
    });

    it('无父节点时 moveToBottom 不报错', () => {
      const node = new TestNode();
      expect(() => node.moveToBottom()).not.toThrow();
    });
  });

  describe('Node.moveUp / moveDown', () => {
    it('moveUp 与下一个兄弟交换', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      a.moveUp();
      expectChildren(container, [b, a, c]);
    });

    it('moveDown 与上一个兄弟交换', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      c.moveDown();
      expectChildren(container, [a, c, b]);
    });

    it('已在最顶层时 moveUp 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      c.moveUp();
      expectChildren(container, [a, b, c]);
    });

    it('已在最底层时 moveDown 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      a.moveDown();
      expectChildren(container, [a, b, c]);
    });

    it('中间节点 moveUp 后再 moveDown 恢复原位', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      b.moveUp();
      expectChildren(container, [a, c, b]);
      b.moveDown();
      expectChildren(container, [a, b, c]);
    });

    it('无父节点时 moveUp 不报错', () => {
      const node = new TestNode();
      expect(() => node.moveUp()).not.toThrow();
    });

    it('无父节点时 moveDown 不报错', () => {
      const node = new TestNode();
      expect(() => node.moveDown()).not.toThrow();
    });

    it('单个节点时 moveUp/moveDown 无操作', () => {
      const a = new TestNode();
      const container = new TestContainer();
      container.add(a);

      a.moveUp();
      expectChildren(container, [a]);
      a.moveDown();
      expectChildren(container, [a]);
    });
  });

  describe('Container 批量层级调整', () => {
    it('moveSelectedUp 多个节点整体上移', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);
      // 选中 b 和 d（不相邻），各自上移一步
      container.moveSelectedUp([b, d]);
      expectChildren(container, [a, c, b, e, d]);
    });

    it('moveSelectedDown 多个节点整体下移', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);
      // 选中 b 和 d，整体下移
      container.moveSelectedDown([b, d]);
      expectChildren(container, [b, a, d, c, e]);
    });

    it('moveSelectedToTop 保持相对顺序', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);
      container.moveSelectedToTop([b, d]);
      expectChildren(container, [a, c, b, d]);
    });

    it('moveSelectedToBottom 保持相对顺序', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);
      container.moveSelectedToBottom([b, d]);
      expectChildren(container, [b, d, a, c]);
    });

    it('批量操作只触发一次 zIndexChange 事件', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      let eventCount = 0;
      container.on('zIndexChange', () => eventCount++);

      container.moveSelectedUp([a, b]);
      expect(eventCount).toBe(1);
    });

    it('affectedIds 收集实际移动的节点', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      const affected: string[] = [];
      container.moveSelectedUp([a, b], affected);
      // a 从 0→1，b 从 1→2，均移动
      expect(affected.length).toBe(2);
    });

    it('已在最顶层的节点不影响 affectedIds', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      const affected: string[] = [];
      container.moveSelectedUp([c], affected);
      expect(affected).toEqual([]);
    });

    it('空数组不触发事件', () => {
      const [a, b] = makeNodes(2);
      const container = new TestContainer();
      container.add(a, b);

      let fired = false;
      container.on('zIndexChange', () => (fired = true));
      container.moveSelectedUp([]);
      expect(fired).toBe(false);
    });

    it('单个节点批量操作等同于单独操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      container.moveSelectedUp([b]);
      expectChildren(container, [a, c, b]);
    });

    // ------------------------------------------------------------------
    // 非连续选中：每个选中节点独立移动一步
    // ------------------------------------------------------------------

    it('非连续选中 moveSelectedUp：各自上移一步', () => {
      const [a, b, c, d, e, f, g] = makeNodes(7);
      const container = new TestContainer();
      container.add(a, b, c, d, e, f, g);

      // 选中 b(idx1) 和 d(idx3)
      container.moveSelectedUp([b, d]);
      // b 和 d 各上移一步，相对顺序不变
      expectChildren(container, [a, c, b, e, d, f, g]);
    });

    it('非连续选中 moveSelectedDown：各自下移一步', () => {
      const [a, b, c, d, e, f, g] = makeNodes(7);
      const container = new TestContainer();
      container.add(a, b, c, d, e, f, g);

      container.moveSelectedDown([b, d]);
      expectChildren(container, [b, a, d, c, e, f, g]);
    });

    // ------------------------------------------------------------------
    // 连续块：作为一个整体移动
    // ------------------------------------------------------------------

    it('连续块 moveSelectedUp：整体上移一步', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);

      // 选中 [b, c, d] 连续块：整体上移一步
      container.moveSelectedUp([b, c, d]);
      expectChildren(container, [a, e, b, c, d]);
    });

    it('连续块 moveSelectedDown：整体下移一步', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);

      // 选中 [b, c, d] 连续块：只有 b 与 a 交换（边界节点移动）
      container.moveSelectedDown([b, c, d]);
      expectChildren(container, [b, c, d, a, e]);
    });

    // ------------------------------------------------------------------
    // 边界：已在顶部/底部时为 no-op
    // ------------------------------------------------------------------

    it('moveSelectedUp：最后选中节点已在末尾时无操作', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);

      // d 在末尾，无法上移
      container.moveSelectedUp([b, d]);
      expectChildren(container, [a, b, c, d]);
    });

    it('moveSelectedDown：第一个选中节点已在开头时无操作', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);

      // a 在开头，无法下移
      container.moveSelectedDown([a, c]);
      expectChildren(container, [a, b, c, d]);
    });

    it('全选时 moveSelectedUp 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      container.moveSelectedUp([a, b, c]);
      expectChildren(container, [a, b, c]);
    });

    it('全选时 moveSelectedDown 无操作', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      container.moveSelectedDown([a, b, c]);
      expectChildren(container, [a, b, c]);
    });

    // ------------------------------------------------------------------
    // 多次移动
    // ------------------------------------------------------------------

    it('连续多次 moveSelectedUp 逐步移至顶部', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);

      container.moveSelectedUp([b]);
      expectChildren(container, [a, c, b, d]);

      container.moveSelectedUp([b]);
      expectChildren(container, [a, c, d, b]);

      // 已到顶，再移无效
      container.moveSelectedUp([b]);
      expectChildren(container, [a, c, d, b]);
    });

    it('连续多次 moveSelectedDown 逐步移至底部', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);

      container.moveSelectedDown([c]);
      expectChildren(container, [a, c, b, d]);

      container.moveSelectedDown([c]);
      expectChildren(container, [c, a, b, d]);

      // 已到底，再移无效
      container.moveSelectedDown([c]);
      expectChildren(container, [c, a, b, d]);
    });

    // ------------------------------------------------------------------
    // 相对顺序保持验证
    // ------------------------------------------------------------------

    it('moveSelectedUp 保持选中节点的相对顺序', () => {
      const [a, b, c, d, e, f] = makeNodes(6);
      const container = new TestContainer();
      container.add(a, b, c, d, e, f);

      // 选中 [a, c, e]（保持原始相对顺序）
      container.moveSelectedUp([a, c, e]);
      expectChildren(container, [b, a, d, c, f, e]);
      // 验证相对顺序：a 在 c 前，c 在 e 前
      const idxA = container.children.indexOf(a);
      const idxC = container.children.indexOf(c);
      const idxE = container.children.indexOf(e);
      expect(idxA).toBeLessThan(idxC);
      expect(idxC).toBeLessThan(idxE);
    });

    it('moveSelectedDown 保持选中节点的相对顺序', () => {
      const [a, b, c, d, e, f] = makeNodes(6);
      const container = new TestContainer();
      container.add(a, b, c, d, e, f);

      container.moveSelectedDown([b, d, f]);
      expectChildren(container, [b, a, d, c, f, e]);
    });

    // ------------------------------------------------------------------
    // moveSelectedToTop / moveSelectedToBottom 非连续
    // ------------------------------------------------------------------

    it('moveSelectedToTop 非连续选中保持相对顺序', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);

      container.moveSelectedToTop([b, d]);
      expectChildren(container, [a, c, e, b, d]);
    });

    it('moveSelectedToBottom 非连续选中保持相对顺序', () => {
      const [a, b, c, d, e] = makeNodes(5);
      const container = new TestContainer();
      container.add(a, b, c, d, e);

      container.moveSelectedToBottom([b, d]);
      expectChildren(container, [b, d, a, c, e]);
    });

    // ------------------------------------------------------------------
    // affectedIds 边界
    // ------------------------------------------------------------------

    it('moveSelectedDown affectedIds 收集实际移动的节点', () => {
      const [a, b, c, d] = makeNodes(4);
      const container = new TestContainer();
      container.add(a, b, c, d);

      const affected: string[] = [];
      container.moveSelectedDown([b, d], affected);
      expect(affected.length).toBe(2);
    });

    it('moveSelectedToTop affectedIds 为空当已在顶部', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      const affected: string[] = [];
      container.moveSelectedToTop([a, b, c], affected);
      expect(affected).toEqual([]);
    });

    it('moveSelectedToBottom affectedIds 为空当已在底部', () => {
      const [a, b, c] = makeNodes(3);
      const container = new TestContainer();
      container.add(a, b, c);

      const affected: string[] = [];
      container.moveSelectedToBottom([a, b, c], affected);
      expect(affected).toEqual([]);
    });
  });
});
