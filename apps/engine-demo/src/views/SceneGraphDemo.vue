<script setup lang="ts">
/**
 * SceneGraphDemo -- Phase 2/3 场景图与形状系统演示页面
 *
 * 验证 canvas-engine 场景图（Scene Graph）架构与 Shape 子类的渲染管线：
 * - **Stage / Layer / Group**：三层容器层级管理（Stage > Layer > Group > Shape）
 * - **Shape 子类**：Rect、Circle、Polygon、Line、Point、Ellipse 六种基础形状
 * - **Shape 基类渲染管线**：fill / stroke / strokeWidth / cornerRadius 等样式属性
 * - **colorKey 命中检测**：通过 HitCanvas 颜色编码实现 O(1) 复杂度的形状拾取
 * - **Group 变换**：rotation / scaleX / scaleY 属性对子节点的级联变换
 * - **FPS 统计**：requestAnimationFrame 动画循环 + 节点总数遍历
 *
 * 关键交互：
 * - 拖动「Group 旋转」滑块：实时旋转 Group（-180 ~ 180 度）
 * - 拖动「Group 缩放」滑块：实时缩放 Group（0.2 ~ 3.0）
 * - 点击画布：通过 colorKey 命中检测识别被点击的 Shape 类型
 */
import { ref, onMounted, onUnmounted } from 'vue';
import {
  Stage,
  Layer,
  Group,
  Rect,
  Circle,
  Polygon,
  Line,
  Point,
  Ellipse,
} from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 响应式状态
// ---------------------------------------------------------------------------

/** Stage 挂载的 DOM 容器引用 */
const containerRef = ref<HTMLDivElement | null>(null);

/** Group 旋转角度（单位：度），由滑块控制 */
const angleDeg = ref(0);

/** Group 缩放比例，由滑块控制 */
const groupScale = ref(1);

/** 底部统计栏文字，显示 FPS、节点数、canvas 尺寸 */
const stats = ref('');

/** 命中检测结果文字，点击画布后更新 */
const hitInfo = ref('点击画布测试 colorKey 命中检测');

/** 引擎 Stage 实例，场景图的根节点 */
let stage: Stage | null = null;

/** requestAnimationFrame 返回的动画帧 ID，用于取消动画循环 */
let animId = 0;

/** FPS 统计用帧计数器（每秒重置） */
let frameCount = 0;

/** FPS 统计用上一次时间戳（毫秒） */
let lastTime = performance.now();

// ---------------------------------------------------------------------------
// 场景图构建（使用真实 Shape 类）
// ---------------------------------------------------------------------------

/**
 * 构建完整场景图 —— 创建 Stage 和三个 Layer：
 * 1. background Layer：棋盘格背景（用 Rect 平铺）
 * 2. shapes Layer：展示六种 Shape 子类（Rect, Circle, Ellipse, Polygon, Line, Point）
 * 3. group Layer：包含可变换的 Group（内含 Rect + Circle）
 * @param container - Stage 挂载的 DOM 容器元素
 */
function buildScene(container: HTMLDivElement) {
  stage = new Stage({ container, width: 700, height: 460 });

  // Layer 1：背景层
  const bgLayer = new Layer({ name: 'background' });
  for (let x = 0; x < 700; x += 50) {
    for (let y = 0; y < 460; y += 50) {
      bgLayer.add(
        new Rect({
          x,
          y,
          width: 48,
          height: 48,
          fill: (x / 50 + y / 50) % 2 === 0 ? '#1e1e2e' : '#232336',
        }),
      );
    }
  }

  // Layer 2：形状展示层
  const shapeLayer = new Layer({ name: 'shapes' });

  // 矩形
  shapeLayer.add(
    new Rect({
      x: 50,
      y: 60,
      width: 120,
      height: 80,
      fill: 'rgba(137, 180, 250, 0.7)',
      stroke: '#89b4fa',
      strokeWidth: 2,
    }),
  );

  // 圆角矩形
  shapeLayer.add(
    new Rect({
      x: 200,
      y: 60,
      width: 100,
      height: 80,
      cornerRadius: 12,
      fill: 'rgba(166, 227, 161, 0.7)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
    }),
  );

  // 圆形
  shapeLayer.add(
    new Circle({
      x: 400,
      y: 100,
      radius: 40,
      fill: 'rgba(203, 166, 247, 0.7)',
      stroke: '#cba6f7',
      strokeWidth: 2,
    }),
  );

  // 椭圆
  shapeLayer.add(
    new Ellipse({
      x: 540,
      y: 100,
      radiusX: 60,
      radiusY: 35,
      fill: 'rgba(249, 226, 175, 0.7)',
      stroke: '#f9e2af',
      strokeWidth: 2,
    }),
  );

  // 多边形（六边形）
  const hexPoints = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    hexPoints.push({ x: 150 + Math.cos(a) * 40, y: 250 + Math.sin(a) * 40 });
  }
  shapeLayer.add(
    new Polygon({
      points: hexPoints,
      fill: 'rgba(243, 139, 168, 0.7)',
      stroke: '#f38ba8',
      strokeWidth: 2,
    }),
  );

  // 线段
  shapeLayer.add(
    new Line({
      points: [
        { x: 280, y: 220 },
        { x: 380, y: 260 },
        { x: 340, y: 320 },
      ],
      stroke: '#89dceb',
      strokeWidth: 3,
    }),
  );

  // 点
  shapeLayer.add(
    new Point({
      x: 460,
      y: 250,
      radius: 8,
      fill: '#fab387',
      stroke: '#e64553',
      strokeWidth: 2,
    }),
  );

  // Layer 3：可变换 Group
  const groupLayer = new Layer({ name: 'group' });
  const group = new Group({ name: 'transform-group' });
  group.x(350).y(380);

  group.add(
    new Rect({
      x: -50,
      y: -25,
      width: 100,
      height: 50,
      fill: 'rgba(137, 180, 250, 0.6)',
      stroke: '#89b4fa',
      strokeWidth: 2,
    }),
  );
  group.add(
    new Circle({
      x: 0,
      y: 0,
      radius: 15,
      fill: 'rgba(243, 139, 168, 0.8)',
      stroke: '#f38ba8',
    }),
  );

  groupLayer.add(group);

  stage.add(bgLayer, shapeLayer, groupLayer);
  stage.draw();
}

// ---------------------------------------------------------------------------
// 动画循环
// ---------------------------------------------------------------------------

/**
 * requestAnimationFrame 动画循环 —— 每帧更新 Group 变换、重绘场景、统计 FPS。
 * - 更新 Group 的 rotation / scaleX / scaleY
 * - 每秒统计一次 FPS 和场景节点总数
 */
function animate() {
  if (!stage) return;

  // 更新 Group 变换
  const groupLayer = stage.children[2] as any;
  const group = groupLayer.children[0] as any;
  group.rotation((angleDeg.value * Math.PI) / 180);
  group.scaleX(groupScale.value);
  group.scaleY(groupScale.value);

  stage.draw();

  // FPS
  frameCount++;
  const now = performance.now();
  if (now - lastTime >= 1000) {
    let totalNodes = 0;
    stage.walk(() => totalNodes++);
    stats.value = `FPS: ${frameCount}  ·  Nodes: ${totalNodes}  ·  ${stage!.sceneCanvas.width}×${stage!.sceneCanvas.height}`;
    frameCount = 0;
    lastTime = now;
  }

  animId = requestAnimationFrame(animate);
}

// ---------------------------------------------------------------------------
// 点击命中检测（通过 HitCanvas colorKey）
// ---------------------------------------------------------------------------

/**
 * 画布点击事件处理器 —— 通过 HitCanvas 颜色编码实现形状拾取。
 * 步骤：
 * 1. 将鼠标事件坐标转换为 canvas 坐标（考虑 DPR 和 CSS 缩放）
 * 2. 调用 stage.getIntersectionId() 读取 HitCanvas 该像素的 colorKey
 * 3. 遍历场景图查找 colorKeyNumber 匹配的 Shape 节点
 * @param e - 鼠标点击事件
 */
function handleClick(e: MouseEvent) {
  if (!stage) return;
  const canvas = stage.sceneCanvas.element;
  const rect = canvas.getBoundingClientRect();
  const scaleX = stage.sceneCanvas.width / rect.width;
  const scaleY = stage.sceneCanvas.height / rect.height;
  const x = (e.clientX - rect.left) * scaleX;
  const y = (e.clientY - rect.top) * scaleY;

  // 通过 HitCanvas 颜色编码查找
  const colorId = stage.getIntersectionId(x, y);
  if (colorId === 0) {
    hitInfo.value = `未命中 (${x.toFixed(0)}, ${y.toFixed(0)})`;
    return;
  }

  // 遍历场景图查找匹配的 Shape
  let found: string | null = null;
  stage.walk(node => {
    if (found) return;
    if ('colorKeyNumber' in node && (node as any).colorKeyNumber === colorId) {
      found = (node as any).className ?? node.constructor.name;
    }
  });

  hitInfo.value = found
    ? `✓ 命中 ${found} (colorKey: #${colorId.toString(16).padStart(6, '0')})`
    : `命中未知节点 (colorKey: #${colorId.toString(16).padStart(6, '0')})`;
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

/** 组件挂载时构建场景图并启动动画循环 */
onMounted(() => {
  if (containerRef.value) {
    buildScene(containerRef.value);
    animate();
  }
});

/** 组件卸载时取消动画循环并销毁 Stage 释放资源 */
onUnmounted(() => {
  if (animId) cancelAnimationFrame(animId);
  stage?.destroy();
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-3 p-5">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 2/3 — 场景图 + 形状系统</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        Stage → Layer → Group → Shape（Rect, Circle, Polygon, Line, Point, Ellipse）· colorKey
        命中检测
      </p>
    </div>

    <!-- 画布容器，由 Stage 直接挂载 canvas 元素，点击触发 colorKey 命中检测 -->
    <div
      ref="containerRef"
      class="cursor-crosshair overflow-hidden rounded border border-border"
      @click="handleClick"
    />

    <!-- 控制面板：Group 旋转角度与缩放比例滑块 -->
    <div class="flex flex-wrap items-center gap-5 text-xs">
      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">Group 旋转</span>
        <input
          type="range"
          v-model.number="angleDeg"
          :min="-180"
          :max="180"
          class="w-40 accent-primary"
        />
        <span class="w-12 text-right font-mono text-foreground-muted">{{ angleDeg }}°</span>
      </label>
      <label class="flex items-center gap-2">
        <span class="text-foreground-muted">Group 缩放</span>
        <input
          type="range"
          v-model.number="groupScale"
          :min="0.2"
          :max="3"
          :step="0.05"
          class="w-32 accent-primary"
        />
        <span class="w-10 text-right font-mono text-foreground-muted">{{
          groupScale.toFixed(2)
        }}</span>
      </label>
    </div>

    <!-- 命中检测结果面板：显示被点击的 Shape 类型与 colorKey 值 -->
    <div
      class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs"
      :class="hitInfo.startsWith('✓') ? 'text-primary' : 'text-foreground-muted'"
    >
      {{ hitInfo }}
    </div>

    <!-- 统计栏：实时 FPS、场景节点数、canvas 尺寸 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ stats || '初始化中…' }}
    </div>
  </div>
</template>
