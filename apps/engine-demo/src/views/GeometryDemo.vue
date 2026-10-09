<script setup lang="ts">
/**
 * GeometryDemo -- Geometry + BVH 加速结构交互演示页面
 *
 * 验证 canvas-engine 的几何模块与 BVH（Bounding Volume Hierarchy）加速能力：
 * - **SegmentBVH**：基于线段构建的空间加速结构，用于快速最近边查询
 * - **pointToSegmentDistance**：计算点到线段的最短距离
 * - **pointInPolygon**：点在多边形内部检测
 * - **BVH 遍历优化**：相比暴力遍历全部边，BVH 可显著减少节点访问数
 *
 * 关键交互：
 * - 鼠标悬停画布：实时计算鼠标到多边形边缘的最近距离，显示投影点与连线
 * - 拖动「边数」滑块：调整星形多边形的边数（3 ~ 2000），自动重建 BVH
 * - 勾选「显示 BVH 节点」：可视化 BVH 的 AABB 层级（不同深度不同颜色）
 * - 勾选「所有层」：显示全部层级，否则仅显示叶节点
 * - 统计栏实时展示 BVH 访问节点数 vs 暴力遍历边数，以及节省比例
 *
 * 性能优化说明：
 * - 使用 rAF 节流确保每帧最多绘制一次
 * - BVH 节点列表与 polygon Path2D 在边数变化时缓存，避免每帧重建
 * - 顶点绘制使用批量 rect 调用替代逐个 arc，减少 beginPath 次数
 */
import { ref, watch } from 'vue';
import { CanvasRenderer, useCanvasEngine } from '@viz-annotate/canvas-vue';
import {
  Vector2,
  SegmentBVH,
  pointToSegmentDistance,
  pointInPolygon,
} from '@viz-annotate/canvas-engine';
import type { IRect } from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 响应式状态
// ---------------------------------------------------------------------------

/** 是否显示 BVH AABB 包围盒节点可视化 */
const showBVH = ref(true);

/** 是否显示所有层级 BVH 节点（false 时仅显示叶节点） */
const showAABB = ref(true);

/** 星形多边形的边数，范围 3 ~ 2000，改变后自动重建 BVH */
const segmentCount = ref(24);

/** 底部统计栏文字，实时展示命中距离、BVH 节点访问数等 */
const stats = ref('移动鼠标到画布内');

/** 画布引擎实例（禁用输入绑定） */
const engine = useCanvasEngine({ bindInput: false });

/** 画布就绪状态与 getCanvas 方法 */
const { ready, getCanvas } = engine;

// ---------------------------------------------------------------------------
// 多边形数据（闭合星形，边数可调）
// ---------------------------------------------------------------------------

/** 鼠标在画布内的当前 x 坐标（移出画布时设为 -100） */
let mouseX = -100;

/** 鼠标在画布内的当前 y 坐标 */
let mouseY = -100;

/**
 * 生成正星形多边形的顶点数组
 * @param cx - 星形中心 x 坐标
 * @param cy - 星形中心 y 坐标
 * @param radius - 外圈半径
 * @param points - 顶点总数（必须为偶数，奇数偶顶点交替使用外圈/内圈半径）
 * @param innerRatio - 内圈半径与外圈半径的比值（0~1）
 * @returns 生成的 Vector2 顶点数组
 */
function generateStarPolygon(
  cx: number,
  cy: number,
  radius: number,
  points: number,
  innerRatio: number,
): Vector2[] {
  const result: Vector2[] = [];
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? radius : radius * innerRatio;
    result.push(new Vector2(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r));
  }
  return result;
}

/** 当前星形多边形的顶点数组 */
let polygon: Vector2[] = [];

/** 基于 polygon 线段构建的 BVH 空间加速结构 */
let bvh = new SegmentBVH([]);

/** 缓存的 BVH 节点列表（AABB + 深度），仅在 polygon 变化时重建 */
let cachedNodes: Array<{ bounds: IRect; depth: number; maxDepth: number }> = [];

/** 缓存的 polygon Path2D 对象，用于高效重复绘制，仅在 polygon 变化时重建 */
let cachedPath: Path2D | null = null;

/**
 * 根据当前 segmentCount 重建星形多边形、BVH 结构和渲染缓存。
 * 在边数滑块变化时调用。执行三步：
 * 1. 生成新的星形多边形顶点
 * 2. 构建 SegmentBVH 并收集节点用于可视化
 * 3. 缓存 Path2D 用于高效重绘
 */
function rebuildPolygon() {
  polygon = generateStarPolygon(400, 260, 160, segmentCount.value, 0.6);
  bvh = new SegmentBVH(polygon);

  // 缓存 BVH 节点列表（仅在 polygon 变化时重建）
  const raw = collectBVHNodes((bvh as any).root, 0);
  const maxD = Math.max(...raw.map(n => n.depth), 1);
  cachedNodes = raw
    .filter(n => n.bounds.width >= 2 || n.bounds.height >= 2) // 预过滤亚像素节点
    .map(n => ({ bounds: n.bounds, depth: n.depth, maxDepth: maxD }));

  // 缓存 Path2D（polygon 路径只构建一次）
  const path = new Path2D();
  if (polygon.length > 0) {
    path.moveTo(polygon[0]!.x, polygon[0]!.y);
    for (let i = 1; i < polygon.length; i++) path.lineTo(polygon[i]!.x, polygon[i]!.y);
    path.closePath();
  }
  cachedPath = path;
}

rebuildPolygon();

// ---------------------------------------------------------------------------
// BVH 可视化
// ---------------------------------------------------------------------------

/**
 * 递归收集 BVH 树中所有节点的 AABB 与深度信息
 * @param node - BVH 节点（包含 bounds, left, right 属性），null 表示空节点
 * @param depth - 当前递归深度（根节点为 0）
 * @returns 节点列表，每项包含 bounds（AABB 矩形）和 depth（树深度）
 */
function collectBVHNodes(
  node: { bounds: IRect; left: any; right: any } | null,
  depth: number,
): Array<{ bounds: IRect; depth: number }> {
  if (!node) return [];
  const result = [{ bounds: node.bounds, depth }];
  result.push(...collectBVHNodes(node.left, depth + 1));
  result.push(...collectBVHNodes(node.right, depth + 1));
  return result;
}

/**
 * 根据 BVH 节点深度生成 HSL 颜色字符串
 * @param d - 节点深度
 * @param alpha - 透明度（0~1）
 * @returns CSS HSLA 颜色字符串
 */
function depthColor(d: number, alpha: number): string {
  const hue = (d * 60) % 360;
  return `hsla(${hue}, 70%, 60%, ${alpha})`;
}

// ---------------------------------------------------------------------------
// 查询 + 统计
// ---------------------------------------------------------------------------

/** BVH 最近边查询结果 */
interface QueryResult {
  /** 查询点到最近边的距离（像素） */
  distance: number;
  /** 最近边上距查询点最近的投影点 */
  closestPoint: Vector2;
  /** 本次查询访问的 BVH 节点数量（用于性能统计） */
  nodesVisited: number;
}

/**
 * 使用 BVH 加速查询距离给定点最近的多边形边
 * @param p - 查询点（鼠标位置）
 * @returns 包含最近距离、投影点、BVH 访问节点数的查询结果
 */
function queryNearest(p: Vector2): QueryResult {
  let nodesVisited = 0;
  let bestDist = Infinity;
  let closestPoint = new Vector2(0, 0);

  function bvhQuery(node: any, point: Vector2): void {
    if (!node) return;
    nodesVisited++;
    const bounds: IRect = node.bounds;
    const cx = Math.max(bounds.x, Math.min(point.x, bounds.x + bounds.width));
    const cy = Math.max(bounds.y, Math.min(point.y, bounds.y + bounds.height));
    const dx = point.x - cx,
      dy = point.y - cy;
    const distToNode = Math.sqrt(dx * dx + dy * dy);
    if (distToNode >= bestDist) return;

    if (node.segments) {
      for (const seg of node.segments) {
        const d = pointToSegmentDistance(point, seg.a, seg.b);
        if (d < bestDist) {
          bestDist = d;
          closestPoint = pointToSegmentProjectionInline(point, seg.a, seg.b);
        }
      }
      return;
    }
    const leftDist = node.left ? aabbDist(point, node.left.bounds) : Infinity;
    const rightDist = node.right ? aabbDist(point, node.right.bounds) : Infinity;
    if (leftDist < rightDist) {
      bvhQuery(node.left, point);
      bvhQuery(node.right, point);
    } else {
      bvhQuery(node.right, point);
      bvhQuery(node.left, point);
    }
  }

  bvhQuery((bvh as any).root, p);

  return { distance: bestDist, closestPoint, nodesVisited };
}

/**
 * 计算点到轴对齐包围盒（AABB）的最近距离
 * @param p - 查询点
 * @param rect - AABB 矩形
 * @returns 点到矩形最近边缘的距离（内部点返回 0）
 */
function aabbDist(p: Vector2, rect: IRect): number {
  const cx = Math.max(rect.x, Math.min(p.x, rect.x + rect.width));
  const cy = Math.max(rect.y, Math.min(p.y, rect.y + rect.height));
  const dx = p.x - cx,
    dy = p.y - cy;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * 计算点在线段上的垂足投影点（clamped to segment endpoints）
 * @param p - 查询点
 * @param a - 线段端点 A
 * @param b - 线段端点 B
 * @returns 投影点坐标（当投影落在线段外时 clamp 到最近端点）
 */
function pointToSegmentProjectionInline(p: Vector2, a: Vector2, b: Vector2): Vector2 {
  const ab = b.sub(a);
  const len2 = ab.lengthSq();
  if (len2 === 0) return a.clone();
  let t = p.sub(a).dot(ab) / len2;
  t = Math.max(0, Math.min(1, t));
  return a.add(ab.scale(t));
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

/**
 * 主渲染函数 —— 绘制 BVH 可视化、多边形、最近边指示、鼠标十字线和统计信息。
 * 通过使用缓存的 Path2D 和 BVH 节点列表实现高效重绘。
 * 在鼠标移动（rAF 节流）、设置变化、边数变化时调用。
 */
function draw() {
  const canvas = getCanvas();
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 背景
  ctx.fillStyle = '#181825';
  ctx.fillRect(0, 0, 800, 560);

  // 坐标轴
  drawAxis(ctx, 30, 30);

  // 标题
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillStyle = '#cdd6f4';
  ctx.fillText('Geometry + BVH 演示', 30, 70);
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#a6adc8';
  ctx.fillText(`${polygon.length} 边形 · 鼠标悬停测试命中`, 30, 88);

  const p = new Vector2(mouseX, mouseY);
  const result = queryNearest(p);

  // BVH AABB（使用缓存的节点列表）
  if (showBVH.value) {
    for (const node of cachedNodes) {
      if (!showAABB.value && node.depth < node.maxDepth) continue;
      const b = node.bounds;
      const alpha = Math.max(0.05, 0.4 - (node.depth / node.maxDepth) * 0.35);
      ctx.strokeStyle = depthColor(node.depth, alpha);
      ctx.lineWidth = node.depth === node.maxDepth ? 1.5 : 0.8;
      ctx.strokeRect(b.x, b.y, b.width, b.height);
    }
  }

  const inside = pointInPolygon(p, polygon);

  // 多边形（使用缓存的 Path2D）
  ctx.fillStyle = inside ? 'rgba(166, 227, 161, 0.12)' : 'rgba(166, 227, 161, 0.04)';
  if (cachedPath) ctx.fill(cachedPath);
  ctx.strokeStyle = '#a6e3a1';
  ctx.lineWidth = 2;
  if (cachedPath) ctx.stroke(cachedPath);

  // 顶点（单次 beginPath，批量矩形绘制，避免逐个 arc 调用）
  ctx.fillStyle = '#a6e3a1';
  ctx.beginPath();
  for (const v of polygon) {
    ctx.rect(v.x - 2, v.y - 2, 4, 4);
  }
  ctx.fill();

  // 最近边指示
  if (result.distance < 200) {
    // 鼠标 → 投影点连线
    ctx.strokeStyle = '#f38ba8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(mouseX, mouseY);
    ctx.lineTo(result.closestPoint.x, result.closestPoint.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 投影点
    ctx.fillStyle = '#f38ba8';
    ctx.beginPath();
    ctx.arc(result.closestPoint.x, result.closestPoint.y, 5, 0, Math.PI * 2);
    ctx.fill();

    // 距离标注
    const midX = (mouseX + result.closestPoint.x) / 2;
    const midY = (mouseY + result.closestPoint.y) / 2;
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillStyle = '#f38ba8';
    ctx.fillText(`${result.distance.toFixed(1)}px`, midX + 6, midY - 4);
  }

  // 鼠标十字
  ctx.strokeStyle = 'rgba(205, 214, 244, 0.3)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(mouseX, 0);
  ctx.lineTo(mouseX, 560);
  ctx.moveTo(0, mouseY);
  ctx.lineTo(800, mouseY);
  ctx.stroke();

  // 鼠标光标点
  ctx.fillStyle = '#cdd6f4';
  ctx.beginPath();
  ctx.arc(mouseX, mouseY, 4, 0, Math.PI * 2);
  ctx.fill();

  // 统计信息
  stats.value = [
    `多边形: ${polygon.length} 边`,
    `位置: (${mouseX.toFixed(0)}, ${mouseY.toFixed(0)})`,
    `最近距离: ${result.distance.toFixed(1)}px`,
    `内部: ${inside ? '✓' : '✗'}`,
    `BVH 访问: ${result.nodesVisited} 节点 / ${polygon.length} 条边（暴力）`,
    `节省: ${((1 - result.nodesVisited / polygon.length) * 100).toFixed(0)}%`,
  ].join('  ·  ');

  ctx.restore();
}

/**
 * 绘制坐标轴指示器
 * @param ctx - Canvas 2D 渲染上下文
 * @param ox - 原点 x 坐标
 * @param oy - 原点 y 坐标
 */
function drawAxis(ctx: CanvasRenderingContext2D, ox: number, oy: number) {
  const len = 25;
  ctx.strokeStyle = '#f38ba8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + len, oy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy + len);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ox + len, oy);
  ctx.lineTo(ox + len - 4, oy - 2.5);
  ctx.moveTo(ox + len, oy);
  ctx.lineTo(ox + len - 4, oy + 2.5);
  ctx.moveTo(ox, oy + len);
  ctx.lineTo(ox - 2.5, oy + len - 4);
  ctx.moveTo(ox, oy + len);
  ctx.lineTo(ox + 2.5, oy + len - 4);
  ctx.stroke();
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.fillStyle = '#f38ba8';
  ctx.fillText('x', ox + len + 3, oy + 3);
  ctx.fillText('y', ox + 2, oy + len + 12);
}

// ---------------------------------------------------------------------------
// 事件处理
// ---------------------------------------------------------------------------

/** requestAnimationFrame ID，用于鼠标移动节流，每帧最多绘制一次 */
let rafId = 0;

/**
 * 鼠标移动事件处理器 —— 更新鼠标坐标并通过 rAF 节流触发重绘。
 * 使用 rAF 确保每帧最多绘制一次，避免高频 mousemove 导致性能问题。
 * @param e - 鼠标移动事件
 */
function handleMouseMove(e: MouseEvent) {
  const canvas = getCanvas();
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  mouseX = e.clientX - rect.left;
  mouseY = e.clientY - rect.top;
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    draw();
  });
}

/**
 * CanvasRenderer 就绪回调 —— 将 DOM 容器传给引擎完成初始化
 * @param container - CanvasRenderer 挂载的 DOM 容器元素
 */
function handleCanvasReady(container: HTMLDivElement) {
  engine.init(container);
}

/** 监听画布就绪，就绪后执行首次绘制 */
watch(ready, v => {
  if (v) draw();
});

/** 监听 BVH 可视化设置变化，重新绘制 */
watch([showBVH, showAABB], () => draw());

/** 监听边数变化，重建多边形与 BVH 后重新绘制 */
watch(segmentCount, () => {
  rebuildPolygon();
  draw();
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-3 p-5">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Geometry + BVH 演示</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        鼠标悬停多边形边缘 · 可视化 BVH AABB · 实时命中统计
      </p>
    </div>

    <!-- CanvasRenderer 画布区域，鼠标移动触发实时距离查询，鼠标移出时重置坐标 -->
    <div
      @mousemove="handleMouseMove"
      @mouseleave="
        mouseX = mouseY = -100;
        rafId = 0;
        draw();
      "
      class="cursor-crosshair"
    >
      <CanvasRenderer :width="800" :height="560" @ready="handleCanvasReady" />
    </div>

    <!-- 控制面板：边数滑块、BVH 显示开关、层级切换 -->
    <div class="flex flex-wrap items-center gap-5 text-xs">
      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">边数</span>
        <input
          type="range"
          v-model.number="segmentCount"
          :min="3"
          :max="2000"
          class="w-40 accent-primary"
        />
        <span class="w-8 text-right font-mono text-foreground-muted">
          {{ segmentCount }}
        </span>
      </label>
      <label class="flex items-center gap-1.5">
        <input type="checkbox" v-model="showBVH" class="accent-primary" />
        <span class="text-foreground-muted">显示 BVH 节点</span>
      </label>
      <label class="flex items-center gap-1.5" :class="{ 'opacity-40': !showBVH }">
        <input type="checkbox" v-model="showAABB" :disabled="!showBVH" class="accent-primary" />
        <span class="text-foreground-muted">所有层（否则仅叶节点）</span>
      </label>
    </div>

    <!-- 统计栏：显示 BVH 访问节点数、命中距离、内部检测等实时性能数据 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ stats }}
    </div>
  </div>
</template>
