import { describe, expect, it } from 'vitest';
import { PointerMode } from '../interaction/PointerMode';
import { ToolManager } from '../interaction/ToolManager';
import { SelectionManager } from '../interaction/SelectionManager';
import { PolygonTool } from '../interaction/tools/PolygonTool';
import type { ToolEvent } from '../interaction/types';
import { Layer } from '../core/Layer';
import { Polygon } from '../shapes/Polygon';

// Node 环境没有 PointerEvent，而 ToolManager 造键盘上下文时会 new 一个当占位
if (typeof (globalThis as any).PointerEvent === 'undefined') {
  (globalThis as any).PointerEvent = class extends Event {};
}

/** 只喂被测路径真正读到的成员 */
function makeCtx(worldPos: { x: number; y: number }) {
  return {
    event: { worldPos, evt: {} },
    viewport: { scale: 1 },
    stage: { undoManager: { execute: (cmd: { execute: () => void }) => cmd.execute() } },
    selection: { count: 0, selectedIds: new Set<string>() },
    emitSceneEvent: () => {},
    requestRender: () => {},
  } as never;
}

/** 四边形：四条边都在坐标轴上，方便把点精确投到边上 */
function makePolygon() {
  const layer = new Layer({ name: 'shapes' });
  const polygon = new Polygon({
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ],
    closed: true,
  });
  layer.add(polygon);
  return polygon;
}

describe('双击轮廓边缘插入顶点', () => {
  it('插进顶点后这次双击要被吃掉，别再漏给活动工具去建多边形', () => {
    const polygon = makePolygon();
    const mode = new PointerMode();
    mode.getSelectedShapes = () => [polygon];

    // 上边中点，落在 (0,0)-(100,0) 这条边上
    const handled = mode.onDblClick(makeCtx({ x: 50, y: 0 }));

    expect(handled).toBe(true);
    expect(polygon.points()).toHaveLength(5);
    expect(polygon.points()[1]).toEqual({ x: 50, y: 0 });
  });

  it('没点到任何边就返回 false，事件继续往下走', () => {
    const polygon = makePolygon();
    const mode = new PointerMode();
    mode.getSelectedShapes = () => [polygon];

    const handled = mode.onDblClick(makeCtx({ x: 50, y: 50 }));

    expect(handled).toBe(false);
    expect(polygon.points()).toHaveLength(4);
  });

  it('没有选中多边形时不插入也不吃事件', () => {
    const mode = new PointerMode();
    mode.getSelectedShapes = () => [];

    expect(mode.onDblClick(makeCtx({ x: 50, y: 0 }))).toBe(false);
  });
});

describe('双击插顶点不该顺手建出新多边形', () => {
  /** 双击在浏览器里就是两次 mousedown + 一次 dblclick */
  function doubleClick(manager: ToolManager, target: Polygon, x: number, y: number) {
    const at = (): ToolEvent => ({
      evt: { button: 0 } as unknown as MouseEvent,
      worldPos: { x, y },
      screenPos: { x, y },
      pointerId: 1,
      isTrusted: true,
    });
    manager.handleMouseDown(at(), target);
    manager.handleMouseDown(at(), target);
    manager.handleDblClick(at(), target);
  }

  it('顶点插进去了，画图工具里那两次点击留下的半截草图也要撤掉', () => {
    const layer = new Layer({ name: 'shapes' });
    // L 形：内侧竖边的中点不落在任何 resize handle 上，避免被指针模式抢走
    const polygon = new Polygon({
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 40 },
        { x: 40, y: 40 },
        { x: 40, y: 100 },
        { x: 0, y: 100 },
      ],
      closed: true,
    });
    layer.add(polygon);

    const holder: { manager?: ToolManager } = {};
    const stage: any = {
      getChildren: () => [layer],
      getBackgroundLayer: () => null,
      walk: (fn: (node: unknown) => void) => {
        fn(layer);
        layer.getChildren().forEach(fn);
      },
      draw: () => {},
      batchDraw: () => {},
      fire: () => {},
      // tryHandleHit 要从 stage 反查 ToolManager 取手柄管理器
      getToolManager: () => holder.manager,
      auxiliary: { shouldShow: () => false },
      sceneCanvas: null,
      hitTest: {},
      groupConfig: {},
      undoManager: { execute: (cmd: { execute: () => void }) => cmd.execute() },
    };
    const selection = new SelectionManager();
    // viewport.scale 是直接取属性，别只给 getState()
    const viewport = {
      scale: 1,
      getState: () => ({ scale: 1, offsetX: 0, offsetY: 0 }),
    } as any;
    const manager = new ToolManager(stage, viewport, selection, 'coupled');
    holder.manager = manager;

    const added: unknown[] = [];
    const tool = new PolygonTool({
      shapeLayer: { add: (s: unknown) => added.push(s) } as any,
    });
    manager.register(tool);
    manager.setActive('polygon');
    selection.select(String(polygon._id));

    doubleClick(manager, polygon, 40, 70);

    // 顶点进去了
    expect(polygon.points()).toHaveLength(7);
    // 那两次点击留下的半截草图要撤干净：不多不少，画图工具回到没在画的状态
    expect(tool.isActive()).toBe(false);
    expect(added).toHaveLength(0);
  });
});
