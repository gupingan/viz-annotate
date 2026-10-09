<script setup lang="ts">
/**
 * ToolDemo — 工具系统全面演示（Phase 6/7 Vue 桥接）。
 *
 * 目的：展示 canvas-engine 的完整工具系统，包括 14 种内置绘图工具。
 *
 * 演示的引擎特性：
 * - **useCanvasEngine + CanvasRenderer**：Vue 响应式桥接层，指针事件自动绑定
 * - **coupled PointerMode**：左键触发工具绘制，右键/中键平移画布
 * - **ToolOptions 模式**：通过 shapeLayer + shapeConfig 自动创建形状，无需手动管理
 * - **14 种内置工具**：Pointer / Rect / Point / Line / Circle / Ellipse / Polygon /
 *   FixedRect / OBB / FixedOBB / LineOBB / PoseRect / Order / Text
 * - **onComplete 回调**：工具绘制完成后通知应用层
 * - **Tool.setConfig()**：运行时动态更新工具参数（如 FixedRect 尺寸、FixedOBB 角度）
 *
 * 关键交互：
 * - 点击工具栏切换工具，在画布上左键绘制
 * - FixedRect / FixedOBB / LineOBB 可通过输入框实时调整宽度/高度/角度
 * - OrderTool 可设置起始序号
 * - TextTool 弹出 prompt 输入文本内容
 */
import { ref, watch } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import {
  Layer,
  Rect,
  PointerTool,
  RectTool,
  PointTool,
  LineTool,
  CircleTool,
  EllipseTool,
  PolygonTool,
  FixedRectTool,
  OBBTool,
  FixedOBBTool,
  LineOBBTool,
  PoseRectTool,
  OrderTool,
  TextTool,
} from '@viz-annotate/canvas-engine';

/** 当前激活的工具名称 */
const activeTool = ref('pointer');

/** 底部状态栏显示文本，随工具切换和绘制完成更新 */
const statusText = ref('选择工具后在画布上操作');

/** 引擎实例 — coupled 模式（左键工具、右键平移） */
const engine = useCanvasEngine({ pointerMode: 'coupled' });

/** 形状图层引用，工具绘制的形状将添加到此层 */
let shapeLayer: InstanceType<typeof Layer> | null = null;

// 工具配置 ── 固定尺寸工具的参数
/** FixedRect / FixedOBB / LineOBB 的宽度（像素） */
const fixedWidth = ref(120);

/** FixedRect / FixedOBB / LineOBB 的高度（像素） */
const fixedHeight = ref(80);

/** FixedOBB 的旋转角度（度） */
const fixedAngle = ref(30);

/** OrderTool 的下一个序号值 */
const nextOrderNumber = ref(1);

// 形状颜色计数器
/** 调色板循环索引 */
let colorIdx = 0;

/** 预设的 Catppuccin 调色板（fill + stroke），7 色循环使用 */
const colors = [
  { fill: 'rgba(137, 180, 250, 0.6)', stroke: '#89b4fa' },
  { fill: 'rgba(166, 227, 161, 0.6)', stroke: '#a6e3a1' },
  { fill: 'rgba(243, 139, 168, 0.6)', stroke: '#f38ba8' },
  { fill: 'rgba(203, 166, 247, 0.6)', stroke: '#cba6f7' },
  { fill: 'rgba(249, 226, 175, 0.6)', stroke: '#f9e2af' },
  { fill: 'rgba(148, 226, 213, 0.6)', stroke: '#94e2d5' },
  { fill: 'rgba(137, 220, 235, 0.6)', stroke: '#89dceb' },
];
/**
 * 按顺序返回下一个调色板颜色，循环使用。
 * 每次调用 colorIdx 递增，取模后从 colors 数组中选取。
 */
function nextColor() {
  const c = colors[colorIdx % colors.length]!;
  colorIdx++;
  return c;
}

// ---------------------------------------------------------------------------
// 画布就绪 → 构建场景
// ---------------------------------------------------------------------------

/**
 * 画布就绪回调 — 初始化引擎并构建场景。
 * 创建棋盘格背景层和形状层，注册全部 14 种绘图工具，
 * 设置 onComplete 回调，激活默认 pointer 工具。
 *
 * @param container - CanvasRenderer 挂载的 DOM 容器
 */
function onReady(container: HTMLDivElement) {
  engine.init(container);
  const s = engine.stage.value!;
  if (!s) return;

  // 背景
  const bgLayer = new Layer({ name: 'bg', listening: false });
  for (let x = 0; x < 900; x += 50) {
    for (let y = 0; y < 520; y += 50) {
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
  s.add(bgLayer);

  // 形状层
  shapeLayer = new Layer({ name: 'shapes' });
  s.add(shapeLayer);

  // 注册工具（per-tool ToolOptions 模式）
  const shapeCfg = () => {
    const c = nextColor();
    return { fill: c.fill, stroke: c.stroke, strokeWidth: 2 };
  };

  const tools = [
    new PointerTool(),
    new RectTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'rect', cornerRadius: 10 }),
    }),
    new PointTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), radius: 6, name: 'point' }),
    }),
    new LineTool({
      shapeLayer,
      shapeConfig: () => ({ stroke: '#89dceb', strokeWidth: 3, name: 'line' }),
    }),
    new CircleTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'circle' }),
    }),
    new EllipseTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'ellipse' }),
    }),
    new PolygonTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'polygon' }),
    }),
    new FixedRectTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'fixed-rect' }),
    }),
    new OBBTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'obb' }),
    }),
    new FixedOBBTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'fixed-obb' }),
    }),
    new LineOBBTool({
      shapeLayer,
      shapeConfig: () => ({ ...shapeCfg(), name: 'line-obb' }),
    }),
    new PoseRectTool({
      shapeLayer,
      shapeConfig: () => ({
        fill: 'rgba(137, 180, 250, 0.3)',
        stroke: '#89b4fa',
        strokeWidth: 2,
        name: 'pose-bbox',
      }),
      keypointConfig: i => ({
        radius: 6,
        fill: colors[i % colors.length]!.fill.replace('0.6', '0.9'),
        stroke: '#fff',
        strokeWidth: 1.5,
        name: i + ' ' + 'pose-kp',
        showTooltip: true,
      }),
    }),
    new OrderTool({
      shapeLayer,
      shapeConfig: () => ({
        fill: '#89b4fa',
        stroke: '#74c7ec',
        strokeWidth: 2,
        textColor: '#fff',
        name: 'order',
      }),
    }),
    new TextTool({
      shapeLayer,
      shapeConfig: () => ({ fill: '#cdd6f4', fontSize: 14, fontFamily: 'system-ui', name: 'text' }),
    }),
  ];
  for (const t of tools) engine.registerTool(t.name, t);

  // 工具 onComplete 回调（仅更新状态文本，形状由 ToolOptions 自动创建）
  setupToolCallbacks();

  // 默认工具
  engine.setActiveTool('pointer');
}

// ---------------------------------------------------------------------------
// 工具回调
// ---------------------------------------------------------------------------

/**
 * 为每种绘图工具设置 onComplete 回调。
 * 形状由 ToolOptions（shapeLayer + shapeConfig）自动创建，
 * 此处仅负责更新状态栏文本显示绘制结果信息。
 */
function setupToolCallbacks() {
  const s = engine.stage.value!;
  const toolMgr = s.getToolManager();

  // 已通过 ToolOptions 自动创建形状，此处仅更新状态文本

  const point = toolMgr.getTool('point') as PointTool;
  point.onComplete = (x, y) => {
    statusText.value = `✓ 放置点 (${x.toFixed(0)}, ${y.toFixed(0)})`;
  };

  const line = toolMgr.getTool('line') as LineTool;
  line.onComplete = () => {
    statusText.value = `✓ 创建线段`;
  };

  const circle = toolMgr.getTool('circle') as CircleTool;
  circle.onComplete = (_cx, _cy, r) => {
    statusText.value = `✓ 创建圆 r=${r.toFixed(0)}`;
  };

  const ellipse = toolMgr.getTool('ellipse') as EllipseTool;
  ellipse.onComplete = (_cx, _cy, rx, ry) => {
    statusText.value = `✓ 创建椭圆 ${rx.toFixed(0)}×${ry.toFixed(0)}`;
  };

  const polygon = toolMgr.getTool('polygon') as PolygonTool;
  polygon.onComplete = pts => {
    statusText.value = `✓ 创建多边形 ${pts.length} 点`;
  };

  const fixedRect = toolMgr.getTool('fixed_rect') as FixedRectTool;
  fixedRect.onComplete = (_x, _y, w, h) => {
    statusText.value = `✓ 固定矩形 ${w}×${h}`;
  };

  const obb = toolMgr.getTool('obb') as OBBTool;
  obb.onComplete = (_pts, _cx, _cy, w, h) => {
    statusText.value = `✓ OBB ${w.toFixed(0)}×${h.toFixed(0)}`;
  };

  const fixedObb = toolMgr.getTool('fixed_obb') as FixedOBBTool;
  fixedObb.onComplete = () => {
    statusText.value = `✓ 固定 OBB (角度=${fixedAngle.value}°)`;
  };

  const lineObb = toolMgr.getTool('line_obb') as LineOBBTool;
  lineObb.onComplete = () => {
    statusText.value = `✓ Line-OBB`;
  };

  const pose = toolMgr.getTool('pose') as PoseRectTool;
  pose.onComplete = group => {
    const pts = group.getChildren().filter(c => c.className === 'Point');
    statusText.value = `✓ Pose bbox + ${pts.length} 关键点`;
  };

  const order = toolMgr.getTool('order') as OrderTool;
  order.onComplete = (_x, _y, num) => {
    statusText.value = `✓ 序号 #${num}`;
  };
  order.onNumberChange = num => {
    nextOrderNumber.value = num;
  };

  const text = toolMgr.getTool('text') as TextTool;
  text.onRequestInput = (_x, _y, onSave) => {
    const input = prompt('输入文本:');
    if (input !== null) onSave(input);
  };
  text.onComplete = (_x, _y, content) => {
    statusText.value = `✓ 文本 "${content}"`;
  };
}

// ---------------------------------------------------------------------------
// 工具切换
// ---------------------------------------------------------------------------

/**
 * 切换当前激活的绘图工具。
 * 根据工具名称构建运行时配置（如 FixedRect 的宽高、FixedOBB 的角度），
 * 调用 engine.setActiveTool() 激活工具，同步 UI 状态。
 *
 * @param name - 工具名称（与注册时的 key 对应）
 */
function switchTool(name: string) {
  // 更新配置
  const config: Record<string, unknown> = {};
  if (name === 'fixed_rect') {
    config.width = fixedWidth.value;
    config.height = fixedHeight.value;
    config.anchor = 'center';
  } else if (name === 'fixed_obb') {
    config.width = fixedWidth.value;
    config.height = fixedHeight.value;
    config.angle = fixedAngle.value;
    config.anchor = 'center';
  } else if (name === 'line_obb') {
    config.height = fixedHeight.value;
    config.axisPosition = 'center';
  }
  engine.setActiveTool(name, config);
  activeTool.value = name;
  // 切换到序号工具时同步当前序号
  if (name === 'order') {
    const order = engine.stage.value?.getToolManager().getTool('order') as OrderTool | undefined;
    if (order) nextOrderNumber.value = order.nextNumber;
  }
  statusText.value = `工具: ${name}`;
}

// 工具配置实时更新
/**
 * 实时更新当前工具的配置参数。
 * 当 FixedRect / FixedOBB / LineOBB 的宽高/角度滑块变化时调用，
 * 通过 Tool.setConfig() 将新参数应用到活跃工具。
 */
function updateToolConfig() {
  const s = engine.stage.value;
  if (!s) return;
  const tool = s.getToolManager().getTool(activeTool.value);
  if (!tool?.setConfig) return;
  const config: Record<string, unknown> = {};
  if (activeTool.value === 'fixed_rect') {
    config.width = fixedWidth.value;
    config.height = fixedHeight.value;
    config.anchor = 'center';
  } else if (activeTool.value === 'fixed_obb') {
    config.width = fixedWidth.value;
    config.height = fixedHeight.value;
    config.angle = fixedAngle.value;
    config.anchor = 'center';
  } else if (activeTool.value === 'line_obb') {
    config.height = fixedHeight.value;
    config.axisPosition = 'center';
  }
  tool.setConfig(config);
}

/** 监听固定尺寸参数变化，实时同步到当前活跃工具 */
watch([fixedWidth, fixedHeight, fixedAngle], updateToolConfig);

// 序号工具：输入框 → OrderTool.nextNumber
/** 监听序号输入框变化，同步到 OrderTool.nextNumber */
watch(nextOrderNumber, val => {
  const s = engine.stage.value;
  if (!s) return;
  const order = s.getToolManager().getTool('order') as OrderTool | undefined;
  if (order) order.nextNumber = val;
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-3 p-5">
    <!-- 页面标题 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">Phase 6/7 — Vue 桥接 + 工具系统</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        14 种工具可切换 · useCanvasEngine + CanvasRenderer · 左键绘制 · 右键/中键平移
      </p>
    </div>

    <!-- 工具栏：14 种工具切换按钮 -->
    <div class="flex flex-wrap items-center gap-1.5 text-xs">
      <button
        v-for="tool in [
          { name: 'pointer', label: 'Pointer' },
          { name: 'rectangle', label: 'Rect' },
          { name: 'point', label: 'Point' },
          { name: 'line', label: 'Line' },
          { name: 'circle', label: 'Circle' },
          { name: 'ellipse', label: 'Ellipse' },
          { name: 'polygon', label: 'Polygon' },
          { name: 'fixed_rect', label: 'FixedRect' },
          { name: 'obb', label: 'OBB' },
          { name: 'fixed_obb', label: 'FixedOBB' },
          { name: 'line_obb', label: 'LineOBB' },
          { name: 'pose', label: 'Pose' },
          { name: 'order', label: 'Order' },
          { name: 'text', label: 'Text' },
        ]"
        :key="tool.name"
        @click="switchTool(tool.name)"
        class="rounded px-2.5 py-1 transition-colors"
        :class="
          activeTool === tool.name
            ? 'bg-primary text-primary-foreground'
            : 'bg-elevated hover:bg-hover'
        "
      >
        {{ tool.label }}
      </button>
    </div>

    <!-- 固定尺寸配置面板：FixedRect / FixedOBB / LineOBB 的宽高角度参数 -->
    <div
      v-if="['fixed_rect', 'fixed_obb', 'line_obb'].includes(activeTool)"
      class="flex items-center gap-3 text-xs"
    >
      <label v-if="activeTool !== 'line_obb'" class="flex items-center gap-1.5">
        <span class="text-foreground-muted">W</span>
        <input
          type="number"
          v-model.number="fixedWidth"
          min="10"
          max="500"
          class="w-16 rounded border border-border bg-elevated px-2 py-0.5 text-center"
        />
      </label>
      <label class="flex items-center gap-1.5">
        <span class="text-foreground-muted">H</span>
        <input
          type="number"
          v-model.number="fixedHeight"
          min="10"
          max="500"
          class="w-16 rounded border border-border bg-elevated px-2 py-0.5 text-center"
        />
      </label>
      <label v-if="activeTool === 'fixed_obb'" class="flex items-center gap-1.5">
        <span class="text-foreground-muted">角度</span>
        <input
          type="range"
          v-model.number="fixedAngle"
          :min="0"
          :max="360"
          class="w-24 accent-primary"
        />
        <span class="w-8 text-right font-mono">{{ fixedAngle }}°</span>
      </label>
      <span v-if="activeTool === 'line_obb'" class="italic text-foreground-muted"
        >宽度 = 绘制线长度</span
      >
    </div>

    <!-- 序号配置面板：OrderTool 的起始序号输入 -->
    <div v-if="activeTool === 'order'" class="flex items-center gap-3 text-xs">
      <label class="flex items-center gap-1.5">
        <span class="text-foreground-muted">序号</span>
        <input
          type="number"
          v-model.number="nextOrderNumber"
          min="1"
          class="w-16 rounded border border-border bg-elevated px-2 py-0.5 text-center"
        />
      </label>
    </div>

    <!-- 画布区域 -->
    <CanvasRenderer :width="900" :height="520" @ready="onReady" />

    <!-- 状态栏：显示当前工具名称和绘制完成信息 -->
    <div class="rounded-md bg-elevated px-3 py-1.5 font-mono text-xs text-foreground-muted">
      {{ statusText }}
    </div>
  </div>
</template>
