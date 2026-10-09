<script setup lang="ts">
/**
 * PoseDemo — 姿态标注工具演示。
 *
 * 工作流（coupled 模式）：
 * - Pose 工具：拖拽画 bbox → 自动创建 Group → 逐个点放关键点
 * - 指针工具：双击 pose Group 进入编辑模式 → 切换 Pose 工具 → 点击点切可见性 / 点空白加点
 * - 任何工具下骨架线均可见（postRender）
 */
import { ref, computed, onMounted } from 'vue';
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import {
  Layer,
  Group,
  Point,
  BackgroundImage,
  registerDefaultTypes,
  PointerTool,
  PoseRectTool,
} from '@viz-annotate/canvas-engine';

registerDefaultTypes();

// ── COCO 17 关键点定义 ──
const keypointDefs = [
  { name: '鼻子', color: '#f38ba8' }, // 0
  { name: '左眼', color: '#fab387' }, // 1
  { name: '右眼', color: '#f9e2af' }, // 2
  { name: '左耳', color: '#a6e3a1' }, // 3
  { name: '右耳', color: '#94e2d5' }, // 4
  { name: '左肩', color: '#89dceb' }, // 5
  { name: '右肩', color: '#74c7ec' }, // 6
  { name: '左肘', color: '#89b4fa' }, // 7
  { name: '右肘', color: '#b4befe' }, // 8
  { name: '左腕', color: '#cba6f7' }, // 9
  { name: '右腕', color: '#f5c2e7' }, // 10
  { name: '左髋', color: '#f38ba8' }, // 11
  { name: '右髋', color: '#fab387' }, // 12
  { name: '左膝', color: '#a6e3a1' }, // 13
  { name: '右膝', color: '#94e2d5' }, // 14
  { name: '左踝', color: '#89dceb' }, // 15
  { name: '右踝', color: '#74c7ec' }, // 16
];

// 骨架连线（名称对，不受索引变化影响）
const skeleton: [string, string][] = [
  ['鼻子', '左眼'],
  ['鼻子', '右眼'],
  ['左眼', '左耳'],
  ['右眼', '右耳'],
  ['左肩', '右肩'],
  ['左肩', '左肘'],
  ['右肩', '右肘'],
  ['左肘', '左腕'],
  ['右肘', '右腕'],
  ['左髋', '右髋'],
  ['左髋', '左膝'],
  ['右髋', '右膝'],
  ['左膝', '左踝'],
  ['右膝', '右踝'],
  ['左肩', '左髋'],
  ['右肩', '右髋'],
];

// ── 引擎 ──
const engine = useCanvasEngine({ pointerMode: 'coupled' });
let shapeLayer: InstanceType<typeof Layer> | null = null;
let poseTool: PoseRectTool | null = null;

const statusText = ref('选择 Pose 工具开始标注');
const poseCount = ref(0);
const activeKeypoints = ref(0);
const isPlacing = ref(false);
const isEditing = ref(false); // ← 新增：跟踪编辑状态
let editingGroup: Group | null = null; // ← 新增：记录正在编辑的 Group

function toggleEdit() {
  if (!poseTool || !engine.stage.value) return;
  const stage = engine.stage.value;
  const sel = stage.getSelectionManager();

  if (isEditing.value && editingGroup) {
    // ── 退出编辑 ──
    sel.exitEditMode();
    editingGroup = null;
    isEditing.value = false;
    stage.draw();
    updateStatus();
    return;
  }

  // ── 进入编辑：找首个选中的 pose Group ──
  let target: Group | null = null;
  for (const id of sel.selectedIds) {
    const node = findNodeById(id);
    if (node instanceof Group && poseTool.isPoseGroup(node)) {
      target = node;
      break;
    }
  }
  // 如果没有选中，找画布上第一个 pose Group
  if (!target && shapeLayer) {
    for (const child of shapeLayer.getChildren()) {
      if (child instanceof Group && poseTool.isPoseGroup(child)) {
        target = child;
        break;
      }
    }
  }
  if (!target) return;

  engine.setActiveTool('pose');
  sel.enterEditMode(String(target._id));
  poseTool.enterEditMode(target);
  editingGroup = target;
  isEditing.value = true;
  stage.draw();
  updateStatus();
}

// ── 图片加载 ──
const fileInput = ref<HTMLInputElement | null>(null);
function loadImage(file: File) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const stage = engine.stage.value;
      if (!stage || !shapeLayer) return;
      shapeLayer.removeChildren();
      shapeLayer.add(new BackgroundImage(img));
      stage.viewport.fitToRect(
        { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight },
        stage.width(),
        stage.height(),
      );
      stage.draw();
      updateStatus();
    };
    img.src = e.target?.result as string;
  };
  reader.readAsDataURL(file);
}
function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.[0]) loadImage(input.files[0]);
  input.value = '';
}

// ── 工具切换 ──
function selectTool(name: string) {
  engine.setActiveTool(name);
  if (name === 'pose') tryEnterEditMode();
}

function tryEnterEditMode() {
  if (!poseTool || !engine.stage.value) return;
  const stage = engine.stage.value;
  const sel = stage.getSelectionManager();
  // 检测 Group 编辑模式（双击进入的）
  const editingGid = sel.editingGroupId;
  if (editingGid) {
    const node = findNodeById(editingGid);
    if (node instanceof Group && poseTool.isPoseGroup(node)) {
      poseTool.enterEditMode(node);
      const pts = node.getChildren().filter(c => c instanceof Point);
      statusText.value = `编辑模式：${pts.length}/${keypointDefs.length} 关键点`;
      activeKeypoints.value = pts.length;
      return;
    }
  }
  // 如果选中了一个 pose Group（非编辑模式），也进入编辑
  if (sel.count === 1) {
    const id = [...sel.selectedIds][0]!;
    const node = findNodeById(id);
    if (node instanceof Group && poseTool.isPoseGroup(node)) {
      poseTool.enterEditMode(node);
      const pts = node.getChildren().filter(c => c instanceof Point);
      statusText.value = `编辑模式：${pts.length}/${keypointDefs.length} 关键点`;
      activeKeypoints.value = pts.length;
    }
  }
}

function findNodeById(id: string): any {
  let found: any = null;
  engine.stage.value?.walk((node: any) => {
    if (!found && String(node._id) === id) found = node;
  });
  return found;
}

// ── 状态更新 ──
function updateStatus() {
  if (!shapeLayer) return;
  const groups = shapeLayer
    .getChildren()
    .filter(c => c instanceof Group && (c as Group).name() === 'pose') as Group[];
  poseCount.value = groups.length;

  const stage = engine.stage.value;
  if (!stage) return;
  const sel = stage.getSelectionManager();

  // 优先检查 PoseRectTool 内部编辑状态（比 editingGroupId 更实时）
  if (poseTool && poseTool.editGroup) {
    const pts = poseTool.editGroup.getChildren().filter(c => c instanceof Point);
    activeKeypoints.value = pts.length;
    isPlacing.value = true;
    if (pts.length < keypointDefs.length) {
      statusText.value = `放置中：${pts.length}/${keypointDefs.length}，点击空白放置 / ESC 取消`;
    } else {
      statusText.value = `已完成全部 ${keypointDefs.length} 个关键点`;
    }
    return;
  }

  // 检查 GroupEditor 的编辑模式
  const editingGid = sel.editingGroupId;
  if (editingGid) {
    const node = findNodeById(editingGid);
    if (node instanceof Group) {
      const pts = node.getChildren().filter(c => c instanceof Point);
      activeKeypoints.value = pts.length;
      isPlacing.value = true;
      if (pts.length < keypointDefs.length) {
        statusText.value = `编辑中：${pts.length}/${keypointDefs.length}，点击空白继续放置`;
      } else {
        statusText.value = `编辑中：已完成全部 ${keypointDefs.length} 个关键点，点击点切换可见性`;
      }
      return;
    }
  }

  activeKeypoints.value = 0;
  isPlacing.value = false;
  if (engine.activeTool.value === 'pose') {
    statusText.value = '拖拽绘制 bbox，自动进入关键点放置';
  } else {
    statusText.value = '双击 pose Group 进入编辑，或切换 Pose 工具新建';
  }
}

// ── 删除关键点 ──
function deleteLastKeypoint() {
  if (!poseTool || !engine.stage.value) return;
  const stage = engine.stage.value;
  const sel = stage.getSelectionManager();
  const editingGid = sel.editingGroupId;
  let group: Group | null = null;
  if (editingGid) {
    const node = findNodeById(editingGid);
    if (node instanceof Group) group = node;
  }
  if (!group && sel.count === 1) {
    const id = [...sel.selectedIds][0]!;
    const node = findNodeById(id);
    if (node instanceof Group) group = node;
  }
  if (group && poseTool.isPoseGroup(group)) {
    if (poseTool.deleteLastKeypoint(group, stage.undoManager)) {
      stage.draw();
      updateStatus();
    }
  }
}

// ── 初始化 ──
onMounted(() => {
  const stage = engine.stage.value;
  if (!stage) return;

  shapeLayer = new Layer();
  stage.add(shapeLayer);

  poseTool = new PoseRectTool({
    shapeLayer,
    shapeConfig: () => ({ stroke: '#89b4fa', strokeWidth: 2 }),
    keypointDefs,
    skeleton,
    keypointConfig: i => ({
      fill: keypointDefs[i]?.color ?? '#888',
      stroke: '#ffffff',
      strokeWidth: 1.5,
      showTooltip: true,
    }),
  });
  poseTool.onComplete = () => updateStatus();

  // 持续轮询 PoseRectTool 状态（比依赖回调更可靠）
  function pollStatus() {
    updateStatus();
    requestAnimationFrame(pollStatus);
  }
  requestAnimationFrame(pollStatus);

  // postRender：任何工具下都绘制骨架线（使用 viewport 变换）
  stage.postRender = (ctx, vp) => {
    if (!shapeLayer || !poseTool) return;
    ctx.save();
    const s = vp.scale * stage.sceneCanvas.pixelRatio;
    ctx.setTransform(
      s,
      0,
      0,
      s,
      vp.offsetX * stage.sceneCanvas.pixelRatio,
      vp.offsetY * stage.sceneCanvas.pixelRatio,
    );
    for (const child of shapeLayer.getChildren()) {
      if (child instanceof Group && poseTool.isPoseGroup(child)) {
        poseTool.drawSkeleton(ctx, child, vp.scale);
      }
    }
    ctx.restore();
  };

  // 注册工具
  const tm = stage.getToolManager();
  tm.register(new PointerTool());
  tm.register(poseTool);
  tm.setActive('pointer');

  // 监听选中变化（非 hover 类型的场景变化也触发）
  stage.getSelectionManager().on('change', () => setTimeout(updateStatus, 50));
  stage.on('sceneChange', (e: any) => {
    if (e.data?.type !== 'hoverChange') setTimeout(updateStatus, 0);
  });

  stage.draw();
});
</script>

<template>
  <div class="flex h-full">
    <!-- 左侧边栏 -->
    <aside
      class="flex w-64 shrink-0 flex-col border-r border-[var(--color-border,#313244)] bg-[var(--color-surface,#1e1e2e)]"
    >
      <!-- 工具栏 -->
      <div class="border-b border-[var(--color-border,#313244)] p-3">
        <div
          class="mb-2 text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
        >
          工具
        </div>
        <div class="flex gap-1">
          <button
            :class="[
              'flex h-9 items-center gap-1.5 rounded px-3 text-xs transition-colors',
              engine.activeTool.value === 'pointer'
                ? 'bg-[var(--color-primary,#6366f1)] text-white'
                : 'hover:bg-[var(--color-hover,#313244)]',
            ]"
            @click="selectTool('pointer')"
          >
            🖱️ 指针
          </button>
          <button
            :class="[
              'flex h-9 items-center gap-1.5 rounded px-3 text-xs transition-colors',
              engine.activeTool.value === 'pose'
                ? 'bg-[var(--color-primary,#6366f1)] text-white'
                : 'hover:bg-[var(--color-hover,#313244)]',
            ]"
            @click="selectTool('pose')"
          >
            🦴 Pose
          </button>
        </div>
      </div>

      <!-- 图片加载 -->
      <div class="border-b border-[var(--color-border,#313244)] p-3">
        <div
          class="mb-2 text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
        >
          图片
        </div>
        <button
          class="w-full rounded border border-dashed border-[var(--color-border,#313244)] px-3 py-2 text-xs text-[var(--color-subtext,#6c7086)] transition-colors hover:border-[var(--color-primary,#6366f1)] hover:text-[var(--color-primary,#6366f1)]"
          @click="fileInput?.click()"
        >
          📁 加载图片
        </button>
      </div>

      <!-- 状态 -->
      <div class="border-b border-[var(--color-border,#313244)] p-3">
        <div
          class="mb-2 text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
        >
          状态
        </div>
        <div class="space-y-1 text-xs text-[var(--color-text,#cdd6f4)]">
          <div>姿态数量: {{ poseCount }}</div>
          <div v-if="isPlacing">
            关键点: {{ activeKeypoints }}/{{ 17 }}
            <span v-if="activeKeypoints >= 17" class="text-[var(--color-green,#a6e3a1)]"
              >✓ 完成</span
            >
            <span v-else class="text-[var(--color-yellow,#f9e2af)]">● 进行中</span>
          </div>
          <div class="mt-2 text-[10px] text-[var(--color-subtext,#6c7086)]">{{ statusText }}</div>
        </div>
      </div>

      <!-- 操作说明 -->
      <div class="flex-1 overflow-y-auto p-3">
        <div
          class="mb-2 text-[10px] font-medium uppercase tracking-wider text-[var(--color-subtext,#6c7086)]"
        >
          操作说明
        </div>
        <div class="space-y-2 text-[10px] text-[var(--color-subtext,#6c7086)]">
          <div>
            <div class="font-medium text-[var(--color-text,#cdd6f4)]">创建 pose</div>
            <div>1. 选择 Pose 工具</div>
            <div>2. 拖拽绘制 bbox</div>
            <div>3. 逐个点击放置 {{ 17 }} 个关键点</div>
            <div>4. 每个点都可 Ctrl+Z 撤销</div>
          </div>
          <div>
            <div class="font-medium text-[var(--color-text,#cdd6f4)]">编辑 pose</div>
            <div>1. 指针工具 → 双击 pose Group</div>
            <div>2. 切换到 Pose 工具</div>
            <div>3. 点击已有关键点 → 切换可见性</div>
            <div>4. 点击空白 → 添加缺失的关键点</div>
          </div>
          <div>
            <div class="font-medium text-[var(--color-text,#cdd6f4)]">可见性状态</div>
            <div>● 实心实线 = 可见 (2)</div>
            <div>◉ 半透明 + 虚线 = 遮挡 (1)</div>
            <div>○ 空心虚线 = 隐藏 (0)</div>
          </div>
          <div>
            <div class="font-medium text-[var(--color-text,#cdd6f4)]">快捷键</div>
            <div>Ctrl+Z — 撤销</div>
            <div>Ctrl+Shift+Z — 重做</div>
            <div>Delete — 删除最后关键点</div>
            <div>ESC — 取消/退出</div>
          </div>
        </div>
      </div>

      <!-- 底部操作 -->
      <div class="space-y-2 border-t border-[var(--color-border,#313244)] p-3">
        <button
          class="w-full rounded px-3 py-1.5 text-xs transition-colors"
          :style="
            isPlacing
              ? 'background: var(--color-yellow-soft, rgba(249,226,175,0.15)); color: var(--color-yellow, #f9e2af)'
              : 'background: var(--color-primary-soft, rgba(99,102,241,0.15)); color: var(--color-primary, #6366f1)'
          "
          @click="toggleEdit()"
        >
          {{ isPlacing ? '⏹ 退出编辑模式' : '✏️ 进入点放置模式' }}
        </button>
        <button
          class="w-full rounded px-3 py-1.5 text-xs transition-colors"
          style="
            background: var(--color-red-soft, rgba(243, 139, 168, 0.15));
            color: var(--color-red, #f38ba8);
          "
          @click="deleteLastKeypoint()"
        >
          🗑️ 删除最后关键点
        </button>
      </div>
    </aside>

    <!-- 右侧画布 -->
    <div class="flex flex-1 flex-col overflow-hidden">
      <div
        class="flex h-8 shrink-0 items-center gap-4 border-b border-[var(--color-border,#313244)] px-3 text-[10px] text-[var(--color-subtext,#6c7086)]"
      >
        <span>Pose 工具: 拖拽画bbox → 逐个放关键点（每个可撤销）</span>
        <span>|</span>
        <span>指针: 双击 Group 进编辑 → 切 Pose 工具</span>
        <span>|</span>
        <span>骨架线任何工具下均可见</span>
      </div>
      <div class="flex-1 overflow-hidden">
        <CanvasRenderer :ruler-config="{ size: 24, step: 50 }" @ready="engine.init" />
      </div>
    </div>

    <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFileChange" />
  </div>
</template>
