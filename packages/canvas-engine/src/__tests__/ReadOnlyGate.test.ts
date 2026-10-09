import { describe, it, expect } from 'vitest';
import { Layer } from '../core/Layer';
import { Group } from '../core/Group';
import { Rect } from '../shapes/Rect';
import { SelectionManager } from '../interaction/SelectionManager';
import { PointerMode } from '../interaction/PointerMode';
import type { ToolContext } from '../interaction/types';

/**
 * 「画布只读」的准入规则 —— 业务层把 `locked` 投影成 `listening(false)`。
 *
 * 背景 bug（用户报告）：画框 → 面板加锁 → 按 Delete，画布上形状没了、列表里却还在。
 * 根因是删除的准入没和命中检测共用同一个口径：形状一旦进了选中集，
 * 再把它变成只读也拦不住后面的拖动和删除。
 */

function scene() {
  const layer = new Layer();
  const executed: unknown[] = [];
  const stage: any = {
    walk: (cb: (n: any) => void) => layer.walk(cb),
    getChildren: () => layer.getChildren(),
    undoManager: {
      execute(cmd: any) {
        cmd.execute();
        executed.push(cmd);
      },
      pushUndo(cmd: unknown) {
        executed.push(cmd);
      },
    },
    getToolManager: () => ({ resizeHandleManager: {} }),
    hitTest: { boxSelect: () => [] as any[] },
  };
  return { layer, stage, executed };
}

function ctxOf(stage: any, selection: SelectionManager, emitted: unknown[]): ToolContext {
  return {
    event: {
      worldPos: { x: 0, y: 0 },
      screenPos: { x: 0, y: 0 },
      evt: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false },
    },
    toolName: 'pointer',
    viewport: { scale: 1 },
    selection,
    stage,
    hitTest: {},
    target: null,
    requestRender: () => {},
    emitSceneEvent: (e: unknown) => emitted.push(e),
  } as unknown as ToolContext;
}

const fakeKey = { preventDefault: () => {} } as KeyboardEvent;

describe('Node.isInteractive（画布只读的唯一口径）', () => {
  it('自身 listening(false) 即只读', () => {
    const layer = new Layer();
    const a = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    layer.add(a);

    expect(a.isInteractive()).toBe(true);
    a.listening(false);
    expect(a.isInteractive()).toBe(false);
  });

  it('祖先链上有人只读，子孙一律只读', () => {
    const layer = new Layer();
    const group = new Group();
    layer.add(group);
    const child = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    group.add(child);

    expect(child.isInteractive()).toBe(true);
    group.listening(false);
    expect(child.isInteractive()).toBe(false);
  });

  it('不看 visible：隐藏的形状仍可被操作（已选中的还能删）', () => {
    const layer = new Layer();
    const a = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    layer.add(a);

    a.visible(false);
    expect(a.isInteractive()).toBe(true);
  });
});

describe('只读节点不进「可操作」的选中集', () => {
  it('先选中再加锁：Delete 删不掉它', () => {
    const { layer, stage, executed } = scene();
    const a = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    layer.add(a);

    const selection = new SelectionManager();
    selection.select(String(a._id));
    a.listening(false); // 面板加锁：业务层就投影成这个

    const emitted: unknown[] = [];
    new PointerMode().deleteSelected(fakeKey, ctxOf(stage, selection, emitted));

    expect(executed).toHaveLength(0);
    expect(emitted).toHaveLength(0);
    expect(layer.getChildren()).toHaveLength(1);
  });

  it('含只读成员的组不是一个可删单位 —— 整组拒删，不删一半留一半', () => {
    const { layer, stage, executed } = scene();
    const group = new Group();
    const a = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    const b = new Rect({ x: 20, y: 0, width: 10, height: 10 });
    group.add(a, b);
    layer.add(group);

    const selection = new SelectionManager();
    selection.select(String(group._id));
    b.listening(false);

    const emitted: unknown[] = [];
    new PointerMode().deleteSelected(fakeKey, ctxOf(stage, selection, emitted));

    expect(executed).toHaveLength(0);
    expect(emitted).toHaveLength(0);
    expect(layer.getChildren()).toHaveLength(1);
  });

  it('没有只读成员时照常删（含隐藏的成员）', () => {
    const { layer, stage, executed } = scene();
    const group = new Group();
    const a = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    const b = new Rect({ x: 20, y: 0, width: 10, height: 10 });
    group.add(a, b);
    layer.add(group);

    const selection = new SelectionManager();
    selection.select(String(group._id));
    a.visible(false); // 隐藏不是锁定，不该拦住删除

    const emitted: unknown[] = [];
    new PointerMode().deleteSelected(fakeKey, ctxOf(stage, selection, emitted));

    expect(executed).toHaveLength(1);
    expect(emitted).toHaveLength(1);
    expect(layer.getChildren()).toHaveLength(0);
  });
});
