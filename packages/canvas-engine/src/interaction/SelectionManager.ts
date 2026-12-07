import type { Shape } from '../shapes/Shape';
import type { Stage } from '../core/Stage';
import type { IRect } from '../types';

/**
 * 大批量选中的阈值：超过它就不画逐形状手柄、拖拽时不画角标。
 *
 * 几百条选中时逐形状手柄是几千个绘制调用、角标是几百次 measureText/fillText，
 * 每帧都付一遍，拖拽就追不上鼠标。这个密度下手柄和角标本来也读不出信息，
 * 单击收回多选后再编辑单条才是正常路径。
 */
export const BULK_SELECTION = 32;

/**
 * 选中状态变化事件数据
 */
export interface SelectionChange {
  /** 当前所有选中的 Shape ID */
  selectedIds: ReadonlySet<string>;
  /** 变化类型：select=选中, deselect=取消选中, toggle=切换, clear=清除全部, boxSelect=框选, batch=整体替换 */
  type: 'select' | 'deselect' | 'toggle' | 'clear' | 'boxSelect' | 'batch';
  /** 本次变化涉及的 ID（select/deselect/toggle 时为单个，boxSelect/batch 时为多个） */
  affectedIds: string[];
}

/**
 * SelectionManager — 选择管理器
 *
 * 管理当前选中的 Shape 集合。
 * 支持单选、多选（Ctrl+点击）、切换、框选、清除。
 * 支持 Group 编辑模式（进入/退出 Group 子形状编辑）。
 *
 * 事件：
 * - `'change'` — 选中状态变化时触发，携带 {@link SelectionChange} 数据
 *
 * @example
 * ```ts
 * selection.on('change', (e: SelectionChange) => {
 *   console.log('选中变化:', [...e.selectedIds], e.type);
 * });
 * ```
 */
export class SelectionManager {
  private _selectedIds: Set<string> = new Set();
  private _editingGroupId: string | null = null;

  // ── 事件系统（与 Node 一致的 on/off/fire 模式） ──

  private _listeners = new Map<string, Set<(data: any) => void>>();

  /**
   * 监听事件
   * @param event - 事件名称（如 `'change'`）
   * @param handler - 事件处理函数
   */
  on(event: string, handler: (data: any) => void): void {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event)!.add(handler);
  }

  /**
   * 取消监听
   * @param event - 事件名称
   * @param handler - 要移除的处理函数
   */
  off(event: string, handler: (data: any) => void): void {
    this._listeners.get(event)?.delete(handler);
  }

  /**
   * 触发事件
   * @param event - 事件名称
   * @param data - 事件数据
   */
  fire(event: string, data: any): void {
    this._listeners.get(event)?.forEach(fn => fn(data));
  }

  /** 触发 change 事件 */
  private _emitChange(type: SelectionChange['type'], affectedIds: string[]): void {
    this.fire('change', {
      selectedIds: new Set(this._selectedIds),
      type,
      affectedIds,
    } satisfies SelectionChange);
  }

  /** 销毁：清空监听器和选择状态 */
  destroy(): void {
    this._listeners.clear();
    this._selectedIds.clear();
  }

  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------

  /** 获取所有选中 Shape 的 ID 集合（只读） */
  get selectedIds(): ReadonlySet<string> {
    return this._selectedIds;
  }

  /**
   * 指定 ID 是否在选中集合中
   * @param id Shape 的 _id 属性
   */
  has(id: string): boolean {
    return this._selectedIds.has(id);
  }

  /** 是否有选中项 */
  get hasSelection(): boolean {
    return this._selectedIds.size > 0;
  }

  /** 当前选中的 Shape 数量 */
  get count(): number {
    return this._selectedIds.size;
  }

  /** 选中数量超过 {@link BULK_SELECTION}：逐形状的手柄、角标按密度退让 */
  get isBulk(): boolean {
    return this._selectedIds.size > BULK_SELECTION;
  }

  /** 当前正在编辑的 Group ID（null 表示非编辑模式） */
  get editingGroupId(): string | null {
    return this._editingGroupId;
  }

  /** 是否处于 Group 编辑模式 */
  get isEditingGroup(): boolean {
    return this._editingGroupId !== null;
  }

  // ---------------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------------

  /**
   * 选中单个 Shape
   * @param id Shape 的 _id 属性
   * @param addToSelection true=追加到当前选中，false=替换当前选中
   */
  select(id: string, addToSelection: boolean = false): void {
    if (!addToSelection) {
      this._selectedIds.clear();
    }
    this._selectedIds.add(id);
    this._emitChange('select', [id]);
  }

  /**
   * 取消选中指定 Shape
   * @param id Shape 的 _id 属性
   */
  deselect(id: string): void {
    this._selectedIds.delete(id);
    this._emitChange('deselect', [id]);
  }

  /**
   * 切换指定 Shape 的选中状态（选中 ↔ 取消选中）
   * @param id Shape 的 _id 属性
   */
  toggle(id: string): void {
    const wasSelected = this._selectedIds.has(id);
    if (wasSelected) {
      this._selectedIds.delete(id);
    } else {
      this._selectedIds.add(id);
    }
    this._emitChange('toggle', [id]);
  }

  /** 清除所有选中状态 */
  clearSelection(): void {
    const affected = [...this._selectedIds];
    this._selectedIds.clear();
    if (affected.length > 0) this._emitChange('clear', affected);
  }

  /**
   * 整体替换选中集，只发一次 change；集合没变时不发。
   *
   * 批量路径（全选 / 框选归一 / 粘贴 / 面板同步）走这里。逐条 select 会发 n 个事件，
   * 接收方每个事件都要重新解析一遍当前选中集，总开销随数量立方增长。
   */
  replaceSelection(ids: Iterable<string>): void {
    const next = new Set(ids);
    const prev = this._selectedIds;
    if (next.size === prev.size && [...next].every(id => prev.has(id))) return;
    this._selectedIds = next;
    if (next.size === 0) this._emitChange('clear', [...prev]);
    else this._emitChange('batch', [...next]);
  }

  /**
   * 进入 Group 编辑模式
   * @param groupId 要编辑的 Group 的 _id
   */
  enterEditMode(groupId: string): void {
    this._editingGroupId = groupId;
  }

  /** 退出 Group 编辑模式 */
  exitEditMode(): void {
    this._editingGroupId = null;
  }

  /**
   * 框选：选中与指定世界坐标矩形相交的所有 Shape
   * @param worldRect 世界坐标矩形区域
   * @param stage 场景图根节点（用于 hitTest）
   * @param addToSelection true=追加到当前选中，false=替换当前选中
   * @returns 被框选中的 Shape 数组
   */
  boxSelect(worldRect: IRect, stage: Stage, addToSelection: boolean = false): Shape[] {
    const hitTest = stage.hitTest;
    const shapes = hitTest.boxSelect(worldRect);

    if (!addToSelection) {
      this._selectedIds.clear();
    }

    const affectedIds: string[] = [];
    for (const shape of shapes) {
      const id = String(shape._id);
      this._selectedIds.add(id);
      affectedIds.push(id);
    }

    if (affectedIds.length > 0) this._emitChange('boxSelect', affectedIds);
    return shapes;
  }
}
