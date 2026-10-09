<script setup lang="ts">
/**
 * ViewportDemo -- Phase 5 视口控制与命中测试演示页面
 *
 * 验证 canvas-engine 的视口（Viewport）系统与事件系统：
 * - **Viewport 缩放**：通过 vp.zoomAt() 实现鼠标位置为中心的滚轮缩放
 * - **Viewport 平移**：中键/右键拖拽实现画布平移（vp.pan()）
 * - **坐标转换**：CanvasEvent 提供 worldPos（世界坐标）与 screenPos（屏幕坐标）
 * - **引擎事件系统**：所有交互通过引擎内部事件派发（stage.on / shape.on），不使用 raw DOM 事件
 * - **shape.on 事件绑定**：点击形状时直接获取形状的 name 属性
 * - **fitToRect / resetToCenter**：视口适配与重置功能
 *
 * 关键交互：
 * - 滚轮缩放（以鼠标位置为中心）
 * - 中键/右键拖拽平移画布
 * - 点击形状：触发命中测试，显示 Shape name 与世界坐标
 * - 控制按钮：放大 / 缩小 / 适应画布 / 重置 (1:1)
 */
import { ref, onMounted, onUnmounted } from 'vue';
import { Vector2 } from '@viz-annotate/canvas-engine';
import {
  Stage,
  Layer,
  Group,
  Rect,
  Circle,
  Polygon,
  Line,
  Point,
  type CanvasEvent,
} from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 响应式状态
// ---------------------------------------------------------------------------

/** Stage 挂载的 DOM 容器引用 */
const containerRef = ref<HTMLDivElement | null>(null);

/** 底部状态栏文字，显示当前缩放倍率与偏移量 */
const stats = ref('');

/** 坐标信息文字，显示鼠标的世界坐标和屏幕坐标，或被点击的 Shape 信息 */
const coordInfo = ref('移动鼠标查看坐标');

/** 引擎 Stage 实例 */
let stage: Stage | null = null;

/** 是否正在执行中键/右键平移操作 */
let isPanning = false;

/** 平移操作中上一帧的鼠标位置（canvas 坐标），用于计算位移增量 */
let panLastPos: Vector2 = Vector2.ZERO;

/**
 * 构建场景并绑定事件 —— 创建 Stage、Layer 和多种 Shape，绑定引擎事件：
 * - 各 shape 的 click 事件 → 显示被点击形状的 name 与世界坐标
 * - Stage 的 mousemove 事件 → 实时显示鼠标世界坐标与屏幕坐标
 * - Stage 的 wheel 事件 → 以鼠标位置为中心缩放视口
 * - Stage 的 mousedown 事件 → 中键/右键按下开始平移
 * 最后调用 bindInput() 激活 InputManager 事件派发。
 * @param container - Stage 挂载的 DOM 容器元素
 */
function buildScene(container: HTMLDivElement) {
  stage = new Stage({ container, width: 800, height: 500 });
  const vp = stage.viewport;

  const layer = new Layer({ name: 'main' });

  // 大场景网格
  for (let x = -200; x < 1200; x += 80) {
    for (let y = -200; y < 900; y += 80) {
      layer.add(
        new Rect({
          x,
          y,
          width: 78,
          height: 78,
          fill:
            (Math.floor((x + 200) / 80) + Math.floor((y + 200) / 80)) % 2 === 0
              ? '#1e1e2e'
              : '#232336',
          listening: false,
        }),
      );
    }
  }

  // 形状
  const shapes = new Group({ name: 'shapes' });
  shapes.add(
    new Rect({
      x: 50,
      y: 50,
      width: 160,
      height: 100,
      fill: 'rgba(137, 180, 250, 0.7)',
      stroke: '#89b4fa',
      strokeWidth: 2,
      name: 'blue-rect',
    }),
  );
  shapes.add(
    new Circle({
      x: 350,
      y: 150,
      radius: 60,
      fill: 'rgba(166, 227, 161, 0.7)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
      name: 'green-circle',
    }),
  );
  shapes.add(
    new Polygon({
      points: [
        { x: 550, y: 80 },
        { x: 680, y: 120 },
        { x: 700, y: 250 },
        { x: 600, y: 280 },
        { x: 520, y: 180 },
      ],
      fill: 'rgba(243, 139, 168, 0.7)',
      stroke: '#f38ba8',
      strokeWidth: 2,
      name: 'red-polygon',
    }),
  );
  shapes.add(
    new Line({
      points: [
        { x: 100, y: 300 },
        { x: 400, y: 350 },
        { x: 300, y: 450 },
      ],
      stroke: '#89dceb',
      strokeWidth: 3,
      name: 'teal-line',
    }),
  );
  shapes.add(
    new Point({
      x: 600,
      y: 400,
      radius: 10,
      fill: '#fab387',
      stroke: '#e64553',
      strokeWidth: 2,
      name: 'orange-point',
    }),
  );

  layer.add(shapes);
  stage.add(layer);

  // ---- 形状事件 ----
  for (const child of shapes.children) {
    child.on('click', (e: CanvasEvent) => {
      coordInfo.value = `✓ 点击了 ${(e.target as any).name()}  世界坐标: (${e.worldPos.x.toFixed(1)}, ${e.worldPos.y.toFixed(1)})`;
    });
  }

  // ---- Stage 级事件（通过引擎事件系统，不使用 raw DOM） ----

  // 鼠标移动坐标显示
  stage.on('mousemove', (e: CanvasEvent) => {
    coordInfo.value = `鼠标 世界坐标: (${e.worldPos.x.toFixed(1)}, ${e.worldPos.y.toFixed(1)})  屏幕坐标: (${e.screenPos.x.toFixed(1)}, ${e.screenPos.y.toFixed(1)})`;
  });

  // 滚轮缩放（InputManager 在未命中 Shape 时派发到 Stage）
  stage.on('wheel', (e: CanvasEvent) => {
    const wheelEvt = e.evt as WheelEvent;
    const factor = wheelEvt.deltaY > 0 ? 0.9 : 1.1;
    vp.zoomAt(new Vector2(e.screenPos.x, e.screenPos.y), factor);
    stage!.draw();
    updateStats();
  });

  // 中键按下 → 开始平移
  stage.on('mousedown', (e: CanvasEvent) => {
    if (e.evt.button === 1 || e.evt.button === 2) {
      isPanning = true;
      panLastPos = new Vector2(e.screenPos.x, e.screenPos.y);
    }
  });

  // 绑定输入 + 初始渲染
  stage.bindInput();
  stage.draw();
  updateStats();
}

/**
 * pointermove/pointerup 需要在 document 级别监听（而非 canvas），
 * 避免被 Shape 的 mousemove 事件拦截导致平移中断。
 * InputManager 的 pointermove 已被 rAF 节流，pan 操作需要连续更新。
 */

/**
 * 全局 pointermove 处理器 —— 执行中键/右键拖拽平移。
 * 将鼠标坐标转换为 canvas 坐标，计算位移增量，调用 vp.pan() 更新视口偏移。
 * @param e - PointerEvent（document 级别监听）
 */
function handleGlobalPointerMove(e: PointerEvent) {
  if (!isPanning || !stage) return;
  const canvas = stage.sceneCanvas.element;
  const rect = canvas.getBoundingClientRect();
  const canvasX = (e.clientX - rect.left) * (stage.sceneCanvas.width / rect.width);
  const canvasY = (e.clientY - rect.top) * (stage.sceneCanvas.height / rect.height);
  const dx = canvasX - panLastPos.x;
  const dy = canvasY - panLastPos.y;
  panLastPos = new Vector2(canvasX, canvasY);
  stage.viewport.pan(dx, dy);
  stage.draw();
  updateStats();
}

/**
 * 全局 pointerup 处理器 —— 结束平移操作
 */
function handleGlobalPointerUp() {
  isPanning = false;
}

/**
 * 更新底部状态栏文字，显示当前视口的缩放倍率与偏移量
 */
function updateStats() {
  if (!stage) return;
  const vp = stage.viewport;
  stats.value = `缩放: ${vp.scale.toFixed(2)}x  偏移: (${vp.offsetX.toFixed(0)}, ${vp.offsetY.toFixed(0)})`;
}

/**
 * 「适应画布」按钮处理器 —— 将视口调整到适合显示指定矩形区域（0,0,800,600）
 */
function handleFit() {
  if (!stage) return;
  stage.viewport.fitToRect(
    { x: 0, y: 0, width: 800, height: 600 },
    stage.sceneCanvas.width,
    stage.sceneCanvas.height,
  );
  stage.draw();
  updateStats();
}

/**
 * 「重置 (1:1)」按钮处理器 —— 将视口重置为中心点 (400,300)、缩放 1x 的初始状态
 */
function handleReset() {
  if (!stage) return;
  stage.viewport.resetToCenter(
    new Vector2(400, 300),
    stage.sceneCanvas.width,
    stage.sceneCanvas.height,
  );
  stage.draw();
  updateStats();
}

/**
 * 「放大 +」按钮处理器 —— 以画布中心为基准放大 1.25 倍
 */
function handleZoomIn() {
  if (!stage) return;
  stage.viewport.zoom(1.25, stage.sceneCanvas.width, stage.sceneCanvas.height);
  stage.draw();
  updateStats();
}

/**
 * 「缩小 -」按钮处理器 —— 以画布中心为基准缩小 0.8 倍
 */
function handleZoomOut() {
  if (!stage) return;
  stage.viewport.zoom(0.8, stage.sceneCanvas.width, stage.sceneCanvas.height);
  stage.draw();
  updateStats();
}

/** 组件挂载时构建场景，并注册全局 pointermove/pointerup 监听器用于平移操作 */
onMounted(() => {
  if (containerRef.value) buildScene(containerRef.value);
  document.addEventListener('pointermove', handleGlobalPointerMove);
  document.addEventListener('pointerup', handleGlobalPointerUp);
});

/** 组件卸载时销毁 Stage 并移除全局 pointer 监听器 */
onUnmounted(() => {
  stage?.destroy();
  document.removeEventListener('pointermove', handleGlobalPointerMove);
  document.removeEventListener('pointerup', handleGlobalPointerUp);
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-3 p-5">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 5 — 视口控制 + 命中测试</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        滚轮缩放 · 中键/右键拖拽平移 · 点击形状命中测试 · 坐标转换
      </p>
    </div>

    <!-- 画布容器，由 Stage 直接挂载 canvas 元素 -->
    <div ref="containerRef" class="cursor-crosshair overflow-hidden rounded border border-border" />

    <!-- 视口控制按钮：放大、缩小、适应画布、重置 -->
    <div class="flex items-center gap-2 text-xs">
      <button @click="handleZoomIn" class="rounded bg-elevated px-3 py-1 hover:bg-hover">
        放大 +
      </button>
      <button @click="handleZoomOut" class="rounded bg-elevated px-3 py-1 hover:bg-hover">
        缩小 −
      </button>
      <button @click="handleFit" class="rounded bg-elevated px-3 py-1 hover:bg-hover">
        适应画布
      </button>
      <button @click="handleReset" class="rounded bg-elevated px-3 py-1 hover:bg-hover">
        重置 (1:1)
      </button>
    </div>

    <!-- 坐标信息面板：显示鼠标的世界坐标和屏幕坐标 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ coordInfo }}
    </div>

    <!-- 状态栏：显示视口缩放倍率与偏移量 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ stats || '初始化中…' }}
    </div>
  </div>
</template>
