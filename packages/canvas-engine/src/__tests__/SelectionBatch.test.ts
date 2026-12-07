import { describe, it, expect } from 'vitest';
import { SelectionManager } from '../interaction/SelectionManager';
import { GroupEditor } from '../interaction/tools/GroupEditor';
import { PointerMode } from '../interaction/PointerMode';
import { Layer } from '../core/Layer';
import { Group } from '../core/Group';
import { Rect } from '../shapes/Rect';
import type { ToolContext } from '../interaction/types';

/**
 * 批量选中只发一个事件。
 *
 * 逐条 select 发 n 个事件时，接收方每个事件都要重新解析一遍当前选中集，
 * 全选 / 框选几百条的开销随数量立方增长（500 条卡几秒就是这么来的）。
 */

function mockCtx(layer: Layer, selection: SelectionManager): ToolContext {
  const stage: any = {
    walk: (cb: (n: any) => void) => layer.walk(cb),
    getChildren: () => layer.getChildren(),
  };
  return {
    selection,
    stage,
    requestRender() {},
    emitSceneEvent() {},
  } as unknown as ToolContext;
}

describe('SelectionManager.replaceSelection', () => {
  it('几百条一次换入，只发一个事件', () => {
    const sel = new SelectionManager();
    const events: any[] = [];
    sel.on('change', e => events.push(e));
    const ids = Array.from({ length: 300 }, (_, i) => `s${i}`);

    sel.replaceSelection(ids);

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('batch');
    expect(events[0].selectedIds.size).toBe(300);
    expect(sel.count).toBe(300);
  });

  it('集合没变不发事件', () => {
    const sel = new SelectionManager();
    sel.replaceSelection(['a', 'b']);
    const events: any[] = [];
    sel.on('change', e => events.push(e));

    sel.replaceSelection(['b', 'a']);

    expect(events).toHaveLength(0);
  });

  it('换入空集发一次 clear，带上原来的成员', () => {
    const sel = new SelectionManager();
    sel.replaceSelection(['a', 'b']);
    const events: any[] = [];
    sel.on('change', e => events.push(e));

    sel.replaceSelection([]);

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('clear');
    expect(events[0].affectedIds).toEqual(['a', 'b']);
    expect(sel.count).toBe(0);
  });

  it('本来就是空集再换空集不发事件', () => {
    const sel = new SelectionManager();
    const events: any[] = [];
    sel.on('change', e => events.push(e));

    sel.replaceSelection([]);

    expect(events).toHaveLength(0);
  });
});

describe('GroupEditor.normalizeSelection', () => {
  it('框选归一几百条叶子只发一个事件，粒度折到组', () => {
    const layer = new Layer();
    const group = new Group();
    const leaves: Rect[] = [];
    for (let i = 0; i < 300; i++) {
      const r = new Rect({ x: i, y: 0, width: 5, height: 5 });
      leaves.push(r);
      group.add(r);
    }
    layer.add(group);

    const sel = new SelectionManager();
    // 框选命中叶子：先按叶子入集（boxSelect 的口径），再归一
    sel.replaceSelection(leaves.map(r => String(r._id)));
    const events: any[] = [];
    sel.on('change', e => events.push(e));

    new GroupEditor().normalizeSelection(mockCtx(layer, sel));

    expect(events).toHaveLength(1);
    expect(sel.count).toBe(1);
    expect(sel.has(String(group._id))).toBe(true);
  });

  it('散标注框选归一后集合不变，不再发事件', () => {
    const layer = new Layer();
    const leaves: Rect[] = [];
    for (let i = 0; i < 200; i++) {
      const r = new Rect({ x: i, y: 0, width: 5, height: 5 });
      leaves.push(r);
      layer.add(r);
    }
    const sel = new SelectionManager();
    sel.replaceSelection(leaves.map(r => String(r._id)));
    const events: any[] = [];
    sel.on('change', e => events.push(e));

    new GroupEditor().normalizeSelection(mockCtx(layer, sel));

    expect(events).toHaveLength(0);
    expect(sel.count).toBe(200);
  });
});

/**
 * 单击多选成员：按下保留多选（为了整批拖），没拖动的抬起收回到点中的那个。
 * 只有前一半时，纯单击也会永远留着整批选中。
 */
describe('PointerMode 单击收回多选', () => {
  function pointerCtx(layer: Layer, sel: SelectionManager, target: any, x: number, y: number) {
    const stage: any = {
      walk: (cb: (n: any) => void) => layer.walk(cb),
      getChildren: () => layer.getChildren(),
      undoManager: { pushUndo() {}, execute() {} },
      getToolManager: () => ({ resizeHandleManager: { getHoveredHandle: () => null } }),
    };
    return {
      event: {
        worldPos: { x, y },
        screenPos: { x, y },
        evt: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false },
      },
      viewport: { scale: 1 },
      selection: sel,
      stage,
      target,
      requestRender() {},
      emitSceneEvent() {},
    } as unknown as ToolContext;
  }

  function twoSelected(): [Layer, Rect, Rect, SelectionManager] {
    const layer = new Layer();
    const a = new Rect({ x: 10, y: 20, width: 30, height: 40 });
    const b = new Rect({ x: 100, y: 200, width: 10, height: 10 });
    layer.add(a);
    layer.add(b);
    const sel = new SelectionManager();
    sel.replaceSelection([String(a._id), String(b._id)]);
    return [layer, a, b, sel];
  }

  it('没拖动的单击收回到点中的形状', () => {
    const [layer, a, , sel] = twoSelected();
    const pm = new PointerMode();
    const ctx = pointerCtx(layer, sel, a, 15, 25);

    pm.onMouseDown(ctx);
    expect(sel.count).toBe(2); // 按下时保留多选，整批拖才拖得动
    pm.onMouseUp(ctx);

    expect(sel.count).toBe(1);
    expect(sel.has(String(a._id))).toBe(true);
  });

  it('拖动了就保留多选', () => {
    const [layer, a, , sel] = twoSelected();
    const pm = new PointerMode();
    pm.onMouseDown(pointerCtx(layer, sel, a, 15, 25));
    pm.onMouseMove(pointerCtx(layer, sel, a, 65, 25));
    pm.onMouseUp(pointerCtx(layer, sel, a, 65, 25));

    expect(sel.count).toBe(2);
  });

  it('Ctrl+点仍是切换，不走收回', () => {
    const [layer, a, b, sel] = twoSelected();
    const pm = new PointerMode();
    const ctx = pointerCtx(layer, sel, a, 15, 25);
    (ctx.event.evt as any).ctrlKey = true;

    pm.onMouseDown(ctx);
    pm.onMouseUp(ctx);

    expect(sel.count).toBe(1);
    expect(sel.has(String(b._id))).toBe(true);
  });
});
