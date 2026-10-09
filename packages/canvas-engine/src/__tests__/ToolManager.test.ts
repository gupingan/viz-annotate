import { describe, it, expect, vi } from 'vitest';
import { ToolManager } from '../interaction/ToolManager';
import { SelectionManager } from '../interaction/SelectionManager';
import { Layer } from '../core/Layer';
import { Group } from '../core/Group';
import { Rect } from '../shapes/Rect';

// Node 环境没有 PointerEvent，而 ToolManager 造工具上下文时会 new 一个当占位
if (typeof (globalThis as any).PointerEvent === 'undefined') {
  (globalThis as any).PointerEvent = class extends Event {};
}

// 同理：KeyboardShortcutManager 用 e.code / e.key 认键位
if (typeof (globalThis as any).KeyboardEvent === 'undefined') {
  (globalThis as any).KeyboardEvent = class extends Event {
    code: string;
    key: string;
    constructor(type: string, init: { code?: string; key?: string } = {}) {
      super(type);
      this.code = init.code ?? '';
      this.key = init.key ?? '';
    }
  };
}

/** 假 Stage：只喂被测路径真正读到的成员 */
function makeStage(overrides: Record<string, unknown> = {}) {
  const layer = new Layer({ name: 'shapes' });
  const state = { batched: 0 };
  const stage: any = {
    getChildren: () => [layer],
    getBackgroundLayer: () => null,
    draw: () => {},
    batchDraw: () => {
      state.batched++;
    },
    fire: () => {},
    // 辅助线默认关着，避免测试去碰 sceneCanvas
    auxiliary: { shouldShow: () => false },
    sceneCanvas: null,
    hitTest: {},
    groupConfig: {},
    ...overrides,
  };
  return { stage, state, layer };
}

/** 假 viewport：只被辅助线换算用到 */
const mockViewport: any = {
  getState: () => ({ scale: 1, offsetX: 0, offsetY: 0 }),
};

/** 返回 any：被测的是私有 _getShapeLayer，测试只认行为不认可见性 */
function toolOf(stage: any): any {
  return new ToolManager(stage, mockViewport, {} as any);
}

describe('ToolManager：形状该放哪一层', () => {
  it('跳过背景层 —— 形状放进去后业务层重建形状层清不掉，撤销会残留在画布上', () => {
    const bg = new Layer({ name: '__background__' });
    const shapes = new Layer({ name: 'shapes' });
    const { stage } = makeStage();
    stage.getChildren = () => [bg, shapes];
    stage.getBackgroundLayer = () => bg;
    expect(toolOf(stage)._getShapeLayer()).toBe(shapes);
  });

  it('没有背景层时照常取第一个 Layer', () => {
    const { stage, layer } = makeStage();
    expect(toolOf(stage)._getShapeLayer()).toBe(layer);
  });

  it('一个形状层都没有时返回 null，而不是把背景层交出去', () => {
    const bg = new Layer({ name: '__background__' });
    const { stage } = makeStage();
    stage.getChildren = () => [bg];
    stage.getBackgroundLayer = () => bg;
    expect(toolOf(stage)._getShapeLayer()).toBeNull();
  });
});

describe('ToolManager：指针离开画布', () => {
  it('清掉悬浮状态并触发重绘 —— 十字线不该停在画布边缘', () => {
    const { stage, state } = makeStage();
    const tm = toolOf(stage);

    tm.handleMouseMove({ worldPos: { x: 10, y: 10 } } as any, null);
    const before = state.batched;
    tm.handleMouseLeave();

    expect(tm.pointerMode.hoverShape).toBeNull();
    expect(tm.cursorManager.activeContext).toBe('idle');
    expect(state.batched).toBeGreaterThan(before);
  });

  it('离开后重绘不再画辅助十字线，指针回到画布才恢复', () => {
    const draw = vi.fn();
    const { stage } = makeStage();
    const tm = toolOf(stage);
    stage.auxiliary = { shouldShow: () => true, draw };
    stage.sceneCanvas = {
      element: { style: {}, width: 100, height: 100 },
      ctx: { save() {}, restore() {}, setTransform() {}, translate() {}, scale() {} },
      pixelRatio: 1,
    };
    const ctx = {
      save() {},
      restore() {},
      setTransform() {},
      translate() {},
      scale() {},
    } as any;
    const vp = { scale: 1, offsetX: 0, offsetY: 0 };

    tm.handleMouseMove({ worldPos: { x: 10, y: 10 } } as any, null);
    tm.renderPreview(ctx, vp);
    expect(draw).toHaveBeenCalled();

    // 离开画布：哪怕随后发生完整重绘，也不该再画出十字线
    tm.handleMouseLeave();
    draw.mockClear();
    tm.renderPreview(ctx, vp);
    expect(draw).not.toHaveBeenCalled();

    tm.handleMouseMove({ worldPos: { x: 10, y: 10 } } as any, null);
    draw.mockClear();
    tm.renderPreview(ctx, vp);
    expect(draw).toHaveBeenCalled();
  });
});

describe('ToolManager：Esc 退出 Group 编辑态', () => {
  /**
   * 背景 bug（用户报告）：组编辑态里按 Esc，结果是「退出编辑态 + 清空选中」，
   * 而不是 handleEsc 承诺的「退出编辑态 + 整组重新选中」。
   *
   * 根因：coupled 分支先调 handleEsc（它会把整组选上），紧接着无条件
   * clearSelection 把它抹掉。separated 分支是 handleEsc 后直接 return，
   * 所以只有 coupled 模式中招。
   */
  function editingGroupFixture() {
    const { stage, layer } = makeStage();
    const selection = new SelectionManager();
    const tm: any = new ToolManager(stage, mockViewport, selection, 'coupled');

    const group = new Group();
    const rect = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    group.add(rect);
    layer.add(group);

    const gid = String(group._id);
    selection.enterEditMode(gid);
    selection.select(String(rect._id), true);
    return { selection, tm, gid };
  }

  /** 走 keyManager 的真实分派，而不是直接摸 handler */
  function pressEscape(tm: any) {
    tm.keyManager.handleKeyDown(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));
  }

  it('coupled：Esc 后整组仍选中，不被顺手清空', () => {
    const { selection, tm, gid } = editingGroupFixture();
    expect(selection.isEditingGroup).toBe(true);

    pressEscape(tm);

    expect(selection.isEditingGroup).toBe(false);
    expect([...selection.selectedIds]).toEqual([gid]);
  });

  it('coupled：编辑态外的 Esc 仍然清空选中', () => {
    const { stage, layer } = makeStage();
    const selection = new SelectionManager();
    const tm: any = new ToolManager(stage, mockViewport, selection, 'coupled');

    const rect = new Rect({ x: 0, y: 0, width: 10, height: 10 });
    layer.add(rect);
    selection.select(String(rect._id));

    pressEscape(tm);

    expect(selection.hasSelection).toBe(false);
  });
});
