<script setup lang="ts">
/**
 * ExportDemo — 图片与 JSON 导出/导入演示。
 *
 * 目的：验证 canvas-engine 的多种导出能力。
 *
 * 演示的引擎特性：
 * - **Stage.toDataURL()**：将画布导出为 PNG data URL（Base64 编码）
 * - **Stage.toBlob()**：将画布导出为 Blob 对象，适合大图或上传场景
 * - **ShapeSerializer.stringify()**：将形状列表序列化为 JSON（pretty-print）
 * - **ShapeSerializer.parse()**：从 JSON 字符串反序列化并恢复形状
 *
 * 关键交互：
 * - 选择绘制工具（矩形/圆形/多边形）在画布上创建形状
 * - 点击「导出 PNG」或「导出 Blob」生成图片预览
 * - 点击「下载」将图片保存到本地
 * - 点击「导出 JSON」序列化形状，点击「导入 JSON」从文本恢复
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
  ShapeSerializer,
  registerDefaultTypes,
  type SceneEvent,
  type Shape,
  type Container,
} from '@viz-annotate/canvas-engine';

registerDefaultTypes();

const engine = useCanvasEngine({ pointerMode: 'coupled' });

const statusText = ref('在画布上绘制形状，然后导出');
const imageUrl = ref('');
const jsonText = ref('');
const showJson = ref(false);

let shapeLayer: Layer | null = null;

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

// ── 工具 ──
/** 当前激活的绘图工具名称 */
const activeTool = ref('pointer');

/** 可用工具列表（指针 + 3 种绘制工具） */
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

/** 画布就绪回调 — 初始化引擎、注册工具、添加预置形状 */
function onReady(el: HTMLDivElement) {
  engine.init(el);
  const s = engine.stage.value;
  if (!s) return;

  shapeLayer = new Layer({ name: 'shapes' });
  s.add(shapeLayer);

  s.getToolManager().register(new PointerTool());
  s.getToolManager().register(new RectTool({ shapeLayer, shapeConfig: () => nextColor() }));
  s.getToolManager().register(new CircleTool({ shapeLayer, shapeConfig: () => nextColor() }));
  s.getToolManager().register(new PolygonTool({ shapeLayer, shapeConfig: () => nextColor() }));
  engine.setActiveTool('pointer');

  // 预置形状
  shapeLayer.add(
    new Rect({
      x: 50,
      y: 50,
      width: 120,
      height: 80,
      fill: 'rgba(137, 180, 250, 0.5)',
      stroke: '#89b4fa',
      strokeWidth: 2,
      name: 'rect',
    }),
    new Circle({
      x: 280,
      y: 90,
      radius: 45,
      fill: 'rgba(166, 227, 161, 0.5)',
      stroke: '#a6e3a1',
      strokeWidth: 2,
      name: 'circle',
    }),
    new Polygon({
      points: [
        { x: 420, y: 50 },
        { x: 500, y: 70 },
        { x: 520, y: 150 },
        { x: 440, y: 170 },
        { x: 400, y: 110 },
      ],
      fill: 'rgba(243, 139, 168, 0.5)',
      stroke: '#f38ba8',
      strokeWidth: 2,
      name: 'polygon',
      closed: true,
    }),
  );

  s.draw();
}

/**
 * 导出画布为 PNG data URL（Stage.toDataURL）。
 * 结果存储在 imageUrl 中供预览和下载。
 */
function exportPNG() {
  const s = engine.stage.value;
  if (!s) return;
  s.draw(); // 确保最新状态
  const url = s.toDataURL({ type: 'image/png' });
  imageUrl.value = url;
  statusText.value = `PNG 导出成功 (${url.length} 字符)`;
}

/**
 * 导出画布为 Blob 对象（Stage.toBlob）。
 * 适用于大尺寸图片或需要上传到服务器的场景。
 */
async function exportBlob() {
  const s = engine.stage.value;
  if (!s) return;
  s.draw();
  const blob = await s.toBlob({ type: 'image/png' });
  const url = URL.createObjectURL(blob);
  imageUrl.value = url;
  statusText.value = `Blob 导出成功 (${(blob.size / 1024).toFixed(1)} KB)`;
}

/**
 * 创建临时 <a> 标签触发浏览器下载当前预览图片。
 * 文件名为 "annotation.png"。
 */
function downloadImage() {
  if (!imageUrl.value) return;
  const link = document.createElement('a');
  link.href = imageUrl.value;
  link.download = 'annotation.png';
  link.click();
}

/**
 * 将图层中所有形状序列化为 JSON 字符串（ShapeSerializer.stringify）。
 * 格式化输出（pretty-print），结果存入 jsonText 并显示 JSON 面板。
 */
function exportJSON() {
  if (!shapeLayer) return;
  jsonText.value = ShapeSerializer.stringify(
    shapeLayer.getChildren() as (Shape | Container)[],
    true,
  );
  showJson.value = true;
  statusText.value = `JSON 导出成功 (${jsonText.value.length} 字符)`;
}

/**
 * 从 JSON 字符串反序列化形状并恢复到图层（ShapeSerializer.parse）。
 * 清空当前图层后重新添加解析出的形状。
 */
function importJSON() {
  if (!jsonText.value || !shapeLayer) return;
  try {
    const shapes = ShapeSerializer.parse(jsonText.value);
    shapeLayer.removeChildren();
    for (const s of shapes) shapeLayer.add(s);
    engine.stage.value?.draw();
    statusText.value = `导入成功：${shapes.length} 个形状`;
  } catch (err) {
    statusText.value = `导入失败：${err}`;
  }
}
</script>

<template>
  <div class="flex h-full flex-col gap-3 p-4">
    <!-- 页面标题 -->
    <div class="text-center">
      <h2 class="text-lg font-semibold">ExportDemo — 图片 + JSON 导出</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        stage.toDataURL() · stage.toBlob() · ShapeSerializer
      </p>
    </div>

    <!-- 工具栏：绘制工具切换 + 导出/导入操作按钮 -->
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

      <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="exportPNG">
        🖼 导出 PNG
      </button>
      <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="exportBlob">
        📦 导出 Blob
      </button>
      <button
        class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
        :disabled="!imageUrl"
        @click="downloadImage"
      >
        💾 下载
      </button>

      <div class="h-6 w-px bg-border" />

      <button class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface" @click="exportJSON">
        📋 导出 JSON
      </button>
      <button
        class="rounded bg-elevated px-2 py-1 text-xs hover:bg-surface"
        :disabled="!jsonText"
        @click="importJSON"
      >
        📥 导入 JSON
      </button>
    </div>

    <!-- 状态 -->
    <!-- 状态提示栏 -->
    <div class="text-center text-xs text-foreground-muted">{{ statusText }}</div>

    <div class="flex min-h-0 flex-1 gap-3">
      <!-- 画布区域 -->
      <div class="flex-shrink-0 overflow-hidden rounded border border-border">
        <CanvasRenderer :width="700" :height="350" @ready="onReady" />
      </div>

      <!-- 右侧预览面板 -->
      <div class="flex min-w-[280px] flex-1 flex-col gap-3">
        <!-- 图片预览：导出的 PNG 或 Blob URL -->
        <div class="rounded border border-border bg-elevated p-3">
          <div class="mb-2 text-xs font-medium text-foreground-muted">图片预览</div>
          <div v-if="imageUrl" class="overflow-hidden rounded border border-border">
            <img :src="imageUrl" class="max-h-[200px] w-full object-contain" alt="export preview" />
          </div>
          <div v-else class="py-6 text-center text-[11px] text-foreground-faint">
            点击「导出 PNG」或「导出 Blob」
          </div>
        </div>

        <!-- JSON 预览：序列化后的形状数据（可展开/收起） -->
        <div class="flex-1 rounded border border-border bg-elevated p-3">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs font-medium text-foreground-muted">JSON</span>
            <button
              v-if="jsonText"
              class="text-[10px] text-primary hover:underline"
              @click="showJson = !showJson"
            >
              {{ showJson ? '收起' : '展开' }}
            </button>
          </div>
          <textarea
            v-if="showJson && jsonText"
            v-model="jsonText"
            readonly
            class="h-[90%] w-full resize-none rounded border border-border bg-surface p-2 font-mono text-[10px] text-foreground-subtle"
          />
          <div v-else class="py-4 text-center text-[11px] text-foreground-faint">
            点击「导出 JSON」
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
