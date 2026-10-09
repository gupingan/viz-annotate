<script setup lang="ts">
/**
 * HomeView -- 首页/项目脚手架验证页面
 *
 * 展示引擎 Phase 0 基础设施搭建成果，验证以下核心能力：
 * - canvas-engine 类型系统（Vector2d, IRect）可正常导入
 * - canvas-vue composable（useCanvasEngine）可正常初始化
 * - CanvasRenderer 组件可正确挂载并触发 ready 事件
 * - 2D Context 获取与 DPR 适配正常
 *
 * 交互：页面加载后自动执行测试绘制，无需用户操作。
 * 展示内容：基础几何图形（矩形、圆形）、类型变量打印、坐标轴指示。
 */
import { watch } from 'vue';
import { CanvasRenderer, useCanvasEngine } from '@viz-annotate/canvas-vue';
import type { Vector2d, IRect } from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// canvas-engine 类型验证
// ---------------------------------------------------------------------------

/** 验证 Vector2d 类型可正常实例化（二维坐标点） */
const vec: Vector2d = { x: 10, y: 20 };

/** 验证 IRect 类型可正常实例化（轴对齐矩形） */
const rect: IRect = { x: 0, y: 0, width: 100, height: 50 };

// ---------------------------------------------------------------------------
// canvas-vue composable 验证
// ---------------------------------------------------------------------------

/**
 * 初始化画布引擎（禁用输入绑定，首页无需交互）
 * - bindInput: false 表示不注册鼠标/键盘事件监听
 */
const engine = useCanvasEngine({ bindInput: false });

/** 画布就绪状态 reactive ref，为 true 时表示 canvas 元素已挂载且 context 可用 */
const { ready } = engine;

// ---------------------------------------------------------------------------
// 画布就绪后执行测试绘制
// ---------------------------------------------------------------------------

/**
 * 监听 ready 状态，画布就绪后一次性执行测试绘制。
 * 绘制完成后自动取消 watch（stopWatch()），避免重复执行。
 * 内容包括：深色背景、蓝色矩形、绿色圆形、文字信息、红色坐标轴指示器。
 */
const stopWatch = watch(ready, isReady => {
  if (!isReady) return;
  stopWatch();

  const canvas = engine.getCanvas();
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  /** 设备像素比，用于高清屏适配 */
  const dpr = window.devicePixelRatio;

  ctx.save();
  ctx.scale(dpr, dpr);

  // 背景
  ctx.fillStyle = '#1e1e2e';
  ctx.fillRect(0, 0, 800, 500);

  // 矩形
  ctx.fillStyle = '#89b4fa';
  ctx.fillRect(50, 50, 200, 120);
  ctx.strokeStyle = '#74c7ec';
  ctx.lineWidth = 2;
  ctx.strokeRect(50, 50, 200, 120);

  // 圆形
  ctx.beginPath();
  ctx.arc(500, 150, 80, 0, Math.PI * 2);
  ctx.fillStyle = '#a6e3a1';
  ctx.fill();
  ctx.strokeStyle = '#94e2d5';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 文字
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillStyle = '#cdd6f4';
  ctx.fillText('Phase 0: canvas-engine scaffold verified', 50, 320);
  ctx.fillText(`Vector2d: { x: ${vec.x}, y: ${vec.y} }`, 50, 350);
  ctx.fillText(
    `IRect: { x: ${rect.x}, y: ${rect.y}, w: ${rect.width}, h: ${rect.height} }`,
    50,
    375,
  );
  ctx.fillText(`Canvas ready: ${isReady}`, 50, 400);

  // 坐标轴指示
  const ox = 40,
    oy = 40,
    axisLen = 60;
  ctx.strokeStyle = '#f38ba8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + axisLen, oy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy + axisLen);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ox + axisLen, oy);
  ctx.lineTo(ox + axisLen - 6, oy - 4);
  ctx.moveTo(ox + axisLen, oy);
  ctx.lineTo(ox + axisLen - 6, oy + 4);
  ctx.moveTo(ox, oy + axisLen);
  ctx.lineTo(ox - 4, oy + axisLen - 6);
  ctx.moveTo(ox, oy + axisLen);
  ctx.lineTo(ox + 4, oy + axisLen - 6);
  ctx.stroke();
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillStyle = '#f38ba8';
  ctx.fillText('x →', ox + axisLen + 6, oy + 4);
  ctx.fillText('y ↓', ox - 6, oy + axisLen + 16);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#f38ba899';
  ctx.fillText('(0,0)', ox - 4, oy - 8);

  ctx.restore();
});
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-6 p-8">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 0 — 项目脚手架</h2>
      <p class="mt-1 text-sm text-foreground-muted">
        canvas-engine · canvas-vue · canvas-demo 三包联调验证
      </p>
    </div>

    <!-- CanvasRenderer 画布渲染器：800x500，就绪后触发 engine.init 初始化引擎 -->
    <CanvasRenderer :width="800" :height="500" @ready="engine.init" />

    <!-- 状态面板：显示引擎类型导入、composable 激活、画布就绪三项验证结果 -->
    <div class="flex gap-4 text-xs text-foreground-muted">
      <span>
        Engine types:
        <code class="rounded bg-elevated px-1.5 py-0.5 text-primary">imported ✓</code>
      </span>
      <span>
        Vue composable:
        <code class="rounded bg-elevated px-1.5 py-0.5 text-primary">active ✓</code>
      </span>
      <span>
        Canvas ready:
        <code
          class="rounded px-1.5 py-0.5"
          :class="ready ? 'bg-primary/20 text-primary' : 'bg-destructive/20 text-destructive'"
        >
          {{ ready ? 'yes ✓' : 'waiting…' }}
        </code>
      </span>
    </div>
  </div>
</template>
