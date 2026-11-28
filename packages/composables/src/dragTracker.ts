export interface TrackedDrag {
  /** 拖动全程写在 body 上的光标，指针离开元素也不变手型 */
  cursor: 'col-resize' | 'row-resize';
  /** 已按帧合并，一个绘制周期最多调一次 */
  onMove: (ev: PointerEvent) => void;
  onEnd?: () => void;
}

/**
 * 指针拖拽跟踪：合帧、锁光标、给手柄打 `data-dragging`，`pointerup` 与
 * `pointercancel` 都走同一份收尾。
 *
 * 元素上打 `data-dragging` 是因为拖动中指针多半已离开那条 2px 线，`:hover` 会掉。
 * 指针捕获使快速拖动不因离开元素而丢事件；捕获不可用时 window 监听仍然收得到。
 */
export function startTrackedDrag(e: PointerEvent, drag: TrackedDrag): void {
  e.preventDefault();
  const handle = e.currentTarget as HTMLElement | null;
  let frame = 0;
  let pending: PointerEvent | null = null;

  const flush = () => {
    frame = 0;
    if (pending) drag.onMove(pending);
  };
  const onPointerMove = (ev: PointerEvent) => {
    pending = ev;
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    handle?.removeAttribute('data-dragging');
    drag.onEnd?.();
  };

  document.body.style.cursor = drag.cursor;
  document.body.style.userSelect = 'none';
  handle?.setAttribute('data-dragging', 'true');
  try {
    handle?.setPointerCapture(e.pointerId);
  } catch {
    // 合成事件不带有效 pointerId，捕获失败不影响下面的 window 监听
  }
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}
