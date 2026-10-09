<script setup lang="ts">
/**
 * MultiStageDemo — 多 Stage 管理演示。
 *
 * 展示 useMultiStageEngine 的核心能力：
 * - 每张图片拥有独立 Stage（UndoRedo / Selection / Viewport 完全隔离）
 * - 切换图片瞬间完成（CSS display 切换，canvas 保留在 DOM）
 * - 工具注册统一注入，切换 Stage 自动同步
 * - 标尺跟随当前活跃 Stage 的 viewport
 */
import { ref, computed } from 'vue';
import { useMultiStageEngine, MultiStageRenderer } from '@viz-annotate/canvas-vue';
import {
  Layer,
  BackgroundImage,
  ShapeSerializer,
  registerDefaultTypes,
  PointerTool,
  RectTool,
  PolygonTool,
  CircleTool,
  PointTool,
  LineTool,
  EllipseTool,
  type Shape,
  type Container,
} from '@viz-annotate/canvas-engine';

// 注册内置序列化类型
registerDefaultTypes();

// ── 图片条目 ──
interface ImageItem {
  id: string;
  name: string;
  img: HTMLImageElement;
}

const images = ref<ImageItem[]>([]);
const nextId = ref(1);

// ── 引擎 ──
// 形状颜色循环
let colorIdx = 0;
const colors = [
  { fill: 'rgba(137, 180, 250, 0.6)', stroke: '#89b4fa' },
  { fill: 'rgba(166, 227, 161, 0.6)', stroke: '#a6e3a1' },
  { fill: 'rgba(243, 139, 168, 0.6)', stroke: '#f38ba8' },
  { fill: 'rgba(203, 166, 247, 0.6)', stroke: '#cba6f7' },
  { fill: 'rgba(249, 226, 175, 0.6)', stroke: '#f9e2af' },
  { fill: 'rgba(148, 226, 213, 0.6)', stroke: '#94e2d5' },
];
function nextColor() {
  const c = colors[colorIdx % colors.length]!;
  colorIdx++;
  return c;
}

const engine = useMultiStageEngine({
  pointerMode: 'coupled',
  onStageCreate: (_id, stage) => {
    const layer = new Layer();
    stage.add(layer);
    const tm = stage.getToolManager();
    const sc = () => ({ ...nextColor(), strokeWidth: 2 });
    tm.register(new PointerTool());
    tm.register(new RectTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.register(new PolygonTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.register(new CircleTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.register(new EllipseTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.register(new PointTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.register(new LineTool({ shapeLayer: layer, shapeConfig: sc }));
    tm.setActive('pointer');
  },
});

// ── 工具栏 ──
const tools = [
  { name: 'pointer', label: '指针', icon: '🖱️' },
  { name: 'rectangle', label: '矩形', icon: '⬜' },
  { name: 'circle', label: '圆形', icon: '⭕' },
  { name: 'ellipse', label: '椭圆', icon: '⬮' },
  { name: 'polygon', label: '多边形', icon: '⬡' },
  { name: 'line', label: '折线', icon: '📏' },
  { name: 'point', label: '点', icon: '📍' },
];

function selectTool(name: string) {
  engine.setActiveTool(name);
}

// ── 加载图片 ──
function loadImageFile(file: File) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const id = `img-${nextId.value++}`;
      const item: ImageItem = { id, name: file.name, img };
      images.value.push(item);

      // 创建 Stage 并添加背景图
      const stage = engine.createStage(id);
      const layer = stage.getChildren()[0] as InstanceType<typeof Layer>;
      layer.add(new BackgroundImage(img));

      // 双层 rAF：第一层等 switchTo 完成尺寸更新，第二层用正确尺寸 fitToRect
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const vp = stage.viewport;
          vp.fitToRect(
            { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight },
            stage.width(),
            stage.height(),
          );
          stage.draw();
        });
      });

      // 自动切换到新图片
      engine.switchTo(id);
    };
    img.src = e.target?.result as string;
  };
  reader.readAsDataURL(file);
}

// ── 文件输入 ──
const fileInput = ref<HTMLInputElement | null>(null);

function openFilePicker() {
  fileInput.value?.click();
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files) {
    for (const file of input.files) {
      if (file.type.startsWith('image/')) loadImageFile(file);
    }
    input.value = ''; // 重置，允许重复选同一文件
  }
}

// ── 切换图片 ──
function switchToImage(id: string) {
  engine.switchTo(id);
}

// ── 删除图片 ──
function removeImage(id: string) {
  engine.destroyStage(id);
  images.value = images.value.filter(img => img.id !== id);
}

// ── 序列化/反序列化（验证隔离性） ──
const statusText = ref('加载图片后开始标注');

function exportCurrent() {
  if (!engine.stage.value) return;
  const layer = engine.stage.value.getChildren()[0] as InstanceType<typeof Layer>;
  // 跳过 BackgroundImage
  const shapes = layer.getChildren().filter(c => !(c instanceof BackgroundImage)) as (
    Shape | Container
  )[];
  const json = ShapeSerializer.stringify(shapes, true);
  console.log(`[${engine.activeStageId.value}] 序列化:`, json);
  statusText.value = `[${engine.activeStageId.value}] 已导出 ${shapes.length} 个形状到 console`;
}

// ── 信息面板 ──
const activeId = computed(() => engine.activeStageId.value);
// dataVersion 每次 undo/redo/shapeAdd/shapeRemove 等操作后递增，驱动重算
const undoInfo = computed(() => {
  // 依赖 dataVersion 以确保每次操作后重算
  void engine.dataVersion.value;
  const um = engine.stage.value?.undoManager;
  return um ? { canUndo: um.canUndo, canRedo: um.canRedo, depth: um.undoDepth } : null;
});
</script>

<template>
  <div class="flex h-full">
    <!-- 左侧边栏：图片列表 + 工具 -->
    <aside
      class="flex w-56 shrink-0 flex-col border-r border-[var(--color-border,#313244)] bg-[var(--color-surface,#1e1e2e)]"
    >
      <!-- 工具栏 -->
      <div class="border-b border-[var(--color-border,#313244)] p-2">
        <div
          class="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
        >
          工具
        </div>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="t in tools"
            :key="t.name"
            :class="[
              'flex h-8 w-8 items-center justify-center rounded text-sm transition-colors',
              engine.activeTool.value === t.name
                ? 'bg-[var(--color-primary,#6366f1)] text-white'
                : 'hover:bg-[var(--color-hover,#313244)]',
            ]"
            :title="t.label"
            @click="selectTool(t.name)"
          >
            {{ t.icon }}
          </button>
        </div>
      </div>

      <!-- 图片列表 -->
      <div class="flex flex-1 flex-col overflow-hidden">
        <div class="flex items-center justify-between p-2">
          <span
            class="text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
          >
            图片 ({{ images.length }})
          </span>
          <button
            class="rounded px-2 py-0.5 text-xs text-[var(--color-primary,#6366f1)] hover:bg-[var(--color-hover,#313244)]"
            @click="openFilePicker"
          >
            + 添加
          </button>
        </div>

        <div class="flex-1 overflow-y-auto px-2 pb-2">
          <div
            v-for="img in images"
            :key="img.id"
            :class="[
              'group mb-1 flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs transition-colors',
              activeId === img.id
                ? 'bg-[var(--color-active,#313244)] text-[var(--color-primary,#6366f1)]'
                : 'hover:bg-[var(--color-hover,#313244)]',
            ]"
            @click="switchToImage(img.id)"
          >
            <span class="flex-1 truncate">{{ img.name }}</span>
            <button
              class="rounded px-1 text-[10px] opacity-0 transition-opacity hover:bg-[var(--color-surface,#1e1e2e)] group-hover:opacity-100"
              title="移除"
              @click.stop="removeImage(img.id)"
            >
              ✕
            </button>
          </div>

          <div
            v-if="images.length === 0"
            class="py-8 text-center text-xs text-[var(--color-subtext,#6c7086)]"
          >
            点击「+ 添加」加载图片
          </div>
        </div>
      </div>

      <!-- 底部信息 -->
      <div
        class="border-t border-[var(--color-border,#313244)] p-2 text-[10px] text-[var(--color-subtext,#6c7086)]"
      >
        <div v-if="activeId">当前: {{ activeId }}</div>
        <div v-if="undoInfo">
          撤销栈: {{ undoInfo.depth }} 步
          <span v-if="undoInfo.canUndo"> · 可撤销</span>
          <span v-if="undoInfo.canRedo"> · 可重做</span>
        </div>
        <div class="mt-1">{{ statusText }}</div>
        <button
          v-if="activeId"
          class="mt-1 rounded px-2 py-0.5 text-[10px] hover:bg-[var(--color-hover,#313244)]"
          @click="exportCurrent"
        >
          导出当前
        </button>
      </div>
    </aside>

    <!-- 右侧画布区 -->
    <div class="flex flex-1 flex-col overflow-hidden">
      <!-- 快捷操作栏 -->
      <div
        class="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--color-border,#313244)] px-3 text-[10px] text-[var(--color-subtext,#6c7086)]"
      >
        <span>快捷键: Ctrl+Z 撤销 · Delete 删除 · Ctrl+A 全选 · 滚轮缩放 · 中键平移</span>
      </div>

      <!-- 画布 -->
      <div class="flex-1 overflow-hidden">
        <MultiStageRenderer
          :container-ref="engine.containerRef"
          :ruler-config="{ size: 24, step: 100 }"
        />
      </div>
    </div>

    <!-- 隐藏的文件输入 -->
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      multiple
      class="hidden"
      @change="onFileChange"
    />
  </div>
</template>
