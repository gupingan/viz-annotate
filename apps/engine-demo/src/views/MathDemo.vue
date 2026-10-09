<script setup lang="ts">
/**
 * MathDemo -- Phase 1 数学库演示页面
 *
 * 综合验证 canvas-engine 数学模块的三大核心能力：
 * - **Vector2 运算**：向量加减、中点计算、垂直分量（perpendicular）、归一化（normalize）
 * - **Matrix3 变换**：平移（translate）、旋转（rotate）、缩放（scale）、矩阵分解（decompose）
 * - **Geometry 命中测试**：多边形点内测试（hitTestPolygon）、点到线段距离（pointToSegmentDistance）、OBB 包围盒（obbFromPoints）、AABB 计算（computeAABB）
 *
 * 关键交互：
 * - 拖动「旋转」滑块改变矩形旋转角度（-180 ~ 180 度）
 * - 拖动「Scale X/Y」滑块改变缩放比例（0.2 ~ 3.0）
 * - 点击画布触发命中测试，检测是否命中旋转矩形、OBB 或线段
 * - 所有变更实时反映到画布渲染
 */
import { ref, computed, onMounted, watch } from 'vue';
import { CanvasRenderer, useCanvasEngine } from '@viz-annotate/canvas-vue';
import { Vector2, Matrix3 } from '@viz-annotate/canvas-engine';
import {
  pointToSegmentDistance,
  pointInPolygon,
  hitTestPolygon,
  computeAABB,
  obbFromPoints,
  obbToPoints,
} from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 响应式状态
// ---------------------------------------------------------------------------

/** 旋转角度（单位：度），由滑块控制，范围 -180 ~ 180 */
const angleDeg = ref(30);

/** X 轴缩放比例，由滑块控制，范围 0.2 ~ 3.0 */
const scaleX = ref(1.0);

/** Y 轴缩放比例，由滑块控制，范围 0.2 ~ 3.0 */
const scaleY = ref(1.0);

/** 命中测试结果文字，点击画布后更新显示命中目标或未命中信息 */
const hitTestResult = ref<string>('点击画布测试命中');

/**
 * 将角度从度转为弧度（computed），供 Matrix3.rotate() 使用。
 * 公式：angleDeg * PI / 180
 */
const angleRad = computed(() => (angleDeg.value * Math.PI) / 180);

/** 画布引擎实例（禁用输入绑定，交互由模板 click 事件手动处理） */
const engine = useCanvasEngine({ bindInput: false });

/** 画布就绪状态与 getCanvas 方法，从引擎中解构 */
const { ready, getCanvas } = engine;

// ---------------------------------------------------------------------------
// 测试数据（静态几何数据，用于绘制演示与命中测试）
// ---------------------------------------------------------------------------

/** 中心矩形的中心点坐标 */
const rectCenter = new Vector2(350, 250);

/** 矩形半宽（half-width）和半高（half-height），用于计算四个角点 */
const rectHW = 80,
  rectHH = 50;

/** 中心矩形的四个角点（世界坐标，逆时针方向：左上→右上→右下→左下） */
const rectCorners = [
  new Vector2(rectCenter.x - rectHW, rectCenter.y - rectHH),
  new Vector2(rectCenter.x + rectHW, rectCenter.y - rectHH),
  new Vector2(rectCenter.x + rectHW, rectCenter.y + rectHH),
  new Vector2(rectCenter.x - rectHW, rectCenter.y + rectHH),
];

/** OBB（有向包围盒）的四个角点，用于演示 obbFromPoints 计算旋转包围盒参数 */
const obbCorners = [
  new Vector2(550, 100),
  new Vector2(650, 120),
  new Vector2(630, 200),
  new Vector2(530, 180),
];

/** 线段端点 A，用于 pointToSegmentDistance 距离测试 */
const lineA = new Vector2(50, 380);

/** 线段端点 B */
const lineB = new Vector2(250, 420);

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

/**
 * 主渲染函数 —— 绘制全部演示内容到 canvas 2D context。
 * 分为三大区域：
 * 1. Matrix3 旋转 + 缩放演示（矩形变换前后对比）
 * 2. Vector2 向量运算演示（向量、中点、垂直分量）
 * 3. Geometry 命中测试区域（OBB、线段、AABB 可视化）
 *
 * 每次滑块值变化或命中测试后调用，全量重绘。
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
  ctx.fillRect(0, 0, 700, 500);

  // ---- 坐标轴指示（左上角） ----
  drawAxisIndicator(ctx, 40, 40);

  // ---- 1) Matrix3 旋转演示 ----
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillStyle = '#cdd6f4';
  ctx.fillText('Matrix3 旋转 + 缩放', 50, 70);

  // 构造变换矩阵：先缩放再旋转，以矩形中心为原点
  const mat = Matrix3.identity()
    .translate(rectCenter.x, rectCenter.y)
    .rotate(angleRad.value)
    .scale(scaleX.value, scaleY.value)
    .translate(-rectCenter.x, -rectCenter.y);

  // 绘制变换前的矩形（半透明灰色）
  ctx.strokeStyle = 'rgba(166, 227, 161, 0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rectCorners[0]!.x, rectCorners[0]!.y);
  for (let i = 1; i < 4; i++) ctx.lineTo(rectCorners[i]!.x, rectCorners[i]!.y);
  ctx.closePath();
  ctx.stroke();

  // 绘制变换后的矩形
  const transformedCorners = rectCorners.map(p => mat.transform(p));
  ctx.strokeStyle = '#a6e3a1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(transformedCorners[0]!.x, transformedCorners[0]!.y);
  for (let i = 1; i < 4; i++) ctx.lineTo(transformedCorners[i]!.x, transformedCorners[i]!.y);
  ctx.closePath();
  ctx.stroke();

  // 中心点
  ctx.fillStyle = '#f38ba8';
  ctx.beginPath();
  ctx.arc(rectCenter.x, rectCenter.y, 3, 0, Math.PI * 2);
  ctx.fill();

  // 变换信息
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#a6adc8';
  const decomposed = mat.decompose();
  ctx.fillText(
    `rot=${((decomposed.rotation * 180) / Math.PI).toFixed(1)}°  scale=(${decomposed.scale.x.toFixed(2)}, ${decomposed.scale.y.toFixed(2)})`,
    50,
    90,
  );

  // ---- 2) Vector2 运算演示 ----
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillStyle = '#cdd6f4';
  ctx.fillText('Vector2 运算', 50, 130);

  const v1 = new Vector2(120, 140);
  const v2 = new Vector2(250, 170);
  const vSum = v1.add(v2.sub(v1).scale(0.5)); // 中点
  const vPerp = v2.sub(v1).perpendicular().normalize().scale(30); // 垂直方向

  // 向量 v1 → v2
  ctx.strokeStyle = '#89b4fa';
  ctx.lineWidth = 2;
  drawArrow(ctx, v1.x, v1.y, v2.x, v2.y);
  // 垂直分量
  ctx.strokeStyle = '#fab387';
  ctx.lineWidth = 1;
  drawArrow(ctx, vSum.x, vSum.y, vSum.x + vPerp.x, vSum.y + vPerp.y);
  // 点标注
  ctx.fillStyle = '#89b4fa';
  drawDot(ctx, v1.x, v1.y, 4);
  drawDot(ctx, v2.x, v2.y, 4);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#89d4fb99';
  ctx.fillText(`v1=${v1.toString()}`, v1.x + 6, v1.y - 6);
  ctx.fillText(`v2=${v2.toString()}`, v2.x + 6, v2.y - 6);
  ctx.fillStyle = '#fab38799';
  ctx.fillText(`perpendicular`, vSum.x + vPerp.x + 4, vSum.y + vPerp.y);

  // ---- 3) Geometry 命中测试 ----
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillStyle = '#cdd6f4';
  ctx.fillText('Geometry 命中测试（点击画布）', 50, 300);

  // OBB
  ctx.strokeStyle = '#cba6f7';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(obbCorners[0]!.x, obbCorners[0]!.y);
  for (let i = 1; i < 4; i++) ctx.lineTo(obbCorners[i]!.x, obbCorners[i]!.y);
  ctx.closePath();
  ctx.stroke();
  const obbParams = obbFromPoints(obbCorners);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#cba6f799';
  ctx.fillText(
    `OBB angle=${((obbParams.angle * 180) / Math.PI).toFixed(1)}°`,
    obbCorners[0]!.x,
    obbCorners[0]!.y - 8,
  );

  // 线段
  ctx.strokeStyle = '#f9e2af';
  ctx.lineWidth = 2;
  drawArrow(ctx, lineA.x, lineA.y, lineB.x, lineB.y);
  ctx.fillStyle = '#f9e2af';
  drawDot(ctx, lineA.x, lineA.y, 3);
  drawDot(ctx, lineB.x, lineB.y, 3);

  // AABB
  const aabb = computeAABB(rectCorners);
  ctx.strokeStyle = 'rgba(243, 139, 168, 0.4)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(aabb.x, aabb.y, aabb.width, aabb.height);
  ctx.setLineDash([]);
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = '#f38ba899';
  ctx.fillText('AABB', aabb.x, aabb.y - 4);

  // ---- hitTest 结果 ----
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = hitTestResult.value.includes('✓') ? '#a6e3a1' : '#f38ba8';
  ctx.fillText(hitTestResult.value, 50, 470);

  ctx.restore();
}

// ---------------------------------------------------------------------------
// 辅助绘制工具函数
// ---------------------------------------------------------------------------

/**
 * 绘制带箭头的线段
 * @param ctx - Canvas 2D 渲染上下文
 * @param x1 - 起点 x 坐标
 * @param y1 - 起点 y 坐标
 * @param x2 - 终点 x 坐标（箭头头部所在位置）
 * @param y2 - 终点 y 坐标
 */
function drawArrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  /** 线段角度，用于计算箭头两翼的方向 */
  const angle = Math.atan2(y2 - y1, x2 - x1);
  /** 箭头翼展长度（像素） */
  const headLen = 8;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - 0.4), y2 - headLen * Math.sin(angle - 0.4));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + 0.4), y2 - headLen * Math.sin(angle + 0.4));
  ctx.stroke();
}

/**
 * 绘制圆点标记
 * @param ctx - Canvas 2D 渲染上下文
 * @param x - 圆心 x 坐标
 * @param y - 圆心 y 坐标
 * @param r - 圆点半径（像素）
 */
function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 绘制坐标轴指示器（左上角），标注 x 和 y 轴方向
 * @param ctx - Canvas 2D 渲染上下文
 * @param ox - 原点 x 坐标
 * @param oy - 原点 y 坐标
 */
function drawAxisIndicator(ctx: CanvasRenderingContext2D, ox: number, oy: number) {
  const len = 30;
  ctx.strokeStyle = '#f38ba8';
  ctx.lineWidth = 2;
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
  ctx.lineTo(ox + len - 5, oy - 3);
  ctx.moveTo(ox + len, oy);
  ctx.lineTo(ox + len - 5, oy + 3);
  ctx.moveTo(ox, oy + len);
  ctx.lineTo(ox - 3, oy + len - 5);
  ctx.moveTo(ox, oy + len);
  ctx.lineTo(ox + 3, oy + len - 5);
  ctx.stroke();
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.fillStyle = '#f38ba8';
  ctx.fillText('x', ox + len + 4, oy + 4);
  ctx.fillText('y', ox + 2, oy + len + 14);
}

// ---------------------------------------------------------------------------
// 点击命中测试
// ---------------------------------------------------------------------------

/**
 * 画布点击事件处理器 —— 执行多重命中测试。
 * 按优先级依次检测：
 * 1. 旋转后的矩形（hitTestPolygon + Matrix3 变换后的角点）
 * 2. OBB 多边形（倾斜四边形）
 * 3. 线段（pointToSegmentDistance，阈值 10px）
 * 若均未命中则显示未命中信息。
 * @param e - 鼠标点击事件，坐标转换为画布本地坐标
 */
function handleCanvasClick(e: MouseEvent) {
  const canvas = getCanvas();
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const p = new Vector2(x, y);
  const threshold = 10;

  // 检测各项
  const mat = Matrix3.identity()
    .translate(rectCenter.x, rectCenter.y)
    .rotate(angleRad.value)
    .scale(scaleX.value, scaleY.value)
    .translate(-rectCenter.x, -rectCenter.y);
  const tc = rectCorners.map(c => mat.transform(c));
  if (hitTestPolygon(p, tc, threshold)) {
    hitTestResult.value = `✓ 命中旋转矩形 (${x.toFixed(0)}, ${y.toFixed(0)})`;
    draw();
    return;
  }
  if (hitTestPolygon(p, obbCorners, threshold)) {
    hitTestResult.value = `✓ 命中 OBB (${x.toFixed(0)}, ${y.toFixed(0)})`;
    draw();
    return;
  }
  const dist = pointToSegmentDistance(p, lineA, lineB);
  if (dist < threshold) {
    hitTestResult.value = `✓ 命中线段 (距离=${dist.toFixed(1)}px)`;
    draw();
    return;
  }
  hitTestResult.value = `✗ 未命中 (${x.toFixed(0)}, ${y.toFixed(0)})`;
  draw();
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

/**
 * CanvasRenderer 就绪回调 —— 将 DOM 容器传给引擎完成初始化
 * @param container - CanvasRenderer 挂载的 DOM 容器元素
 */
function handleCanvasReady(container: HTMLDivElement) {
  engine.init(container);
}

/** 监听画布就绪状态，就绪后执行首次绘制 */
watch(ready, isReady => {
  if (!isReady) return;
  draw();
});

/** 监听旋转/缩放参数变化，实时重绘画布 */
watch([angleDeg, scaleX, scaleY], () => {
  draw();
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-4 p-6">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 1 — 数学库演示</h2>
      <p class="mt-1 text-sm text-foreground-muted">
        Vector2 · Matrix3 · Geometry（点击画布测试命中）
      </p>
    </div>

    <!-- CanvasRenderer 画布区域，点击触发命中测试，cursor 设为十字准星 -->
    <div @click="handleCanvasClick" class="cursor-crosshair">
      <CanvasRenderer :width="700" :height="500" @ready="handleCanvasReady" />
    </div>

    <!-- 控制面板：旋转角度、X/Y 缩放比例滑块 -->
    <div class="flex flex-wrap items-center gap-6 text-sm">
      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">旋转</span>
        <input
          type="range"
          v-model.number="angleDeg"
          :min="-180"
          :max="180"
          class="w-40 accent-primary"
        />
        <span class="w-14 text-right font-mono text-xs text-foreground-muted">
          {{ angleDeg }}°
        </span>
      </label>

      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">Scale X</span>
        <input
          type="range"
          v-model.number="scaleX"
          :min="0.2"
          :max="3"
          :step="0.1"
          class="w-32 accent-primary"
        />
        <span class="w-10 text-right font-mono text-xs text-foreground-muted">
          {{ scaleX.toFixed(1) }}
        </span>
      </label>

      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">Scale Y</span>
        <input
          type="range"
          v-model.number="scaleY"
          :min="0.2"
          :max="3"
          :step="0.1"
          class="w-32 accent-primary"
        />
        <span class="w-10 text-right font-mono text-xs text-foreground-muted">
          {{ scaleY.toFixed(1) }}
        </span>
      </label>
    </div>
  </div>
</template>
