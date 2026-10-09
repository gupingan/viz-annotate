<script setup lang="ts">
/**
 * EventDemo — 场景事件系统完整演示。
 *
 * 目的：验证 canvas-engine 的 SceneEvent 事件总线和 DOM 事件冒泡。
 *
 * 演示的引擎特性：
 * - **SceneEvent（11 种）**：shapeAdd / shapeRemove / shapeChange / group / ungroup /
 *   zIndexChange / vertexAdd / vertexRemove / undo / redo / hoverChange
 * - **DOM 事件冒泡**：mousedown / mouseup / mouseenter / mouseleave / click / dblclick / wheel
 * - **selectionChange 事件**：选中集变化通知
 * - **UndoManager**：撤销/重做操作
 * - **Layer 层级管理**：moveSelectedUp/Down
 * - **coupled PointerMode**：右键选中/拖拽，左键绘制
 *
 * 关键交互：
 * - 选择绘制工具在画布上创建/删除/移动形状，观察右侧事件日志
 * - 点击形状触发 DOM 事件（click/dblclick/mouseenter 等）
 * - 组合/拆分形状、调整层级触发对应 SceneEvent
 * - 撤销/重做操作触发 undo/redo 事件
 * - 可选显示 hoverChange 事件（高频，默认关闭）
 */
import { ref } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import {
  Layer,
  Rect,
  Circle,
  Polygon,
  PointerTool,
  RectTool,
  CircleTool,
  PolygonTool,
  type SceneEvent,
} from '@viz-annotate/canvas-engine';

const engine = useCanvasEngine({ pointerMode: 'coupled' });

/**
 * 事件日志列表。
 * 每条记录包含 id、时间戳、事件类型、描述信息和颜色标识。
 */
const eventLog = ref<{ id: number; time: string; type: string; msg: string; color: string }[]>([]);

/** 是否显示 hoverChange 事件（高频事件，默认关闭以减少噪音） */
const showHover = ref(false);

/** 事件日志最大条数 */
const maxLog = 120;

/** 日志自增 ID 计数器 */
let logId = 0;

/** SceneEvent 类型 -> 日志颜色映射（Catppuccin 配色） */
const EVENT_COLORS: Record<string, string> = {
  shapeAdd: '#a6e3a1',
  shapeRemove: '#f38ba8',
  shapeChange: '#89b4fa',
  group: '#cba6f7',
  ungroup: '#cba6f7',
  zIndexChange: '#f9e2af',
  vertexAdd: '#94e2d5',
  vertexRemove: '#fab387',
  undo: '#6c7086',
  redo: '#6c7086',
  hoverChange: '#585b70',
};

// ── DOM 事件日志（形状级交互：click / dblclick / mouseenter 等） ──
/** DOM 事件类型 -> 日志颜色映射 */
const DOM_COLORS: Record<string, string> = {
  mousedown: '#fab387',
  mouseup: '#fab387',
  mouseenter: '#a6e3a1',
  mouseleave: '#f38ba8',
  click: '#89b4fa',
  dblclick: '#cba6f7',
  wheel: '#f9e2af',
};

/**
 * 记录 DOM 级事件到日志。
 * 用于形状级交互事件（mousedown/mouseenter/click/dblclick 等）。
 *
 * @param eventType - DOM 事件类型名称
 * @param target - 触发事件的形状名称或描述
 */
function logDom(eventType: string, target: string) {
  const now = new Date();
  const time = `${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}.${now.getMilliseconds().toString().padStart(3, '0')}`;
  const color = DOM_COLORS[eventType] ?? '#cdd6f4';
  eventLog.value.unshift({ id: logId++, time, type: eventType, msg: target, color });
  if (eventLog.value.length > maxLog) eventLog.value.length = maxLog;
}

/**
 * 记录 SceneEvent 到日志。
 * 根据事件类型格式化不同的描述信息（如形状 ID、变化类型、命令名等）。
 * hoverChange 事件仅在 showHover 为 true 时记录。
 *
 * @param event - 场景事件对象
 */
function logSceneEvent(event: SceneEvent) {
  if (event.type === 'hoverChange' && !showHover.value) return;

  const now = new Date();
  const time = `${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}.${now.getMilliseconds().toString().padStart(3, '0')}`;
  const color = EVENT_COLORS[event.type] ?? '#cdd6f4';
  let msg = '';

  switch (event.type) {
    case 'shapeAdd':
      msg = `添加 ${event.detail.shapeIds.length} 个形状 [${event.detail.shapeIds.join(', ')}]`;
      break;
    case 'shapeRemove':
      msg = `删除 ${event.detail.shapeIds.length} 个形状 [${event.detail.shapeIds.join(', ')}]`;
      break;
    case 'shapeChange':
      msg = `${event.detail.changeType} → [${event.detail.shapeIds.join(', ')}]`;
      break;
    case 'group':
      msg = `组合 ${event.detail.childIds.length} 个 → group=${event.detail.groupId}`;
      break;
    case 'ungroup':
      msg = `拆分 group=${event.detail.groupId} → ${event.detail.childIds.length} 个`;
      break;
    case 'zIndexChange':
      msg = `层级变更 [${event.detail.shapeIds.join(', ')}]`;
      break;
    case 'vertexAdd':
      msg = `添加顶点 shape=${event.detail.shapeId} @${event.detail.index}`;
      break;
    case 'vertexRemove':
      msg = `删除顶点 shape=${event.detail.shapeId} @${event.detail.index}`;
      break;
    case 'undo':
      msg = `撤销 ← ${event.detail.commandName}`;
      break;
    case 'redo':
      msg = `重做 → ${event.detail.commandName}`;
      break;
    case 'hoverChange':
      if (!event.detail.shapeId) {
        msg = 'hover 离开';
      } else {
        const parts = [`shape=${event.detail.shapeId}`];
        if (event.detail.handleDirection) parts.push(`handle=${event.detail.handleDirection}`);
        if (event.detail.rotateHandle) parts.push('rotate-handle');
        if (event.detail.vertexIndex >= 0) parts.push(`vertex=${event.detail.vertexIndex}`);
        msg = parts.join(' ');
      }
      break;
  }

  eventLog.value.unshift({ id: logId++, time, type: event.type, msg, color });
  if (eventLog.value.length > maxLog) eventLog.value.length = maxLog;
}

// ── 颜色生成（绘制工具用） ──
/** 调色板循环索引 */
let colorIdx = 0;

/** 预设的 Catppuccin 调色板（fill + stroke + strokeWidth） */
const colors = [
  { fill: 'rgba(137, 180, 250, 0.5)', stroke: '#89b4fa', strokeWidth: 2 },
  { fill: 'rgba(166, 227, 161, 0.5)', stroke: '#a6e3a1', strokeWidth: 2 },
  { fill: 'rgba(243, 139, 168, 0.5)', stroke: '#f38ba8', strokeWidth: 2 },
  { fill: 'rgba(203, 166, 247, 0.5)', stroke: '#cba6f7', strokeWidth: 2 },
];
/** 按顺序返回下一个调色板颜色，循环使用 */
function nextColor() {
  return colors[colorIdx++ % colors.length]!;
}

/** 形状图层引用 */
let shapeLayer: Layer | null = null;

/** 已绑定 DOM 事件的形状 ID 集合，防止 undo 恢复时重复绑定 */
const boundShapes = new Set<string>();

/** 给单个形状绑定 DOM 事件监听（mousedown/mouseup/mouseenter/mouseleave/click/dblclick） */
function bindShapeListeners(shape: any) {
  const id = String(shape._id);
  if (boundShapes.has(id)) return;
  boundShapes.add(id);

  const name = shape.name?.() ?? id;
  shape.on('mousedown', () => logDom('mousedown', name));
  shape.on('mouseup', () => logDom('mouseup', name));
  shape.on('mouseenter', () => logDom('mouseenter', name));
  shape.on('mouseleave', () => logDom('mouseleave', name));
  shape.on('click', () => logDom('click', name));
  shape.on('dblclick', () => logDom('dblclick', name));
}

/** 给图层中所有现有形状绑定 DOM 事件（初始调用） */
function bindAllShapes() {
  if (!shapeLayer) return;
  for (const child of shapeLayer.children) {
    bindShapeListeners(child);
  }
}

/**
 * 画布就绪回调 — 初始化引擎、创建图层、注册工具、添加预置形状。
 * 绑定所有 DOM 事件和 SceneEvent 监听器。
 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  const s = engine.stage.value;
  if (!s) return;

  // 创建图层
  shapeLayer = new Layer({ name: 'shapes' });
  s.add(shapeLayer);

  // 注册工具
  s.getToolManager().register(new PointerTool());
  s.getToolManager().register(new RectTool({ shapeLayer, shapeConfig: () => nextColor() }));
  s.getToolManager().register(new CircleTool({ shapeLayer, shapeConfig: () => nextColor() }));
  s.getToolManager().register(new PolygonTool({ shapeLayer, shapeConfig: () => nextColor() }));
  engine.setActiveTool('pointer');

  // 预置形状（不要设 draggable，由 coupled 模式的 PointerMode 统一处理拖拽 + undo）
  shapeLayer.add(
    new Rect({
      x: 40,
      y: 40,
      width: 140,
      height: 90,
      fill: 'rgba(137, 180, 250, 0.5)',
      stroke: '#89b4fa',
      strokeWidth: 2,
      name: 'blue-rect',
    }),
    new Circle({
      x: 280,
      y: 85,
      radius: 50,
      fill: 'rgba(166, 227, 161, 0.5)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
      name: 'green-circle',
    }),
    new Polygon({
      points: [
        { x: 420, y: 40 },
        { x: 510, y: 60 },
        { x: 530, y: 150 },
        { x: 450, y: 170 },
        { x: 400, y: 110 },
      ],
      fill: 'rgba(243, 139, 168, 0.5)',
      stroke: '#f38ba8',
      strokeWidth: 2,
      name: 'pink-polygon',
    }),
    new Rect({
      x: 580,
      y: 50,
      width: 120,
      height: 80,
      fill: 'rgba(203, 166, 247, 0.5)',
      stroke: '#cba6f7',
      strokeWidth: 2,
      name: 'purple-rect',
    }),
  );
  bindAllShapes();

  // ── 冒泡验证 ──
  s.on('click', () => logDom('click [Stage bubble]', '—'));

  // ── wheel ──
  s.on('wheel', (e: any) => {
    logDom('wheel', `deltaY=${(e.evt as WheelEvent).deltaY.toFixed(0)}`);
  });

  // ── SceneEvent ──
  s.on('sceneChange', (e: any) => {
    const event = e.data as SceneEvent | undefined;
    if (!event) return;
    logSceneEvent(event);

    // shapeAdd 后给新形状绑定 DOM 事件（含 undo 恢复的形状）
    if (event.type === 'shapeAdd' && shapeLayer) {
      for (const id of event.detail.shapeIds) {
        const shape = shapeLayer.children.find(c => String((c as any)._id) === id);
        if (shape) bindShapeListeners(shape);
      }
    }
  });

  s.draw();
}

// ── 工具切换 ──
/** 当前激活的绘图工具名称 */
const activeTool = ref('pointer');

/** 可用工具列表 */
const tools = [
  { name: 'pointer', label: '指针', icon: '🖱️' },
  { name: 'rectangle', label: '矩形', icon: '▭' },
  { name: 'circle', label: '圆形', icon: '○' },
  { name: 'polygon', label: '多边形', icon: '⬡' },
];
/** 切换当前激活的绘图工具 */
function switchTool(name: string) {
  activeTool.value = name;
  engine.setActiveTool(name);
}

// ── 快捷操作 ──
/** 执行撤销操作并重绘画布 */
function doUndo() {
  engine.stage.value?.undoManager.undo();
  engine.stage.value?.draw();
}
/** 执行重做操作并重绘画布 */
function doRedo() {
  engine.stage.value?.undoManager.redo();
  engine.stage.value?.draw();
}
/**
 * 通过模拟 Ctrl+G 键盘事件触发组合（Group）操作。
 * 选中多个形状后调用。
 */
function doGroup() {
  engine.stage.value
    ?.getToolManager()
    .keyManager.handleKeyDown(
      new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', ctrlKey: true }),
      'window',
    );
  engine.stage.value?.draw();
}
/**
 * 通过模拟 Ctrl+Shift+G 键盘事件触发拆分（Ungroup）操作。
 * 选中已组合的形状后调用。
 */
function doUngroup() {
  engine.stage.value
    ?.getToolManager()
    .keyManager.handleKeyDown(
      new KeyboardEvent('keydown', { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true }),
      'window',
    );
  engine.stage.value?.draw();
}
/** 将选中形状在层级中上移一层 */
function doZIndexUp() {
  const s = engine.stage.value;
  if (!s || !shapeLayer) return;
  const sel = s.getSelectionManager();
  const nodes = shapeLayer.children.filter(c => sel.has(String((c as any)._id)));
  if (nodes.length > 0) shapeLayer.moveSelectedUp(nodes);
  s.draw();
}
/** 将选中形状在层级中下移一层 */
function doZIndexDown() {
  const s = engine.stage.value;
  if (!s || !shapeLayer) return;
  const sel = s.getSelectionManager();
  const nodes = shapeLayer.children.filter(c => sel.has(String((c as any)._id)));
  if (nodes.length > 0) shapeLayer.moveSelectedDown(nodes);
  s.draw();
}
/** 清空事件日志 */
function clearLog() {
  eventLog.value = [];
}
</script>

<template>
  <div class="flex h-full flex-col gap-3 p-4">
    <!-- 页面标题：事件系统概述 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">SceneEvent — 场景事件系统</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        11 种事件 · shapeAdd · shapeRemove · shapeChange · group · ungroup · zIndexChange ·
        vertexAdd · vertexRemove · undo · redo · hoverChange
      </p>
    </div>

    <!-- 工具栏：绘制工具 + 组合/拆分 + 层级调整 + 撤销重做 + hoverChange 开关 + 清空日志 -->
    <div class="flex flex-wrap items-center justify-center gap-2">
      <div class="flex gap-1 rounded border border-border p-1">
        <button
          v-for="t in tools"
          :key="t.name"
          :class="[
            'rounded px-2 py-1 text-xs transition',
            activeTool === t.name ? 'bg-primary text-black' : 'hover:bg-elevated',
          ]"
          @click="switchTool(t.name)"
        >
          {{ t.icon }} {{ t.label }}
        </button>
      </div>

      <div class="h-6 w-px bg-border" />

      <div class="flex gap-1">
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doGroup">
          🔗 组合
        </button>
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doUngroup">
          🔓 拆分
        </button>
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doZIndexUp">
          ⬆ 上移
        </button>
        <button
          class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
          @click="doZIndexDown"
        >
          ⬇ 下移
        </button>
      </div>

      <div class="h-6 w-px bg-border" />

      <div class="flex gap-1">
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doUndo">
          ↩ 撤销
        </button>
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doRedo">
          ↪ 重做
        </button>
      </div>

      <div class="h-6 w-px bg-border" />

      <label class="flex items-center gap-1 text-xs text-foreground-muted">
        <input v-model="showHover" type="checkbox" class="accent-primary" />
        显示 hoverChange
      </label>

      <button
        class="rounded bg-elevated px-2 py-1 text-xs text-foreground-muted hover:bg-surface"
        @click="clearLog"
      >
        🗑 清空
      </button>
    </div>

    <!-- 操作提示：各种操作对应的事件类型 -->
    <div class="flex flex-wrap justify-center gap-3 text-[10px] text-foreground-muted">
      <span>🖱 拖拽/缩放/旋转 → <b class="text-[#89b4fa]">shapeChange</b></span>
      <span>✏️ 绘制形状 → <b class="text-[#a6e3a1]">shapeAdd</b></span>
      <span>⌫ 删除 → <b class="text-[#f38ba8]">shapeRemove</b></span>
      <span>🔗 组合 → <b class="text-[#cba6f7]">group</b></span>
      <span>⬆⬇ 层级 → <b class="text-[#f9e2af]">zIndexChange</b></span>
      <span>↩↪ 撤销重做 → <b class="text-[#6c7086]">undo/redo</b></span>
    </div>

    <div class="flex min-h-0 flex-1 gap-3">
      <!-- 画布区域 -->
      <div class="flex-shrink-0 overflow-hidden rounded border border-border">
        <CanvasRenderer :width="800" :height="460" @ready="onReady" />
      </div>

      <!-- 事件日志面板：实时显示 SceneEvent 和 DOM 事件 -->
      <div class="min-w-[300px] flex-1 rounded-md border border-border bg-elevated p-3">
        <div class="mb-2 flex items-center justify-between">
          <span class="text-xs font-medium text-foreground-muted">事件日志</span>
          <span class="text-[10px] text-foreground-faint">{{ eventLog.length }} 条</span>
        </div>
        <div class="h-[400px] space-y-px overflow-auto font-mono text-[11px]">
          <div
            v-for="entry in eventLog"
            :key="entry.id"
            class="flex gap-2 rounded px-1.5 py-0.5 hover:bg-surface"
          >
            <span class="w-16 flex-shrink-0 text-right text-foreground-faint">{{
              entry.time
            }}</span>
            <span
              class="w-40 flex-shrink-0 truncate font-semibold"
              :style="{ color: entry.color }"
              >{{ entry.type }}</span
            >
            <span class="min-w-0 flex-1 truncate text-foreground-subtle">{{ entry.msg }}</span>
          </div>
          <div v-if="eventLog.length === 0" class="py-12 text-center text-foreground-faint">
            操作画布触发事件…
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
