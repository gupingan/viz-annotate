import { PatchCommand, type Command } from '@viz-annotate/canvas-engine';
import type { Annotation } from '@viz-annotate/types';

/**
 * 深拷贝一条标注。
 *
 * 命令持有的快照必须与 store **断开引用**：撤销栈要能重放，
 * 而 store 里那些原地改字段的写法（加锁、隐藏、解析 label_id…）会把历史一起改掉，
 * 表现是「撤销一次就回不到原样」甚至「redo 出一个被污染过的状态」。
 */
function cloneAnnotation(ann: Annotation): Annotation {
  return {
    ...ann,
    points: ann.points.map(p => ({ ...p })),
    ...(ann.keypoints ? { keypoints: ann.keypoints.map(k => (k ? { ...k } : k)) } : {}),
  };
}

/** 深拷贝一个字段补丁：points / keypoints 是对象数组，按引用存会被下一次编辑改写 */
function clonePatch(patch: Partial<Annotation>): Partial<Annotation> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    out[key] = Array.isArray(value)
      ? value.map(v => (v && typeof v === 'object' ? { ...v } : v))
      : value;
  }
  return out as Partial<Annotation>;
}

/**
 * 把「一条标注的一个字段改动」封装成可撤销命令。
 *
 * 引擎内置命令作用在形状上（Move / Add / Group…），面板侧的改动引擎并不认识
 * （改标签、加锁、隐藏、改坐标…）。继承 {@link PatchCommand} 补上这一类，
 * 它们就能和画布命令共用同一个撤销栈 —— 这是「只有一个撤销系统」的前提。
 *
 * before / after 都是**字段级补丁**，不是整条标注：
 * - `execute` / redo 应用 after
 * - `undo` 还原 before
 * 两者都交给注入的 `apply`，命令自己不碰 store，也不碰场景图。
 *
 * @example
 * ```ts
 * const cmd = new AnnotationPatchCommand(
 *   'relabel', 'a1',
 *   { label_id: 'l1' }, { label_id: 'l2' },
 *   (id, patch) => { store.updateAnnotation(id, patch); sync(id); },
 * );
 * stage.undoManager.execute(cmd);
 * ```
 */
export class AnnotationPatchCommand extends PatchCommand<Partial<Annotation>> {
  /** 目标标注的业务 id */
  readonly annotationId: string;

  private readonly _applyPatch: (annId: string, patch: Partial<Annotation>) => void;

  /**
   * 创建标注字段命令
   * @param name 命令的可读名称（撤销日志里会看到）
   * @param annotationId 目标标注的业务 id
   * @param before 改动前的字段值
   * @param after 改动后的字段值
   * @param apply 真正落地的写入函数（写 store + 同步画布），由宿主注入
   */
  constructor(
    name: string,
    annotationId: string,
    before: Partial<Annotation>,
    after: Partial<Annotation>,
    apply: (annId: string, patch: Partial<Annotation>) => void,
  ) {
    super(name, clonePatch(before), clonePatch(after));
    this.annotationId = annotationId;
    this._applyPatch = apply;
  }

  /** 连续交互刷新改动后状态；同样存深拷贝，免得拖拽中的同一份数组被反复改写 */
  override captureAfter(after: Partial<Annotation>): void {
    super.captureAfter(clonePatch(after));
  }

  protected _apply(state: Partial<Annotation>): void {
    this._applyPatch(this.annotationId, clonePatch(state));
  }
}

/**
 * 新增一条标注（粘贴、AI 预测回填）。
 *
 * `execute` 落地，`undo` 放回「不存在」——两个方向共用注入的同一组写入函数。
 */
export class AnnotationAddCommand implements Command {
  readonly name: string;
  readonly annotation: Annotation;
  private readonly _write: AnnotationMembershipWriter;

  /**
   * @param name 命令的可读名称
   * @param annotation 待新增的完整标注
   * @param write 落地/移除用的写入函数，由宿主注入
   */
  constructor(name: string, annotation: Annotation, write: AnnotationMembershipWriter) {
    this.name = name;
    this.annotation = cloneAnnotation(annotation);
    this._write = write;
  }

  execute(): void {
    this._write.add(cloneAnnotation(this.annotation));
  }

  undo(): void {
    this._write.remove(this.annotation.id);
  }
}

/**
 * 移除一条标注（面板删除、画布 Delete）。
 *
 * 原文整条留在命令里，undo 能按原样放回 —— 这就是「删除可撤销」的全部代价。
 */
export class AnnotationRemoveCommand implements Command {
  readonly name: string;
  readonly annotation: Annotation;
  private readonly _write: AnnotationMembershipWriter;

  /**
   * @param name 命令的可读名称
   * @param annotation 被移除的完整标注（undo 时按它放回）
   * @param write 落地/移除用的写入函数，由宿主注入
   */
  constructor(name: string, annotation: Annotation, write: AnnotationMembershipWriter) {
    this.name = name;
    this.annotation = cloneAnnotation(annotation);
    this._write = write;
  }

  execute(): void {
    this._write.remove(this.annotation.id);
  }

  undo(): void {
    this._write.add(cloneAnnotation(this.annotation));
  }
}

/**
 * 标注增删的落地函数（写 store + 同步画布），由宿主注入命令。
 *
 * 两条契约，宿主必须守住：
 * - `add` **幂等**：同一条 id 已经在了就什么都不做。命令的 redo 会重放 `execute`，
 *   被业务规则拒掉的操作重放时不能造出重复行。
 * - `remove` **先确认真的删掉，再摘形状**：store 可能拒删（例如标注被锁定），
 *   那形状也必须一起留住。反过来先摘形状就是「框没了、列表还在」，只能靠重载恢复。
 */
export interface AnnotationMembershipWriter {
  /** 放入一条标注（含它在画布上的形状）；已存在时是空操作 */
  add(ann: Annotation): void;
  /** 按业务 id 移除标注及其画布形状；被拒（如已锁定）时形状也要留住 */
  remove(annId: string): void;
}

/**
 * 整批替换某个文档的标注列表（AI 预测回填一类的批量导入）。
 *
 * 批量导入不适合拆成 N 条增删命令：用户对「这一次导入」的心智就是**一步**，
 * 撤销也应该一次全退。这里存整份列表的前后值，粒度与用户意图一致。
 *
 * @remarks 两条硬约束，都是为了让 `execute` 可重放（redo 就是再跑一次 execute）：
 * - 注入的 `write` 必须是**整份替换**，不能是追加 —— 追加会让 redo 把列表越写越长；
 * - `before` / `after` 在构造时深拷贝，`write` 拿到的也是拷贝 —— 传进来的若是 store
 *   里的活对象，任何原地改字段都会污染历史（redo 就回不到当初那份数据了）。
 *
 * 只用于批量导入。单条字段改动请用 {@link AnnotationPatchCommand}，
 * 那才是增量的；拿本类做逐字段编辑会退化成快照式撤销。
 */
export class RecordAnnotationsCommand extends PatchCommand<Annotation[]> {
  /** 目标文档（图片）文件名 */
  readonly recordKey: string;

  private readonly _write: (recordKey: string, annotations: Annotation[]) => void;

  /**
   * @param name 命令的可读名称
   * @param recordKey 目标文档的文件名
   * @param before 导入前该文档的标注列表
   * @param after 导入后该文档的标注列表
   * @param write 整份写入函数（落 store + 同步画布），由宿主注入
   */
  constructor(
    name: string,
    recordKey: string,
    before: Annotation[],
    after: Annotation[],
    write: (recordKey: string, annotations: Annotation[]) => void,
  ) {
    super(name, before.map(cloneAnnotation), after.map(cloneAnnotation));
    this.recordKey = recordKey;
    this._write = write;
  }

  protected _apply(state: Annotation[]): void {
    this._write(this.recordKey, state.map(cloneAnnotation));
  }
}

/**
 * 从一条标注里挑出 `patch` 涉及的字段，做成「改动前」补丁。
 *
 * 面板调用点手上只有「要改成什么」，改动前的值要自己去取；
 * 统一封装在这里，避免每个调用点各写一份字段挑选（漏一个字段 = 那个字段撤销不回去）。
 *
 * @param ann 当前标注
 * @param patch 即将写入的字段补丁
 * @returns 只含 patch 所列字段的「改动前」补丁
 */
export function pickBefore(
  ann: Annotation | undefined,
  patch: Partial<Annotation>,
): Partial<Annotation> {
  const before: Record<string, unknown> = {};
  for (const key of Object.keys(patch) as Array<keyof Annotation>) {
    before[key] = ann?.[key];
  }
  return before as Partial<Annotation>;
}
