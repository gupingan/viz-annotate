<script setup lang="ts">
/**
 * Phase9Demo — 快捷键系统 + 辅助十字线 + 撤销重做综合演示（Phase 9）。
 *
 * 目的：验证 canvas-engine 的快捷键管理和撤销重做系统。
 *
 * 演示的引擎特性：
 * - **KeyManager**：Action-Centric 快捷键架构，支持查看/重映射/禁用/启用/切换作用域
 * - **Auxiliary（辅助十字线）**：跟随鼠标显示十字参考线，可配置间距/颜色/线型
 * - **UndoManager**：创建/移动/删除形状后 Ctrl+Z 撤销、Ctrl+Shift+Z 重做
 * - **CursorMap**：不同交互上下文自动切换鼠标光标样式
 * - **coupled PointerMode**：左键绘制、右键拖拽移动形状
 *
 * 关键交互：
 * - 左侧面板切换工具、查看/编辑快捷键、调整辅助十字线参数
 * - 画布上绘制形状，观察光标在不同状态下的变化
 * - Ctrl+Z / Ctrl+Shift+Z 撤销重做，或使用面板按钮
 * - 每个快捷键可重映射 combo、启用/禁用、切换 window/canvas 作用域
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
  type ShortcutActionInfo,
} from '@viz-annotate/canvas-engine';

/** 引擎实例 — coupled 模式，自定义 idle 光标为十字准星，启用辅助十字线 */
const engine = useCanvasEngine({
  pointerMode: 'coupled',
  cursorMap: {
    idle: 'crosshair',
  },
  auxiliary: { gap: 16, enabled: true },
});

/** 当前激活的工具名称 */
const activeTool = ref('pointer');

/** 状态提示文本 */
const statusText = ref('选择工具后在画布上操作，Ctrl+Z 撤销，Ctrl+Shift+Z 重做');

/** 所有注册的快捷键动作信息列表（KeyManager.getActions() 的响应式副本） */
const actions = ref<ShortcutActionInfo[]>([]);

/** 撤销重做状态信息（canUndo/canRedo/undoDepth/redoDepth） */
const undoInfo = ref({ canUndo: false, canRedo: false, undoDepth: 0, redoDepth: 0 });

// ── 辅助十字线配置 ──
/** 是否启用辅助十字线 */
const auxEnabled = ref(true);

/** 十字线间距（像素） */
const auxGap = ref(16);

/** 十字线颜色 */
const auxColor = ref('#facc15');

/** 十字线线型（solid / dashed / dotted） */
const auxLineStyle = ref<'solid' | 'dashed' | 'dotted'>('dashed');

/**
 * 将面板中的辅助十字线配置同步到引擎的 Auxiliary 模块。
 * 每次用户修改配置项时调用。
 */
function updateAux() {
  engine.stage.value?.auxiliary.setConfig({
    enabled: auxEnabled.value,
    gap: auxGap.value,
    color: auxColor.value,
    lineStyle: auxLineStyle.value,
  });
}

/** 形状图层引用 */
let shapeLayer: InstanceType<typeof Layer> | null = null;

/** 调色板循环索引 */
let colorIdx = 0;

/** 预设的 Catppuccin 调色板 */
const colors = [
  { fill: 'rgba(137, 180, 250, 0.6)', stroke: '#89b4fa' },
  { fill: 'rgba(166, 227, 161, 0.6)', stroke: '#a6e3a1' },
  { fill: 'rgba(243, 139, 168, 0.6)', stroke: '#f38ba8' },
  { fill: 'rgba(203, 166, 247, 0.6)', stroke: '#cba6f7' },
  { fill: 'rgba(249, 226, 175, 0.6)', stroke: '#f9e2af' },
];

/** 按顺序返回下一个调色板颜色，循环使用 */
function nextColor() {
  const c = colors[colorIdx % colors.length]!;
  colorIdx++;
  return c;
}

// ── 工具列表 ──
/** 可用工具列表（指针 + 3 种绘制工具） */
const tools = [
  { name: 'pointer', label: 'Pointer', icon: '🖱️' },
  { name: 'rectangle', label: '矩形', icon: '▭' },
  { name: 'circle', label: '圆形', icon: '○' },
  { name: 'polygon', label: '多边形', icon: '⬡' },
];

// ── 快捷键相关 ──
/** 当前正在编辑 combo 的动作名称（null = 无编辑） */
const editingAction = ref<string | null>(null);

/** 编辑中的新 combo 值 */
const newCombo = ref('');

/** 每个动作的初始 combo 值，用于判断是否已修改 */
const defaultCombos = new Map<string, string | null>();

/**
 * 刷新快捷键动作列表。
 * 从 KeyManager 获取所有注册的 action 信息，同步到响应式状态。
 * 首次调用时记录每个动作的初始 combo（用于判断是否已修改）。
 */
function refreshActions() {
  if (!engine.stage.value) return;
  const km = engine.stage.value.getToolManager().keyManager;
  actions.value = km.getActions();
  // 记录每个动作的初始 combo（仅首次）
  for (const a of actions.value) {
    if (!defaultCombos.has(a.name)) defaultCombos.set(a.name, a.combo);
  }
  refreshUndoInfo();
}

/**
 * 刷新撤销重做状态。
 * 从 UndoManager 读取 canUndo/canRedo/undoDepth/redoDepth。
 */
function refreshUndoInfo() {
  if (!engine.stage.value) return;
  const um = engine.stage.value.undoManager;
  undoInfo.value = {
    canUndo: um.canUndo,
    canRedo: um.canRedo,
    undoDepth: um.undoDepth,
    redoDepth: um.redoDepth,
  };
}

/**
 * 切换指定动作的启用/禁用状态。
 * 禁用后该快捷键不再触发对应的 action。
 *
 * @param name - 动作名称
 */
function toggleAction(name: string) {
  if (!engine.stage.value) return;
  const km = engine.stage.value.getToolManager().keyManager;
  const info = km.getAction(name);
  if (!info) return;
  if (info.enabled) km.disable(name);
  else km.enable(name);
  refreshActions();
}

/**
 * 切换指定动作的作用域（window <-> canvas）。
 * window 作用域在全局捕获键盘事件，canvas 仅在画布聚焦时响应。
 *
 * @param name - 动作名称
 */
function toggleScope(name: string) {
  if (!engine.stage.value) return;
  const km = engine.stage.value.getToolManager().keyManager;
  const info = km.getAction(name);
  if (!info) return;
  km.setScope(name, info.scope === 'window' ? 'canvas' : 'window');
  refreshActions();
}

/**
 * 进入快捷键编辑模式，读取当前 combo 值填充到输入框。
 *
 * @param name - 要编辑的动作名称
 */
function startEditCombo(name: string) {
  editingAction.value = name;
  const info = engine.stage.value?.getToolManager().keyManager.getAction(name);
  newCombo.value = info?.combo ?? '';
}

/**
 * 保存编辑中的 combo 值。
 * 通过 KeyManager.setCombo() 更新绑定，null 或空字符串表示清除 combo。
 */
function saveCombo() {
  if (!editingAction.value || !engine.stage.value) return;
  engine.stage.value
    .getToolManager()
    .keyManager.setCombo(editingAction.value, newCombo.value || null);
  editingAction.value = null;
  refreshActions();
}

/** 取消编辑，退出编辑模式 */
function cancelEdit() {
  editingAction.value = null;
}

/**
 * 将指定动作的 combo 重置为引擎内置默认值。
 *
 * @param name - 动作名称
 */
function resetCombo(name: string) {
  if (!engine.stage.value) return;
  const defaultCombo = defaultCombos.get(name) ?? null;
  engine.stage.value.getToolManager().keyManager.setCombo(name, defaultCombo);
  refreshActions();
}

/**
 * 判断指定动作的 combo 是否已被用户修改（与初始默认值不同）。
 *
 * @param name - 动作名称
 * @param currentCombo - 当前 combo 值
 * @returns 是否已修改
 */
function isModified(name: string, currentCombo: string | null): boolean {
  return currentCombo !== (defaultCombos.get(name) ?? null);
}

// ── 撤销重做 ──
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

/** 清空撤销/重做历史栈 */
function clearUndo() {
  engine.stage.value?.undoManager.clear();
  refreshUndoInfo();
}

// ── 工具切换 ──
/**
 * 切换当前激活的绘图工具。
 *
 * @param name - 工具名称
 */
function setTool(name: string) {
  engine.setActiveTool(name);
  activeTool.value = name;
  statusText.value = `当前工具: ${name}`;
}

// ── 预置形状 ──
/**
 * 添加预置形状（矩形、圆形、多边形）到形状图层。
 * 用于演示撤销/重做操作——添加后 Ctrl+Z 可撤销。
 */
function addPresetShapes() {
  if (!shapeLayer) return;
  const c = nextColor();
  shapeLayer.add(
    new Rect({
      x: 50,
      y: 50,
      width: 160,
      height: 100,
      fill: c.fill,
      stroke: c.stroke,
      strokeWidth: 2,
    }),
  );
  const c2 = nextColor();
  shapeLayer.add(
    new Circle({
      x: 350,
      y: 100,
      radius: 50,
      fill: c2.fill,
      stroke: c2.stroke,
      strokeWidth: 2,
    }),
  );
  const c3 = nextColor();
  shapeLayer.add(
    new Polygon({
      points: [
        { x: 550, y: 50 },
        { x: 650, y: 50 },
        { x: 700, y: 150 },
        { x: 600, y: 180 },
        { x: 520, y: 130 },
      ],
      closed: true,
      fill: c3.fill,
      stroke: c3.stroke,
      strokeWidth: 2,
    }),
  );
  engine.render();
  refreshUndoInfo();
  statusText.value = '已添加 3 个预置形状。Ctrl+Z 撤销，拖拽移动后 Ctrl+Z 也可撤销';
}

// ── 初始化 ──
/**
 * 画布就绪回调 — 初始化引擎、注册工具、添加预置形状、刷新快捷键列表。
 * 启动定时刷新 undoInfo 的 interval（每 500ms）。
 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  if (!engine.stage.value) return;
  const stage = engine.stage.value;

  // 创建图层（工具需要 shapeLayer 引用）
  shapeLayer = new Layer();
  stage.add(shapeLayer);

  // 注册工具
  stage.getToolManager().register(new PointerTool());
  stage.getToolManager().register(new RectTool({ shapeLayer, shapeConfig: () => nextColor() }));
  stage.getToolManager().register(new CircleTool({ shapeLayer, shapeConfig: () => nextColor() }));
  stage.getToolManager().register(new PolygonTool({ shapeLayer, shapeConfig: () => nextColor() }));
  engine.setActiveTool('pointer');

  // 监听绘制完成
  const toolMgr = stage.getToolManager();
  for (const tool of ['rectangle', 'circle', 'polygon']) {
    const t = toolMgr.getTool(tool) as any;
    if (t?.onComplete) {
      t.onComplete = () => {
        refreshUndoInfo();
        statusText.value = `${tool} 绘制完成。Ctrl+Z 撤销`;
      };
    }
  }

  refreshActions();
  addPresetShapes();
  setInterval(refreshUndoInfo, 500);
}
</script>

<template>
  <div class="flex h-full">
    <!-- 左侧面板：工具切换、撤销重做、操作指引、辅助十字线配置、快捷键配置 -->
    <div class="w-80 shrink-0 space-y-4 overflow-y-auto border-r border-border p-3 text-xs">
      <!-- 状态提示 -->
      <div class="rounded bg-blue-500/10 p-2 text-blue-400">{{ statusText }}</div>

      <!-- 工具切换按钮组 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">工具</h3>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="t in tools"
            :key="t.name"
            :class="[
              'rounded px-2 py-1 transition-colors',
              activeTool === t.name ? 'bg-primary text-white' : 'bg-hover hover:bg-active',
            ]"
            @click="setTool(t.name)"
          >
            {{ t.icon }} {{ t.label }}
          </button>
        </div>
      </section>

      <!-- 撤销重做操作按钮 + 快捷键提示 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">撤销重做</h3>
        <div class="flex items-center gap-2">
          <button
            :class="[
              'rounded px-2 py-1',
              undoInfo.canUndo ? 'bg-hover hover:bg-active' : 'bg-hover/50 text-foreground/30',
            ]"
            :disabled="!undoInfo.canUndo"
            @click="doUndo"
          >
            ↩ 撤销 ({{ undoInfo.undoDepth }})
          </button>
          <button
            :class="[
              'rounded px-2 py-1',
              undoInfo.canRedo ? 'bg-hover hover:bg-active' : 'bg-hover/50 text-foreground/30',
            ]"
            :disabled="!undoInfo.canRedo"
            @click="doRedo"
          >
            ↪ 重做 ({{ undoInfo.redoDepth }})
          </button>
          <button class="rounded bg-hover px-2 py-1 hover:bg-active" @click="clearUndo">
            清空
          </button>
        </div>
        <div class="mt-1 text-foreground/50">
          快捷键：Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · Delete 删除选中
        </div>
      </section>

      <!-- 操作指引：键盘快捷键说明 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">操作指引</h3>
        <ul class="space-y-1 text-foreground/60">
          <li>• <b>绘制</b>：选择矩形/圆形/多边形工具，在画布上拖拽</li>
          <li>• <b>撤销</b>：Ctrl+Z 撤销绘制/移动/删除</li>
          <li>• <b>重做</b>：Ctrl+Shift+Z 或 Ctrl+Y</li>
          <li>• <b>移动</b>：右键拖拽形状（coupled 模式）</li>
          <li>• <b>删除</b>：选中形状后按 Delete</li>
          <li>• <b>复制</b>：Ctrl+C 复制选中形状</li>
          <li>• <b>粘贴</b>：Ctrl+V 粘贴（自动偏移）</li>
          <li>• <b>再制</b>：Ctrl+D 复制+粘贴一步到位</li>
          <li>• <b>光标</b>：注意不同交互时光标变化</li>
        </ul>
      </section>

      <!-- 辅助十字线配置面板：启用、间距、颜色、线型 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">辅助十字线</h3>
        <div class="space-y-2">
          <label class="flex items-center gap-2">
            <input type="checkbox" v-model="auxEnabled" @change="updateAux" />
            <span class="text-foreground/70">启用</span>
          </label>
          <label class="flex items-center gap-2">
            <span class="w-10 text-foreground/50">Gap</span>
            <input
              type="range"
              v-model.number="auxGap"
              min="0"
              max="40"
              step="2"
              class="flex-1"
              @input="updateAux"
            />
            <span class="w-6 text-right text-foreground/50">{{ auxGap }}</span>
          </label>
          <label class="flex items-center gap-2">
            <span class="w-10 text-foreground/50">颜色</span>
            <input
              type="color"
              v-model="auxColor"
              @input="updateAux"
              class="h-5 w-8 cursor-pointer border-0 bg-transparent"
            />
            <span class="text-foreground/50">{{ auxColor }}</span>
          </label>
          <label class="flex items-center gap-2">
            <span class="w-10 text-foreground/50">样式</span>
            <select
              v-model="auxLineStyle"
              @change="updateAux"
              class="rounded border border-border bg-background px-1 py-0.5 text-xs"
            >
              <option value="dashed">dashed</option>
              <option value="solid">solid</option>
              <option value="dotted">dotted</option>
            </select>
          </label>
        </div>
      </section>

      <!-- 快捷键配置面板：查看所有动作、重映射 combo、启用/禁用、切换作用域 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">快捷键配置（Action-Centric）</h3>
        <div class="space-y-1">
          <div
            v-for="action in actions"
            :key="action.name"
            class="flex items-center gap-1 rounded bg-hover/50 px-2 py-1"
          >
            <span class="w-24 shrink-0 font-mono text-foreground/70">{{ action.name }}</span>

            <!-- 编辑模式：输入新 combo 值 -->
            <template v-if="editingAction === action.name">
              <input
                v-model="newCombo"
                class="w-24 rounded border border-border bg-background px-1 py-0.5 text-xs"
                placeholder="ctrl+key"
                @keyup.enter="saveCombo"
                @keyup.escape="cancelEdit"
              />
              <button class="rounded px-1 text-green-400 hover:bg-green-500/20" @click="saveCombo">
                ✓
              </button>
              <button class="rounded px-1 text-red-400 hover:bg-red-500/20" @click="cancelEdit">
                ✕
              </button>
            </template>

            <!-- 显示模式：combo 值 + 编辑/禁用/作用域/重置按钮 -->
            <template v-else>
              <span
                :class="[
                  'w-24 shrink-0 font-mono',
                  isModified(action.name, action.combo) ? 'text-yellow-400' : 'text-foreground/50',
                ]"
              >
                {{ action.combo ?? '—' }}
              </span>
              <button
                class="rounded px-1 text-foreground/40 hover:bg-active"
                title="重映射快捷键"
                @click="startEditCombo(action.name)"
              >
                ✏
              </button>
              <button
                :class="[
                  'rounded px-1',
                  action.enabled
                    ? 'text-green-400 hover:bg-green-500/20'
                    : 'text-red-400 hover:bg-red-500/20',
                ]"
                :title="action.enabled ? '点击禁用' : '点击启用'"
                @click="toggleAction(action.name)"
              >
                {{ action.enabled ? '●' : '○' }}
              </button>
              <button
                :class="[
                  'rounded px-1 text-xs',
                  action.scope === 'canvas'
                    ? 'text-blue-400 hover:bg-blue-500/20'
                    : 'text-foreground/40 hover:bg-active',
                ]"
                :title="
                  action.scope === 'canvas'
                    ? 'canvas 作用域（点击切换为 window）'
                    : 'window 作用域（点击切换为 canvas）'
                "
                @click="toggleScope(action.name)"
              >
                {{ action.scope === 'canvas' ? '🎯' : '🌐' }}
              </button>
              <button
                class="rounded px-1 text-orange-400 hover:bg-orange-500/20"
                title="重置为内置默认快捷键"
                @click="resetCombo(action.name)"
              >
                ↺
              </button>
            </template>
          </div>
        </div>
      </section>
    </div>

    <!-- 画布区域 -->
    <div class="flex-1 overflow-hidden">
      <CanvasRenderer width="100%" height="100%" @ready="onReady" />
    </div>
  </div>
</template>
