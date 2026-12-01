<script setup lang="ts">
/** 骨架预览画布，拖点改坐标、连线改 skeleton，缩放平移自成一套视图状态。 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import type { KeypointDef } from '@viz-annotate/types';
import { withSlotPositions } from '@/lib/keypointLayout';
import { easeOutCubic } from '@/lib/cameraTween';

const { t } = useI18n();
let isDark = document.documentElement.classList.contains('dark');

const props = withDefaults(
  defineProps<{
    modelValue: KeypointDef[];
    skeleton: [number, number][];
    width?: number;
    height?: number;
    ctrlZoom?: boolean;
    showConnections?: boolean;
  }>(),
  { width: 240, height: 180, ctrlZoom: false, showConnections: false },
);

const emit = defineEmits<{
  'update:modelValue': [defs: KeypointDef[]];
  'update:skeleton': [skel: [number, number][]];
}>();

const cvs = ref<HTMLCanvasElement | null>(null);
const R = 7;
const HR = 12;

function setCursor(c: string) {
  if (cvs.value) cvs.value.style.cursor = c;
}

// ---- 视图状态 ----
// zoom 用 ref 让模板中的缩放百分比能响应式更新
// panX/panY 不需要模板展示，用普通变量避免不必要的模板重渲染
const zoom = ref(1);
let panX = 0;
let panY = 0;

// ---- 交互状态（不触发 Vue 响应，手动 scheduleRender） ----
let hoveredDot = -1;
let hoveredConn = -1;
let selectedDots = new Set<number>();
let connectFrom = -1;

let dragDot = -1;
let dragStartPos = new Map<number, { x: number; y: number }>();
let dragLastWorld = { wx: 0, wy: 0 }; // 上一帧的鼠标世界坐标（用于增量拖拽）
let boxFrom: { wx: number; wy: number } | null = null;
let boxTo: { wx: number; wy: number } | null = null;

let panning = false;
let panAnchor = { cx: 0, cy: 0, px: 0, py: 0 };

// ---- 渲染调度（避免每帧重复渲染） ----
let rafId = 0;
function scheduleRender() {
  if (!rafId)
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      render();
    });
}

function kptLabel(i: number) {
  return props.modelValue[i]?.name || `#${i}`;
}

// ---- 坐标系 ----
function s2w(sx: number, sy: number) {
  return { wx: (sx - panX) / zoom.value, wy: (sy - panY) / zoom.value };
}
function n2w(nx: number, ny: number) {
  return { wx: nx * props.width, wy: ny * props.height };
}
/**
 * 摆位补全后的定义。
 *
 * 没有坐标的点全落在 (0.5, 0.5)，一坨连不出形状，也没法拖（拖一个等于拖全部）。
 * 只在这一层补，不动 props —— 用户拖过之后才真的有坐标。
 */
const placed = computed(() => withSlotPositions(props.modelValue));

function dotW(i: number) {
  const k = placed.value[i];
  return n2w(k?.x ?? 0.5, k?.y ?? 0.5);
}

// ---- 命中测试 ----
function hitDot(wx: number, wy: number): number {
  const r = HR / zoom.value;
  const r2 = r * r;
  for (let i = props.modelValue.length - 1; i >= 0; i--) {
    const p = dotW(i);
    if ((wx - p.wx) ** 2 + (wy - p.wy) ** 2 <= r2) return i;
  }
  return -1;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitConn(wx: number, wy: number): number {
  const r = 6 / zoom.value;
  for (let i = props.skeleton.length - 1; i >= 0; i--) {
    const [a, b] = props.skeleton[i]!;
    const pa = dotW(a),
      pb = dotW(b);
    if (segDist(wx, wy, pa.wx, pa.wy, pb.wx, pb.wy) <= r) return i;
  }
  return -1;
}

// ---- 鼠标事件 ----

function onMouseDown(e: MouseEvent) {
  cancelViewTween();
  const rect = cvs.value!.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const { wx, wy } = s2w(sx, sy);

  if (e.button === 1) {
    panning = true;
    panAnchor = { cx: e.clientX, cy: e.clientY, px: panX, py: panY };
    setCursor('move');
    e.preventDefault();
    return;
  }

  if (e.button === 2) {
    const hit = hitDot(wx, wy);
    if (hit >= 0) {
      dragDot = hit;
      setCursor('grabbing');
      // 如果点击的点在已有选区中 → 拖拽整个选区；否则只选它
      if (!selectedDots.has(hit)) {
        selectedDots = new Set([hit]);
      }
      // 记录所有待拖拽点的初始归一化坐标
      dragStartPos = new Map();
      for (const idx of selectedDots) {
        const k = props.modelValue[idx];
        const p = placed.value[idx];
        if (k) dragStartPos.set(idx, { x: p?.x ?? 0.5, y: p?.y ?? 0.5 });
      }
      dragLastWorld = { wx, wy };
      connectFrom = -1;
      scheduleRender();
    }
    return;
  }

  if (e.button === 0) {
    const dotHit = hitDot(wx, wy);
    const connHit = dotHit < 0 ? hitConn(wx, wy) : -1;

    if (dotHit >= 0) {
      if (connectFrom >= 0 && connectFrom !== dotHit) {
        // 有连线起点 + 点了另一个点 → 连线
        const a = Math.min(connectFrom, dotHit);
        const b = Math.max(connectFrom, dotHit);
        if (!props.skeleton.some(([sa, sb]) => sa === a && sb === b)) {
          emit('update:skeleton', [...props.skeleton, [a, b]]);
        }
        connectFrom = -1;
        selectedDots = new Set();
        setCursor('default');
      } else {
        // 选中 + 设为连线起点
        selectedDots = new Set([dotHit]);
        connectFrom = dotHit;
        setCursor('crosshair');
      }
      scheduleRender();
    } else if (connHit >= 0) {
      const skel = [...props.skeleton];
      skel.splice(connHit, 1);
      emit('update:skeleton', skel);
    } else {
      connectFrom = -1;
      selectedDots = new Set();
      setCursor('crosshair');
      boxFrom = { wx, wy };
      boxTo = { wx, wy };
      scheduleRender();
    }
  }
}

function onMouseMove(e: MouseEvent) {
  const rect = cvs.value!.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const { wx, wy } = s2w(sx, sy);

  if (panning) {
    panX = panAnchor.px + (e.clientX - panAnchor.cx);
    panY = panAnchor.py + (e.clientY - panAnchor.cy);
    scheduleRender();
    return;
  }

  if (dragDot >= 0) {
    // 世界坐标增量 → 归一化增量，所有选中点一起移动
    const dwx = (wx - dragLastWorld.wx) / props.width;
    const dwy = (wy - dragLastWorld.wy) / props.height;
    dragLastWorld = { wx, wy };
    const defs = props.modelValue.map((k, i) => {
      if (dragStartPos.has(i)) {
        const s = dragStartPos.get(i)!;
        s.x = Math.max(0, Math.min(1, s.x + dwx));
        s.y = Math.max(0, Math.min(1, s.y + dwy));
        return { ...k, x: s.x, y: s.y };
      }
      return k;
    });
    emit('update:modelValue', defs);
    return;
  }

  if (boxFrom) {
    boxTo = { wx, wy };
    scheduleRender();
    return;
  }

  // 悬停（只在变化时触发渲染）
  const newDot = hitDot(wx, wy);
  const newConn = newDot < 0 ? hitConn(wx, wy) : -1;
  if (newDot !== hoveredDot || newConn !== hoveredConn) {
    hoveredDot = newDot;
    hoveredConn = newConn;
    if (hoveredDot >= 0) setCursor('grab');
    else if (hoveredConn >= 0) setCursor('pointer');
    else setCursor('crosshair');
    scheduleRender();
  }
}

function onMouseUp() {
  if (panning) {
    panning = false;
    setCursor('crosshair');
    return;
  }
  if (dragDot >= 0) {
    dragDot = -1;
    setCursor('crosshair');
    return;
  }
  if (boxFrom && boxTo) {
    const x1 = Math.min(boxFrom.wx, boxTo.wx);
    const y1 = Math.min(boxFrom.wy, boxTo.wy);
    const x2 = Math.max(boxFrom.wx, boxTo.wx);
    const y2 = Math.max(boxFrom.wy, boxTo.wy);
    const sel = new Set<number>();
    props.modelValue.forEach((k, i) => {
      const p = n2w(k.x ?? 0.5, k.y ?? 0.5);
      if (p.wx >= x1 && p.wx <= x2 && p.wy >= y1 && p.wy <= y2) sel.add(i);
    });
    if (sel.size > 0) selectedDots = sel;
    boxFrom = null;
    boxTo = null;
    scheduleRender();
  }
}

const onMouseLeave = () => {
  hoveredDot = -1;
  hoveredConn = -1;
  if (dragDot >= 0) dragDot = -1;
  if (boxFrom) {
    boxFrom = null;
    boxTo = null;
  }
  setCursor('default');
  scheduleRender();
};

function onContextMenu(e: MouseEvent) {
  if (dragDot >= 0) {
    e.preventDefault();
    return;
  }
  const rect = cvs.value!.getBoundingClientRect();
  const { wx, wy } = s2w(e.clientX - rect.left, e.clientY - rect.top);
  if (hitDot(wx, wy) >= 0) e.preventDefault();
}

function onWheel(e: WheelEvent) {
  cancelViewTween();
  if (props.ctrlZoom && !e.ctrlKey) return;
  e.preventDefault();
  const rect = cvs.value!.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const wx = (sx - panX) / zoom.value;
  const wy = (sy - panY) / zoom.value;
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  const newZoom = Math.max(0.5, Math.min(8, zoom.value * factor));
  panX = sx - wx * newZoom;
  panY = sy - wy * newZoom;
  zoom.value = newZoom;
  scheduleRender();
}

// ---- 工具栏 ----

/**
 * 镜头缓动。只给两个工具栏按钮用，滚轮与中键平移都会立刻取消它 ——
 * 手势期间插值会与用户争用同一个 `panX/panY`。
 */
const VIEW_DURATION = 200;
let viewFrame = 0;

function cancelViewTween() {
  if (viewFrame) cancelAnimationFrame(viewFrame);
  viewFrame = 0;
}

function animateView(to: { z: number; x: number; y: number }) {
  cancelViewTween();
  const from = { z: zoom.value, x: panX, y: panY };
  if (
    Math.abs(to.z - from.z) < 1e-6 &&
    Math.abs(to.x - from.x) < 0.5 &&
    Math.abs(to.y - from.y) < 0.5
  ) {
    scheduleRender();
    return;
  }
  const start = performance.now();
  viewFrame = requestAnimationFrame(function step() {
    const e = easeOutCubic(Math.min(1, (performance.now() - start) / VIEW_DURATION));
    zoom.value = from.z + (to.z - from.z) * e;
    panX = from.x + (to.x - from.x) * e;
    panY = from.y + (to.y - from.y) * e;
    scheduleRender();
    viewFrame = e < 1 ? requestAnimationFrame(step) : 0;
  });
}

function fitContent() {
  const defs = props.modelValue;
  if (defs.length === 0) {
    resetView();
    return;
  }
  let x0 = 1,
    x1 = 0,
    y0 = 1,
    y1 = 0;
  for (const k of placed.value) {
    const x = k.x ?? 0.5,
      y = k.y ?? 0.5;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const pad = 0.15;
  const rx = Math.max(x1 - x0 + pad * 2, 0.1);
  const ry = Math.max(y1 - y0 + pad * 2, 0.1);
  const W = props.width;
  const H = props.height;
  const z = Math.max(0.5, Math.min(6, Math.min(1 / rx, 1 / ry)));
  // 将内容中心映射到画布中心
  animateView({
    z,
    x: W / 2 - ((x0 + x1) / 2) * W * z,
    y: H / 2 - ((y0 + y1) / 2) * H * z,
  });
}

function resetView() {
  animateView({ z: 1, x: 0, y: 0 });
}

// ---- 渲染 ----

function render() {
  const el = cvs.value;
  if (!el) return;
  const ctx = el.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const W = props.width;
  const H = props.height;

  el.width = W * dpr;
  el.height = H * dpr;
  el.style.width = `${W}px`;
  el.style.height = `${H}px`;

  // 统一使用世界坐标变换：所有绘制（背景/边框/内容）在同一坐标系
  ctx.setTransform(dpr * zoom.value, 0, 0, dpr * zoom.value, dpr * panX, dpr * panY);

  // 背景 — 填满 canvas 元素在世界坐标中的覆盖范围
  ctx.fillStyle = isDark ? 'oklch(0.145 0 0 / 0.3)' : 'oklch(0.95 0 0 / 0.3)';
  const bgX = -panX / zoom.value;
  const bgY = -panY / zoom.value;
  const bgW = W / zoom.value;
  const bgH = H / zoom.value;
  ctx.fillRect(bgX, bgY, bgW, bgH);

  // 画布内容区 — 世界坐标 [0, W] × [0, H]
  ctx.fillStyle = isDark ? '#0c0c0c' : '#f5f5f5';
  ctx.fillRect(0, 0, W, H);

  // 画布边框 — 与裁剪区域完全一致
  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1 / zoom.value;
  ctx.strokeRect(0, 0, W, H);

  // 裁剪到画布区域
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  const defs = props.modelValue;
  const skel = props.skeleton;
  const lw = 1.5 / zoom.value;
  const fontSz = Math.max(7, Math.round(9 / zoom.value));

  // 连线
  ctx.lineCap = 'round';
  for (let i = 0; i < skel.length; i++) {
    const [a, b] = skel[i]!;
    const pa = dotW(a),
      pb = dotW(b);
    ctx.beginPath();
    ctx.moveTo(pa.wx, pa.wy);
    ctx.lineTo(pb.wx, pb.wy);
    const isHov = hoveredConn === i;
    ctx.strokeStyle = isHov ? '#ef4444' : (defs[a]?.color ?? '#888');
    ctx.lineWidth = (isHov ? 3 : 2) / zoom.value;
    ctx.globalAlpha = isHov ? 1 : 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 框选
  if (boxFrom && boxTo) {
    const bx1 = Math.min(boxFrom.wx, boxTo.wx);
    const by1 = Math.min(boxFrom.wy, boxTo.wy);
    const bw = Math.abs(boxTo.wx - boxFrom.wx);
    const bh = Math.abs(boxTo.wy - boxFrom.wy);
    ctx.fillStyle = 'rgba(59,130,246,0.08)';
    ctx.fillRect(bx1, by1, bw, bh);
    ctx.strokeStyle = 'rgba(59,130,246,0.5)';
    ctx.lineWidth = 1 / zoom.value;
    ctx.setLineDash([4 / zoom.value, 3 / zoom.value]);
    ctx.strokeRect(bx1, by1, bw, bh);
    ctx.setLineDash([]);
  }

  // 关键点
  for (let i = 0; i < defs.length; i++) {
    const kpt = defs[i]!;
    const p = dotW(i);
    const isHov = hoveredDot === i;
    const isDrag = dragDot === i;
    const isSel = selectedDots.has(i);
    const isConn = connectFrom === i;

    if (isDrag || isConn) {
      ctx.beginPath();
      ctx.arc(p.wx, p.wy, (R + 5) / zoom.value, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(59,130,246,0.18)';
      ctx.fill();
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = lw;
      ctx.stroke();
    } else if (isSel) {
      ctx.beginPath();
      ctx.arc(p.wx, p.wy, (R + 4) / zoom.value, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(59,130,246,0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(59,130,246,0.5)';
      ctx.lineWidth = lw;
      ctx.stroke();
    } else if (isHov) {
      ctx.beginPath();
      ctx.arc(p.wx, p.wy, (R + 3) / zoom.value, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(p.wx, p.wy, R / zoom.value, 0, Math.PI * 2);
    ctx.fillStyle = kpt.color;
    ctx.fill();
    ctx.strokeStyle = isSel ? '#3b82f6' : isDark ? '#fff' : '#333';
    ctx.lineWidth = lw;
    ctx.stroke();

    const name = kpt.name || `#${i}`;
    ctx.font = `bold ${fontSz}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(name).width;
    const pad = 2 / zoom.value;
    const labelH = fontSz + 2 / zoom.value;
    ctx.fillStyle = isDark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.8)';
    ctx.fillRect(p.wx - tw / 2 - pad, p.wy + (R + 2) / zoom.value, tw + pad * 2, labelH);
    ctx.fillStyle = isDark ? '#fff' : '#111';
    ctx.fillText(name, p.wx, p.wy + (R + 3) / zoom.value);
  }

  ctx.restore();
}

// props 变化时重绘（数据增删改）
watch([() => props.modelValue, () => props.skeleton], scheduleRender, { deep: true });
// 监听主题变化（.dark class 切换）自动重绘
let themeObserver: MutationObserver | null = null;

onMounted(() => {
  nextTick(scheduleRender);
  themeObserver = new MutationObserver(() => {
    const newDark = document.documentElement.classList.contains('dark');
    if (newDark !== isDark) {
      isDark = newDark;
      scheduleRender();
    }
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
});
onBeforeUnmount(() => {
  cancelAnimationFrame(rafId);
  cancelViewTween();
  themeObserver?.disconnect();
});

defineExpose({ resetView, fitContent, scheduleRender });
</script>

<template>
  <div class="flex h-full gap-2">
    <!-- 左侧：连接列表 -->
    <div
      v-if="showConnections"
      class="w-32 shrink-0 overflow-y-auto border-r border-border/30 pr-2"
    >
      <div class="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        {{ t('pose.connections.title') }}
      </div>
      <div
        v-for="(pair, ci) in skeleton"
        :key="ci"
        class="flex items-center gap-1 py-0.5 text-[10px] hover:bg-accent/30"
      >
        <span
          class="size-1.5 shrink-0 rounded-full"
          :style="{ background: modelValue[pair[0]]?.color }"
        />
        <span class="min-w-0 flex-1 truncate" :title="kptLabel(pair[0])">{{
          kptLabel(pair[0])
        }}</span>
        <span class="shrink-0 text-muted-foreground">—</span>
        <span
          class="size-1.5 shrink-0 rounded-full"
          :style="{ background: modelValue[pair[1]]?.color }"
        />
        <span class="min-w-0 flex-1 truncate" :title="kptLabel(pair[1])">{{
          kptLabel(pair[1])
        }}</span>
        <button
          class="tap shrink-0 text-muted-foreground/50 hover:text-destructive"
          @click="
            () => {
              const skel = [...skeleton];
              skel.splice(ci, 1);
              emit('update:skeleton', skel);
            }
          "
        >
          x
        </button>
      </div>
    </div>

    <!-- 右侧：工具栏 + 画布 -->
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <div class="flex items-center gap-1">
        <span class="text-[10px] text-muted-foreground">{{ Math.round(zoom * 100) }}%</span>
        <div class="flex-1" />
        <button
          class="tap rounded p-0.5 text-muted-foreground/60 hover:bg-accent/50 hover:text-foreground"
          :title="t('pose.skeletonFitContent')"
          @click="fitContent"
        >
          <svg
            class="size-3.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          >
            <rect x="3" y="3" width="10" height="10" rx="1" />
            <path
              d="M1 5V2a1 1 0 0 1 1-1h3M11 1h3a1 1 0 0 1 1 1v3M15 11v3a1 1 0 0 1-1 1h-3M5 15H2a1 1 0 0 1-1-1v-3"
            />
          </svg>
        </button>
        <button
          class="tap rounded p-0.5 text-muted-foreground/60 hover:bg-accent/50 hover:text-foreground"
          :title="t('pose.skeletonResetView')"
          @click="resetView"
        >
          <svg
            class="size-3.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          >
            <rect x="1" y="1" width="14" height="14" rx="2" />
            <path d="M4 8h8M8 4v8" />
          </svg>
        </button>
      </div>

      <canvas
        ref="cvs"
        :style="{
          width: width + 'px',
          height: height + 'px',
        }"
        class="rounded border border-border/60"
        @mouseenter="() => setCursor('crosshair')"
        @mousedown="onMouseDown"
        @mousemove="onMouseMove"
        @mouseup="onMouseUp"
        @mouseleave="onMouseLeave"
        @contextmenu="onContextMenu"
        @wheel="onWheel"
      />
    </div>
  </div>
</template>
