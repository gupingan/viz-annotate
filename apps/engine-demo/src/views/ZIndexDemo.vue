<script setup lang="ts">
/**
 * ZIndexDemo — 形状层级（z-index）调整演示。
 *
 * 目的：验证 canvas-engine 的 Layer 子节点层级管理能力。
 *
 * 演示的引擎特性：
 * - **Layer.moveSelectedUp/Down/ToTop/ToBottom**：批量调整选中形状的绘制顺序
 * - **SelectionManager**：Ctrl+点击多选、选中状态跟踪
 * - **selectionChange 事件**：选中集变化时实时更新 UI
 * - **coupled PointerMode**：右键点击选中形状
 *
 * 关键交互：
 * - 右键点击画布上的重叠矩形选中形状
 * - Ctrl+点击追加选中多个形状（多选）
 * - 点击「置顶/上移/下移/置底」按钮批量调整层级（保持相对顺序）
 * - 左侧面板实时显示层级列表（底 -> 顶）和选中状态
 */
import { ref } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import { Layer, Rect, PointerTool, type SelectionChange } from '@viz-annotate/canvas-engine';

const engine = useCanvasEngine({ pointerMode: 'coupled' });

/** 引用底层 Layer 实例，用于层级操作 */
const shapeLayer = ref<InstanceType<typeof Layer> | null>(null);

/**
 * 形状列表（按当前层级顺序排列）。
 * 每项包含 id、name、index（数组索引）和 color，用于左侧列表 UI 渲染。
 */
const shapeList = ref<{ id: string; name: string; index: number; color: string }[]>([]);

/** 当前选中的形状 ID 列表 */
const selectedIds = ref<string[]>([]);

/**
 * 预置形状定义（故意重叠排列，方便观察层级变化效果）。
 * index 0 = Red（最底层），index 4 = Purple（最顶层）。
 */
const shapes = [
  { name: 'Red', x: 60, y: 60, w: 200, h: 160, fill: 'rgba(243,139,168,0.8)', stroke: '#f38ba8' },
  {
    name: 'Green',
    x: 140,
    y: 100,
    w: 200,
    h: 160,
    fill: 'rgba(166,227,161,0.8)',
    stroke: '#a6e3a1',
  },
  {
    name: 'Blue',
    x: 220,
    y: 140,
    w: 200,
    h: 160,
    fill: 'rgba(137,180,250,0.8)',
    stroke: '#89b4fa',
  },
  {
    name: 'Yellow',
    x: 300,
    y: 180,
    w: 200,
    h: 160,
    fill: 'rgba(249,226,175,0.8)',
    stroke: '#f9e2af',
  },
  {
    name: 'Purple',
    x: 380,
    y: 220,
    w: 200,
    h: 160,
    fill: 'rgba(203,166,247,0.8)',
    stroke: '#cba6f7',
  },
];

/**
 * 刷新形状列表 — 从 Layer 读取当前子节点顺序，同步到 shapeList 响应式状态。
 * 每次层级调整或选中变化后调用，确保 UI 与引擎状态一致。
 */
function refreshList() {
  if (!shapeLayer.value) return;
  const children = shapeLayer.value.getChildren();
  shapeList.value = children.map((node, i) => ({
    id: String(node._id),
    name: node.name() || `Shape ${i}`,
    index: i,
    color: (node as any).fill?.() ?? '#888',
  }));
}

/** 获取当前选中的节点列表 */
function getSelectedNodes() {
  if (!shapeLayer.value) return [];
  const sel = engine.stage.value?.getSelectionManager();
  if (!sel || sel.count === 0) return [];
  const children = shapeLayer.value.getChildren();
  return [...sel.selectedIds]
    .map(id => children.find(c => String(c._id) === id))
    .filter(Boolean) as import('@viz-annotate/canvas-engine').Node[];
}

/**
 * 将选中的形状向上移动一层。
 * 调用 Layer.moveSelectedUp()，支持多选批量操作。
 */
function moveUp() {
  const nodes = getSelectedNodes();
  if (nodes.length === 0 || !shapeLayer.value) return;
  shapeLayer.value.moveSelectedUp(nodes);
  refreshList();
  engine.render();
}

/**
 * 将选中的形状向下移动一层。
 * 调用 Layer.moveSelectedDown()，支持多选批量操作。
 */
function moveDown() {
  const nodes = getSelectedNodes();
  if (nodes.length === 0 || !shapeLayer.value) return;
  shapeLayer.value.moveSelectedDown(nodes);
  refreshList();
  engine.render();
}

/**
 * 将选中的形状置顶（移到最顶层）。
 * 调用 Layer.moveSelectedToTop()，支持多选批量操作。
 */
function moveToTop() {
  const nodes = getSelectedNodes();
  if (nodes.length === 0 || !shapeLayer.value) return;
  shapeLayer.value.moveSelectedToTop(nodes);
  refreshList();
  engine.render();
}

/**
 * 将选中的形状置底（移到最底层）。
 * 调用 Layer.moveSelectedToBottom()，支持多选批量操作。
 */
function moveToBottom() {
  const nodes = getSelectedNodes();
  if (nodes.length === 0 || !shapeLayer.value) return;
  shapeLayer.value.moveSelectedToBottom(nodes);
  refreshList();
  engine.render();
}

/**
 * 画布就绪回调 — 初始化引擎、创建图层、注册 PointerTool、添加预置形状。
 * 同时监听 selectionChange 事件以实时跟踪选中状态。
 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  if (!engine.stage.value) return;
  const stage = engine.stage.value;

  const layer = new Layer();
  stage.add(layer);
  shapeLayer.value = layer;

  // 注册工具
  stage.getToolManager().register(new PointerTool());
  engine.setActiveTool('pointer');

  // 添加形状
  for (const s of shapes) {
    layer.add(
      new Rect({
        x: s.x,
        y: s.y,
        width: s.w,
        height: s.h,
        fill: s.fill,
        stroke: s.stroke,
        strokeWidth: 2,
        name: s.name,
      }),
    );
  }

  stage.draw();
  refreshList();

  // 监听选中变化（通过引擎事件系统）
  stage.on('selectionChange', (e: any) => {
    const data = e.data as SelectionChange;
    selectedIds.value = [...data.selectedIds];
    refreshList();
  });
}
</script>

<template>
  <div class="flex h-full">
    <!-- 左侧面板：操作提示、层级按钮、形状列表、操作指引 -->
    <div class="w-80 shrink-0 space-y-4 overflow-y-auto border-r border-border p-3 text-xs">
      <div class="rounded bg-blue-500/10 p-2 text-blue-400">
        右键点击选中形状，Ctrl+点击多选，然后用按钮调整层级。
      </div>

      <!-- 层级操作按钮：置顶/上移/下移/置底 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">层级操作</h3>
        <div class="flex flex-wrap gap-1">
          <button
            class="rounded bg-hover px-2 py-1 hover:bg-active disabled:opacity-30"
            :disabled="selectedIds.length === 0"
            @click="moveToTop"
          >
            ⬆⬆ 置顶
          </button>
          <button
            class="rounded bg-hover px-2 py-1 hover:bg-active disabled:opacity-30"
            :disabled="selectedIds.length === 0"
            @click="moveUp"
          >
            ⬆ 上移
          </button>
          <button
            class="rounded bg-hover px-2 py-1 hover:bg-active disabled:opacity-30"
            :disabled="selectedIds.length === 0"
            @click="moveDown"
          >
            ⬇ 下移
          </button>
          <button
            class="rounded bg-hover px-2 py-1 hover:bg-active disabled:opacity-30"
            :disabled="selectedIds.length === 0"
            @click="moveToBottom"
          >
            ⬇⬇ 置底
          </button>
        </div>
        <div v-if="selectedIds.length > 1" class="mt-1 text-foreground/50">
          已选中 {{ selectedIds.length }} 个形状，批量调整层级
        </div>
      </section>

      <!-- 形状列表：实时显示当前层级顺序（底 → 顶），高亮选中项 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">层级列表（底 → 顶）</h3>
        <div class="space-y-1">
          <div
            v-for="shape in shapeList"
            :key="shape.id"
            :class="[
              'flex items-center gap-2 rounded px-2 py-1 transition-colors',
              selectedIds.includes(shape.id) ? 'bg-primary/20 ring-1 ring-primary' : 'bg-hover/50',
            ]"
          >
            <span class="w-5 text-right text-foreground/40">{{ shape.index }}</span>
            <span class="h-3 w-3 rounded-sm" :style="{ backgroundColor: shape.color }" />
            <span class="flex-1 font-mono text-foreground/70">{{ shape.name }}</span>
            <span v-if="selectedIds.includes(shape.id)" class="text-primary">✓</span>
          </div>
        </div>
      </section>

      <!-- 操作指引：使用说明 -->
      <section>
        <h3 class="mb-1 font-semibold text-foreground/80">操作指引</h3>
        <ul class="space-y-1 text-foreground/60">
          <li>• 右键点击选中形状</li>
          <li>• Ctrl+点击追加选中（多选）</li>
          <li>• 用按钮调整：⬆⬆ 置顶 / ⬆ 上移 / ⬇ 下移 / ⬇⬇ 置底</li>
          <li>• 多选时批量调整，保持相对顺序</li>
          <li>• 数组索引 0 = 最底层（最先绘制）</li>
        </ul>
      </section>
    </div>

    <!-- 画布区域：显示重叠的彩色矩形 -->
    <div class="flex-1 overflow-hidden">
      <CanvasRenderer width="100%" height="100%" @ready="onReady" />
    </div>
  </div>
</template>
