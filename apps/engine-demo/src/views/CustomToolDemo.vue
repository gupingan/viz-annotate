<script setup lang="ts">
/**
 * CustomToolDemo — 应用层自定义工具演示。
 *
 * 目的：验证 canvas-engine 的可扩展性，应用层可实现自定义绘图工具。
 *
 * 演示的引擎特性：
 * - **IInteractionTool 接口**：应用层实现 onMouseDown/onMouseMove/onMouseUp/cancel/drawPreview
 * - **自动接入 undo/redo**：自定义工具通过 shapeLayer.add() 创建的形状自动走命令链路
 * - **ShapeSerializer**：自定义工具创建的形状可正确导出/导入 JSON
 * - **SceneEvent**：自定义工具触发的形状变化正确发出 sceneChange 事件
 * - **drawPreview()**：工具在拖拽过程中绘制虚线预览（Canvas 2D API）
 *
 * 关键交互：
 * - 选择「五角星」工具，在画布上点击（固定大小）或拖拽（自定义大小）绘制五角星
 * - 使用内置工具（矩形/圆形/多边形）对比自定义工具的行为
 * - Ctrl+Z / Ctrl+Shift+Z 撤销/重做（包括自定义工具创建的形状）
 * - 导出所有形状为 JSON，清空后导入恢复
 */
import { ref } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import {
  Layer,
  Polygon,
  Rect,
  PointerTool,
  RectTool,
  CircleTool,
  PolygonTool,
  ShapeSerializer,
  registerDefaultTypes,
  type IInteractionTool,
  type ToolContext,
  type SceneEvent,
  type Shape,
  type Container,
} from '@viz-annotate/canvas-engine';

// ── 注册内置序列化类型 ──
/** 注册引擎内置形状的序列化/反序列化类型（Rect/Circle/Polygon 等） */
registerDefaultTypes();

// ═══════════════════════════════════════════════════════
// 自定义工具：StarTool — 点击拖拽绘制五角星（Polygon）
// ═══════════════════════════════════════════════════════

/**
 * 计算五角星的 10 个顶点坐标（5 个外顶点 + 5 个内顶点）。
 * 从顶部开始（Math.PI / 2），外半径和内半径交替使用。
 *
 * @param cx - 中心点 X 坐标
 * @param cy - 中心点 Y 坐标
 * @param outerR - 外半径（外顶点到中心的距离）
 * @param innerR - 内半径（内顶点到中心的距离）
 * @returns 10 个顶点的坐标数组
 */
function createStarPoints(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI / 2 + (i * Math.PI) / 5; // 从顶部开始
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push({ x: cx + r * Math.cos(angle), y: cy - r * Math.sin(angle) });
  }
  return pts;
}

/**
 * StarTool — 自定义五角星绘制工具。
 * 实现 IInteractionTool 接口，支持点击（固定大小）和拖拽（自定义大小）两种模式。
 * 创建的 Polygon 形状自动接入 undo/redo 链路。
 */
class StarTool implements IInteractionTool {
  readonly name = 'star';
  private _isDrawing = false;
  private _startPos = { x: 0, y: 0 };
  private _currentPos = { x: 0, y: 0 };
  private _shapeLayer: Layer;
  private _onComplete: ((pts: Array<{ x: number; y: number }>) => void) | null = null;

  constructor(shapeLayer: Layer, onComplete?: (pts: Array<{ x: number; y: number }>) => void) {
    this._shapeLayer = shapeLayer;
    this._onComplete = onComplete ?? null;
  }

  isActive(): boolean {
    return this._isDrawing;
  }

  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._startPos = { ...ctx.event.worldPos };
    this._currentPos = { ...ctx.event.worldPos };
    this._isDrawing = true;
    ctx.requestRender();
  }

  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._currentPos = { ...ctx.event.worldPos };
    ctx.requestRender();
  }

  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;

    const dx = this._currentPos.x - this._startPos.x;
    const dy = this._currentPos.y - this._startPos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < 5) {
      // 点击（非拖拽）→ 固定大小五角星
      const pts = createStarPoints(this._startPos.x, this._startPos.y, 40, 18);
      this._shapeLayer.add(
        new Polygon({
          points: pts,
          closed: true,
          fill: 'rgba(249, 226, 175, 0.6)',
          stroke: '#f9e2af',
          strokeWidth: 2,
          name: 'star',
        }),
      );
      this._onComplete?.(pts);
    } else {
      // 拖拽 → 以拖拽距离为外半径
      const cx = (this._startPos.x + this._currentPos.x) / 2;
      const cy = (this._startPos.y + this._currentPos.y) / 2;
      const outerR = dist / 2;
      const pts = createStarPoints(cx, cy, outerR, outerR * 0.4);
      this._shapeLayer.add(
        new Polygon({
          points: pts,
          closed: true,
          fill: 'rgba(249, 226, 175, 0.6)',
          stroke: '#f9e2af',
          strokeWidth: 2,
          name: 'star',
        }),
      );
      this._onComplete?.(pts);
    }
    ctx.requestRender();
  }

  cancel(): void {
    this._isDrawing = false;
  }

  /** 绘制拖拽预览 */
  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; offsetX: number; offsetY: number },
  ): void {
    if (!this._isDrawing) return;
    const { scale, offsetX, offsetY } = info;
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    const dx = this._currentPos.x - this._startPos.x;
    const dy = this._currentPos.y - this._startPos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    let pts: Array<{ x: number; y: number }>;
    if (dist < 5) {
      // pts = createStarPoints(this._startPos.x, this._startPos.y, 40, 18);
      pts = [];
    } else {
      const cx = (this._startPos.x + this._currentPos.x) / 2;
      const cy = (this._startPos.y + this._currentPos.y) / 2;
      const outerR = dist / 2;
      pts = createStarPoints(cx, cy, outerR, outerR * 0.4);
    }

    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(249, 226, 175, 0.8)';
    ctx.lineWidth = 2 / scale;
    ctx.setLineDash([4 / scale, 4 / scale]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

// ═══════════════════════════════════════════════════════
// Vue 组件
// ═══════════════════════════════════════════════════════

/** 引擎实例 — coupled 模式 */
const engine = useCanvasEngine({ pointerMode: 'coupled' });

/** 当前激活的工具名称 */
const activeTool = ref('pointer');

/** 状态提示文本 */
const statusText = ref('选择工具后在画布上操作，Ctrl+Z 撤销，Ctrl+Shift+Z 重做');

/** 撤销重做状态信息 */
const undoInfo = ref({ canUndo: false, canRedo: false });

/** 事件日志列表（最近操作记录） */
const eventLog = ref<string[]>([]);

/** 导出的 JSON 文本（ShapeSerializer 输出） */
const exportJson = ref('');

/** 事件日志最大条数 */
const maxLog = 20;

/** 向事件日志添加一条记录，超出 maxLog 时丢弃最早的记录 */
function log(msg: string) {
  eventLog.value.unshift(msg);
  if (eventLog.value.length > maxLog) eventLog.value.length = maxLog;
}

/** 形状图层引用 */
let shapeLayer: Layer | null = null;

/** 可用工具列表（指针 + 3 种内置工具 + 自定义五角星工具） */
const tools = [
  { name: 'pointer', label: '指针', icon: '🖱️' },
  { name: 'rectangle', label: '矩形', icon: '▭' },
  { name: 'circle', label: '圆形', icon: '○' },
  { name: 'polygon', label: '多边形', icon: '⬡' },
  { name: 'star', label: '五角星', icon: '⭐' },
];

/**
 * 画布就绪回调 — 初始化引擎、注册内置工具和自定义 StarTool、
 * 监听 sceneChange 事件、设置初始工具。
 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  const s = engine.stage.value;
  if (!s) return;

  shapeLayer = new Layer({ name: 'shapes' });
  s.add(shapeLayer);

  // 注册内置工具
  s.getToolManager().register(new PointerTool());
  s.getToolManager().register(
    new RectTool({
      shapeLayer,
      shapeConfig: () => ({ fill: 'rgba(137, 180, 250, 0.5)', stroke: '#89b4fa', strokeWidth: 2 }),
    }),
  );
  s.getToolManager().register(
    new CircleTool({
      shapeLayer,
      shapeConfig: () => ({ fill: 'rgba(166, 227, 161, 0.5)', stroke: '#a6e3a1', strokeWidth: 2 }),
    }),
  );
  s.getToolManager().register(
    new PolygonTool({
      shapeLayer,
      shapeConfig: () => ({ fill: 'rgba(243, 139, 168, 0.5)', stroke: '#f38ba8', strokeWidth: 2 }),
    }),
  );

  // 注册自定义工具
  s.getToolManager().register(
    new StarTool(shapeLayer, pts => {
      log(`⭐ 五角星创建 (${pts.length} 个顶点)`);
      refreshUndoInfo();
    }),
  );

  engine.setActiveTool('pointer');

  // 监听 sceneChange
  s.on('sceneChange', (e: any) => {
    const event = e.data as SceneEvent | undefined;
    if (!event) return;
    if (event.type === 'undo') {
      log(`↩ 撤销: ${event.detail.commandName}`);
      refreshUndoInfo();
    }
    if (event.type === 'redo') {
      log(`↪ 重做: ${event.detail.commandName}`);
      refreshUndoInfo();
    }
    if (event.type === 'shapeAdd') log(`➕ 添加 ${event.detail.shapeIds.length} 个形状`);
    if (event.type === 'shapeRemove') log(`🗑 删除 ${event.detail.shapeIds.length} 个形状`);
    if (event.type === 'shapeChange')
      log(`✏️ ${event.detail.changeType} [${event.detail.shapeIds.join(',')}]`);
  });

  s.draw();
}

/** 切换当前激活的绘图工具，更新状态提示 */
function switchTool(name: string) {
  activeTool.value = name;
  engine.setActiveTool(name);
  statusText.value = name === 'star' ? '⭐ 点击或拖拽绘制五角星' : `当前工具: ${name}`;
}

/** 刷新撤销重做状态信息 */
function refreshUndoInfo() {
  const um = engine.stage.value?.undoManager;
  if (!um) return;
  undoInfo.value = { canUndo: um.canUndo, canRedo: um.canRedo };
}

/** 执行撤销操作并刷新 UI */
function doUndo() {
  engine.stage.value?.undoManager.undo();
  engine.stage.value?.draw();
  refreshUndoInfo();
}
/** 执行重做操作并刷新 UI */
function doRedo() {
  engine.stage.value?.undoManager.redo();
  engine.stage.value?.draw();
  refreshUndoInfo();
}

// ── 导出/导入验证 ──
/**
 * 将图层中所有形状序列化为 JSON（ShapeSerializer.stringify）。
 * 验证自定义工具创建的形状能否正确序列化。
 */
function doExport() {
  if (!shapeLayer) return;
  const json = ShapeSerializer.stringify(shapeLayer.getChildren() as (Shape | Container)[], true);
  exportJson.value = json;
  log(`📤 导出 ${shapeLayer.getChildren().length} 个形状 (${json.length} 字符)`);
}

/**
 * 从 JSON 字符串反序列化形状并恢复到图层（ShapeSerializer.parse）。
 * 验证自定义工具创建的形状能否正确反序列化。
 */
function doImport() {
  if (!exportJson.value || !shapeLayer) return;
  try {
    const shapes = ShapeSerializer.parse(exportJson.value);
    // 清空现有形状
    shapeLayer.removeChildren();
    for (const s of shapes) shapeLayer.add(s);
    engine.stage.value?.draw();
    log(`📥 导入 ${shapes.length} 个形状成功`);
  } catch (err) {
    log(`❌ 导入失败: ${err}`);
  }
}
</script>

<template>
  <div class="flex h-full flex-col gap-3 p-4">
    <!-- 页面标题 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">CustomToolDemo — 自定义工具 + 撤销 + 导出</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        应用层实现 IInteractionTool · 自动接入 undo/redo · ShapeSerializer 导出/导入
      </p>
    </div>

    <!-- 工具栏：绘制工具（含自定义五角星）+ 撤销重做 + 导出/导入按钮 -->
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
        <button
          class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
          @click="doUndo"
          :disabled="!undoInfo.canUndo"
        >
          ↩ 撤销
        </button>
        <button
          class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
          @click="doRedo"
          :disabled="!undoInfo.canRedo"
        >
          ↪ 重做
        </button>
      </div>

      <div class="h-6 w-px bg-border" />

      <div class="flex gap-1">
        <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="doExport">
          📤 导出 JSON
        </button>
        <button
          class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
          @click="doImport"
          :disabled="!exportJson"
        >
          📥 导入
        </button>
      </div>
    </div>

    <!-- 状态提示 -->
    <div class="text-center text-xs text-foreground-muted">{{ statusText }}</div>

    <div class="flex min-h-0 flex-1 gap-3">
      <!-- 画布区域 -->
      <div class="flex-shrink-0 overflow-hidden rounded border border-border">
        <CanvasRenderer :width="700" :height="400" @ready="onReady" />
      </div>

      <!-- 右侧面板 -->
      <div class="flex min-w-[280px] flex-1 flex-col gap-3">
        <!-- 事件日志：显示 undo/redo、形状增删等操作记录 -->
        <div class="flex-1 rounded-md border border-border bg-elevated p-3">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs font-medium text-foreground-muted">事件日志</span>
            <span class="text-[10px] text-foreground-faint"
              >undo: {{ undoInfo.canUndo ? '✓' : '✗' }} redo:
              {{ undoInfo.canRedo ? '✓' : '✗' }}</span
            >
          </div>
          <div class="h-[180px] space-y-px overflow-auto font-mono text-[11px]">
            <div
              v-for="(entry, i) in eventLog"
              :key="i"
              class="rounded px-1 py-0.5 text-foreground-subtle hover:bg-surface"
            >
              {{ entry }}
            </div>
            <div v-if="eventLog.length === 0" class="py-6 text-center text-foreground-faint">
              操作触发事件…
            </div>
          </div>
        </div>

        <!-- 导出 JSON 预览：ShapeSerializer.stringify 输出 -->
        <div class="flex-1 rounded-md border border-border bg-elevated p-3">
          <div class="mb-2 text-xs font-medium text-foreground-muted">
            导出 JSON（ShapeSerializer）
          </div>
          <textarea
            v-model="exportJson"
            readonly
            class="h-[160px] w-full resize-none rounded border border-border bg-surface p-2 font-mono text-[10px] text-foreground-subtle"
            placeholder="点击「导出 JSON」查看序列化结果…"
          />
        </div>
      </div>
    </div>
  </div>
</template>
