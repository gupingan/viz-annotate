/**
 * KeyboardShortcutManager — Action-Centric 可配置快捷键系统
 *
 * 设计原则：
 * 1. Action 是一等公民（名称、combo、handler、enabled）
 * 2. Combo 是 Action 的属性，可随时修改
 * 3. 通过名称管理一切：覆盖、禁用、修改 handler
 *
 * 玩法：
 * ```ts
 * km.registerAction({ name: 'undo', combo: 'ctrl+z', handler: undoFn });
 * km.setCombo('undo', 'cmd+z');       // 重映射快捷键
 * km.disable('undo');                  // 禁用
 * km.enable('undo');                   // 恢复
 * km.setHandler('undo', newHandler);   // 替换处理函数
 * km.unregisterAction('undo');         // 完全移除
 * ```
 */

/** 键盘作用域：'window' = 全局（默认），'canvas' = 仅 canvas 聚焦时 */
export type KeyboardScope = 'window' | 'canvas';

/** 快捷键动作定义 */
export interface ShortcutAction {
  /** 动作名称（唯一标识，如 'undo', 'delete', 'group'） */
  name: string;
  /** 默认键组合（如 'ctrl+z'）。省略 = 无快捷键 */
  combo?: string;
  /** 处理函数。返回 true 表示已处理 */
  handler: (e: KeyboardEvent) => boolean | void;
  /** 是否启用（默认 true） */
  enabled?: boolean;
  /** 显示标签（可选，用于 UI 提示） */
  label?: string;
  /** 键盘作用域（默认 'window'）。'canvas' = 仅 canvas 聚焦时响应 */
  scope?: KeyboardScope;
  /**
   * 命中后是否调用 e.preventDefault()（默认 true）。
   *
   * 静默丢弃按键的代价是别的监听器看不到默认行为了 —— 典型是 Escape：
   * reka-ui 的 DismissableLayer 关弹窗前会检查 defaultPrevented，
   * 被引擎静默丢弃的 Escape 会让所有弹窗都关不掉。这类动作要显式关掉。
   */
  preventDefault?: boolean;
}

/** 查询返回的动作信息 */
export interface ShortcutActionInfo {
  name: string;
  combo: string | null;
  enabled: boolean;
  label: string;
  scope: KeyboardScope;
}

export class KeyboardShortcutManager {
  /** name → action（内部存储，combo 允许 null） */
  private _actions = new Map<
    string,
    {
      name: string;
      combo: string | null;
      handler: (e: KeyboardEvent) => boolean | void;
      enabled: boolean;
      label: string;
      scope: KeyboardScope;
      preventDefault: boolean;
    }
  >();
  /** normalized combo → name（派生，每次 action 变更时重建） */
  private _comboMap = new Map<string, string>();
  /** 是否整体挂起（弹窗接管键盘时由宿主置位） */
  private _suspended = false;

  // -------------------------------------------------------------------------
  // 注册 / 注销
  // -------------------------------------------------------------------------

  /** 注册动作。已存在同名则覆盖。 */
  registerAction(action: ShortcutAction): void {
    const full = {
      name: action.name,
      combo: action.combo ?? null,
      handler: action.handler,
      enabled: action.enabled ?? true,
      label: action.label ?? action.name,
      scope: action.scope ?? 'window',
      preventDefault: action.preventDefault ?? true,
    };
    this._actions.set(action.name, full);
    this._rebuildComboMap();
  }

  /** 注销动作 */
  unregisterAction(name: string): void {
    this._actions.delete(name);
    this._rebuildComboMap();
  }

  // -------------------------------------------------------------------------
  // 修改
  // -------------------------------------------------------------------------

  /**
   * 整体挂起 / 恢复快捷键派发。
   *
   * 宿主在弹窗、命令面板等浮层接管键盘时置位：这时用户看不到画布，
   * 按 Delete 把画布上的形状删了是不可接受的。单个动作的 enable/disable 管不到这一层。
   */
  setSuspended(suspended: boolean): void {
    this._suspended = suspended;
  }

  /** 当前是否挂起 */
  get suspended(): boolean {
    return this._suspended;
  }

  /** 修改动作的快捷键。combo = null 取消绑定。 */
  setCombo(name: string, combo: string | null): void {
    const action = this._actions.get(name);
    if (!action) return;
    action.combo = combo;
    this._rebuildComboMap();
  }

  /** 修改动作的处理函数 */
  setHandler(name: string, handler: (e: KeyboardEvent) => boolean | void): void {
    const action = this._actions.get(name);
    if (!action) return;
    action.handler = handler;
  }

  /** 禁用动作 */
  disable(name: string): void {
    const action = this._actions.get(name);
    if (!action) return;
    action.enabled = false;
  }

  /** 启用动作 */
  enable(name: string): void {
    const action = this._actions.get(name);
    if (!action) return;
    action.enabled = true;
  }

  /** 修改动作的键盘作用域 */
  setScope(name: string, scope: KeyboardScope): void {
    const action = this._actions.get(name);
    if (!action) return;
    action.scope = scope;
  }

  // -------------------------------------------------------------------------
  // 查询
  // -------------------------------------------------------------------------

  /** 获取动作信息 */
  getAction(name: string): ShortcutActionInfo | null {
    const a = this._actions.get(name);
    if (!a) return null;
    return { name: a.name, combo: a.combo, enabled: a.enabled, label: a.label, scope: a.scope };
  }

  /** 获取动作的处理函数（用于工具 keyBindings 字符串值解析） */
  getActionHandler(name: string): ((e: KeyboardEvent) => boolean | void) | null {
    return this._actions.get(name)?.handler ?? null;
  }

  /** 获取所有动作信息 */
  getActions(): ShortcutActionInfo[] {
    return [...this._actions.values()].map(a => ({
      name: a.name,
      combo: a.combo,
      enabled: a.enabled,
      label: a.label,
      scope: a.scope,
    }));
  }

  /** 通过快捷键查找动作名 */
  getActionByCombo(combo: string): string | null {
    return this._comboMap.get(normalizeCombo(combo)) ?? null;
  }

  /** 检查动作是否存在 */
  hasAction(name: string): boolean {
    return this._actions.has(name);
  }

  // -------------------------------------------------------------------------
  // 事件分发
  // -------------------------------------------------------------------------

  /**
   * 处理键盘事件。
   * @param e 键盘事件
   * @param scope 事件来源作用域（'window' 或 'canvas'）
   * @returns true = 匹配并处理了快捷键
   */
  handleKeyDown(e: KeyboardEvent, scope: KeyboardScope = 'window'): boolean {
    // 挂起期间一律不响应：弹窗打开时键盘归弹窗，画布动作在用户看不见画布时执行就是事故
    if (this._suspended) return false;
    const combo = eventToCombo(e);
    const name = this._comboMap.get(combo);
    if (!name) return false;

    const action = this._actions.get(name);
    if (!action || !action.enabled) return false;

    // 作用域过滤：action.scope 必须匹配事件来源
    if (action.scope !== scope) return false;

    const result = action.handler(e);
    if (result === false) return false;
    if (action.preventDefault) e.preventDefault();
    return true;
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  /** 重建 combo → name 映射 */
  private _rebuildComboMap(): void {
    this._comboMap.clear();
    for (const action of this._actions.values()) {
      if (action.combo) {
        this._comboMap.set(normalizeCombo(action.combo), action.name);
      }
    }
  }
}

// ============================================================================
// 内部工具函数
// ============================================================================

function normalizeCombo(combo: string): string {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map(s => s.trim());
  const modifiers: string[] = [];
  let key = '';

  for (const part of parts) {
    if (part === 'ctrl' || part === 'control') modifiers.push('ctrl');
    else if (part === 'shift') modifiers.push('shift');
    else if (part === 'alt') modifiers.push('alt');
    else if (part === 'meta' || part === 'cmd' || part === 'command') modifiers.push('meta');
    else key = part;
  }

  key = normalizeKey(key);
  modifiers.sort();
  return [...modifiers, key].join('+');
}

function normalizeKey(key: string): string {
  const map: Record<string, string> = {
    esc: 'escape',
    del: 'delete',
    backspace: 'backspace',
    enter: 'enter',
    return: 'enter',
    tab: 'tab',
    space: ' ',
    up: 'arrowup',
    down: 'arrowdown',
    left: 'arrowleft',
    right: 'arrowright',
    '+': 'plus',
  };
  return map[key] ?? key;
}

/**
 * 从 e.code 提取基础键名（不受 Shift 影响）。
 * - Digit1 → 1, Digit2 → 2, ...
 * - KeyA → a, KeyB → b, ...
 * - 其他 code → null（回退到 e.key）
 */
function codeToKey(code: string): string | null {
  if (code.startsWith('Digit')) return code.slice(5).toLowerCase();
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  return null;
}

function eventToCombo(e: KeyboardEvent): string {
  const modifiers: string[] = [];
  if (e.ctrlKey || e.metaKey) modifiers.push('ctrl');
  if (e.shiftKey) modifiers.push('shift');
  if (e.altKey) modifiers.push('alt');
  modifiers.sort();
  // 优先用 e.code 取基础键（Shift+1 → '1' 而非 '!'），其他键回退到 e.key
  let key = codeToKey(e.code) ?? e.key.toLowerCase();
  key = normalizeKey(key);
  return [...modifiers, key].join('+');
}
