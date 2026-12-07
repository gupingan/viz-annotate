import { describe, it, expect } from 'vitest';
import { Group } from '../core/Group';
import { Layer } from '../core/Layer';
import { Rect } from '../shapes/Rect';
import { GroupEditor } from '../interaction/tools/GroupEditor';
import { SelectionManager } from '../interaction/SelectionManager';
import { PointerMode } from '../interaction/PointerMode';
import type { ToolContext } from '../interaction/types';

// ---------------------------------------------------------------------------
// 最小可用的 ToolContext（Node 环境，无 DOM）
// ---------------------------------------------------------------------------

function mockStage(layer: Layer) {
  const pushed: any[] = [];
  const stage: any = {
    walk: (cb: (n: any) => void) => layer.walk(cb),
    getChildren: () => layer.getChildren(),
    undoManager: {
      pushUndo(c: any) {
        pushed.push(c);
      },
      execute() {},
    },
    getToolManager: () => ({ resizeHandleManager: {} }),
    /** SelectionManager.boxSelect 走 stage.hitTest，测试里命中结果由用例自己给 */
    hitTest: { boxSelect: () => [] as any[] },
    /** 被 pushUndo 收下的命令，直接拿去驱动 undo / redo */
    pushed,
  };
  return stage as any;
}

function mockCtx(stage: any, selection: SelectionManager, target: any = null): ToolContext {
  return {
    event: {
      worldPos: { x: 0, y: 0 },
      screenPos: { x: 0, y: 0 },
      evt: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false },
    },
    toolName: 'pointer',
    viewport: { scale: 1 } as any,
    selection,
    stage,
    hitTest: {} as any,
    target,
    groupConfig: { enabled: true } as any,
    requestRender() {},
    emitSceneEvent() {},
  } as unknown as ToolContext;
}

/** 两个矩形组成的场景，返回 [layer, a, b] */
function twoRects(): [Layer, Rect, Rect] {
  const layer = new Layer();
  const a = new Rect({ x: 10, y: 20, width: 30, height: 40 });
  const b = new Rect({ x: 100, y: 200, width: 10, height: 10 });
  layer.add(a);
  layer.add(b);
  return [layer, a, b];
}

/** 选中 a、b 并 Ctrl+G，返回生成的 Group */
function groupThem(
  editor: GroupEditor,
  ctx: ToolContext,
  selection: SelectionManager,
  a: Rect,
  b: Rect,
): Group {
  selection.select(String(a._id));
  selection.select(String(b._id), true);
  editor.tryGroup(ctx);
  const found = (ctx.stage as any).getChildren().find((n: any) => n.className === 'Group');
  expect(found).toBeDefined();
  return found as Group;
}

describe('Group 解除组合：坐标烘焙', () => {
  it('解除前移动过组，子形状应留在世界坐标，而不是跳回移动前', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const editor = new GroupEditor();
    const ctx = mockCtx(mockStage(layer), selection);

    const group = groupThem(editor, ctx, selection, a, b);

    // 组被拖到 (30, -12)
    group.x(30);
    group.y(-12);

    selection.clearSelection();
    selection.select(String(group._id));
    editor.tryUngroup(ctx);

    expect(a.x()).toBe(40);
    expect(a.y()).toBe(8);
    expect(b.x()).toBe(130);
    expect(b.y()).toBe(188);
  });

  it('解除组合后子形状回到父容器，组被移除', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const editor = new GroupEditor();
    const ctx = mockCtx(mockStage(layer), selection);

    const group = groupThem(editor, ctx, selection, a, b);
    group.x(5);
    group.y(5);

    selection.clearSelection();
    selection.select(String(group._id));
    editor.tryUngroup(ctx);

    expect(layer.getChildren()).toHaveLength(2);
    expect(a.parent).toBe(layer);
    expect(b.parent).toBe(layer);
  });
});

describe('Group 编辑模式：穿透选中子形状', () => {
  it('双击进入编辑模式后选区保留，且编辑态保持', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const editor = new GroupEditor();
    const ctx = mockCtx(mockStage(layer), selection);

    const group = groupThem(editor, ctx, selection, a, b);
    expect(editor.handleDblClick(ctx)).toBe(true);
    expect(selection.isEditingGroup).toBe(true);
    expect(selection.editingGroupId).toBe(String(group._id));
    // 组必须留在选区里：清空会让上层报出空的标注集，右侧面板（尤其 pose 关键点列表）
    // 跟着空白，编辑态里就看不到自己在改什么
    expect([...selection.selectedIds]).toEqual([String(group._id)]);
  });

  it('编辑模式内单击子形状 → 选中子形状本身，不是整个组', () => {
    const [layer, a] = twoRects();
    const selection = new SelectionManager();
    const editor = new GroupEditor();
    const ctx = mockCtx(mockStage(layer), selection);

    const group = groupThem(editor, ctx, selection, a, layer.getChildren()[1] as Rect);
    editor.handleDblClick(ctx);

    const unitId = editor.handleSelect(ctx, a, false);
    expect(unitId).toBe(String(a._id));
    expect([...selection.selectedIds]).toEqual([String(a._id)]);
    // 编辑态不被这次点击打断
    expect(selection.isEditingGroup).toBe(true);
  });

  it('PointerMode.onMouseDown 在编辑模式内点子形状同样选中子形状', () => {
    const [layer, a] = twoRects();
    const selection = new SelectionManager();
    const editor = new GroupEditor();
    const stage = mockStage(layer);
    const ctx = mockCtx(stage, selection);

    const group = groupThem(editor, ctx, selection, a, layer.getChildren()[1] as Rect);
    editor.handleDblClick(ctx);

    const mode = new PointerMode();
    const clickCtx = mockCtx(stage, selection, a);
    mode.onMouseDown(clickCtx);

    expect([...selection.selectedIds]).toEqual([String(a._id)]);
    expect(selection.isEditingGroup).toBe(true);
  });
});

describe('Group 组合/解组的撤销往返', () => {
  it('移动组后撤销一次组合，子形状保持世界坐标（GroupCommand.undo）', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);

    const group = groupThem(editor, ctx, selection, a, b);
    group.x(30);
    group.y(-12);

    const cmd = (stage as any).pushed.at(-1);
    expect(cmd.name).toBe('group');
    cmd.undo();

    expect(layer.getChildren()).toHaveLength(2);
    expect(a.x()).toBe(40);
    expect(a.y()).toBe(8);
    expect(b.x()).toBe(130);
    expect(b.y()).toBe(188);
  });

  it('撤销解组 → 重做解组，坐标来回不漂移', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);

    const group = groupThem(editor, ctx, selection, a, b);
    group.x(30);
    group.y(-12);

    selection.clearSelection();
    selection.select(String(group._id));
    editor.tryUngroup(ctx);
    expect(a.x()).toBe(40);

    const cmd = (stage as any).pushed.at(-1);
    expect(cmd.name).toBe('ungroup');

    // 撤销解组：子形状回到组内，坐标应还原成局部坐标（否则下次解组会再平移一次）
    cmd.undo();
    expect(group.getChildren()).toHaveLength(2);
    expect(a.x()).toBe(10);
    expect(a.y()).toBe(20);
    expect(b.x()).toBe(100);
    expect(b.y()).toBe(200);

    // 重做解组：回到世界坐标
    cmd.execute();
    expect(a.x()).toBe(40);
    expect(a.y()).toBe(8);
    expect(b.x()).toBe(130);
    expect(b.y()).toBe(188);
    expect(layer.getChildren()).toHaveLength(2);
  });

  it('移动组后「解组 → 撤销组合」也不会跳位', () => {
    const [layer, a] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);

    const group = groupThem(editor, ctx, selection, a, layer.getChildren()[1] as Rect);
    group.x(7);
    group.y(-3);

    selection.clearSelection();
    selection.select(String(group._id));
    editor.tryUngroup(ctx);

    const ungroupCmd = (stage as any).pushed.at(-1);
    ungroupCmd.undo();
    expect(a.x()).toBe(10);
    expect(a.y()).toBe(20);

    const groupCmd = (stage as any).pushed.at(-2);
    groupCmd.undo();
    expect(a.x()).toBe(17);
    expect(a.y()).toBe(17);
  });
});

describe('Group 选中单位归一（normalizeSelection）', () => {
  it('非编辑态：框到组内子节点时折回整组', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);

    const group = groupThem(editor, ctx, selection, a, b);

    // 模拟框选命中了两个子节点
    selection.select(String(a._id));
    selection.select(String(b._id), true);
    editor.normalizeSelection(ctx);

    expect([...selection.selectedIds]).toEqual([String(group._id)]);
  });

  it('编辑态：被编辑组的子节点保持独立选中，不折回整组', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);

    groupThem(editor, ctx, selection, a, b);
    editor.handleDblClick(ctx);

    selection.select(String(a._id));
    selection.select(String(b._id), true);
    editor.normalizeSelection(ctx);

    expect([...selection.selectedIds]).toEqual([String(a._id), String(b._id)]);
  });

  it('编辑态：嵌套组的子节点折到嵌套组，编辑态保持', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    const c = new Rect({ x: 300, y: 300, width: 5, height: 5 });
    layer.add(c);

    // a、b → inner；inner + c → outer
    const inner = groupThem(editor, ctx, selection, a, b);
    selection.clearSelection();
    selection.select(String(inner._id));
    selection.select(String(c._id), true);
    editor.tryGroup(ctx);
    const outer = layer.getChildren()[0] as Group;
    expect(outer.className).toBe('Group');
    expect(outer.getChildren()).toHaveLength(2);

    selection.clearSelection();
    selection.select(String(outer._id));
    editor.handleDblClick(ctx);

    // a 在嵌套的 inner 里 → 折到 inner；c 是 outer 的直接子节点 → 原样保留。
    // 两者都在 outer 之内，所以编辑态不退。
    selection.select(String(a._id));
    selection.select(String(c._id), true);
    editor.normalizeSelection(ctx);

    expect(selection.isEditingGroup).toBe(true);
    expect([...selection.selectedIds].sort()).toEqual([String(c._id), String(inner._id)].sort());
  });

  it('编辑态：框到被编辑组之外 → 退出编辑态，再按最外层组归并', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    const c = new Rect({ x: 300, y: 300, width: 5, height: 5 });
    layer.add(c);

    const inner = groupThem(editor, ctx, selection, a, b);
    selection.clearSelection();
    selection.select(String(inner._id));
    selection.select(String(c._id), true);
    editor.tryGroup(ctx);
    const outer = layer.getChildren()[0] as Group;

    selection.clearSelection();
    selection.select(String(outer._id));
    editor.handleDblClick(ctx);

    // d 在 outer 之外 → 视为离开该组
    const d = new Rect({ x: 500, y: 500, width: 5, height: 5 });
    layer.add(d);
    selection.select(String(a._id));
    selection.select(String(d._id), true);
    editor.normalizeSelection(ctx);

    expect(selection.isEditingGroup).toBe(false);
    // a 归并到最外层的 outer（不再是嵌套的 inner），d 不属于任何组
    expect([...selection.selectedIds].sort()).toEqual([String(d._id), String(outer._id)].sort());
  });
});

describe('Group 选中单位（selectionUnit / handleSelect）', () => {
  /** a、b → inner，inner + c → outer，返回 [inner, outer] */
  function nested(
    layer: Layer,
    ctx: ToolContext,
    selection: SelectionManager,
    editor: GroupEditor,
  ) {
    const a = layer.getChildren()[0] as Rect;
    const b = layer.getChildren()[1] as Rect;
    const c = new Rect({ x: 300, y: 300, width: 5, height: 5 });
    layer.add(c);

    const inner = groupThem(editor, ctx, selection, a, b);
    selection.clearSelection();
    selection.select(String(inner._id));
    selection.select(String(c._id), true);
    editor.tryGroup(ctx);
    const outer = layer.getChildren()[0] as Group;
    return { a, b, c, inner, outer };
  }

  it('组 A 与形状 b 组成 G 后，点 A 内部也选中整个 G，而不是 A', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    void a;
    void b;
    const { a: innerA, c, outer } = nested(layer, ctx, selection, editor);

    // 点组 A 内部
    selection.clearSelection();
    editor.handleSelect(ctx, innerA, false);
    expect([...selection.selectedIds]).toEqual([String(outer._id)]);

    // 点同层的形状 c，与点 A 内部必须一致
    selection.clearSelection();
    editor.handleSelect(ctx, c, false);
    expect([...selection.selectedIds]).toEqual([String(outer._id)]);
  });

  it('组 A 与组 B 组成 G 后，点 A / B 内部都选中整个 G', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    const c = new Rect({ x: 300, y: 300, width: 5, height: 5 });
    const d = new Rect({ x: 400, y: 400, width: 5, height: 5 });
    layer.add(c);
    layer.add(d);

    const A = groupThem(editor, ctx, selection, a, b);
    selection.clearSelection();
    selection.select(String(c._id));
    selection.select(String(d._id), true);
    editor.tryGroup(ctx);
    const B = layer.getChildren().find(n => n.className === 'Group' && n !== A) as Group;

    selection.clearSelection();
    selection.select(String(A._id));
    selection.select(String(B._id), true);
    editor.tryGroup(ctx);
    const G = layer.getChildren()[0] as Group;

    for (const probe of [a, b, c, d]) {
      selection.clearSelection();
      editor.handleSelect(ctx, probe, false);
      expect([...selection.selectedIds]).toEqual([String(G._id)]);
    }
  });

  it('编辑态里点嵌套组的子节点 → 选中该嵌套组，编辑态保持', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    const { a: innerA, inner, outer } = nested(layer, ctx, selection, editor);

    selection.clearSelection();
    selection.select(String(outer._id));
    editor.handleDblClick(ctx);

    editor.handleSelect(ctx, innerA, false);
    expect(selection.isEditingGroup).toBe(true);
    expect([...selection.selectedIds]).toEqual([String(inner._id)]);
  });

  it('框选开始时不清掉编辑态（编辑态的框选就是用来挑子节点的）', () => {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    void b;
    groupThem(editor, ctx, selection, a, layer.getChildren()[1] as Rect);
    editor.handleDblClick(ctx);
    expect(selection.isEditingGroup).toBe(true);

    // target 为 null → 走 _startBoxSelect
    new PointerMode().onMouseDown(mockCtx(stage, selection, null));
    expect(selection.isEditingGroup).toBe(true);
  });
});

describe('Group 编辑态的退出：点空白', () => {
  /** 在空白处按下→松开；move 给定则中途拖一下（= 框选而非点击） */
  function blankPress(
    stage: any,
    selection: SelectionManager,
    opts: { ctrl?: boolean; move?: { x: number; y: number } } = {},
  ): void {
    const mode = new PointerMode();
    const ctx = mockCtx(stage, selection, null) as any;
    ctx.event.evt.ctrlKey = !!opts.ctrl;
    mode.onMouseDown(ctx);
    if (opts.move) {
      ctx.event.worldPos = { ...opts.move };
      mode.onMouseMove(ctx);
    }
    mode.onMouseUp(ctx);
  }

  /** 两个矩形合成一组并进入编辑态 */
  function editingGroup(): { layer: Layer; stage: any; selection: SelectionManager; group: Group } {
    const [layer, a, b] = twoRects();
    const selection = new SelectionManager();
    const stage = mockStage(layer);
    const editor = new GroupEditor();
    const ctx = mockCtx(stage, selection);
    const group = groupThem(editor, ctx, selection, a, b);
    editor.handleDblClick(ctx);
    expect(selection.isEditingGroup).toBe(true);
    return { layer, stage, selection, group };
  }

  it('单纯点空白（没拖出框）→ 退出编辑态', () => {
    const { stage, selection, group } = editingGroup();

    blankPress(stage, selection);

    expect(selection.isEditingGroup).toBe(false);
    expect(selection.editingGroupId).toBeNull();
    // 点外部也顺带清空选区，与「Esc 保留选中整组」是两条不同的路径
    expect([...selection.selectedIds]).not.toEqual([String(group._id)]);
  });

  it('拖出框的框选不算点击，编辑态保持（框选就是用来挑子节点的）', () => {
    const { stage, selection } = editingGroup();

    // 往空白方向拖，框里什么都没有
    blankPress(stage, selection, { move: { x: -200, y: -200 } });

    expect(selection.isEditingGroup).toBe(true);
  });

  it('Ctrl+点空白是「保持多选」的手势，不算单纯点击外部', () => {
    const { stage, selection } = editingGroup();

    blankPress(stage, selection, { ctrl: true });

    expect(selection.isEditingGroup).toBe(true);
  });
});
