// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTrackedDrag } from '../dragTracker';

let queued: FrameRequestCallback[] = [];

function flushFrames() {
  const pending = queued;
  queued = [];
  pending.forEach(cb => cb(0));
}

function fire(target: EventTarget, type: string, init: Record<string, unknown> = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.assign(ev, init);
  target.dispatchEvent(ev);
  return ev;
}

/** 真实派发一次 pointerdown，startTrackedDrag 才拿得到 currentTarget */
function begin(opts: Parameters<typeof startTrackedDrag>[1]) {
  const handle = document.createElement('div');
  document.body.appendChild(handle);
  handle.addEventListener('pointerdown', e => startTrackedDrag(e as PointerEvent, opts));
  fire(handle, 'pointerdown', { pointerId: 1, clientX: 0, clientY: 0 });
  return handle;
}

beforeEach(() => {
  queued = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queued.push(cb);
    return queued.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    queued = [];
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
});

describe('startTrackedDrag', () => {
  it('按下锁光标并标记手柄，松手两者都还原', () => {
    const onEnd = vi.fn();
    const handle = begin({ cursor: 'col-resize', onMove: () => {}, onEnd });

    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    expect(handle.getAttribute('data-dragging')).toBe('true');

    fire(window, 'pointerup');
    expect(document.body.style.cursor).toBe('');
    expect(handle.hasAttribute('data-dragging')).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('一个绘制周期内的多次移动只回调一次，用的是最后一次坐标', () => {
    const onMove = vi.fn();
    begin({ cursor: 'row-resize', onMove });

    fire(window, 'pointermove', { clientY: 10 });
    fire(window, 'pointermove', { clientY: 30 });
    fire(window, 'pointermove', { clientY: 55 });
    expect(onMove).not.toHaveBeenCalled();

    flushFrames();
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0]![0]).toMatchObject({ clientY: 55 });
  });

  it('松手后监听器摘干净，pointercancel 同样收尾', () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const handle = begin({ cursor: 'col-resize', onMove, onEnd });

    fire(window, 'pointerup');
    flushFrames();
    fire(window, 'pointermove', { clientX: 99 });
    flushFrames();
    expect(onMove).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);

    const cancelEnd = vi.fn();
    const second = begin({ cursor: 'col-resize', onMove: vi.fn(), onEnd: cancelEnd });
    fire(window, 'pointercancel');
    expect(cancelEnd).toHaveBeenCalledTimes(1);
    expect(second.hasAttribute('data-dragging')).toBe(false);
    expect(handle.hasAttribute('data-dragging')).toBe(false);
  });
});
