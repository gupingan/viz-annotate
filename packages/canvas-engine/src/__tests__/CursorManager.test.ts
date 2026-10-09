import { describe, it, expect, vi } from 'vitest';
import {
  CursorManager,
  HANDLE_TO_HOVER_CONTEXT,
  HANDLE_TO_RESIZING_CONTEXT,
} from '../interaction/CursorManager';
import type { CursorContext } from '../interaction/CursorManager';

describe('CursorManager', () => {
  function mockCanvas() {
    return { style: { cursor: '' } } as unknown as HTMLCanvasElement;
  }

  it('默认上下文为 idle，光标为 default', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('default');
  });

  it('setPointerContext 设置指针上下文', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setPointerContext('hover-shape');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('pointer');
  });

  it('setToolContext 设置工具上下文', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setToolContext('drawing');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('crosshair');
  });

  it('指针上下文优先级高于工具上下文', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setToolContext('drawing'); // 优先级 1
    cm.setPointerContext('hover-handle'); // 优先级 5
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('nwse-resize'); // hover-handle 胜出
  });

  it('工具上下文在指针为 idle 时生效', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setPointerContext('idle'); // 优先级 0
    cm.setToolContext('drawing'); // 优先级 1
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('crosshair');
  });

  it('setCursorMap 覆盖默认光标', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setCursorMap({ 'hover-shape': 'help' });
    cm.setPointerContext('hover-shape');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('help');
  });

  it('SVG 光标格式正确', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setCursorMap({
      'hover-handle': { url: '/cursors/resize.svg', fallback: 'nwse-resize', hotspot: [12, 12] },
    });
    cm.setPointerContext('hover-handle');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('url("/cursors/resize.svg") 12 12, nwse-resize');
  });

  it('SVG 光标无 hotspot 时格式正确', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setCursorMap({
      drawing: { url: '/cursors/pen.svg', fallback: 'crosshair' },
    });
    cm.setToolContext('drawing');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('url("/cursors/pen.svg"), crosshair');
  });

  it('URL 一律加引号：data URL 里的括号会让未加引号的 url() 词法提前收尾', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    // SVG 的 transform="translate(10 7)" 编码后仍留着 ( ) —— 光标全部变成系统默认箭头的元凶
    const url =
      'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<g transform="translate(10 7)"/>');
    expect(url).toContain('(');
    cm.setCursorMap({ idle: { url, fallback: 'default' } });
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe(`url("${url}"), default`);
  });

  it('resetCursorMap 恢复默认', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setCursorMap({ 'hover-shape': 'help' });
    cm.resetCursorMap();
    cm.setPointerContext('hover-shape');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('pointer'); // 恢复默认
  });

  it('resetContext 重置为 idle', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setPointerContext('hover-handle');
    cm.setToolContext('drawing');
    cm.resetContext();
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('default');
  });

  it('重复设置相同光标不更新 DOM', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setPointerContext('hover-shape');
    cm.applyToCanvas(canvas);
    const first = canvas.style.cursor;

    // 再次设置相同上下文
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe(first);
  });

  it('所有 27 种上下文都有默认光标', () => {
    const contexts: CursorContext[] = [
      'idle',
      'drawing',
      'hover-shape',
      'hover-handle',
      'hover-rotate',
      'hover-vertex',
      'dragging',
      'resizing',
      'rotating',
      'box-selecting',
      'panning',
      'hover-handle-nw',
      'hover-handle-n',
      'hover-handle-ne',
      'hover-handle-e',
      'hover-handle-se',
      'hover-handle-s',
      'hover-handle-sw',
      'hover-handle-w',
      'resizing-nw',
      'resizing-n',
      'resizing-ne',
      'resizing-e',
      'resizing-se',
      'resizing-s',
      'resizing-sw',
      'resizing-w',
    ];
    expect(contexts.length).toBe(27);
    for (const ctx of contexts) {
      const cm = new CursorManager(); // 每个上下文独立实例
      const canvas = mockCanvas();
      cm.setPointerContext(ctx);
      cm.applyToCanvas(canvas);
      expect(canvas.style.cursor).toBeTruthy();
      expect(canvas.style.cursor).not.toBe('');
    }
  });

  it('getCursorMap 返回当前配置', () => {
    const cm = new CursorManager();
    cm.setCursorMap({ drawing: 'text' });
    const map = cm.getCursorMap();
    expect(map['drawing']).toBe('text');
  });

  it('方向性 resize handle hover 使用对应方向的光标', () => {
    const expected: Record<string, string> = {
      tl: 'nwse-resize',
      tc: 'ns-resize',
      tr: 'nesw-resize',
      mr: 'ew-resize',
      br: 'nwse-resize',
      bc: 'ns-resize',
      bl: 'nesw-resize',
      ml: 'ew-resize',
    };
    for (const [handle, cursor] of Object.entries(expected)) {
      const cm = new CursorManager();
      const canvas = mockCanvas();
      const ctx = HANDLE_TO_HOVER_CONTEXT[handle];
      expect(ctx).toBeTruthy();
      cm.setPointerContext(ctx!);
      cm.applyToCanvas(canvas);
      expect(canvas.style.cursor).toBe(cursor);
    }
  });

  it('方向性 resizing 使用方向性光标（非通用 crosshair）', () => {
    const handles = ['tl', 'tc', 'tr', 'mr', 'br', 'bc', 'bl', 'ml'];
    for (const handle of handles) {
      const cm = new CursorManager();
      const canvas = mockCanvas();
      const ctx = HANDLE_TO_RESIZING_CONTEXT[handle];
      expect(ctx).toBeTruthy();
      cm.setPointerContext(ctx!);
      cm.applyToCanvas(canvas);
      expect(canvas.style.cursor).not.toBe('crosshair');
      expect(canvas.style.cursor).not.toBe('default');
      expect(canvas.style.cursor).toBeTruthy();
    }
  });

  it('方向性 handle 可被用户自定义覆盖', () => {
    const cm = new CursorManager();
    const canvas = mockCanvas();
    cm.setCursorMap({ 'hover-handle-ne': 'col-resize' });
    cm.setPointerContext('hover-handle-ne');
    cm.applyToCanvas(canvas);
    expect(canvas.style.cursor).toBe('col-resize');
  });
});
