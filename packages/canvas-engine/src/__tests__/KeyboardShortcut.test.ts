import { describe, it, expect, vi } from 'vitest';
import { KeyboardShortcutManager } from '../interaction/KeyboardShortcutManager';

describe('KeyboardShortcutManager', () => {
  function mockEvent(
    key: string,
    opts: {
      ctrlKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
      metaKey?: boolean;
      code?: string;
    } = {},
  ) {
    // 自动生成 code（物理键位，不受 Shift 影响）
    let code = opts.code ?? '';
    if (!code) {
      if (key.length === 1 && key >= 'a' && key <= 'z') code = 'Key' + key.toUpperCase();
      else if (key.length === 1 && key >= '0' && key <= '9') code = 'Digit' + key;
    }
    return {
      key,
      code,
      ctrlKey: opts.ctrlKey ?? false,
      shiftKey: opts.shiftKey ?? false,
      altKey: opts.altKey ?? false,
      metaKey: opts.metaKey ?? false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
  }

  it('registerAction + handleKeyDown 匹配', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'group', combo: 'ctrl+g', handler });

    expect(km.handleKeyDown(mockEvent('g', { ctrlKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('默认吞掉默认行为，防止快捷键顺带触发浏览器动作', () => {
    const km = new KeyboardShortcutManager();
    const e = mockEvent('s', { ctrlKey: true });
    km.registerAction({ name: 'save', combo: 'ctrl+s', handler: () => true });
    expect(km.handleKeyDown(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('preventDefault: false 的动作不吞键 —— 弹窗还在等 Escape', () => {
    const km = new KeyboardShortcutManager();
    const e = mockEvent('Escape', {});
    km.registerAction({
      name: 'cancel',
      combo: 'escape',
      preventDefault: false,
      handler: () => true,
    });
    expect(km.handleKeyDown(e)).toBe(true);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('setSuspended 挂起后一律不派发 —— 弹窗打开时画布动作必须让位', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'delete', combo: 'delete', handler });

    expect(km.handleKeyDown(mockEvent('Delete', {}))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();

    km.setSuspended(true);
    expect(km.suspended).toBe(true);
    expect(km.handleKeyDown(mockEvent('Delete', {}))).toBe(false);
    expect(handler).toHaveBeenCalledOnce();

    km.setSuspended(false);
    expect(km.handleKeyDown(mockEvent('Delete', {}))).toBe(true);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('ctrl+shift+g 匹配 Ctrl+Shift+G 事件', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'ungroup', combo: 'ctrl+shift+g', handler });

    expect(km.handleKeyDown(mockEvent('g', { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('ctrl+g 不匹配 Ctrl+Shift+G 事件', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'group', combo: 'ctrl+g', handler });

    expect(km.handleKeyDown(mockEvent('g', { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('setCombo 重映射快捷键', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'save', combo: 'ctrl+s', handler });

    // 旧 combo 不再匹配
    km.setCombo('save', 'ctrl+shift+s');
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true }))).toBe(false);

    // 新 combo 匹配
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('disable 禁用动作', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'undo', combo: 'ctrl+z', handler });

    km.disable('undo');
    expect(km.handleKeyDown(mockEvent('z', { ctrlKey: true }))).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('enable 恢复禁用的动作', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'undo', combo: 'ctrl+z', handler });

    km.disable('undo');
    km.enable('undo');
    expect(km.handleKeyDown(mockEvent('z', { ctrlKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('setHandler 替换处理函数', () => {
    const km = new KeyboardShortcutManager();
    const original = vi.fn(() => true);
    const replacement = vi.fn(() => true);
    km.registerAction({ name: 'save', combo: 'ctrl+s', handler: original });

    km.setHandler('save', replacement);
    km.handleKeyDown(mockEvent('s', { ctrlKey: true }));
    expect(original).not.toHaveBeenCalled();
    expect(replacement).toHaveBeenCalledOnce();
  });

  it('unregisterAction 移除动作', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'save', combo: 'ctrl+s', handler: () => true });

    km.unregisterAction('save');
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true }))).toBe(false);
    expect(km.hasAction('save')).toBe(false);
  });

  it('getAction 查询动作信息', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'undo', combo: 'ctrl+z', handler: () => true, label: '撤销' });

    const info = km.getAction('undo');
    expect(info).toEqual({
      name: 'undo',
      combo: 'ctrl+z',
      enabled: true,
      label: '撤销',
      scope: 'window',
    });
  });

  it('getActions 返回所有动作', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'a', combo: 'ctrl+a', handler: () => true });
    km.registerAction({ name: 'b', combo: 'ctrl+b', handler: () => true });

    expect(km.getActions()).toHaveLength(2);
  });

  it('getActionByCombo 通过快捷键查找动作名', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'undo', combo: 'ctrl+z', handler: () => true });

    expect(km.getActionByCombo('ctrl+z')).toBe('undo');
    expect(km.getActionByCombo('ctrl+s')).toBeNull();
  });

  it('多个动作互不干扰', () => {
    const km = new KeyboardShortcutManager();
    const h1 = vi.fn(() => true);
    const h2 = vi.fn(() => true);
    km.registerAction({ name: 'group', combo: 'ctrl+g', handler: h1 });
    km.registerAction({ name: 'ungroup', combo: 'ctrl+shift+g', handler: h2 });

    km.handleKeyDown(mockEvent('g', { ctrlKey: true }));
    expect(h1).toHaveBeenCalledOnce();
    expect(h2).not.toHaveBeenCalled();

    km.handleKeyDown(mockEvent('g', { ctrlKey: true, shiftKey: true }));
    expect(h2).toHaveBeenCalledOnce();
    expect(h1).toHaveBeenCalledTimes(1);
  });

  it('handler 返回 false 时不视为已处理', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'noop', combo: 'ctrl+n', handler: () => false });

    expect(km.handleKeyDown(mockEvent('n', { ctrlKey: true }))).toBe(false);
  });

  it('未注册的快捷键返回 false', () => {
    const km = new KeyboardShortcutManager();
    expect(km.handleKeyDown(mockEvent('x', { ctrlKey: true }))).toBe(false);
  });

  it('无 combo 的动作不影响其他快捷键', () => {
    const km = new KeyboardShortcutManager();
    km.registerAction({ name: 'custom', handler: () => true }); // 无 combo
    km.registerAction({ name: 'save', combo: 'ctrl+s', handler: () => true });

    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true }))).toBe(true);
  });

  it('ctrl+alt+s 三修饰键匹配', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'save-as', combo: 'ctrl+alt+s', handler });

    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('ctrl+shift+alt+s 四修饰键匹配', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'super-save', combo: 'ctrl+shift+alt+s', handler });

    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true, shiftKey: true, altKey: true }))).toBe(
      true,
    );
    expect(handler).toHaveBeenCalledOnce();
  });

  it('修饰键顺序不影响匹配（ctrl+alt = alt+ctrl）', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'test', combo: 'alt+ctrl+s', handler });

    // 注册时 alt+ctrl，事件触发时 ctrl+alt → 标准化后一致
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('Shift+数字键正确匹配（e.code 修复）', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'test', combo: 'shift+1', handler });

    // Shift+1 → e.key='!' 但 e.code='Digit1' → 组合应为 'shift+1'
    expect(km.handleKeyDown(mockEvent('!', { shiftKey: true, code: 'Digit1' }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('canvas 作用域的 action 不响应 window scope 事件', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'delete', combo: 'delete', scope: 'canvas', handler });

    // window scope 事件不应触发 canvas action
    expect(km.handleKeyDown(mockEvent('Delete'), 'window')).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    // canvas scope 事件应触发
    expect(km.handleKeyDown(mockEvent('Delete'), 'canvas')).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('window 作用域的 action 不响应 canvas scope 事件', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'undo', combo: 'ctrl+z', scope: 'window', handler });

    // canvas scope 事件不应触发 window action
    expect(km.handleKeyDown(mockEvent('z', { ctrlKey: true }), 'canvas')).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    // window scope 事件应触发
    expect(km.handleKeyDown(mockEvent('z', { ctrlKey: true }), 'window')).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('默认 scope 为 window', () => {
    const km = new KeyboardShortcutManager();
    const handler = vi.fn(() => true);
    km.registerAction({ name: 'test', combo: 'ctrl+s', handler });

    // 默认 scope = window，不传 scope 参数时等同于 'window'
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true }))).toBe(true);
    expect(handler).toHaveBeenCalledOnce();

    // canvas scope 不应触发
    handler.mockClear();
    expect(km.handleKeyDown(mockEvent('s', { ctrlKey: true }), 'canvas')).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });
});
