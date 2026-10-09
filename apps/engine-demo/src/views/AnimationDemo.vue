<script setup lang="ts">
/**
 * AnimationDemo -- Phase 8 动画系统演示页面
 *
 * 验证 canvas-engine 动画模块（AnimationManager）的核心能力：
 * - **tween 便捷方法**：对 Shape 属性（x, y, radius, width, height）执行缓动插值
 * - **animate 通用方法**：通过 onUpdate 回调实现任意值的缓动动画（如 opacity、自定义位移）
 * - **Easings 缓动函数库**：easeInOutCubic、easeOutBack、easeOutCubic、easeOutBounce、easeOutElastic
 * - **序列动画**：通过 onComplete 回调链式执行多个动画（移动 -> 放大 -> 回弹）
 * - **动画控制**：stop() 停止单个动画、stopAll() 停止全部动画
 *
 * 关键交互：
 * - 点击「Tween」：球水平移动+放大，矩形移动+放大
 * - 点击「淡入 (EaseOutCubic)」：正方形透明度从 0 渐变到 1
 * - 点击「弹跳 (EaseOutBounce)」：球从底部弹跳到顶部
 * - 点击「序列动画」：球依次执行移动、放大、回弹三段动画
 * - 点击「停止 + 重置」：停止所有动画并恢复初始形状位置
 */
import { ref, onUnmounted } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import { Layer, Rect, Circle, Easings, type Animation } from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 引擎与状态
// ---------------------------------------------------------------------------

/** 画布引擎实例（禁用输入绑定，无需鼠标交互） */
const engine = useCanvasEngine({ bindInput: false });

/** 底部状态栏文字，显示当前动画状态或完成信息 */
const statusText = ref('点击按钮触发动画');

/** 动画形状所在的 Layer 引用 */
let animLayer: InstanceType<typeof Layer> | null = null;

/** 当前运行中的动画实例数组，用于停止时清理 */
let runningAnims: Animation[] = [];

// ---------------------------------------------------------------------------
// 场景初始化
// ---------------------------------------------------------------------------

/**
 * CanvasRenderer 就绪回调 —— 初始化引擎、创建背景层与动画层。
 * 背景层（bgLayer）使用棋盘格 Rect 平铺，设置 listening: false 不响应事件。
 * 动画层（animLayer）用于放置动画演示形状。
 * @param container - CanvasRenderer 挂载的 DOM 容器元素
 */
function onReady(container: HTMLDivElement) {
  engine.init(container);
  const s = engine.stage.value!;
  if (!s) return;

  animLayer = new Layer({ name: 'anim' });
  s.add(animLayer);

  // 静态背景网格
  const bgLayer = new Layer({ name: 'bg', listening: false });
  for (let x = 0; x < 900; x += 50) {
    for (let y = 0; y < 520; y += 50) {
      bgLayer.add(
        new Rect({
          x,
          y,
          width: 48,
          height: 48,
          fill: (x + y) % 100 === 0 ? 'rgba(49, 50, 68, 0.6)' : 'rgba(30, 30, 46, 0.6)',
          stroke: 'transparent',
        }),
      );
    }
  }
  s.add(bgLayer);

  // 创建演示形状
  createDemoShapes();
  s.draw();
}

/**
 * 创建动画演示用的四个形状：
 * - ball（绿色圆形）：用于 tween 位移+缩放 和序列动画
 * - box（蓝色圆角矩形）：用于 tween 位移+缩放
 * - fade-box（紫色正方形）：用于 opacity 淡入动画，初始 opacity=0
 * - bounce（红色圆形）：用于弹跳动画
 * 调用前会先清空 animLayer 的所有子节点。
 */
function createDemoShapes() {
  if (!animLayer) return;
  animLayer.removeChildren();

  // 圆形 — tween 半径 + 位置
  animLayer.add(
    new Circle({
      x: 100,
      y: 150,
      radius: 20,
      fill: 'rgba(166, 227, 161, 0.8)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
      name: 'ball',
    }),
  );

  // 矩形 — tween 位置 + 宽高
  animLayer.add(
    new Rect({
      x: 50,
      y: 300,
      width: 80,
      height: 60,
      fill: 'rgba(137, 180, 250, 0.8)',
      stroke: '#89b4fa',
      strokeWidth: 2,
      cornerRadius: 8,
      name: 'box',
    }),
  );

  // 矩形 — opacity 淡入
  animLayer.add(
    new Rect({
      x: 250,
      y: 100,
      width: 120,
      height: 120,
      fill: 'rgba(203, 166, 247, 0.8)',
      stroke: '#cba6f7',
      strokeWidth: 2,
      cornerRadius: 12,
      name: 'fade-box',
      opacity: 0,
    }),
  );

  // 圆形 — 弹跳
  animLayer.add(
    new Circle({
      x: 450,
      y: 400,
      radius: 30,
      fill: 'rgba(243, 139, 168, 0.8)',
      stroke: '#f38ba8',
      strokeWidth: 2,
      name: 'bounce',
    }),
  );
}

// ---------------------------------------------------------------------------
// 动画演示方法（由模板按钮触发）
// ---------------------------------------------------------------------------

/**
 * 停止所有动画并重置形状到初始位置。
 * 调用 animation.stopAll() 和每个 Animation 实例的 stop()，
 * 然后重建形状并重新渲染。
 */
function stopAll() {
  for (const a of runningAnims) a.stop();
  runningAnims = [];
  engine.animation.value?.stopAll();
  createDemoShapes();
  engine.render();
  statusText.value = '已停止，形状已重置';
}

/**
 * Tween 演示 —— 使用 tween 便捷方法对 Shape 属性执行缓动。
 * - ball：x 100->700, y 150 不变, radius 20->40（easeInOutCubic, 1200ms）
 * - box：x 50->600, y 300->280, width 80->160, height 60->120（easeOutBack, 1000ms）
 */
function demoTween() {
  const anim = engine.animation.value;
  if (!anim || !animLayer) return;
  anim.stopAll();

  const ball = animLayer.findOne('ball') as any;
  const box = animLayer.findOne('box') as any;
  if (!ball || !box) return;

  // 重置到初始位置
  ball.x(100).y(150).radius(20);
  box.x(50).y(300).width(80).height(60);

  const a1 = anim.tween(ball, { x: 700, y: 150, radius: 40 }, 1200, Easings.easeInOutCubic);
  const a2 = anim.tween(
    box,
    { x: 600, y: 280, width: 160, height: 120 },
    1000,
    Easings.easeOutBack,
  );

  runningAnims = [a1, a2];
  statusText.value = 'tween: 球移动+放大, 矩形移动+放大';
}

/**
 * 淡入演示 —— 使用 animate 通用方法 + onUpdate 回调实现 opacity 渐变。
 * fade-box 透明度从 0 渐变到 1（easeOutCubic, 800ms）。
 */
function demoEasings() {
  const anim = engine.animation.value;
  if (!anim || !animLayer) return;
  anim.stopAll();

  const fadeBox = animLayer.findOne('fade-box') as any;
  if (!fadeBox) return;

  fadeBox.opacity(0);
  const a = anim.animate({
    duration: 800,
    easing: Easings.easeOutCubic,
    onUpdate(p) {
      fadeBox.opacity(p);
    },
    onComplete() {
      statusText.value = '淡入完成！';
    },
  });
  runningAnims = [a];
  statusText.value = 'easeOutCubic 淡入动画';
}

/**
 * 弹跳演示 —— 使用 easeOutBounce 缓动函数实现球的弹跳效果。
 * bounce 圆形 y 坐标从 400 移动到 100（easeOutBounce, 1500ms）。
 */
function demoBounce() {
  const anim = engine.animation.value;
  if (!anim || !animLayer) return;
  anim.stopAll();

  const bounce = animLayer.findOne('bounce') as any;
  if (!bounce) return;

  bounce.y(400);
  const startY = 400;
  const targetY = 100;

  const a = anim.animate({
    duration: 1500,
    easing: Easings.easeOutBounce,
    onUpdate(p) {
      bounce.y(startY + (targetY - startY) * p);
    },
    onComplete() {
      statusText.value = '弹跳完成！';
    },
  });
  runningAnims = [a];
  statusText.value = 'easeOutBounce 弹跳动画';
}

/**
 * 序列动画演示 —— 通过 onComplete 回调链式执行三段动画：
 * 1. 移动（ball x: 100->500, easeInOutCubic, 600ms）
 * 2. 放大（ball radius: 20->50, easeOutBack, 400ms）
 * 3. 回弹（ball y: 150->70, easeOutElastic, 500ms）
 * 每段动画完成后再启动下一段，展示序列编排能力。
 */
function demoSequence() {
  const anim = engine.animation.value;
  if (!anim || !animLayer) return;

  // 停止旧动画，避免新旧冲突
  anim.stopAll();

  const ball = animLayer.findOne('ball') as any;
  if (!ball) return;

  // 重置位置
  ball.x(100).y(150).radius(20);
  engine.render();

  statusText.value = '序列动画：移动 → 放大 → 回弹';

  // 依次执行：先移动，再放大，再回弹
  const a1 = anim.animate({
    duration: 600,
    easing: Easings.easeInOutCubic,
    onUpdate(p) {
      ball.x(100 + 400 * p);
    },
    onComplete() {
      const a2 = anim.animate({
        duration: 400,
        easing: Easings.easeOutBack,
        onUpdate(p) {
          ball.radius(20 + 30 * p);
        },
        onComplete() {
          const a3 = anim.animate({
            duration: 500,
            easing: Easings.easeOutElastic,
            onUpdate(p) {
              ball.y(150 - 80 * p);
            },
            onComplete() {
              statusText.value = '序列动画完成！';
            },
          });
          runningAnims.push(a3);
        },
      });
      runningAnims.push(a2);
    },
  });
  runningAnims = [a1];
}

/** 组件卸载时停止所有运行中的动画，防止内存泄漏 */
onUnmounted(() => {
  runningAnims.forEach(a => a.stop());
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-3 p-5">
    <!-- 页面标题与说明文字 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 8 — 动画系统演示</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        AnimationManager · Easings · tween · 序列动画
      </p>
    </div>

    <!-- CanvasRenderer 画布渲染器：900x520，就绪后初始化引擎场景 -->
    <CanvasRenderer :width="900" :height="520" @ready="onReady" />

    <!-- 动画控制面板：Tween、淡入、弹跳、序列动画、停止重置 -->
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <button
        @click="demoTween"
        class="rounded bg-primary/20 px-3 py-1.5 text-primary transition-colors hover:bg-primary/30"
      >
        Tween
      </button>
      <button
        @click="demoEasings"
        class="rounded bg-primary/20 px-3 py-1.5 text-primary transition-colors hover:bg-primary/30"
      >
        淡入 (EaseOutCubic)
      </button>
      <button
        @click="demoBounce"
        class="rounded bg-primary/20 px-3 py-1.5 text-primary transition-colors hover:bg-primary/30"
      >
        弹跳 (EaseOutBounce)
      </button>
      <button
        @click="demoSequence"
        class="rounded bg-primary/20 px-3 py-1.5 text-primary transition-colors hover:bg-primary/30"
      >
        序列动画
      </button>
      <button
        @click="stopAll"
        class="rounded bg-destructive/20 px-3 py-1.5 text-destructive transition-colors hover:bg-destructive/30"
      >
        停止 + 重置
      </button>
    </div>

    <!-- 状态栏：显示当前动画状态或完成信息 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ statusText }}
    </div>
  </div>
</template>
