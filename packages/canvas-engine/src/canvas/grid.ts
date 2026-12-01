/**
 * 网格绘制工具函数
 *
 * 用于 Stage.postRender 回调，在场景图之上绘制网格线。
 * 网格线基于世界坐标，随视口缩放自动调整密度。
 *
 * @example
 * ```ts
 * import { drawGrid } from '@viz-annotate/canvas-engine';
 * stage.postRender = (ctx, vp) => {
 *   drawGrid(ctx, vp, stage.width(), stage.height(), { gridSize: 20 });
 * };
 * ```
 */

export interface GridOptions {
  /** 网格大小（世界坐标，默认 20） */
  gridSize?: number;
  /** 网格线颜色 */
  color?: string;
  /** 粗线颜色（每 N 条线加粗） */
  majorColor?: string;
  /** 粗线间隔（每隔几条细线画一条粗线，默认 5） */
  majorEvery?: number;
  /** 设备像素比（用于正确设置 viewport transform） */
  pixelRatio?: number;
}

/**
 * 绘制网格线。
 *
 * @param ctx - 画布上下文，函数内部自行 setTransform，调用方不必预变换
 * @param vp - 视口状态
 * @param width - 画布宽度（屏幕像素）
 * @param height - 画布高度（屏幕像素）
 * @param options - 网格配置
 */
export function drawGrid(
  ctx: CanvasRenderingContext2D,
  vp: { scale: number; offsetX: number; offsetY: number },
  width: number,
  height: number,
  options?: GridOptions,
): void {
  const gridSize = options?.gridSize ?? 20;
  // 中性灰而非半透明白：网格画在场景之上，要同时压得住深底和浅色照片，
  // 白色低透明度在照片上等于隐形，看起来就像被背景图盖住了
  const color = options?.color ?? 'rgba(128, 128, 128, 0.32)';
  const majorColor = options?.majorColor ?? 'rgba(128, 128, 128, 0.55)';
  const majorEvery = options?.majorEvery ?? 5;
  const pr = options?.pixelRatio ?? 1;

  // 计算可见的世界坐标范围
  const worldLeft = -vp.offsetX / vp.scale;
  const worldTop = -vp.offsetY / vp.scale;
  const worldRight = worldLeft + width / vp.scale;
  const worldBottom = worldTop + height / vp.scale;

  // 对齐到网格边界
  const startX = Math.floor(worldLeft / gridSize) * gridSize;
  const startY = Math.floor(worldTop / gridSize) * gridSize;

  ctx.save();
  // 设置 viewport transform（postRender 调用时 ctx transform 已被重置）
  ctx.setTransform(vp.scale * pr, 0, 0, vp.scale * pr, vp.offsetX * pr, vp.offsetY * pr);
  ctx.lineWidth = 1 / vp.scale;

  // 细线
  ctx.strokeStyle = color;
  ctx.beginPath();
  for (let x = startX; x <= worldRight; x += gridSize) {
    if (Math.round(x / gridSize) % majorEvery === 0) continue;
    ctx.moveTo(x, worldTop);
    ctx.lineTo(x, worldBottom);
  }
  for (let y = startY; y <= worldBottom; y += gridSize) {
    if (Math.round(y / gridSize) % majorEvery === 0) continue;
    ctx.moveTo(worldLeft, y);
    ctx.lineTo(worldRight, y);
  }
  ctx.stroke();

  // 粗线
  ctx.strokeStyle = majorColor;
  ctx.beginPath();
  for (let x = startX; x <= worldRight; x += gridSize) {
    if (Math.round(x / gridSize) % majorEvery !== 0) continue;
    ctx.moveTo(x, worldTop);
    ctx.lineTo(x, worldBottom);
  }
  for (let y = startY; y <= worldBottom; y += gridSize) {
    if (Math.round(y / gridSize) % majorEvery !== 0) continue;
    ctx.moveTo(worldLeft, y);
    ctx.lineTo(worldRight, y);
  }
  ctx.stroke();

  ctx.restore();
}
