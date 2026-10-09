import { describe, it, expect, vi } from 'vitest';
import { ref, shallowRef, nextTick } from 'vue';
import { UndoRedoManager, type Command, type Stage } from '@viz-annotate/canvas-engine';
import type { Annotation } from '@viz-annotate/types';
import {
  AnnotationPatchCommand,
  AnnotationAddCommand,
  AnnotationRemoveCommand,
  RecordAnnotationsCommand,
  pickBefore,
  type AnnotationMembershipWriter,
} from '../annotation-commands';
import { useUndoStack } from '../useUndoStack';

/** 只保留被测路径真正读到的成员 */
function fakeStage(): { stage: Stage; swapped: UndoRedoManager[] } {
  const swapped: UndoRedoManager[] = [];
  const mgr = new UndoRedoManager();
  const stage = {
    undoManager: mgr,
    setUndoManager(next: UndoRedoManager) {
      (this as { undoManager: UndoRedoManager }).undoManager = next;
      swapped.push(next);
    },
  } as unknown as Stage;
  return { stage, swapped };
}

function ann(extra: Partial<Annotation> = {}): Annotation {
  return {
    id: 'a1',
    annotation_type: 'rectangle',
    label_id: 'l1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    locked: false,
    ...extra,
  };
}

describe('pickBefore：挑出补丁涉及的字段', () => {
  it('只取 patch 列出的字段，且值是改动前的', () => {
    const source = ann({ label_id: 'l1', hidden: true });
    expect(pickBefore(source, { label_id: 'l2', hidden: false })).toEqual({
      label_id: 'l1',
      hidden: true,
    });
  });

  it('patch 没碰的字段不进 before（否则 undo 会顺手改掉它们）', () => {
    const source = ann({ label_id: 'l1', locked: true });
    expect(pickBefore(source, { label_id: 'l2' })).toEqual({ label_id: 'l1' });
    expect('locked' in pickBefore(source, { label_id: 'l2' })).toBe(false);
  });

  it('标注不存在时字段取 undefined，undo 仍然能还原成「没有值」', () => {
    expect(pickBefore(undefined, { hidden: true })).toEqual({ hidden: undefined });
  });
});

describe('AnnotationPatchCommand', () => {
  it('execute 写 after、undo 写 before，都交给注入的 apply', () => {
    const seen: Array<[string, Partial<Annotation>]> = [];
    const apply = (id: string, patch: Partial<Annotation>) => seen.push([id, patch]);
    const cmd = new AnnotationPatchCommand(
      'relabel',
      'a1',
      { label_id: 'l1' },
      { label_id: 'l2' },
      apply,
    );

    cmd.execute();
    cmd.undo();

    expect(seen).toEqual([
      ['a1', { label_id: 'l2' }],
      ['a1', { label_id: 'l1' }],
    ]);
    expect(cmd.annotationId).toBe('a1');
    expect(cmd.name).toBe('relabel');
  });

  it('整条链路：命令入栈 → undo → apply 收到 before', () => {
    const seen: Array<Partial<Annotation>> = [];
    const apply = (_id: string, patch: Partial<Annotation>) => seen.push(patch);
    const mgr = new UndoRedoManager();

    mgr.execute(
      new AnnotationPatchCommand('lock', 'a1', { locked: false }, { locked: true }, apply),
    );
    expect(seen).toEqual([{ locked: true }]);

    mgr.undo();
    expect(seen.at(-1)).toEqual({ locked: false });
  });
});

describe('useUndoStack：按文档隔离的引擎撤销栈', () => {
  it('每张图一份栈，切图互不影响', () => {
    const index = ref(0);
    const undo = useUndoStack(index);
    const seen: string[] = [];
    const cmd = (id: string): Command => ({
      name: id,
      execute: () => {},
      undo: () => seen.push(id),
    });

    undo.execute(cmd('img0-a'));
    undo.execute(cmd('img0-b'));
    index.value = 1;
    undo.execute(cmd('img1-a'));

    undo.undo(); // 图 1 的那一步
    expect(seen).toEqual(['img1-a']);

    index.value = 0;
    undo.undo(); // 回到图 0，弹出的是 img0-b
    expect(seen).toEqual(['img1-a', 'img0-b']);
  });

  it('切栈会接管 stage.undoManager，画布命令因此落进当前文档的栈', () => {
    const index = ref(0);
    const { stage, swapped } = fakeStage();
    const undo = useUndoStack(index, 100, shallowRef<Stage | null>(stage));

    // Stage 一出现就被接管，自带的那条栈从此不再接收命令
    expect(swapped).toHaveLength(1);
    const img0Stack = stage.undoManager;

    undo.execute({ name: 'a', execute: () => {}, undo: () => {} });
    expect(stage.undoManager).toBe(img0Stack); // 还在同一张图上，不该换栈

    index.value = 1;
    undo.execute({ name: 'b', execute: () => {}, undo: () => {} });
    expect(swapped).toHaveLength(2);
    expect(swapped[1]).not.toBe(swapped[0]);
  });

  it('canUndo / canRedo 跟随栈内容变化（onChange 投影）', async () => {
    const index = ref(0);
    const undo = useUndoStack(index);
    const cmd: Command = { name: 'a', execute: () => {}, undo: () => {} };

    expect(undo.canUndo.value).toBe(false);
    undo.execute(cmd);
    expect(undo.canUndo.value).toBe(true);

    undo.undo();
    expect(undo.canUndo.value).toBe(false);
    expect(undo.canRedo.value).toBe(true);

    undo.redo();
    expect(undo.canUndo.value).toBe(true);
    expect(undo.canRedo.value).toBe(false);
    await nextTick();
  });

  it('clearAll 把所有文档的历史一起清掉', () => {
    const index = ref(0);
    const undo = useUndoStack(index);
    const cmd: Command = { name: 'a', execute: () => {}, undo: () => {} };

    undo.execute(cmd);
    index.value = 3;
    undo.execute(cmd);
    undo.clearAll();

    expect(undo.canUndo.value).toBe(false);
    index.value = 0;
    expect(undo.canUndo.value).toBe(false);
  });

  it('pushUndo 只登记不执行（配合 captureAfter 的拖拽合并）', () => {
    const index = ref(0);
    const undo = useUndoStack(index);
    const applied = vi.fn();
    const cmd: Command = { name: 'a', execute: applied, undo: () => {} };

    undo.pushUndo(cmd);
    expect(applied).not.toHaveBeenCalled();
    expect(undo.canUndo.value).toBe(true);
  });

  it('Stage 晚于 composable 出现也要立刻接管，否则画布命令记在孤儿栈上', () => {
    const index = ref(0);
    const stageRef = shallowRef<Stage | null>(null);
    const undo = useUndoStack(index, 100, stageRef);

    // Stage 是容器就绪后才建的：此时才接管，早先的画布命令已经落在 Stage 自带的栈上
    const { stage, swapped } = fakeStage();
    stageRef.value = stage;
    expect(swapped).toHaveLength(1);

    // 画布侧记一笔（工具就是直接往 stage.undoManager 上推的）
    const seen: string[] = [];
    stage.undoManager.pushUndo({
      name: 'canvas-move',
      execute: () => {},
      undo: () => seen.push('canvas-move'),
    });

    // 切走再切回：历史必须还在，不能被换栈换没
    index.value = 1;
    index.value = 0;
    expect(undo.undo()).toBe(true);
    expect(seen).toEqual(['canvas-move']);
  });
});

// ── 快照必须与 store 断开引用，undo / redo 才能重放 ──

function membershipLog(): {
  added: Annotation[];
  removed: string[];
  write: AnnotationMembershipWriter;
} {
  const added: Annotation[] = [];
  const removed: string[] = [];
  return {
    added,
    removed,
    write: {
      add: a => added.push(a),
      remove: id => removed.push(id),
    },
  };
}

describe('命令持有深拷贝（否则撤销回不到原样）', () => {
  it('Add / Remove 存的是拷贝，入参后来被原地改写也不影响', () => {
    const source = ann({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
    });
    const { added, write } = membershipLog();
    const add = new AnnotationAddCommand('add', source, write);
    const remove = new AnnotationRemoveCommand('remove', source, write);

    source.points[0]!.x = 999; // 模拟 store 侧原地改点

    add.execute();
    remove.undo();

    expect(added).toHaveLength(2);
    expect(added[0]!.points[0]).toEqual({ x: 0, y: 0 });
    expect(added[1]!.points[0]).toEqual({ x: 0, y: 0 });
  });

  it('RecordAnnotationsCommand 存的是整表拷贝', () => {
    const source = ann({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
    });
    const seen: Annotation[][] = [];
    const cmd = new RecordAnnotationsCommand('predict', 'a.png', [source], [], (_k, list) =>
      seen.push(list),
    );

    source.points[0]!.x = 999;
    cmd.undo();

    expect(seen.at(-1)![0]).not.toBe(source);
    expect(seen.at(-1)![0]!.points[0]).toEqual({ x: 0, y: 0 });
  });

  it('redo 重放的是命令自己那份快照，写入方污染不到它', () => {
    // 复刻「边写边把 label_id 从类别名解析成 id」的写入方：
    // 快照若与入参共享引用，redo 就会拿 uuid 当类别名，再建一个 uuid 命名的标签
    const source = ann({ label_id: 'person' });
    const calls: string[][] = [];
    const write = (_k: string, list: Annotation[]) => {
      calls.push(list.map(a => a.label_id));
      for (const a of list) a.label_id = `uuid-${a.label_id}`;
    };

    const mgr = new UndoRedoManager();
    mgr.execute(new RecordAnnotationsCommand('predict', 'a.png', [], [source], write));
    mgr.undo();
    mgr.redo();

    expect(calls).toEqual([['person'], [], ['person']]);
    expect(source.label_id).toBe('person');
  });

  it('AnnotationPatchCommand 的 before/after 也是拷贝，captureAfter 之后仍可重放', () => {
    const applied: Partial<Annotation>[] = [];
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ];
    const cmd = new AnnotationPatchCommand(
      'move',
      'a1',
      { points: pts },
      { points: pts },
      (_id, p) => applied.push(p),
    );

    const dragged = [
      { x: 5, y: 5 },
      { x: 15, y: 15 },
    ];
    cmd.captureAfter({ points: dragged });
    dragged[0]!.x = 999; // 拖拽结束后手上那份被改掉，也不该波及命令

    cmd.execute();
    cmd.undo();

    expect(applied[0]!.points![0]).toEqual({ x: 5, y: 5 });
    expect(applied[1]!.points![0]).toEqual({ x: 0, y: 0 });
  });
});
