import { ref, watch, type Ref } from 'vue';
import { UndoRedoManager, type Command, type Stage } from '@viz-annotate/canvas-engine';

/**
 * 按文档（图片）隔离的撤销栈池。
 *
 * 每张图一份 {@link UndoRedoManager}，用 `currentIndex` 自动切到当前这张的栈。
 * 画布命令和面板命令都进这里 —— **整个应用只有一个撤销系统**，即引擎的
 * Command + UndoRedoManager；本 composable 只负责「哪个文档用哪个栈」。
 *
 * 传入 `stage` 时，切栈会顺手 `stage.setUndoManager()`：工具一律从
 * `stage.undoManager` 取栈，换过去之后画布操作就落到当前文档的栈上。
 *
 * `canUndo` / `canRedo` 是普通 getter，响应式系统追不到，这里用
 * `UndoRedoManager.onChange` 把它们投影成 ref 供模板直接读。
 *
 * @param currentIndex 当前文档（图片）索引
 * @param maxSteps 每个文档的最大撤销步数（默认 100）
 * @param stage 引擎 Stage；给出后切栈会同步它的 undoManager
 */
export function useUndoStack(
  currentIndex: Ref<number>,
  maxSteps = 100,
  stage?: Readonly<Ref<Stage | null>>,
) {
  const stacks = new Map<number, UndoRedoManager>();
  const canUndo = ref(false);
  const canRedo = ref(false);

  /** 重读当前栈的可用性（onChange 与切图都会走到这里） */
  function syncFlags() {
    const mgr = stacks.get(currentIndex.value);
    canUndo.value = !!mgr && mgr.canUndo;
    canRedo.value = !!mgr && mgr.canRedo;
  }

  /**
   * 取指定文档的栈，不切当前栈、也不接管 stage。
   *
   * 用于「改动落在别的文档上」的场景（AI 预测期间用户可能已切图）：
   * 那条命令的撤销属于它写入的那张图，不是当前显示的这张。
   */
  function managerAt(index: number): UndoRedoManager {
    let mgr = stacks.get(index);
    if (!mgr) {
      mgr = new UndoRedoManager(maxSteps);
      mgr.onChange = syncFlags;
      stacks.set(index, mgr);
    }
    return mgr;
  }

  /**
   * 取当前文档的栈，没有就建一个。
   * 新栈立刻挂上 onChange 并接管 stage，保证后续命令都落进来。
   */
  function current(): UndoRedoManager {
    const mgr = managerAt(currentIndex.value);
    if (stage?.value && stage.value.undoManager !== mgr) {
      stage.value.setUndoManager(mgr);
    }
    return mgr;
  }

  // Stage 是容器就绪后才建的，自带的那条栈不在池子里。
  // 不立刻接管的话，最初那几笔画布命令会记在孤儿栈上，第一次取栈时
  // 旧栈被 setUndoManager 换掉、再也撤销不回来（现象：切走再切回就撤不动了）。
  // flush: sync —— Stage 一出现就要接管，等下一个 tick 的话注册工具那几行里
  // 记下的命令还是落在旧栈上。
  if (stage) {
    watch(
      stage,
      s => {
        if (!s) return;
        const mgr = managerAt(currentIndex.value);
        if (s.undoManager !== mgr) s.setUndoManager(mgr);
        syncFlags();
      },
      { immediate: true, flush: 'sync' },
    );
  }

  // 切图：换栈，可用性也要跟着换。sync —— 栈要和「当前是哪张图」原子地一起切，
  // 中间隔着一个 tick 的话，同一批交互里记下的命令会落到上一张图的栈上。
  watch(
    currentIndex,
    () => {
      current();
      syncFlags();
    },
    { flush: 'sync' },
  );

  /** 执行命令并入栈（命令的改动由它自己 apply） */
  function execute(cmd: Command): void {
    current().execute(cmd);
    syncFlags();
  }

  /**
   * 登记一条**已经生效**的改动。
   * 用于「先改后记」的连续交互：拖拽期间持续刷新 `captureAfter`，松手一次性入栈。
   */
  function pushUndo(cmd: Command): void {
    current().pushUndo(cmd);
    syncFlags();
  }

  /** 撤销当前文档的上一步 */
  function undo(): boolean {
    const ok = current().undo();
    syncFlags();
    return ok;
  }

  /** 重做当前文档的下一步 */
  function redo(): boolean {
    const ok = current().redo();
    syncFlags();
    return ok;
  }

  /** 清空当前文档的历史 */
  function clear(): void {
    current().clear();
    syncFlags();
  }

  /** 清空所有文档的历史 */
  function clearAll(): void {
    for (const mgr of stacks.values()) mgr.clear();
    stacks.clear();
    syncFlags();
  }

  /**
   * 只读统计：各文档的撤销深度（诊断用）。
   *
   * 只读，不改栈也不接管 stage —— 诊断代码没有理由影响被测的行为。
   */
  function stats(): { index: number; undoDepth: number; redoDepth: number }[] {
    return [...stacks.entries()].map(([index, mgr]) => ({
      index,
      undoDepth: mgr.undoDepth,
      redoDepth: mgr.redoDepth,
    }));
  }

  return {
    canUndo,
    canRedo,
    managerAt,
    execute,
    pushUndo,
    undo,
    redo,
    clear,
    clearAll,
    stats,
  };
}
