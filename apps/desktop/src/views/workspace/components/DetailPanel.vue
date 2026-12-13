<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Annotation, Point } from '@viz-annotate/types';
import {
  Button,
  NumberField,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@viz-annotate/ui';
import {
  circleFromPoints,
  circleToPoints,
  ellipseFromPoints,
  ellipseToPoints,
  isEditableDimension,
  lineAngleDeg,
  lineFromPoints,
  lineLength,
  lineToPoints,
  lineWithAngle,
  normalizeAngleDeg,
  obbShapeFromPoints,
  obbShapeToPoints,
  polygonStats,
  rectFromPoints,
  rectToPoints,
  type CircleParams,
  type EllipseParams,
  type LineParams,
  type ObbShapeParams,
  type PointParams,
  type RectAnchor,
  type RectParams,
} from '@viz-annotate/utils';
import { useVirtualRange } from '@viz-annotate/composables';
import { LockIcon, Trash2Icon } from '@lucide/vue';
import { Icon, type IconName } from '@/components/icons';
import BasePanel from '@/components/shared/BasePanel.vue';
import { useProjectStore } from '@/stores/project';
import ParamField from './ParamField.vue';

/**
 * 标注详情面板。
 *
 * 重做的核心是按类型给参数视图，而不是把所有控制点平铺列出：
 * 用户理解这个形状用的是什么概念（中心 + 宽高 + 角度），面板就显示什么概念。
 * 椭圆的「#1 #2 #3」、OBB 改角点破坏矩形，都是「拿控制点当编辑界面」的直接后果。
 *
 * 交互契约（三条，都写在代码里而不是靠约定）：
 *
 * - 参数为准，不反推（规则 D）：{@link geom} 是编辑期间的真源，写回时
 *   `pointsFromGeom` 从参数重算控制点。只在外部真的改了点位时才反读一次，
 *   用签名比对挡掉自己写回引起的回流。
 * - 一次用户意图 = 一步撤销（规则 B）：`ParamField` 的实时改动带 `coalesceKey`，
 *   失焦 / Enter / Esc 发 `endEdit` 关掉合并窗口。
 * - 只读 / 可编辑视觉分区（规则 A）：可编辑是输入框，只读是弱化色纯文本，
 *   控制点一律降级进折叠区，不再是一等公民。
 */

const { t } = useI18n();

/**
 * 选中集合由 store 决定：0 条 = 未选中、1 条 = 单选详情、多条 = 批量面板。
 * 这样面板不必再让父组件逐个透传要什么。
 */
const store = useProjectStore();

/**
 * 唯一保留的 prop：画布 ↔ 面板的联动状态，不属于 store。
 *
 * 业务数据都走 store，但「画布上选中了哪个顶点」是画布的交互瞬时状态，
 * 和 `PanelRenderer` 上的 `placing` / `hoveredKpIndex` 同类，住在工作台页面。
 */
const props = defineProps<{
  /** 画布上选中的多边形顶点下标（红色选中点）；不属于当前选中标注时为 null */
  selectedVertexIndex?: number | null;
}>();

const emit = defineEmits<{
  updatePoints: [id: string, points: Point[], coalesceKey?: string];
  updateLabel: [id: string, labelId: string];
  deletePoint: [id: string, pointIndex: number];
  /** 面板中悬浮某个控制点行，通知 canvas 高亮（-1 表示离开） */
  hoverPoint: [id: string, pointIndex: number];
  /** 编辑结束（失焦 / Enter / Esc），父级关闭撤销合并窗口 */
  endEdit: [];
  /** 多选：批量改标签（锁定 / 隐藏走标注列表的工具栏） */
  relabelSelected: [labelId: string];
  /** 锁定态就地切换：面板把几何冻住了，得给一条出去的路 */
  toggleLock: [id: string];
}>();

// ── 选中态 ─────────────────────────────────────────────────────────

const single = computed<Annotation | null>(() =>
  store.selectedAnnotations.length === 1 ? store.selectedAnnotations[0]! : null,
);
const isMulti = computed(() => store.selectedAnnotations.length > 1);

/**
 * 锁定的标注只读。
 *
 * 锁挡住的是内容：坐标、标签、形状种类。`locked` / `hidden` 两个状态本身照旧可改，
 * 否则锁上就再也打不开。落地那层 `patchAnnotation` 同一套规矩，这里的 `disabled`
 * 只是把手感摆到界面上。
 */
const isLocked = computed(() => single.value?.locked ?? false);

// ── 标签 ───────────────────────────────────────────────────────────

function handleLabelChange(labelId: string) {
  if (isMulti.value) {
    emit('relabelSelected', labelId);
    return;
  }
  if (!single.value) return;
  emit('updateLabel', single.value.id, labelId);
}

// ── 矩形锚点偏好（会话级，刻意不落盘）──────────────────────────
//
// 用户拍板：进项目时回到第一项，项目开着就一直用同一个，不进 settings.json / cfg.json。
// 它是使用习惯不是项目属性。随工作台一起挂载/销毁（App.vue 的 router-view 按
// fullPath 换 key），所以「重进项目 = 重新 setup = 回到默认」自然发生，不需要额外重置时机。
//
// 只有 rectangle / pose 外框有锚点：轴对齐矩形的「左上角」在任何平移缩放下都是同一个角。
// OBB 旋转后「左上」不唯一，只认中心点，见 {@link ObbShapeParams}。
const rectAnchor = ref<RectAnchor>('topLeft');

// ── 几何真源 ───────────────────────────────────────────────────────

/** 面板内部的几何表示。`polygon` 不参数化，走下面的顶点列表 */
type GeomState =
  | { kind: 'point'; p: PointParams }
  | { kind: 'rect'; p: RectParams }
  | { kind: 'circle'; p: CircleParams }
  | { kind: 'ellipse'; p: EllipseParams }
  | { kind: 'line'; p: LineParams }
  | { kind: 'obb'; p: ObbShapeParams }
  | { kind: 'polygon' };

const geom = ref<GeomState | null>(null);

/** 把一条标注读成参数。只在外部点位真的变了时调用 */
function geomFromAnnotation(ann: Annotation): GeomState | null {
  const pts = ann.points;
  switch (ann.annotationType) {
    case 'point':
      return pts[0] ? { kind: 'point', p: { x: pts[0].x, y: pts[0].y } } : null;
    case 'circle':
      return pts.length >= 1 ? { kind: 'circle', p: circleFromPoints(pts) } : null;
    case 'ellipse':
      return pts.length >= 1 ? { kind: 'ellipse', p: ellipseFromPoints(pts) } : null;
    case 'line':
      return pts.length >= 1 ? { kind: 'line', p: lineFromPoints(pts) } : null;
    case 'obb':
    case 'fixed_obb':
    case 'line_obb':
      return pts.length >= 4 ? { kind: 'obb', p: obbShapeFromPoints(pts) } : null;
    case 'rectangle':
    case 'pose':
      return pts.length >= 1 ? { kind: 'rect', p: rectFromPoints(pts, rectAnchor.value) } : null;
    case 'polygon':
      return { kind: 'polygon' };
    default:
      return null;
  }
}

/** 从参数重算控制点。写回永远走这里，绝不从显示值反推 */
function pointsFromGeom(g: GeomState): Point[] {
  switch (g.kind) {
    case 'point':
      return [{ x: g.p.x, y: g.p.y }];
    case 'rect':
      return rectToPoints(g.p);
    case 'circle':
      return circleToPoints(g.p);
    case 'ellipse':
      return ellipseToPoints(g.p);
    case 'line':
      return lineToPoints(g.p);
    case 'obb':
      return obbShapeToPoints(g.p);
    case 'polygon':
      return [];
  }
}

/** 尺寸类字段是否越界（宽/高/半径），越界就报红且不写回 */
function invalidSize(v: number): boolean {
  return !isEditableDimension(v);
}

const sizeInvalid = computed(() => {
  const g = geom.value;
  if (!g) return { w: false, h: false, r: false, rx: false, ry: false };
  const out = { w: false, h: false, r: false, rx: false, ry: false };
  if (g.kind === 'rect' || g.kind === 'obb') {
    out.w = invalidSize(g.p.w);
    out.h = invalidSize(g.p.h);
  } else if (g.kind === 'circle') {
    out.r = invalidSize(g.p.r);
  } else if (g.kind === 'ellipse') {
    out.rx = invalidSize(g.p.rx);
    out.ry = invalidSize(g.p.ry);
  }
  return out;
});

/** 全部尺寸合法才允许写回。越界时就地标红，不静默钳制成别的几何 */
const canWriteGeom = computed(() => {
  const g = geom.value;
  if (!g || g.kind === 'polygon') return false;
  return !Object.values(sizeInvalid.value).some(Boolean);
});

// ── 自写回签名：挡住「自己写回 → 反读 → 顶掉正在输入的值」──────────

function signature(points: readonly { x: number; y: number }[]): string {
  let s = '';
  for (const p of points) s += `${p.x},${p.y};`;
  return s;
}

let lastWrittenSig = '';

/**
 * 最近一次跳到的顶点下标，目标行据此高亮。
 *
 * 跳转必须有看得见的结果：顶点不多时列表本来就装得下整个视口，滚动量会被夹成 0，
 * 点了「跳转」看起来就是毫无反应。高亮让这个按钮在任何长度的列表上都回应用户。
 *
 * 声明在 `rebuild()` 之前。它要清这个值，放后面就是 TDZ。
 */
const jumpedIndex = ref<number | null>(null);

/** 重建面板内部状态。外部点位变化、换锚点、换选中对象时调用 */
function rebuild(): void {
  const ann = single.value;
  if (!ann) {
    geom.value = null;
    editPoints.value = [];
    lastWrittenSig = '';
    jumpedIndex.value = null;
    return;
  }
  geom.value = geomFromAnnotation(ann);
  editPoints.value =
    ann.annotationType === 'polygon'
      ? ann.points.map((p, i) => ({ label: `#${i + 1}`, x: p.x, y: p.y }))
      : [];
  lastWrittenSig = signature(ann.points);
  jumpedIndex.value = null;
}

/**
 * 一次编辑结束（失焦 / Enter / Esc）。
 *
 * 有尺寸越界时直接回到上一个合法值，不把非法值留在框里。留着的话用户会以为
 * 「输进去了」，按 Ctrl+Z 却发现数值没动。非法值本来就因为 `canWriteGeom` 被挡在
 * 几何外面，撤销自然无事发生。报红只发生在编辑过程中，提交时就地纠正。
 */
function handleEndEdit(): void {
  const g = geom.value;
  if (g && g.kind !== 'polygon' && !canWriteGeom.value) rebuild();
  emit('endEdit');
}

/** 写回一次几何；记录签名，避免同步把正在输入的字段顶掉 */
function writePoints(points: Point[], coalesceKey: string): void {
  const ann = single.value;
  if (!ann) return;
  lastWrittenSig = signature(points);
  emit('updatePoints', ann.id, points, coalesceKey);
}

watch(
  () => single.value?.id,
  () => rebuild(),
);

// 只有外部改动（画布拖动、撤销、别处写入）才重建：
// 签名与我们上次写回的一致就说明是自己那一笔，不动它。
watch(
  () => single.value?.points,
  pts => {
    if (!single.value || !pts) return;
    if (signature(pts) === lastWrittenSig) return;
    rebuild();
  },
  { deep: true },
);

// ── 参数字段写回 ───────────────────────────────────────────────────

function setGeomField(name: string, value: number): void {
  const g = geom.value;
  const ann = single.value;
  if (!g || !ann || g.kind === 'polygon') return;
  // 角度折进规范区间 (-180, 180]，显示值和写回值才不会各说各话
  (g.p as Record<string, number>)[name] = name === 'angleDeg' ? normalizeAngleDeg(value) : value;
  if (!canWriteGeom.value) return;
  writePoints(pointsFromGeom(g), `${ann.id}:geom:${name}`);
}

function changeLineAngle(value: number): void {
  const g = geom.value;
  const ann = single.value;
  if (!g || !ann || g.kind !== 'line') return;
  // 固定起点转终点：起点不动，终点绕它转，长度保持
  g.p = lineWithAngle(g.p, value);
  writePoints(lineToPoints(g.p), `${ann.id}:geom:angle`);
}

/**
 * 换矩形锚点：只是换 (x, y) 的含义，几何不变，所以从控制点重新读一遍即可，不写回。
 *
 * OBB 不走这里：旋转之后「左上/角点」不唯一，它只认中心点。
 */
function changeRectAnchor(value: string): void {
  if (geom.value?.kind !== 'rect') return;
  rectAnchor.value = value as RectAnchor;
  rebuild();
}

// ── 多边形顶点列表（唯一真需要逐点编辑的类型）─────────────────────

const editPoints = ref<{ label: string; x: number; y: number }[]>([]);

function commitVertex(idx: number, axis: 'x' | 'y', value: number): void {
  const row = editPoints.value[idx];
  const ann = single.value;
  if (!row || !ann) return;
  row[axis] = value;
  writePoints(
    editPoints.value.map(p => ({ x: p.x, y: p.y })),
    `${ann.id}:pt:${idx}`,
  );
}

function deleteVertex(idx: number): void {
  const ann = single.value;
  if (!ann || ann.points.length <= 3) return;
  emit('deletePoint', ann.id, idx);
  emit('endEdit');
}

/** 顶点搜索 / 跳转：上千点时列表滚到第 N 个 */
const jumpInput = ref<number | null>(null);

/** reka 解析失败会 emit `undefined`，统一收成 null，让 {@link jumpTarget} 去判空 */
function setJumpInput(v: number | undefined): void {
  jumpInput.value = typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 输入框是否正在编辑。打字途中不能被画布选中顶掉 */
const jumpFocused = ref(false);

/**
 * 重挂一次 NumberField（与 {@link ParamField} 同一套）。
 *
 * reka 的 NumberFieldInput 自持一份 input 文本，并用 `inputEl.value = ...` 直写 DOM，
 * 绕过 Vue 的 `:value` 绑定。外部改值时两边一旦不同步，框里就会拼出脏文本
 * （见过「472.38」变成「472.38472.38」）。换 key 让它带着正确文本重新挂载。
 */
const jumpSyncTick = ref(0);

/**
 * 画布上的红色选中点 ↔ 输入框：两者都表示「当前跳转目标」。
 *
 * 选中就把序号填进来，取消就清掉。清掉是必须的：只填不清的话，
 * 多边形被取消选中再选回来时框里还留着上次的序号，Go 就一直亮着。
 */
watch(
  () => props.selectedVertexIndex,
  idx => {
    if (jumpFocused.value) return;
    jumpInput.value = typeof idx === 'number' && idx >= 0 ? idx + 1 : null;
    jumpSyncTick.value++;
  },
  // immediate：面板挂载时画布上可能已经选着一个顶点
  { immediate: true },
);

const pointsListRef = ref<HTMLDivElement | null>(null);
const {
  rows: pointRows,
  padTop: pointsPadTop,
  padBottom: pointsPadBottom,
  onScroll: onPointsScroll,
  scrollToIndex,
  rowAttrs: pointRowAttrs,
} = useVirtualRange(pointsListRef, editPoints, { fallbackRowHeight: 34 });

/**
 * 解析跳转目标（下标从 0 起，输入框里是 1 起的顶点序号）。
 *
 * 两个来源，输入框优先：
 * 1. 框里有合法数字：按它跳；
 * 2. 框空着：用画布上那个红色选中点。
 *
 * 两者都没有就返回 null，「跳转」按钮据此禁用。否则点下去要么什么都不做，
 * 要么被 `Math.round('') === 0` 悄悄带到第一个顶点。
 */
const jumpTarget = computed<number | null>(() => {
  const len = editPoints.value.length;
  if (len === 0) return null;
  const n = jumpInput.value;
  if (typeof n === 'number' && Number.isFinite(n))
    return Math.min(Math.max(Math.round(n) - 1, 0), len - 1);
  const fromCanvas = props.selectedVertexIndex;
  return typeof fromCanvas === 'number' && fromCanvas >= 0 && fromCanvas < len ? fromCanvas : null;
});

function jumpToVertex(): void {
  const idx = jumpTarget.value;
  if (idx === null) return;
  jumpedIndex.value = idx;
  scrollToIndex(idx);
}

// ── 只读派生量 ─────────────────────────────────────────────────────

const stats = computed(() => {
  const ann = single.value;
  if (!ann) return null;
  const pts = ann.points;
  switch (ann.annotationType) {
    case 'circle': {
      const { r } = circleFromPoints(pts);
      return [
        { k: 'perimeter', v: fmt(2 * Math.PI * r) },
        { k: 'area', v: fmt(Math.PI * r * r) },
      ];
    }
    case 'ellipse': {
      const { rx, ry } = ellipseFromPoints(pts);
      return [{ k: 'area', v: fmt(Math.PI * Math.abs(rx) * Math.abs(ry)) }];
    }
    case 'line': {
      const p = lineFromPoints(pts);
      return [
        { k: 'length', v: fmt(lineLength(p)) },
        { k: 'angle', v: `${fmt(lineAngleDeg(p))}°` },
        { k: 'midpoint', v: `${fmt((p.x1 + p.x2) / 2)}, ${fmt((p.y1 + p.y2) / 2)}` },
      ];
    }
    case 'polygon': {
      const s = polygonStats(pts);
      return [
        { k: 'vertexCount', v: String(s.count) },
        { k: 'perimeter', v: fmt(s.perimeter) },
        { k: 'area', v: fmt(s.area) },
        {
          k: 'bbox',
          v: `${fmt(s.minX)}, ${fmt(s.minY)} → ${fmt(s.maxX)}, ${fmt(s.maxY)}`,
        },
      ];
    }
    default:
      return [];
  }
});

/** 只读控制点（rectangle / pose 的对角点、OBB 的 4 个角点） */
const rawPoints = computed<{ label: string; x: number; y: number }[]>(() => {
  const ann = single.value;
  if (!ann) return [];
  if (
    ann.annotationType === 'obb' ||
    ann.annotationType === 'fixed_obb' ||
    ann.annotationType === 'line_obb'
  ) {
    return ann.points.slice(0, 4).map((p, i) => ({
      label: `${t('workspace.detail.corner')}${i + 1}`,
      x: p.x,
      y: p.y,
    }));
  }
  if (ann.annotationType === 'rectangle' || ann.annotationType === 'pose') {
    return ann.points.slice(0, 2).map((p, i) => ({
      label: t(`workspace.detail.pointLabels.${i === 0 ? 'topLeft' : 'bottomRight'}`),
      x: p.x,
      y: p.y,
    }));
  }
  return [];
});

// ── 多选统计 ───────────────────────────────────────────────────────

const multiStats = computed(() => {
  if (!isMulti.value) return null;
  const byType = new Map<string, number>();
  const byLabel = new Map<string, number>();
  let locked = 0;
  let hidden = 0;
  for (const a of store.selectedAnnotations) {
    byType.set(a.annotationType, (byType.get(a.annotationType) ?? 0) + 1);
    byLabel.set(a.labelId, (byLabel.get(a.labelId) ?? 0) + 1);
    if (a.locked) locked++;
    if (a.hidden) hidden++;
  }
  return {
    count: store.selectedAnnotations.length,
    locked,
    hidden,
    types: [...byType].map(([k, n]) => ({ k, n })),
    labels: [...byLabel].map(([k, n]) => ({ k, n })),
  };
});

/** 三种锁定/隐藏状态并存时的批量按钮文案（toggle 语义，直接写「切换」） */
const mixedLabelId = computed(() => {
  const first = store.selectedAnnotations[0]?.labelId;
  return store.selectedAnnotations.every(a => a.labelId === first) ? (first ?? '') : '';
});

// ── 展示 ───────────────────────────────────────────────────────────

/** 显示 2 位小数；提交保留原值精度：格式化只作用于显示，不回写 */
function fmt(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}

const typeIcon = computed<IconName>(() => {
  const ann = single.value;
  if (!ann) return 'circle-dot';
  const map: Record<string, IconName> = {
    rectangle: 'rectangle',
    polygon: 'polygon',
    point: 'circle-dot',
    line: 'diagonal',
    obb: 'rotate-rect',
    fixed_obb: 'rotate-rect',
    line_obb: 'rotate-rect',
    circle: 'circle-dot',
    ellipse: 'circle-dot',
    pose: 'rectangle',
  };
  return map[ann.annotationType] || 'circle-dot';
});

const typeName = computed(() => single.value?.annotationType ?? '');

/** 悬浮只读控制点也要高亮画布（OBB 角点、矩形对角点） */
function hoverRaw(idx: number): void {
  const ann = single.value;
  if (!ann) return;
  emit('hoverPoint', ann.id, idx);
}
</script>

<template>
  <BasePanel :title="t('workspace.detail.title')" collapsible>
    <template #actions>
      <div
        v-if="single"
        class="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
      >
        <Icon :name="typeIcon" :size="13" class="text-muted-foreground" />
        <span>{{ typeName }}</span>
      </div>
      <div v-else-if="isMulti" class="font-mono text-[11px] text-muted-foreground">
        {{ t('workspace.detail.multiSelected', { count: store.selectedAnnotations.length }) }}
      </div>
    </template>

    <!-- ── 多选：只读统计 + 批量标签/锁定/隐藏，几何禁用 ── -->
    <template v-if="isMulti && multiStats">
      <div class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.label') }}
        </div>
        <Select :model-value="mixedLabelId" @update:model-value="(v: any) => handleLabelChange(v)">
          <SelectTrigger class="h-8 w-full text-xs">
            <SelectValue>
              {{ mixedLabelId ? store.getLabelName(mixedLabelId) : t('workspace.detail.mixed') }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="label in store.labels" :key="label.id" :value="label.id">
                <div class="flex items-center gap-2">
                  <span
                    class="size-2.5 shrink-0 rounded-full"
                    :style="{ background: label.color }"
                  />
                  <span>{{ label.name }}</span>
                </div>
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <!-- 只读统计 -->
      <div class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.stats') }}
        </div>
        <div class="space-y-1 font-mono text-[11px] text-muted-foreground">
          <div v-for="row in multiStats.types" :key="`t-${row.k}`" class="flex justify-between">
            <span>{{ row.k }}</span
            ><span class="text-foreground">{{ row.n }}</span>
          </div>
          <div v-for="row in multiStats.labels" :key="`l-${row.k}`" class="flex justify-between">
            <span class="truncate">{{ store.getLabelName(row.k) || row.k }}</span>
            <span class="text-foreground">{{ row.n }}</span>
          </div>
          <div class="flex justify-between">
            <span>{{ t('workspace.detail.lockedCount') }}</span
            ><span class="text-foreground">{{ multiStats.locked }}</span>
          </div>
          <div class="flex justify-between">
            <span>{{ t('workspace.detail.hiddenCount') }}</span
            ><span class="text-foreground">{{ multiStats.hidden }}</span>
          </div>
        </div>
      </div>

      <p class="text-[10px] leading-relaxed text-muted-foreground/70">
        {{ t('workspace.detail.multiGeomDisabled') }}
      </p>
    </template>

    <!-- ── 单选 ── -->
    <template v-else-if="single && geom">
      <!-- 锁定：下面的编辑项全冻住，出口只有解锁 -->
      <div
        v-if="isLocked"
        class="mb-2 flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/40 px-2 py-1.5"
      >
        <span class="flex min-w-0 items-center gap-1.5 text-[11px] text-warning">
          <LockIcon class="size-3.5 shrink-0" />
          <span class="truncate">{{ t('common.lockedHint') }}</span>
        </span>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 shrink-0 px-2 text-[11px] hover:text-primary"
          @click="emit('toggleLock', single.id)"
        >
          {{ t('common.unlock') }}
        </Button>
      </div>

      <!-- 标签 -->
      <div class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.label') }}
        </div>
        <Select
          :model-value="single.labelId"
          :disabled="isLocked"
          @update:model-value="(v: any) => handleLabelChange(v)"
        >
          <SelectTrigger class="h-8 w-full text-xs">
            <SelectValue>
              <div class="flex items-center gap-2">
                <span
                  class="size-2.5 shrink-0 rounded-full"
                  :style="{ background: store.getLabelColor(single.labelId) }"
                />
                <span class="min-w-0 truncate">{{
                  store.getLabelName(single.labelId) || t('workspace.detail.noLabel')
                }}</span>
              </div>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="label in store.labels" :key="label.id" :value="label.id">
                <div class="flex items-center gap-2">
                  <span
                    class="size-2.5 shrink-0 rounded-full"
                    :style="{ background: label.color }"
                  />
                  <span>{{ label.name }}</span>
                </div>
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <!-- ── 几何：可编辑参数（polygon 不参数化，直接进下面的顶点列表）── -->
      <div v-if="geom.kind !== 'polygon'" class="mb-2">
        <div class="mb-1.5 flex items-center justify-between">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.detail.geometry') }}
          </span>
          <!--
            矩形锚点：只改 (x, y) 的含义，不改几何。
            OBB 不给锚点。旋转之后「左上」不唯一，只有中心点稳定。
          -->
          <Select
            v-if="geom.kind === 'rect'"
            :model-value="geom.p.anchor"
            :disabled="isLocked"
            @update:model-value="(v: any) => changeRectAnchor(v)"
          >
            <SelectTrigger class="h-6 w-[7.5rem] text-[10px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="topLeft">{{ t('workspace.detail.anchor.topLeft') }}</SelectItem>
                <SelectItem value="center">{{ t('workspace.detail.anchor.center') }}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <!-- 锚点坐标（矩形 / pose 外框） -->
        <div v-if="geom.kind === 'rect'" class="mb-1.5 flex gap-2">
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.x')"
            :model-value="geom.p.x"
            @change="v => setGeomField('x', v)"
            @commit="handleEndEdit"
          />
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.y')"
            :model-value="geom.p.y"
            @change="v => setGeomField('y', v)"
            @commit="handleEndEdit"
          />
        </div>

        <!-- 中心点（OBB）：旋转后角点不唯一，只有中心稳定 -->
        <div v-else-if="geom.kind === 'obb'" class="mb-1.5 flex items-center gap-2">
          <span class="shrink-0 font-mono text-[10px] uppercase text-muted-foreground">
            {{ t('workspace.detail.anchor.center') }}
          </span>
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.x')"
            :model-value="geom.p.cx"
            @change="v => setGeomField('cx', v)"
            @commit="handleEndEdit"
          />
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.y')"
            :model-value="geom.p.cy"
            @change="v => setGeomField('cy', v)"
            @commit="handleEndEdit"
          />
        </div>

        <!-- 宽高 -->
        <div v-if="geom.kind === 'rect' || geom.kind === 'obb'" class="mb-1.5 flex gap-2">
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.width')"
            :model-value="geom.p.w"
            :invalid="sizeInvalid.w"
            @change="v => setGeomField('w', v)"
            @commit="handleEndEdit"
          />
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.height')"
            :model-value="geom.p.h"
            :invalid="sizeInvalid.h"
            @change="v => setGeomField('h', v)"
            @commit="handleEndEdit"
          />
        </div>

        <!-- 角度（OBB） -->
        <div v-if="geom.kind === 'obb'" class="mb-1.5 flex gap-2">
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.angle')"
            :model-value="geom.p.angleDeg"
            :step="1"
            @change="v => setGeomField('angleDeg', v)"
            @commit="handleEndEdit"
          />
        </div>

        <!-- 圆 -->
        <template v-else-if="geom.kind === 'circle'">
          <div class="mb-1.5 flex gap-2">
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.x')"
              :model-value="geom.p.cx"
              @change="v => setGeomField('cx', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.y')"
              :model-value="geom.p.cy"
              @change="v => setGeomField('cy', v)"
              @commit="handleEndEdit"
            />
          </div>
          <div class="mb-1.5 flex gap-2">
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.radius')"
              :model-value="geom.p.r"
              :invalid="sizeInvalid.r"
              @change="v => setGeomField('r', v)"
              @commit="handleEndEdit"
            />
          </div>
        </template>

        <!-- 椭圆 -->
        <template v-else-if="geom.kind === 'ellipse'">
          <div class="mb-1.5 flex gap-2">
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.x')"
              :model-value="geom.p.cx"
              @change="v => setGeomField('cx', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.y')"
              :model-value="geom.p.cy"
              @change="v => setGeomField('cy', v)"
              @commit="handleEndEdit"
            />
          </div>
          <div class="mb-1.5 flex gap-2">
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.radiusX')"
              :model-value="geom.p.rx"
              :invalid="sizeInvalid.rx"
              @change="v => setGeomField('rx', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.radiusY')"
              :model-value="geom.p.ry"
              :invalid="sizeInvalid.ry"
              @change="v => setGeomField('ry', v)"
              @commit="handleEndEdit"
            />
          </div>
        </template>

        <!-- 线段 -->
        <template v-else-if="geom.kind === 'line'">
          <div class="mb-1.5 flex items-center gap-2">
            <span class="w-8 shrink-0 font-mono text-[10px] uppercase text-muted-foreground">
              {{ t('workspace.detail.pointLabels.start') }}
            </span>
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.x')"
              :model-value="geom.p.x1"
              @change="v => setGeomField('x1', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.y')"
              :model-value="geom.p.y1"
              @change="v => setGeomField('y1', v)"
              @commit="handleEndEdit"
            />
          </div>
          <div class="mb-1.5 flex items-center gap-2">
            <span class="w-8 shrink-0 font-mono text-[10px] uppercase text-muted-foreground">
              {{ t('workspace.detail.pointLabels.end') }}
            </span>
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.x')"
              :model-value="geom.p.x2"
              @change="v => setGeomField('x2', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.y')"
              :model-value="geom.p.y2"
              @change="v => setGeomField('y2', v)"
              @commit="handleEndEdit"
            />
          </div>
          <!-- 角度可编辑：固定起点转终点 -->
          <div class="mb-1.5 flex gap-2">
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.angle')"
              :model-value="lineAngleDeg(geom.p)"
              :step="1"
              @change="changeLineAngle"
              @commit="handleEndEdit"
            />
          </div>
        </template>

        <!-- 点 -->
        <div v-else-if="geom.kind === 'point'" class="mb-1.5 flex gap-2">
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.x')"
            :model-value="geom.p.x"
            @change="v => setGeomField('x', v)"
            @commit="handleEndEdit"
          />
          <ParamField
            :disabled="isLocked"
            :label="t('workspace.detail.y')"
            :model-value="geom.p.y"
            @change="v => setGeomField('y', v)"
            @commit="handleEndEdit"
          />
        </div>
      </div>

      <!-- ── 只读派生量 ── -->
      <div v-if="stats && stats.length" class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.derived') }}
        </div>
        <div class="space-y-0.5">
          <div
            v-for="row in stats"
            :key="row.k"
            class="flex items-baseline justify-between gap-2 font-mono text-[11px]"
          >
            <span class="text-muted-foreground">{{ t(`workspace.detail.statKeys.${row.k}`) }}</span>
            <span class="truncate text-foreground/80">{{ row.v }}</span>
          </div>
        </div>
      </div>

      <!-- pose：关键点明细在「关键点」面板，这里只指路 -->
      <div v-if="single.annotationType === 'pose'" class="mb-2">
        <div
          class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {{ t('workspace.detail.keypoints') }}
        </div>
        <p class="text-[10px] leading-relaxed text-muted-foreground/70">
          {{ t('workspace.detail.keypointsHint') }}
        </p>
      </div>

      <!-- ── polygon：顶点列表（唯一真需要逐点编辑的）── -->
      <div v-if="geom.kind === 'polygon'" class="flex min-h-0 flex-1 flex-col">
        <div class="mb-1.5 flex items-center justify-between">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.detail.points') }}
          </span>
          <div
            class="flex items-center gap-1"
            @focusin="jumpFocused = true"
            @focusout="jumpFocused = false"
          >
            <span class="shrink-0 font-mono text-[11px] text-muted-foreground">#</span>
            <NumberField
              :key="jumpSyncTick"
              :model-value="jumpInput ?? undefined"
              :step="1"
              :min="1"
              :max="editPoints.length"
              :placeholder="t('workspace.detail.jumpPlaceholder')"
              class="w-20"
              input-class="text-[11px]"
              @update:model-value="setJumpInput"
              @keydown.enter="jumpToVertex"
            />
            <Button
              variant="ghost"
              size="sm"
              class="h-8 px-2.5 text-[11px]"
              :disabled="jumpTarget === null"
              @click="jumpToVertex"
            >
              {{ t('workspace.detail.jumpTo') }}
            </Button>
          </div>
        </div>
        <!--
          这一层必须是**块级**容器，不能是 flex。两个占位 div 是空块，
          做 flex 子项会被 flex-shrink 压没，滚动条就只剩视口那么长，
          往下滚时 thumb 还会在两个位置之间来回跳。
        -->
        <div ref="pointsListRef" class="min-h-0 flex-1 overflow-y-auto" @scroll="onPointsScroll">
          <div :style="{ height: `${pointsPadTop}px` }" aria-hidden="true" />
          <div
            v-for="{ item: pt, index: idx } in pointRows"
            :key="idx"
            v-bind="pointRowAttrs"
            class="flex items-center gap-2 rounded px-1 pb-1.5"
            :class="idx === jumpedIndex ? 'bg-primary/15' : ''"
            @mouseenter="emit('hoverPoint', single.id, idx)"
            @mouseleave="emit('hoverPoint', single.id, -1)"
          >
            <span class="min-w-8 font-mono text-[10px] uppercase text-muted-foreground">{{
              pt.label
            }}</span>
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.x')"
              :model-value="pt.x"
              @change="v => commitVertex(idx, 'x', v)"
              @commit="handleEndEdit"
            />
            <ParamField
              :disabled="isLocked"
              :label="t('workspace.detail.y')"
              :model-value="pt.y"
              @change="v => commitVertex(idx, 'y', v)"
              @commit="handleEndEdit"
            />
            <button
              :disabled="isLocked || editPoints.length <= 3"
              class="tap flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
              :title="
                isLocked
                  ? t('common.lockedHint')
                  : editPoints.length <= 3
                    ? t('workspace.detail.minPoints')
                    : t('workspace.detail.deletePoint')
              "
              @click="deleteVertex(idx)"
            >
              <Trash2Icon class="size-3" />
            </button>
          </div>
          <div :style="{ height: `${pointsPadBottom}px` }" aria-hidden="true" />
        </div>
      </div>

      <!-- ── 只读：原始控制点（降级进折叠区，不再是一等公民）── -->
      <details v-if="rawPoints.length" class="mt-2">
        <summary
          class="cursor-pointer list-none text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 hover:text-muted-foreground"
        >
          {{
            geom.kind === 'obb' ? t('workspace.detail.rawCorners') : t('workspace.detail.rawPoints')
          }}
        </summary>
        <div class="mt-1.5 space-y-0.5">
          <div
            v-for="(pt, idx) in rawPoints"
            :key="idx"
            class="flex items-baseline justify-between gap-2 rounded px-1 py-0.5 font-mono text-[10px] hover:bg-primary/10"
            @mouseenter="hoverRaw(idx)"
            @mouseleave="hoverRaw(-1)"
          >
            <span class="text-muted-foreground/70">{{ pt.label }}</span>
            <span class="text-foreground/60">{{ fmt(pt.x) }}, {{ fmt(pt.y) }}</span>
          </div>
        </div>
        <p class="mt-1 text-[10px] leading-relaxed text-muted-foreground/50">
          {{ t('workspace.detail.rawPointsHint') }}
        </p>
      </details>
    </template>

    <div v-else class="flex h-full items-center justify-center text-muted-foreground">
      {{ t('workspace.detail.noSelection') }}
    </div>
  </BasePanel>
</template>
