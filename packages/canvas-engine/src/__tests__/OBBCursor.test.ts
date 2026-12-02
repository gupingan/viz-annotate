import { describe, it, expect } from 'vitest';
import { OBB } from '../shapes/OBB';
import { CursorManager, handleCursorContext } from '../interaction/CursorManager';
import { HANDLE_TO_HOVER_CONTEXT, HANDLE_TO_RESIZING_CONTEXT } from '../interaction/CursorManager';
import type { HandleCursorDir, HandlePosition, ResizeHandleInfo } from '../types';

/** 轴对齐 OBB 的四个角（TL, TR, BR, BL），与 ShapeSerializer 测试的取点顺序一致 */
const AXIS_PTS = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 60 },
  { x: 10, y: 60 },
];

/** 把 AXIS_PTS 绕自身中心旋转 deg 度（屏幕坐标，y 轴向下，正角顺时针） */
function rotatedPoints(deg: number) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const cx = 60;
  const cy = 35;
  return AXIS_PTS.map(p => {
    const rx = p.x - cx;
    const ry = p.y - cy;
    return { x: cx + rx * c - ry * s, y: cy + rx * s + ry * c };
  });
}

function mockCanvas() {
  return { style: { cursor: '' } } as unknown as HTMLCanvasElement;
}

/** 走完整条链路：handle → 光标上下文 → canvas.style.cursor */
function cursorFor(
  phase: 'hover' | 'resizing',
  handle: { pos: HandlePosition; dir?: HandleCursorDir },
) {
  const cm = new CursorManager();
  const canvas = mockCanvas();
  cm.setPointerContext(handleCursorContext(phase, handle.pos, handle.dir));
  cm.applyToCanvas(canvas);
  return canvas.style.cursor;
}

function obbHandles(deg: number): ResizeHandleInfo[] {
  const obb = new OBB({ points: rotatedPoints(deg) });
  return obb.getResizeStrategy().getHandles(obb);
}

function hoverCursors(deg: number): string[] {
  return obbHandles(deg).map(h => cursorFor('hover', h));
}

describe('OBB resize 角点光标方向', () => {
  it('轴对齐时四个角分成两组对角光标，与矩形既有约定一致', () => {
    // p0=TL / p2=BR 走西北-东南对角线，p1=TR / p3=BL 走东北-西南对角线
    expect(hoverCursors(0)).toEqual(['nwse-resize', 'nesw-resize', 'nwse-resize', 'nesw-resize']);
  });

  it('四个角不再共用同一个方向的箭头', () => {
    for (const deg of [0, 10, 22.5, 30, 45, 60, 90]) {
      const cursors = hoverCursors(deg);
      expect(new Set(cursors).size, `旋转 ${deg}°`).toBe(2);
    }
  });

  it('小角度旋转仍保持对角箭头', () => {
    expect(hoverCursors(10)).toEqual(['nwse-resize', 'nesw-resize', 'nwse-resize', 'nesw-resize']);
  });

  it('旋转 45° 时对角线转到正交方向，箭头跟着换', () => {
    // 菱形状态下 TL/BR 的缩放轴已经竖直，TR/BL 已经水平
    expect(hoverCursors(45)).toEqual(['ns-resize', 'ew-resize', 'ns-resize', 'ew-resize']);
  });

  it('同一角在两个阶段（hover / resizing）落到同一条轴', () => {
    for (const deg of [0, 30, 45]) {
      for (const h of obbHandles(deg)) {
        expect(cursorFor('resizing', h)).toBe(cursorFor('hover', h));
      }
    }
  });

  it('角点重合的退化 OBB 仍给出稳定方向，不报错', () => {
    const p = { x: 50, y: 50 };
    const obb = new OBB({ points: [p, { ...p }, { ...p }, { ...p }] });
    const handles = obb.getResizeStrategy().getHandles(obb);
    expect(handles).toHaveLength(4);
    expect(new Set(handles.map(h => cursorFor('hover', h))).size).toBe(2);
    for (const h of handles) expect(h.dir).toBeTruthy();
  });
});

describe('handleCursorContext 解析优先级', () => {
  it('自带 dir 时优先按方向取', () => {
    expect(handleCursorContext('hover', 'p0', 'ne')).toBe('hover-handle-ne');
    expect(handleCursorContext('resizing', 'p0', 'ne')).toBe('resizing-ne');
  });

  it('没有 dir 时按 handle 位置查表', () => {
    expect(handleCursorContext('hover', 'tl')).toBe('hover-handle-nw');
    expect(handleCursorContext('resizing', 'br')).toBe('resizing-se');
  });

  it('位置和方向都查不到时落到无方向兜底', () => {
    expect(handleCursorContext('hover', 'p7')).toBe('hover-handle');
    expect(handleCursorContext('resizing', 'p7')).toBe('resizing');
    // 后建的 OBB 角点若退回无方向回退值，也不该是 undefined
    expect(handleCursorContext('hover', 'p0', undefined)).toBe('hover-handle');
  });

  it('HandleCursorDir 的 8 个方向在两张方向表里都可查', () => {
    const dirs: HandleCursorDir[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
    for (const d of dirs) {
      expect(HANDLE_TO_HOVER_CONTEXT[d], d).toBeTruthy();
      expect(HANDLE_TO_RESIZING_CONTEXT[d], d).toBeTruthy();
    }
  });
});
