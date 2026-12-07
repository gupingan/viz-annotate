import { describe, it, expect, vi } from 'vitest';
import { SelectionManager, BULK_SELECTION } from '../interaction/SelectionManager';
import { PointerMode } from '../interaction/PointerMode';
import { ToolManager } from '../interaction/ToolManager';
import { Stage } from '../core/Stage';
import { Layer } from '../core/Layer';
import { Rect } from '../shapes/Rect';
import type { ToolContext } from '../interaction/types';

/**
 * 大批量选中时的渲染与事件退让。
 *
 * 500 条全选后拖动，每帧要画几千个手柄、几百个角标，还要把命中画布再画一遍；
 * 松手和删除时逐条 deselect / 逐条 walk 找 id 又是平方级。这里钉住几条退让规则：
 * 超过阈值不画手柄也不认手柄命中，拖拽期间不画命中画布，删除只换一次选中集。
 */

function layerWith(n: number): { layer: Layer; rects: Rect[] } {
  const layer = new Layer();
  const rects: Rect[] = [];
  for (let i = 0; i < n; i++) {
    const r = new Rect({ x: i * 20, y: 0, width: 10, height: 10 });
    rects.push(r);
    layer.add(r);
  }
  return { layer, rects };
}

function ctxFor(
  layer: Layer,
  sel: SelectionManager,
  extra: { target?: any; hovered?: unknown; executed?: any[]; scene?: any[] } = {},
): ToolContext {
  const toolManager = {
    resizeHandleManager: { getHoveredHandle: () => extra.hovered ?? null },
  };
  const stage: any = {
    walk: (cb: (n: any) => void) => layer.walk(cb),
    getChildren: () => layer.getChildren(),
    undoManager: {
      pushUndo() {},
      execute: (c: any) => extra.executed?.push(c),
    },
    getToolManager: () => toolManager,
  };
  return {
    event: {
      worldPos: { x: 5, y: 5 },
      screenPos: { x: 5, y: 5 },
      evt: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false },
    },
    viewport: { scale: 1 },
    selection: sel,
    stage,
    target: extra.target ?? null,
    requestRender() {},
    emitSceneEvent: (e: any) => extra.scene?.push(e),
  } as unknown as ToolContext;
}

function selectAll(rects: Rect[]): SelectionManager {
  const sel = new SelectionManager();
  sel.replaceSelection(rects.map(r => String(r._id)));
  return sel;
}

describe('SelectionManager.isBulk', () => {
  it('阈值以内不算大批量，超过才算', () => {
    const sel = new SelectionManager();
    sel.replaceSelection(Array.from({ length: BULK_SELECTION }, (_, i) => `s${i}`));
    expect(sel.isBulk).toBe(false);
    sel.replaceSelection(Array.from({ length: BULK_SELECTION + 1 }, (_, i) => `s${i}`));
    expect(sel.isBulk).toBe(true);
  });
});

describe('PointerMode：大批量选中不画手柄、不认手柄', () => {
  it('超过阈值只画选中框，不画 resize 手柄', () => {
    const { layer, rects } = layerWith(BULK_SELECTION + 1);
    const sel = selectAll(rects);
    const pm = new PointerMode();
    const box = vi.spyOn(pm as any, '_drawShapeSelection').mockImplementation(() => {});
    const handles = vi.spyOn(pm as any, '_drawResizeHandles').mockImplementation(() => {});

    pm.drawPreview({} as any, { scale: 1, stage: ctxFor(layer, sel).stage, selection: sel });

    expect(box).toHaveBeenCalledTimes(BULK_SELECTION + 1);
    expect(handles).not.toHaveBeenCalled();
  });

  it('阈值以内照常画手柄', () => {
    const { layer, rects } = layerWith(2);
    const sel = selectAll(rects);
    const pm = new PointerMode();
    vi.spyOn(pm as any, '_drawShapeSelection').mockImplementation(() => {});
    const handles = vi.spyOn(pm as any, '_drawResizeHandles').mockImplementation(() => {});

    pm.drawPreview({} as any, { scale: 1, stage: ctxFor(layer, sel).stage, selection: sel });

    expect(handles).toHaveBeenCalledTimes(2);
  });

  it('超过阈值时按下不去探测手柄命中：不画的东西不能拦点击', () => {
    const { layer, rects } = layerWith(BULK_SELECTION + 1);
    const sel = selectAll(rects);
    const pm = new PointerMode();
    const ctx = ctxFor(layer, sel, { hovered: { position: 'top-left' } });
    const probe = vi.spyOn((ctx.stage as any).getToolManager().resizeHandleManager, 'getHoveredHandle');

    expect(pm.tryHandleHit(ctx)).toBe(false);
    expect(probe).not.toHaveBeenCalled();
  });

  it('阈值以内照常探测手柄', () => {
    const { layer, rects } = layerWith(2);
    const sel = selectAll(rects);
    const pm = new PointerMode();
    const ctx = ctxFor(layer, sel);
    const probe = vi.spyOn((ctx.stage as any).getToolManager().resizeHandleManager, 'getHoveredHandle');

    pm.tryHandleHit(ctx);

    expect(probe).toHaveBeenCalled();
  });

  it('超过阈值时 hover 也不逐形状探测手柄', () => {
    const { layer, rects } = layerWith(BULK_SELECTION + 1);
    const sel = selectAll(rects);
    const pm = new PointerMode();
    const rot = vi.spyOn(pm as any, '_hoverRotationHandle');
    const resize = vi.spyOn(pm as any, '_hoverResizeHandle');

    pm.updateHover(ctxFor(layer, sel, { target: rects[0] }));

    expect(rot).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
  });
});

describe('PointerMode.deleteSelected：一次换集', () => {
  it('删几百条只发一个选中变化事件、一个 shapeRemove', () => {
    const { layer, rects } = layerWith(300);
    const sel = selectAll(rects);
    const executed: any[] = [];
    const scene: any[] = [];
    const changes: any[] = [];
    sel.on('change', e => changes.push(e));
    const ctx = ctxFor(layer, sel, { executed, scene });
    const e = { preventDefault() {} } as unknown as KeyboardEvent;

    new PointerMode().deleteSelected(e, ctx);

    expect(changes).toHaveLength(1);
    expect(changes[0].type).toBe('clear');
    expect(sel.count).toBe(0);
    expect(scene.filter(ev => ev.type === 'shapeRemove')).toHaveLength(1);
    expect(scene[0].detail.shapeIds).toHaveLength(300);
    expect(executed).toHaveLength(1);
  });
});

describe('Shape 角标：大批量拖拽时退回按缩放隐藏', () => {
  function boostedUnder(dragging: boolean, count: number): boolean {
    const r = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    const sel = new SelectionManager();
    sel.replaceSelection([String(r._id), ...Array.from({ length: count - 1 }, (_, i) => `x${i}`)]);
    r.parent = { getSelectionManager: () => sel, isDragging: dragging, parent: null } as any;
    return (r as any)._labelBoosted();
  }

  it('静止时选中就画满，不受数量影响', () => {
    expect(boostedUnder(false, 500)).toBe(true);
  });

  it('少量选中拖拽时仍画满', () => {
    expect(boostedUnder(true, 2)).toBe(true);
  });

  it('几百条一起拖时不再画满', () => {
    expect(boostedUnder(true, 500)).toBe(false);
  });
});

// Node 环境没有 PointerEvent / KeyboardEvent，ToolManager 造上下文时会 new 占位
if (typeof (globalThis as any).PointerEvent === 'undefined') {
  (globalThis as any).PointerEvent = class extends Event {};
}
if (typeof (globalThis as any).KeyboardEvent === 'undefined') {
  (globalThis as any).KeyboardEvent = class extends Event {};
}

describe('ToolManager.isDragging', () => {
  function makeTm(): ToolManager {
    const stage: any = { getChildren: () => [], batchDraw() {}, draw() {}, fire() {} };
    return new ToolManager(stage, { getState: () => ({ scale: 1 }) } as any, new SelectionManager());
  }

  it('空闲时为 false', () => {
    expect(makeTm().isDragging).toBe(false);
  });

  it('separated 模式取 PointerTool 那份 PointerMode 的状态', () => {
    const tm = makeTm();
    const pm = new PointerMode();
    (pm as any)._dragMode = 'move';
    tm.register({ name: 'pointer', pointerMode: pm } as any);
    expect(tm.isDragging).toBe(true);
    (pm as any)._dragMode = 'none';
    expect(tm.isDragging).toBe(false);
  });

  it('中键平移也算拖拽', () => {
    const tm = makeTm();
    (tm as any)._panning = true;
    expect(tm.isDragging).toBe(true);
  });
});

describe('Stage.draw：拖拽期间不画命中画布', () => {
  function makeStage(isDragging: boolean) {
    const layer = new Layer();
    layer.add(new Rect({ x: 0, y: 0, width: 5, height: 5 }));
    const scene = vi.spyOn(layer, 'renderScene').mockImplementation(() => {});
    const hit = vi.spyOn(layer, 'renderHit').mockImplementation(() => {});
    const ctx = () => ({ setTransform() {}, clearRect() {} });
    const stage: any = Object.create(Stage.prototype);
    stage.sceneCanvas = { ctx: ctx(), pixelRatio: 1 };
    stage.hitCanvas = { ctx: ctx(), pixelRatio: 1 };
    stage._width = 100;
    stage._height = 100;
    stage.viewport = { getState: () => ({ scale: 1, offsetX: 0, offsetY: 0 }) };
    stage.children = [layer];
    stage._toolManager = { isDragging, renderPreview() {} };
    stage._postRenders = [];
    stage.postRender = null;
    return { stage: stage as Stage, scene, hit };
  }

  it('拖拽中只画场景', () => {
    const { stage, scene, hit } = makeStage(true);
    stage.draw();
    expect(scene).toHaveBeenCalledTimes(1);
    expect(hit).not.toHaveBeenCalled();
  });

  it('松手后那一帧把命中画布补回来', () => {
    const { stage, scene, hit } = makeStage(false);
    stage.draw();
    expect(scene).toHaveBeenCalledTimes(1);
    expect(hit).toHaveBeenCalledTimes(1);
  });
});
