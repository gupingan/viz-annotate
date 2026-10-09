<script setup lang="ts">
/**
 * LayoutDemo — 对齐/分布 + 吸附 + 网格 + 标尺综合演示。
 *
 * 目的：验证 canvas-engine 的布局辅助能力。
 *
 * 演示的引擎特性：
 * - **AlignmentManager**：多形状对齐（左/中/右/上/中/下）和等距分布（水平/垂直），自动接入 undo 链路
 * - **SnapManager**：网格吸附 + 形状边缘吸附，拖拽时自动显示参考线
 * - **drawGrid() + Stage.postRender**：在画布上绘制网格背景
 * - **CanvasRenderer ruler-config**：Vue DOM overlay 标尺（不参与场景图）
 * - **标尺鼠标指示线**：鼠标在画布上移动时，水平/垂直标尺同步指示线与刻度值
 * - **coupled PointerMode**：右键拖拽移动形状，自动记录 undo
 *
 * 关键交互：
 * - 选择绘制工具创建形状，或使用预置形状
 * - Ctrl+点击或框选多选形状，然后点击对齐/分布按钮
 * - 开关网格/吸附，调整网格间距和标尺样式
 * - 拖拽形状时自动吸附网格和边缘，显示对齐参考线
 * - 鼠标在画布上移动，标尺显示指示线和当前坐标刻度值
 */
import { ref, computed, reactive } from 'vue';
import {
  useCanvasEngine,
  CanvasRenderer,
  RULER_INDICATOR_COLOR,
  RULER_LINE_COLOR,
  type RulerConfig,
} from '@viz-annotate/canvas-vue';
import {
  Layer,
  Rect,
  Circle,
  PointerTool,
  RectTool,
  CircleTool,
  AlignmentManager,
  drawGrid,
  registerDefaultTypes,
  type AlignMode,
  type SceneEvent,
} from '@viz-annotate/canvas-engine';

registerDefaultTypes();

const engine = useCanvasEngine({ pointerMode: 'coupled' });

// ── 状态 ──
/** 当前激活的绘图工具名称 */
const activeTool = ref('pointer');

/** 是否显示网格背景 */
const showGrid = ref(true);

/** 网格单元格边长（像素） */
const gridSize = ref(20);

/** 是否启用拖拽吸附（网格 + 形状边缘） */
const snapEnabled = ref(true);

/** 是否显示标尺 */
const showRuler = ref(true);

// ── 标尺配置 ──
/** 标尺宽度/高度（像素） */
const rulerSize = ref(24);

/** 标尺刻度间距（像素） */
const rulerStep = ref(50);

/** 标尺刻度数字字号 */
const rulerFontSize = ref('8px');

/** 标尺文字字体族 */
const rulerFontFamily = ref('monospace');

/** 是否显示鼠标指示线（默认开启） */
const indicatorEnabled = ref(true);

/** 颜色字段 */
type ColorKey = 'background' | 'text' | 'border' | 'tick' | 'indicator';

/**
 * 颜色配置项。
 *
 * `input[type=color]` 只认 #rrggbb：空值喂进去浏览器就画成黑色，而这里的默认值
 * 多数不是不透明色（透明、跟随主题、带透明度），所以四个拾色器会清一色显示黑色，
 * 看不出标尺实际在用什么颜色。
 *
 * 因此把「实际画出来的 CSS 颜色」和「取色器的起始色」拆开：色板永远显示生效值，
 * 取色器只负责写覆盖值；未覆盖时旁边标「默认」，✕ 号则退回默认。
 */
interface ColorField {
  key: ColorKey;
  label: string;
  /** 未覆盖时标尺实际画出的颜色 */
  css: string;
  /** 取色器弹窗的起始色，必须是 #rrggbb；和 css 的差别只在弹窗里可见 */
  seed: string;
  /** 未覆盖时的说明（悬浮色板可见） */
  hint: string;
}

/** 颜色覆盖值，空字符串 = 用默认 */
const colors = reactive<Record<ColorKey, string>>({
  background: '',
  text: '',
  border: '',
  tick: '',
  indicator: '',
});

const colorFields: ColorField[] = [
  { key: 'background', label: '背景', css: 'transparent', seed: '#1e1e2e', hint: '默认：透明' },
  {
    key: 'text',
    label: '文字色',
    css: 'var(--foreground-color)',
    seed: '#e8e9f1',
    hint: '默认：跟随主题',
  },
  {
    key: 'border',
    label: '外框',
    css: RULER_LINE_COLOR,
    seed: '#313244',
    hint: '默认：主题边框色',
  },
  {
    key: 'tick',
    label: '刻度线',
    css: RULER_LINE_COLOR,
    seed: '#313244',
    hint: '默认：主题边框色',
  },
  {
    key: 'indicator',
    label: '指示色',
    css: RULER_INDICATOR_COLOR,
    seed: RULER_INDICATOR_COLOR,
    hint: `默认：${RULER_INDICATOR_COLOR}`,
  },
];

/** 取色器写入覆盖值；只能给 #rrggbb，覆盖后就不再走默认 */
function onColorInput(key: ColorKey, e: Event) {
  colors[key] = (e.target as HTMLInputElement).value;
}

/**
 * 计算标尺配置对象。
 * 仅当 showRuler 为 true 时返回配置，否则返回 undefined（隐藏标尺）。
 * 未覆盖的颜色/字体使用 CanvasRenderer 的默认值。
 */
const rulerConfig = computed<RulerConfig | undefined>(() => {
  if (!showRuler.value) return undefined;
  const cfg: RulerConfig = { size: rulerSize.value, step: rulerStep.value };
  if (colors.background) cfg.background = colors.background;
  if (rulerFontSize.value) cfg.fontSize = rulerFontSize.value;
  if (colors.text) cfg.color = colors.text;
  if (rulerFontFamily.value) cfg.fontFamily = rulerFontFamily.value;
  if (colors.border) cfg.borderColor = colors.border;
  if (colors.tick) cfg.tickColor = colors.tick;
  cfg.indicator = { enabled: indicatorEnabled.value };
  if (colors.indicator) cfg.indicator.color = colors.indicator;
  return cfg;
});
/** 状态提示文本 */
const statusText = ref('');

/** 事件日志列表（最近操作记录） */
const eventLog = ref<string[]>([]);

/** 事件日志最大条数 */
const maxLog = 15;

/** 向事件日志添加一条记录，超出 maxLog 时丢弃最早的记录 */
function log(msg: string) {
  eventLog.value.unshift(msg);
  if (eventLog.value.length > maxLog) eventLog.value.length = maxLog;
}

let shapeLayer: Layer | null = null;

/** 可用绘图工具列表 */
const tools = [
  { name: 'pointer', label: '指针', icon: '🖱️' },
  { name: 'rectangle', label: '矩形', icon: '▭' },
  { name: 'circle', label: '圆形', icon: '○' },
];

/** 对齐/分布模式列表（6 种对齐 + 2 种等距分布） */
const alignModes: { mode: AlignMode; icon: string; label: string }[] = [
  { mode: 'left', icon: '⇤', label: '左对齐' },
  { mode: 'center', icon: '⇔', label: '水平居中' },
  { mode: 'right', icon: '⇥', label: '右对齐' },
  { mode: 'top', icon: '⤒', label: '顶对齐' },
  { mode: 'middle', icon: '⇕', label: '垂直居中' },
  { mode: 'bottom', icon: '⤓', label: '底对齐' },
  { mode: 'distribute-h', icon: 'H', label: '水平等距' },
  { mode: 'distribute-v', icon: 'V', label: '垂直等距' },
];

// ── 初始化 ──
/**
 * 画布就绪回调 — 初始化引擎、注册工具、配置吸附/网格、添加预置形状。
 * 同时监听 sceneChange 事件记录操作日志。
 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  const s = engine.stage.value;
  if (!s) return;

  shapeLayer = new Layer({ name: 'shapes' });
  s.add(shapeLayer);

  // 注册工具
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
  engine.setActiveTool('pointer');

  // 吸附
  s.snapManager.setConfig({
    enabled: snapEnabled.value,
    gridSize: gridSize.value,
    gridSnap: true,
    edgeSnap: true,
  });

  // 网格 postRender
  updateGridRender(s);

  // 预置形状
  shapeLayer.add(
    new Rect({
      x: 60,
      y: 80,
      width: 100,
      height: 60,
      fill: 'rgba(137, 180, 250, 0.5)',
      stroke: '#89b4fa',
      strokeWidth: 2,
      name: 'rect-1',
    }),
    new Rect({
      x: 200,
      y: 120,
      width: 80,
      height: 60,
      fill: 'rgba(166, 227, 161, 0.5)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
      name: 'rect-2',
    }),
    new Circle({
      x: 400,
      y: 110,
      radius: 40,
      fill: 'rgba(243, 139, 168, 0.5)',
      stroke: '#f38ba8',
      strokeWidth: 2,
      name: 'circle-1',
    }),
    new Rect({
      x: 500,
      y: 80,
      width: 120,
      height: 70,
      fill: 'rgba(203, 166, 247, 0.5)',
      stroke: '#cba6f7',
      strokeWidth: 2,
      name: 'rect-3',
    }),
    new Rect({
      x: 150,
      y: 240,
      width: 90,
      height: 50,
      fill: 'rgba(249, 226, 175, 0.5)',
      stroke: '#f9e2af',
      strokeWidth: 2,
      name: 'rect-4',
    }),
  );

  // 监听鼠标位置
  s.on('sceneChange', (e: any) => {
    const event = e.data as SceneEvent | undefined;
    if (!event) return;
    if (event.type === 'shapeChange') log(`✏️ ${event.detail.changeType}`);
    if (event.type === 'shapeAdd') log(`➕ 添加形状`);
    if (event.type === 'shapeRemove') log(`🗑 删除`);
    if (event.type === 'undo') log(`↩ 撤销: ${event.detail.commandName}`);
    if (event.type === 'redo') log(`↪ 重做: ${event.detail.commandName}`);
  });

  s.draw();
}

/**
 * 更新网格背景渲染。
 * 启用时通过 Stage.postRender 钩子在画布上绘制网格；
 * 禁用时移除钩子并重新绘制。
 */
function updateGridRender(s: any) {
  if (showGrid.value) {
    const pr = s.sceneCanvas.pixelRatio;
    s.postRender = (ctx: any, vp: any) => {
      drawGrid(ctx, vp, s.width(), s.height(), { gridSize: gridSize.value, pixelRatio: pr });
    };
  } else {
    s.postRender = null;
  }
  s.draw();
}

// ── 工具切换 ──
/** 切换当前激活的绘图工具 */
function switchTool(name: string) {
  activeTool.value = name;
  engine.setActiveTool(name);
}

// ── 对齐操作 ──
/**
 * 执行对齐/分布操作。
 * 从选中管理器获取选中形状，调用 AlignmentManager.align()，
 * 操作自动接入 undo 链路。至少需要选中 2 个形状。
 *
 * @param mode - 对齐/分布模式（AlignMode: left/center/right/top/middle/bottom/distribute-h/distribute-v）
 */
function doAlign(mode: AlignMode) {
  const s = engine.stage.value;
  if (!s || !shapeLayer) return;
  const sel = s.getSelectionManager();
  const shapes = shapeLayer.children.filter(c => sel.has(String((c as any)._id)));
  if (shapes.length < 2) {
    statusText.value = '请先选中 2 个以上形状';
    return;
  }
  AlignmentManager.align(shapes as any[], mode, s.undoManager);
  s.draw();
  log(`📐 ${mode} (${shapes.length} 个形状)`);
}

// ── 吸附开关 ──
/** 切换网格/边缘吸附的启用状态 */
function toggleSnap() {
  snapEnabled.value = !snapEnabled.value;
  engine.stage.value?.snapManager.setConfig({ enabled: snapEnabled.value });
  statusText.value = snapEnabled.value ? '吸附已开启' : '吸附已关闭';
}

// ── 网格开关 ──
/** 切换网格背景的显示/隐藏 */
function toggleGrid() {
  showGrid.value = !showGrid.value;
  const s = engine.stage.value;
  if (s) updateGridRender(s);
}

/** 网格间距滑块变化时同步更新 SnapManager 和网格渲染 */
function onGridSizeChange() {
  engine.stage.value?.snapManager.setConfig({ gridSize: gridSize.value });
  const s = engine.stage.value;
  if (s) updateGridRender(s);
}

// ── 撤销重做 ──
/** 执行撤销操作 */
function doUndo() {
  engine.stage.value?.undoManager.undo();
  engine.stage.value?.draw();
}
/** 执行重做操作 */
function doRedo() {
  engine.stage.value?.undoManager.redo();
  engine.stage.value?.draw();
}
</script>

<template>
  <div class="flex h-full flex-col gap-2 p-3">
    <!-- 页面标题 -->
    <div class="text-center">
      <h2 class="text-sm font-semibold">LayoutDemo — 对齐 · 吸附 · 网格 · 标尺</h2>
    </div>

    <!-- 工具栏：绘制工具 + 对齐/分布按钮 + 吸附/网格/标尺开关 + 撤销重做 -->
    <div class="flex flex-wrap items-center justify-center gap-1.5">
      <div class="flex gap-0.5 rounded border border-border p-0.5">
        <button
          v-for="t in tools"
          :key="t.name"
          :class="[
            'rounded px-1.5 py-0.5 text-[11px] transition',
            activeTool === t.name ? 'bg-primary text-black' : 'hover:bg-elevated',
          ]"
          @click="switchTool(t.name)"
        >
          {{ t.icon }}
        </button>
      </div>

      <div class="h-5 w-px bg-border" />

      <!-- 对齐/分布按钮组 -->
      <div class="flex gap-0.5 rounded border border-border p-0.5">
        <button
          v-for="a in alignModes"
          :key="a.mode"
          class="rounded px-1.5 py-0.5 text-[11px] hover:bg-elevated"
          :title="a.label"
          @click="doAlign(a.mode)"
        >
          {{ a.icon }}
        </button>
      </div>

      <div class="h-5 w-px bg-border" />

      <!-- 吸附/网格开关 + 间距滑块 + 标尺开关 -->
      <button
        :class="[
          'rounded px-1.5 py-0.5 text-[11px] transition',
          snapEnabled ? 'bg-primary/20 text-primary' : 'hover:bg-elevated',
        ]"
        @click="toggleSnap"
      >
        🧲 吸附
      </button>

      <button
        :class="[
          'rounded px-1.5 py-0.5 text-[11px] transition',
          showGrid ? 'bg-primary/20 text-primary' : 'hover:bg-elevated',
        ]"
        @click="toggleGrid"
      >
        ▦ 网格
      </button>

      <label class="flex items-center gap-1 text-[10px] text-foreground-muted">
        <span>间距</span>
        <input
          v-model.number="gridSize"
          type="range"
          min="10"
          max="50"
          step="5"
          class="w-16 accent-primary"
          @change="onGridSizeChange"
        />
        <span class="w-5 text-right">{{ gridSize }}</span>
      </label>

      <label class="flex items-center gap-1 text-[10px] text-foreground-muted">
        <input v-model="showRuler" type="checkbox" class="accent-primary" />
        <span>标尺</span>
      </label>

      <div class="h-5 w-px bg-border" />

      <button class="rounded px-1.5 py-0.5 text-[11px] hover:bg-elevated" @click="doUndo">↩</button>
      <button class="rounded px-1.5 py-0.5 text-[11px] hover:bg-elevated" @click="doRedo">↪</button>
    </div>

    <!-- 操作提示 -->
    <div class="text-center text-[10px] text-foreground-muted">
      多选形状（Ctrl+点击 / 框选）后点击对齐按钮 · 拖拽时自动吸附网格和边缘
    </div>

    <!-- 画布区域：主画布 + 右侧配置/状态/日志面板 -->
    <div class="flex min-h-0 flex-1 gap-2">
      <div class="relative flex-1 overflow-hidden rounded border border-border">
        <CanvasRenderer width="100%" height="100%" :ruler-config="rulerConfig" @ready="onReady" />
      </div>

      <!-- 右侧面板：标尺配置、状态信息、事件日志 -->
      <div class="flex w-52 flex-col gap-2">
        <!-- 标尺配置面板 -->
        <div class="rounded border border-border bg-elevated p-2 text-[10px]">
          <div class="mb-1.5 font-medium text-foreground-muted">标尺配置</div>
          <div class="space-y-1.5">
            <label class="flex items-center justify-between gap-1">
              <span class="text-foreground-muted">尺寸</span>
              <input
                v-model.number="rulerSize"
                type="range"
                min="16"
                max="40"
                step="2"
                class="w-16 accent-primary"
              />
              <span class="w-5 text-right">{{ rulerSize }}</span>
            </label>
            <label class="flex items-center justify-between gap-1">
              <span class="text-foreground-muted">刻度</span>
              <input
                v-model.number="rulerStep"
                type="range"
                min="10"
                max="100"
                step="10"
                class="w-16 accent-primary"
              />
              <span class="w-5 text-right">{{ rulerStep }}</span>
            </label>
            <label class="flex items-center justify-between gap-1">
              <span class="text-foreground-muted">字号</span>
              <select
                v-model="rulerFontSize"
                class="rounded border border-border bg-surface px-1 py-0.5"
              >
                <option value="7px">7</option>
                <option value="8px">8</option>
                <option value="9px">9</option>
                <option value="10px">10</option>
                <option value="11px">11</option>
              </select>
            </label>
            <label class="flex items-center justify-between gap-1">
              <span class="text-foreground-muted">字体</span>
              <select
                v-model="rulerFontFamily"
                class="rounded border border-border bg-surface px-1 py-0.5"
              >
                <option value="monospace">monospace</option>
                <option value="sans-serif">sans-serif</option>
                <option value="system-ui">system-ui</option>
              </select>
            </label>
            <!-- 颜色配置：色板显示实际生效色，取色器只写覆盖值 -->
            <template v-for="f in colorFields" :key="f.key">
              <template v-if="f.key === 'indicator'">
                <div class="my-1 border-t border-border" />
                <label class="flex items-center justify-between gap-1">
                  <span class="text-foreground-muted">指示线</span>
                  <input v-model="indicatorEnabled" type="checkbox" class="accent-primary" />
                </label>
              </template>

              <div class="flex items-center justify-between gap-1">
                <span class="text-foreground-muted">{{ f.label }}</span>
                <div class="flex items-center gap-1">
                  <label
                    class="relative block h-5 w-8 cursor-pointer border border-border"
                    :style="{ background: colors[f.key] || f.css }"
                    :title="colors[f.key] ? '已覆盖：' + colors[f.key] : f.hint"
                  >
                    <!-- input[type=color] 认不出「默认」态，只当取色器用，显示交给外层色板 -->
                    <input
                      type="color"
                      class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      :value="colors[f.key] || f.seed"
                      :disabled="f.key === 'indicator' && !indicatorEnabled"
                      @input="onColorInput(f.key, $event)"
                    />
                  </label>
                  <span
                    v-if="!colors[f.key]"
                    class="w-6 text-[9px] text-foreground-faint"
                    :class="{ 'opacity-40': f.key === 'indicator' && !indicatorEnabled }"
                    >默认</span
                  >
                  <button
                    v-else
                    class="text-[9px] text-foreground-faint hover:text-foreground"
                    @click="colors[f.key] = ''"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- 状态信息：当前操作反馈 -->
        <div class="rounded border border-border bg-elevated p-2 text-[10px]">
          <div class="mb-1 font-medium text-foreground-muted">状态</div>
          <div class="text-foreground-subtle">{{ statusText || '选中多个形状后点击对齐按钮' }}</div>
        </div>

        <!-- 事件日志：最近操作记录 -->
        <div class="flex-1 rounded border border-border bg-elevated p-2">
          <div class="mb-1 text-[10px] font-medium text-foreground-muted">事件日志</div>
          <div class="h-[200px] space-y-px overflow-auto font-mono text-[10px]">
            <div
              v-for="(e, i) in eventLog"
              :key="i"
              class="rounded px-1 py-0.5 text-foreground-subtle hover:bg-surface"
            >
              {{ e }}
            </div>
            <div v-if="eventLog.length === 0" class="py-4 text-center text-foreground-faint">
              操作触发事件…
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
