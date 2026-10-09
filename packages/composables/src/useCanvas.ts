import { ref, watch, computed, type Ref } from 'vue';
import type {
  Annotation,
  Point,
  LabelDef,
  KeypointDef,
  AuxiliarySettings,
  DrawTool,
  Transform,
  DrawState,
  DragState,
  HandlePosition,
} from '@viz-annotate/types';
import { useCursor, type CursorImages } from './useCursor.js';

/** 点标注的命中半径阈值（屏幕像素） */
const HIT_POINT_THRESHOLD = 8;

/**
 * 标注画布的核心 composable。
 *
 * 负责：
 * - 画布渲染（图片 + 标注 + 十字准星及辅助线 + 框选预览）
 * - 鼠标交互（绘制、选择、移动、resize、框选、平移、缩放）
 * - 坐标系转换（屏幕坐标 ↔ 世界坐标）
 * - 命中测试（矩形/多边形/点/线段）
 *
 * @param canvasRef - Canvas DOM 元素的 ref
 * @param annotations - 当前图片的所有标注列表
 * @param selectedIds - 当前选中的标注 ID 集合
 * @param activeLabelId - 当前激活的标签 ID
 * @param labels - 项目中所有标签定义
 * @param lineWidth - 标注线条宽度
 * @param resizeHandleSize - resize 锚点的显示大小
 * @param fontSize - 标签文字大小
 * @param auxiliarySettings - 十字辅助线样式配置
 * @param onUpdate - 标注更新回调
 * @param onAdd - 标注新增回调
 * @param onSelect - 标注选中回调
 * @param onClearSelection - 清除选中回调
 * @param onSelectInBox - 框选完成回调
 * @param onDragStart - 拖拽开始回调（用于触发历史记录等）
 */
export function useCanvas(
  canvasRef: Ref<HTMLCanvasElement | null>,
  cursorCanvasRef: Ref<HTMLCanvasElement | null>,
  cursorImages: CursorImages,
  annotations: Ref<Annotation[]>,
  selectedIds: Ref<Set<string>>,
  activeLabelId: Ref<string>,
  labels: Ref<LabelDef[]>,
  lineWidth: Ref<number>,
  resizeHandleSize: Ref<number>,
  fontSize: Ref<number>,
  auxiliarySettings: Ref<AuxiliarySettings>,
  onUpdate: (id: string, updates: Partial<Annotation>) => void,
  onAdd: (ann: Annotation) => void,
  onSelect: (id: string, addToSelection: boolean) => void,
  onClearSelection: () => void,
  onSelectInBox: (ids: string[]) => void,
  onDragStart?: () => void,
  taskType?: Ref<string>,
  keypointDefs?: Ref<KeypointDef[]>,
  skeleton?: Ref<[number, number][]>,
) {
  const drawTool = ref<DrawTool>('rectangle');
  const transform = ref<Transform>({ scale: 1, offsetX: 0, offsetY: 0 });
  const imageRef = ref<HTMLImageElement | null>(null);
  const imageLoaded = ref(false);
  const auxiliaryEnabled = ref(true);

  // ---- Pose 关键点放置状态 ----
  const poseState = ref<{
    active: boolean;
    annotationId: string;
  }>({ active: false, annotationId: '' });
  /** resize 拖拽结束后是否需要恢复 pose 放置模式 */
  let resumePoseAfterResize = false;

  /** 退出关键点放置模式 */
  function cancelPosePlacement() {
    poseState.value = { active: false, annotationId: '' };
    resumePoseAfterResize = false;
  }

  /**
   * 进入关键点放置模式（或重新进入补缺模式）。
   * 自动跳过已有的关键点，定位到第一个缺失的位置。
   */
  function enterPosePlacement(annotationId: string) {
    poseState.value = { active: true, annotationId };
  }

  const drawState = ref<DrawState>({
    tool: 'rectangle',
    isDrawing: false,
    startPoint: null,
    currentPoint: null,
    polygonPoints: [],
  });

  const mouseWorldPos = ref<Point | null>(null);
  /** 最近一次鼠标在 canvas CSS 像素中的位置，用于 transform 变化后重算 worldPos */
  const mouseScreenPos = ref<Point | null>(null);
  const hoverHandle = ref<HandlePosition | null>(null);
  const overKeypoint = ref(false);
  /** OBB 旋转顶点时光标的角度（度），hover 时设置 */
  const obbVertexCursorAngle = ref(0);
  /** 当前选中的多边形顶点索引（用于删除等操作） */
  const selectedPointIndex = ref<number | null>(null);
  /** 选中顶点所属的标注 ID */
  const selectedPointAnnotationId = ref<string | null>(null);
  const polygonCloseTimer = ref<ReturnType<typeof setTimeout> | undefined>();

  const dragState = ref<DragState>({
    active: false,
    type: 'move',
    startMouse: { x: 0, y: 0 },
  });

  // ---- OBB 旋转时光标的动态角度（度） ----
  const obbRotationAngle = ref(0);

  // 初始化光标管理模块
  const { drawCursor } = useCursor(
    cursorCanvasRef,
    cursorImages,
    hoverHandle,
    overKeypoint,
    computed(() => dragState.value.active),
    computed(() => dragState.value.type),
  );

  /** 固定尺寸矩形工具的配置 */
  const fixedDrawSettings = ref({
    width: 100,
    height: 100,
    reference: 'center' as 'center' | 'top-left' | 'bottom-right',
    rotation: 0,
  });

  /** 预设的标签调色板（循环使用） */
  const colors = [
    '#ef4444',
    '#f97316',
    '#eab308',
    '#22c55e',
    '#06b6d4',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#f43f5e',
    '#14b8a6',
    '#84cc16',
    '#a855f7',
  ];

  /** labelId → 颜色的映射缓存 */
  let colorMap: Record<string, string> = {};
  /** 已删除标签但仍有标注引用时的颜色分配缓存 */
  let orphans: Record<string, string> = {};

  /** 根据 labels 列表重建 colorMap，标签变更时自动调用 */
  function buildColorMap() {
    colorMap = {};
    orphans = {};
    for (let i = 0; i < labels.value.length; i++) {
      const l = labels.value[i]!;
      colorMap[l.id] = l.color || colors[i % colors.length]!;
    }
  }

  watch(labels, buildColorMap, { deep: true });
  buildColorMap();

  /**
   * 获取标签颜色，优先使用标签定义的颜色，否则从 orphans 缓存中分配
   * @param labelId - 标签 ID
   * @returns 十六进制颜色字符串
   */
  function getLabelColor(labelId: string): string {
    return (
      colorMap[labelId] ??
      (orphans[labelId] ??= colors[Object.keys(orphans).length % colors.length]!)
    );
  }

  /**
   * 根据标签 ID 获取标签名称
   * @param labelId - 标签 ID
   * @returns 标签名称，未找到返回空字符串
   */
  function getLabelName(labelId: string): string {
    return labels.value.find(l => l.id === labelId)?.name ?? '';
  }

  // ============ 坐标系转换 ============

  /**
   * 屏幕坐标 → 画布世界坐标（考虑缩放和偏移）
   * @param sx - 屏幕 X 坐标
   * @param sy - 屏幕 Y 坐标
   * @returns 世界坐标点
   */
  function screenToCanvas(sx: number, sy: number): Point {
    return {
      x: (sx - transform.value.offsetX) / transform.value.scale,
      y: (sy - transform.value.offsetY) / transform.value.scale,
    };
  }

  /**
   * 画布世界坐标 → 屏幕坐标
   * @param cx - 世界 X 坐标
   * @param cy - 世界 Y 坐标
   * @returns 屏幕坐标点
   */
  function canvasToScreen(cx: number, cy: number): Point {
    return {
      x: cx * transform.value.scale + transform.value.offsetX,
      y: cy * transform.value.scale + transform.value.offsetY,
    };
  }

  /**
   * 将图片自适应缩放到画布内（保留 5% 边距），并居中显示
   * @param imgWidth - 图片原始宽度
   * @param imgHeight - 图片原始高度
   */
  function fitImageToCanvas(imgWidth: number, imgHeight: number) {
    const canvas = canvasRef.value;
    if (!canvas) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const scale = Math.min(cw / imgWidth, ch / imgHeight) * 0.95;
    const offsetX = (cw - imgWidth * scale) / 2;
    const offsetY = (ch - imgHeight * scale) / 2;
    transform.value = { scale, offsetX, offsetY };

    // transform 变化后，用缓存的屏幕坐标重算世界坐标，保持交叉线位置不变
    if (mouseScreenPos.value) {
      mouseWorldPos.value = screenToCanvas(mouseScreenPos.value.x, mouseScreenPos.value.y);
    }
  }

  /**
   * 加载图片到画布，加载完成后自动 fitImageToCanvas
   * @param src - 图片的 data URL 或路径
   */
  function loadImage(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        imageRef.value = img;
        imageLoaded.value = true;
        fitImageToCanvas(img.naturalWidth, img.naturalHeight);
        resolve();
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  /** 清空画布：移除图片、重置变换、清空画布内容 */
  function clearCanvas() {
    imageRef.value = null;
    imageLoaded.value = false;
    transform.value = { scale: 1, offsetX: 0, offsetY: 0 };
    drawState.value = {
      tool: drawTool.value,
      isDrawing: false,
      startPoint: null,
      currentPoint: null,
      polygonPoints: [],
    };
    const canvas = canvasRef.value;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // ============ 命中测试 ============

  /**
   * 通用命中测试，根据标注类型分发到具体的检测函数
   * @param ann - 标注对象
   * @param p - 测试点（世界坐标）
   * @returns 是否命中
   */
  function hitTestAnnotation(ann: Annotation, p: Point): boolean {
    switch (ann.annotation_type) {
      case 'rectangle':
        return hitTestRectangle(ann, p);
      case 'polygon':
        return hitTestPolygon(ann, p);
      case 'point':
        return hitTestPoint(ann, p);
      case 'line':
        return hitTestLine(ann, p);
      case 'obb':
        return hitTestPolygon(ann, p);
      case 'pose':
        return hitTestRectangle(ann, p);
      default:
        return false;
    }
  }

  /** 矩形命中测试：基于 AABB 包围盒 + selection_threshold 容差 */
  function hitTestRectangle(ann: Annotation, p: Point): boolean {
    if (ann.points.length < 2) return false;
    const x1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
    const y1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
    const x2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
    const y2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);
    const threshold = 3; // selectionThreshold 默认值 / transform.value.scale;

    return (
      p.x >= x1 - threshold &&
      p.x <= x2 + threshold &&
      p.y >= y1 - threshold &&
      p.y <= y2 + threshold
    );
  }

  /** 多边形命中测试：射线法（内部）+ 边缘距离（线框） */
  function hitTestPolygon(ann: Annotation, p: Point): boolean {
    if (ann.points.length < 3) return false;
    const threshold = 3; // selectionThreshold 默认值 / transform.value.scale;
    const pts = ann.points;

    // 1) 射线法：点在多边形内部
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (
        pts[i]!.y > p.y !== pts[j]!.y > p.y &&
        p.x < ((pts[j]!.x - pts[i]!.x) * (p.y - pts[i]!.y)) / (pts[j]!.y - pts[i]!.y) + pts[i]!.x
      ) {
        inside = !inside;
      }
    }
    if (inside) return true;

    // 2) 边缘距离：点在多边形边线附近
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (distToSegment(p, pts[i]!, pts[j]!) < threshold) return true;
    }
    return false;
  }

  /** 点标注命中测试：基于欧氏距离阈值 */
  function hitTestPoint(ann: Annotation, p: Point): boolean {
    if (ann.points.length === 0) return false;
    const dx = ann.points[0]!.x - p.x;
    const dy = ann.points[0]!.y - p.y;
    const threshold = HIT_POINT_THRESHOLD / transform.value.scale;

    return Math.sqrt(dx * dx + dy * dy) < threshold;
  }

  /** 线段命中测试：基于点到线段的距离 */
  function hitTestLine(ann: Annotation, p: Point): boolean {
    if (ann.points.length < 2) return false;
    return (
      distToSegment(p, ann.points[0]!, ann.points[1]!) < 3 // selectionThreshold 默认值 / transform.value.scale
    );
  }

  /**
   * 计算点到线段的最短距离
   * @param p - 测试点
   * @param a - 线段起点
   * @param b - 线段终点
   * @returns 最短距离
   */
  function distToSegment(p: Point, a: Point, b: Point): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2);
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const proj = { x: a.x + t * dx, y: a.y + t * dy };
    return Math.sqrt((p.x - proj.x) ** 2 + (p.y - proj.y) ** 2);
  }

  /**
   * 标签文字区域命中测试。
   *
   * 标签渲染在标注上方（rectangle 在左上角，其他在 points[0] 上方），
   * 是一个小的色块 + 白色文字。由于面积小且通常不与其他标注重叠，
   * 优先检测标签可以解决「重叠标注无法精确选中」的问题。
   */
  function hitTestLabel(ann: Annotation, p: Point): boolean {
    if (ann.points.length === 0) return false;
    const labelName = getLabelName(ann.label_id);
    if (!labelName) return false;

    const canvas = canvasRef.value;
    if (!canvas) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const pos = getLabelPosition(ann);
    const fs = fontSize.value / transform.value.scale;
    ctx.font = `${fs}px sans-serif`;
    const textW = ctx.measureText(labelName).width;
    const pad = 3 / transform.value.scale;

    // 标签背景矩形：[pos.x - pad, pos.y - fs - pad] → [pos.x + textW + pad, pos.y + pad]
    return (
      p.x >= pos.x - pad &&
      p.x <= pos.x + textW + pad &&
      p.y >= pos.y - fs - pad &&
      p.y <= pos.y + pad
    );
  }

  /**
   * 查找世界坐标点处的标注。
   *
   * 两轮搜索策略：
   *   第一轮 — 标签命中（全部标注，逆序）：标签面积小、通常不重叠，
   *            优先检测可解决「重叠半遮挡时无法精确选中」的问题。
   *   第二轮 — 标注本体命中（逆序，后绘制的优先）：含内部 + 边缘距离。
   *
   * @param p - 世界坐标点
   * @returns 命中的标注，未命中返回 null
   */
  function findAnnotationAt(p: Point): Annotation | null {
    // 第一轮：标签命中（优先，解决重叠选中问题）
    for (let i = annotations.value.length - 1; i >= 0; i--) {
      const ann = annotations.value[i];
      if (!ann) continue;
      if (ann.hidden) continue;
      if (hitTestLabel(ann, p)) return ann;
    }
    // 第二轮：标注本体命中（内部 + 边缘）
    for (let i = annotations.value.length - 1; i >= 0; i--) {
      const ann = annotations.value[i];
      if (!ann) continue;
      if (ann.hidden) continue;
      if (hitTestAnnotation(ann, p)) return ann;
    }
    return null;
  }

  /**
   * 检测鼠标是否命中标注的 resize 锚点
   * @param ann - 标注对象（支持 rectangle / line / polygon）
   * @param p - 鼠标世界坐标
   * @returns 命中的锚点位置，未命中返回 null
   */
  function getResizeHandle(ann: Annotation, p: Point): HandlePosition | null {
    if (ann.points.length < 2) return null;

    const threshold = 6; // resizeThreshold 默认值 / transform.value.scale;

    switch (ann.annotation_type) {
      case 'rectangle':
      case 'pose': {
        const x1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
        const y1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
        const x2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
        const y2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);
        const handles: { pos: HandlePosition; x: number; y: number }[] = [
          { pos: 'tl', x: x1, y: y1 },
          { pos: 'tc', x: (x1 + x2) / 2, y: y1 },
          { pos: 'tr', x: x2, y: y1 },
          { pos: 'ml', x: x1, y: (y1 + y2) / 2 },
          { pos: 'mr', x: x2, y: (y1 + y2) / 2 },
          { pos: 'bl', x: x1, y: y2 },
          { pos: 'bc', x: (x1 + x2) / 2, y: y2 },
          { pos: 'br', x: x2, y: y2 },
        ];

        for (const h of handles) {
          const dx = h.x - p.x;
          const dy = h.y - p.y;
          if (Math.sqrt(dx * dx + dy * dy) < threshold) {
            return h.pos;
          }
        }

        break;
      }
      case 'line': {
        const handles: { pos: HandlePosition; x: number; y: number }[] = [
          { pos: 'start', x: ann.points[0]!.x, y: ann.points[0]!.y },
          { pos: 'end', x: ann.points[1]!.x, y: ann.points[1]!.y },
        ];

        for (const h of handles) {
          const dx = h.x - p.x;
          const dy = h.y - p.y;
          if (Math.sqrt(dx * dx + dy * dy) < threshold) {
            return h.pos;
          }
        }

        break;
      }
      case 'obb': {
        // OBB 角点双模：阈值内 = resize，阈值外（外侧）= rotate
        const rotateThreshold = threshold * 2.5;
        const cx = ann.points.reduce((s, p) => s + p.x, 0) / ann.points.length;
        const cy = ann.points.reduce((s, p) => s + p.y, 0) / ann.points.length;
        for (let i = 0; i < ann.points.length; i++) {
          const pt = ann.points[i]!;
          const dx = pt.x - p.x;
          const dy = pt.y - p.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < threshold) {
            return `p${i}`; // resize
          }
          if (dist < rotateThreshold) {
            // 仅在顶点外侧触发旋转（鼠标比顶点离中心更远）
            const mouseDist = Math.hypot(p.x - cx, p.y - cy);
            const vertexDist = Math.hypot(pt.x - cx, pt.y - cy);
            if (mouseDist >= vertexDist) {
              // 光标沿切线方向（径向 + 90°）
              obbVertexCursorAngle.value = Math.atan2(pt.y - cy, pt.x - cx) * (180 / Math.PI) + 90;
              return 'rotate';
            }
          }
        }
        break;
      }
      case 'polygon': {
        const handles: { pos: HandlePosition; x: number; y: number }[] = ann.points.map((p, i) => {
          return {
            pos: `p${i}`,
            x: p.x,
            y: p.y,
          };
        });

        for (const h of handles) {
          const dx = h.x - p.x;
          const dy = h.y - p.y;
          if (Math.sqrt(dx * dx + dy * dy) < threshold) {
            return h.pos;
          }
        }

        break;
      }
    }
    return null;
  }

  // ============ 框选 ============

  /**
   * 获取框选区域内所有标注的 ID（基于标注中心点是否在框内）
   * @param start - 框选起点（世界坐标）
   * @param end - 框选终点（世界坐标）
   * @returns 命中的标注 ID 数组
   */
  function getAnnotationsInBox(start: Point, end: Point): string[] {
    const x1 = Math.min(start.x, end.x);
    const y1 = Math.min(start.y, end.y);
    const x2 = Math.max(start.x, end.x);
    const y2 = Math.max(start.y, end.y);

    return annotations.value
      .filter(ann => {
        if (ann.hidden) return false;
        const center = getAnnotationCenter(ann);
        return center.x >= x1 && center.x <= x2 && center.y >= y1 && center.y <= y2;
      })
      .map(a => a.id);
  }

  /**
   * 计算标注的几何中心点（所有控制点的平均值）
   * @param ann - 标注对象
   * @returns 中心点坐标
   */
  function getAnnotationCenter(ann: Annotation): Point {
    if (ann.points.length === 0) return { x: 0, y: 0 };
    let sumX = 0,
      sumY = 0;
    for (const p of ann.points) {
      sumX += p.x;
      sumY += p.y;
    }
    return { x: sumX / ann.points.length, y: sumY / ann.points.length };
  }

  // ============ Resize 逻辑 ============

  /**
   * 根据拖拽增量计算 resize 后的点坐标
   * 基于增量方式：worldDx/worldDy 是从拖拽开始到当前的世界坐标偏移量
   *
   * @param handle - 被拖拽的锚点位置
   * @param startPts - 拖拽开始时的点数组快照
   * @param worldDx - X 方向世界坐标增量
   * @param worldDy - Y 方向世界坐标增量
   * @returns resize 后的新点坐标
   */
  function applyResize(
    handle: HandlePosition,
    startPts: Point[],
    worldDx: number,
    worldDy: number,
  ): Point[] {
    const pts = startPts.map(p => ({ ...p }));
    const x1 = Math.min(pts[0]!.x, pts[1]!.x);
    const y1 = Math.min(pts[0]!.y, pts[1]!.y);
    const x2 = Math.max(pts[0]!.x, pts[1]!.x);
    const y2 = Math.max(pts[0]!.y, pts[1]!.y);

    let nx1 = x1,
      ny1 = y1,
      nx2 = x2,
      ny2 = y2;

    switch (handle) {
      case 'tl':
        nx1 = x1 + worldDx;
        ny1 = y1 + worldDy;
        break;
      case 'tc':
        ny1 = y1 + worldDy;
        break;
      case 'tr':
        nx2 = x2 + worldDx;
        ny1 = y1 + worldDy;
        break;
      case 'ml':
        nx1 = x1 + worldDx;
        break;
      case 'mr':
        nx2 = x2 + worldDx;
        break;
      case 'bl':
        nx1 = x1 + worldDx;
        ny2 = y2 + worldDy;
        break;
      case 'bc':
        ny2 = y2 + worldDy;
        break;
      case 'br':
        nx2 = x2 + worldDx;
        ny2 = y2 + worldDy;
        break;
      case 'start':
        pts[0]!.x += worldDx;
        pts[0]!.y += worldDy;
        return pts;
      case 'end':
        pts[1]!.x += worldDx;
        pts[1]!.y += worldDy;
        return pts;
      default: {
        const match = /^p(\d+)$/.exec(handle);
        if (match) {
          const idx = parseInt(match[1]!, 10);
          if (idx < pts.length) {
            if (pts.length === 4) {
              // OBB 顶点拖拽：保持矩形约束，对角顶点固定
              const opp = (idx + 2) % 4;
              const cx = (pts[idx]!.x + worldDx + pts[opp]!.x) / 2;
              const cy = (pts[idx]!.y + worldDy + pts[opp]!.y) / 2;
              const angle = Math.atan2(pts[1]!.y - pts[0]!.y, pts[1]!.x - pts[0]!.x);
              const cos = Math.cos(angle);
              const sin = Math.sin(angle);
              // 被拖拽顶点在旋转坐标系中的坐标 → 推算 halfW/halfH
              const dx = pts[idx]!.x + worldDx - cx;
              const dy = pts[idx]!.y + worldDy - cy;
              const rx = dx * cos + dy * sin;
              const ry = -dx * sin + dy * cos;
              const hw = Math.abs(rx);
              const hh = Math.abs(ry);
              const local: Point[] = [
                { x: -hw, y: -hh },
                { x: hw, y: -hh },
                { x: hw, y: hh },
                { x: -hw, y: hh },
              ];
              return local.map(lp => ({
                x: cx + lp.x * cos - lp.y * sin,
                y: cy + lp.x * sin + lp.y * cos,
              }));
            }
            // 多边形顶点：自由移动
            pts[idx]!.x += worldDx;
            pts[idx]!.y += worldDy;
            return pts;
          }
        }
        break;
      }
    }

    // Maintain original point order
    if (pts[0]!.x < pts[1]!.x) {
      pts[0]!.x = nx1;
      pts[1]!.x = nx2;
    } else {
      pts[0]!.x = nx2;
      pts[1]!.x = nx1;
    }
    if (pts[0]!.y < pts[1]!.y) {
      pts[0]!.y = ny1;
      pts[1]!.y = ny2;
    } else {
      pts[0]!.y = ny2;
      pts[1]!.y = ny1;
    }

    return pts;
  }

  // ============ 事件处理器 ============

  /**
   * 将 MouseEvent 转换为 Canvas 元素内的坐标
   * @param e - 鼠标事件
   * @returns Canvas 内的坐标点
   */
  function getCanvasPoint(e: MouseEvent): Point {
    const canvas = canvasRef.value!;
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  /**
   * 鼠标按下事件处理。
   * - 中键：平移画布
   * - 右键：优先 resize → 移动 → 框选
   * - 左键：根据当前工具分发（point/fixed/polygon/rectangle/line）
   */
  function onMouseDown(e: MouseEvent) {
    const canvasPt = getCanvasPoint(e);
    const worldPt = screenToCanvas(canvasPt.x, canvasPt.y);
    const tool = drawTool.value;

    // 点击任意位置先清除顶点选中（后续 polygon handle 检测会重新设置）
    selectedPointIndex.value = null;
    selectedPointAnnotationId.value = null;

    // Middle mouse: always pan
    if (e.button === 1) {
      e.preventDefault();
      dragState.value = {
        active: true,
        type: 'pan',
        startMouse: canvasPt,
        panStartOffset: {
          x: transform.value.offsetX,
          y: transform.value.offsetY,
        },
      };
      return;
    }

    // Right mouse: always select/box-select
    if (e.button === 2) {
      e.preventDefault();

      // ---- Pose 关键点右键拖拽 ----
      if (poseState.value.active) {
        const ann = annotations.value.find(a => a.id === poseState.value.annotationId);
        if (ann?.keypoints) {
          const hitKp = ann.keypoints.findIndex(
            kp =>
              !!kp && Math.hypot(worldPt.x - kp.x, worldPt.y - kp.y) < 10 / transform.value.scale,
          );
          if (hitKp >= 0) {
            onDragStart?.();
            dragState.value = {
              active: true,
              type: 'move',
              startMouse: canvasPt,
              startAnnotation: {
                ...ann,
                points: ann.points.map(p => ({ ...p })),
                keypoints: ann.keypoints.map(k => (k ? { ...k } : null)),
              },
              startPoints: [ann.points.map(p => ({ ...p }))],
              hitId: ann.id,
              hitWasSelected: true,
            };
            // 记录拖拽的是哪个关键点索引
            selectedPointIndex.value = hitKp;
            selectedPointAnnotationId.value = ann.id;
            return;
          }
        }
      }

      // ---- 已选中 pose 标注：右键拖拽关键点 ----
      for (let i = annotations.value.length - 1; i >= 0; i--) {
        const ann = annotations.value[i];
        if (!ann || ann.hidden || ann.locked) continue;
        if (!selectedIds.value.has(ann.id)) continue;
        if (ann.annotation_type !== 'pose' || !ann.keypoints?.length) continue;
        const hitKp = ann.keypoints.findIndex(
          kp => !!kp && Math.hypot(worldPt.x - kp.x, worldPt.y - kp.y) < 10 / transform.value.scale,
        );
        if (hitKp >= 0) {
          onDragStart?.();
          dragState.value = {
            active: true,
            type: 'move',
            startMouse: canvasPt,
            startAnnotation: {
              ...ann,
              points: ann.points.map(p => ({ ...p })),
              keypoints: ann.keypoints.map(k => (k ? { ...k } : null)),
            },
            startPoints: [ann.points.map(p => ({ ...p }))],
            hitId: ann.id,
            hitWasSelected: true,
          };
          selectedPointIndex.value = hitKp;
          selectedPointAnnotationId.value = ann.id;
          return;
        }
      }

      // Cancel any in-progress drawing
      if (drawState.value.isDrawing) cancelDrawing();

      // Check resize handles on selected annotations
      for (let i = annotations.value.length - 1; i >= 0; i--) {
        const ann = annotations.value[i];
        if (!ann) continue;
        if (ann.hidden) continue;
        if (!selectedIds.value.has(ann.id)) continue;
        if (ann.locked) continue; // Skip locked annotations
        const handle = getResizeHandle(ann, worldPt);
        if (handle) {
          // 多边形顶点点击：选中该顶点（支持删除操作）
          const pMatch = /^p(\d+)$/.exec(handle);
          if (pMatch) {
            const idx = parseInt(pMatch[1]!, 10);
            selectedPointIndex.value = idx;
            selectedPointAnnotationId.value = ann.id;
            render();
          } else {
            // 非多边形顶点 handle，清除顶点选中状态
            selectedPointIndex.value = null;
            selectedPointAnnotationId.value = null;
          }
          onDragStart?.();
          dragState.value = {
            active: true,
            type: 'resize',
            startMouse: canvasPt,
            startAnnotation: {
              ...ann,
              points: ann.points.map(p => ({ ...p })),
              keypoints: ann.keypoints?.map(k => (k ? { ...k } : null)),
            },
            startPoints: [ann.points.map(p => ({ ...p }))],
            handle,
          };
          return;
        }
      }

      // Check hit on annotation
      const hit = findAnnotationAt(worldPt);
      if (hit) {
        if (hit.locked) {
          // Locked annotation: select but don't allow move
          const wasSelected = selectedIds.value.has(hit.id);
          if (!wasSelected) onSelect(hit.id, e.ctrlKey || e.metaKey);
          return;
        }
        const wasSelected = selectedIds.value.has(hit.id);
        if (!wasSelected) onSelect(hit.id, e.ctrlKey || e.metaKey);
        onDragStart?.();
        // 保存 pose 标注的 keypoints 快照（移动时需要基于快照计算）
        const poseAnn = hit.annotation_type === 'pose' && hit.keypoints?.length ? hit : null;
        dragState.value = {
          active: true,
          type: 'move',
          startMouse: canvasPt,
          startAnnotation: poseAnn
            ? {
                ...poseAnn,
                points: poseAnn.points.map(p => ({ ...p })),
                keypoints: (poseAnn.keypoints ?? []).map(k => (k ? { ...k } : null)),
              }
            : undefined,
          startPoints: annotations.value
            .filter(a => selectedIds.value.has(a.id))
            .map(a => a.points.map(p => ({ ...p }))),
          hitId: hit.id,
          hitWasSelected: wasSelected,
        };
        return;
      }

      // Box selection
      if (!e.ctrlKey && !e.metaKey) onClearSelection();
      dragState.value = {
        active: true,
        type: 'box-select',
        startMouse: canvasPt,
        boxStart: worldPt,
        boxEnd: worldPt,
      };
      return;
    }

    // Left mouse only from here
    if (e.button !== 0) return;

    // ---- Pose 关键点放置模式 ----
    if (poseState.value.active && keypointDefs?.value) {
      const defs = keypointDefs.value;
      const ann = annotations.value.find(a => a.id === poseState.value.annotationId);
      if (!ann) {
        cancelPosePlacement();
        return;
      }

      // 优先：点击 bbox 锚点 → 暂停放置模式，让 resize 逻辑接管
      const handle = getResizeHandle(ann, worldPt);
      if (handle) {
        resumePoseAfterResize = true;
        poseState.value = { active: false, annotationId: ann.id };
        // 不 return，继续往下走到 resize handle 处理逻辑
      } else {
        const kps = ann.keypoints ?? [];

        // 检测是否命中已有关键点（8px 命中半径）
        const hitKp = kps.findIndex(
          kp => !!kp && Math.hypot(worldPt.x - kp.x, worldPt.y - kp.y) < 10 / transform.value.scale,
        );

        if (hitKp >= 0) {
          // 命中已有关键点 → 切换可见性 0→1→2→0
          onDragStart?.();
          const updated = kps.map((k, i) =>
            i === hitKp && k ? { ...k, visibility: ((k.visibility + 1) % 3) as 0 | 1 | 2 } : k,
          );
          onUpdate(ann.id, { keypoints: updated });
        } else {
          // 放置新关键点（自动补缺，允许在 bbox 外放置）
          const idx = kps.length;
          if (idx < defs.length) {
            onDragStart?.();
            const newKps = [...kps, { x: worldPt.x, y: worldPt.y, visibility: 2 as const }];
            onUpdate(ann.id, { keypoints: newKps });
            if (idx + 1 >= defs.length) {
              cancelPosePlacement();
            }
          }
        }
        return;
      }
    }

    // ---- 已选中 pose 标注：左键点击关键点切换可见性 ----
    for (let i = annotations.value.length - 1; i >= 0; i--) {
      const ann = annotations.value[i];
      if (!ann || ann.hidden || ann.locked) continue;
      if (!selectedIds.value.has(ann.id)) continue;
      if (ann.annotation_type !== 'pose' || !ann.keypoints?.length) continue;
      const hitKp = ann.keypoints.findIndex(
        kp => !!kp && Math.hypot(worldPt.x - kp.x, worldPt.y - kp.y) < 10 / transform.value.scale,
      );
      if (hitKp >= 0) {
        onDragStart?.();
        const updated = ann.keypoints.map((k, j) =>
          j === hitKp && k ? { ...k, visibility: ((k.visibility + 1) % 3) as 0 | 1 | 2 } : k,
        );
        onUpdate(ann.id, { keypoints: updated });
        return;
      }
    }

    // Check resize handles on selected annotations (left click)
    for (let i = annotations.value.length - 1; i >= 0; i--) {
      const ann = annotations.value[i];
      if (!ann) continue;
      if (ann.hidden) continue;
      if (!selectedIds.value.has(ann.id)) continue;
      if (ann.locked) continue; // Skip locked annotations
      const handle = getResizeHandle(ann, worldPt);
      if (handle) {
        onDragStart?.();
        dragState.value = {
          active: true,
          type: 'resize',
          startMouse: canvasPt,
          startAnnotation: {
            ...ann,
            points: ann.points.map(p => ({ ...p })),
            keypoints: ann.keypoints?.map(k => (k ? { ...k } : null)),
          },
          startPoints: [ann.points.map(p => ({ ...p }))],
          handle,
        };
        return;
      }
    }

    if (tool === 'point') {
      onAdd({
        id: crypto.randomUUID(),
        annotation_type: 'point',
        label_id: activeLabelId.value,
        points: [worldPt],
        locked: false,
        hidden: false,
      });
      return;
    }

    if (tool === 'fixed_rect') {
      const { width, height, reference, rotation } = fixedDrawSettings.value;
      let x1, y1, x2, y2;

      // Calculate rectangle coordinates based on reference point
      switch (reference) {
        case 'center':
          x1 = worldPt.x - width / 2;
          y1 = worldPt.y - height / 2;
          x2 = worldPt.x + width / 2;
          y2 = worldPt.y + height / 2;
          break;
        case 'top-left':
          x1 = worldPt.x;
          y1 = worldPt.y;
          x2 = worldPt.x + width;
          y2 = worldPt.y + height;
          break;
        case 'bottom-right':
          x1 = worldPt.x - width;
          y1 = worldPt.y - height;
          x2 = worldPt.x;
          y2 = worldPt.y;
          break;
      }

      // If rotation is needed, we would create a polygon instead of rectangle
      if (rotation !== 0) {
        const centerX = (x1 + x2) / 2;
        const centerY = (y1 + y2) / 2;
        const radians = (rotation * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);

        // Rotate each corner around the center
        const points = [
          { x: x1, y: y1 },
          { x: x2, y: y1 },
          { x: x2, y: y2 },
          { x: x1, y: y2 },
        ].map(p => {
          const dx = p.x - centerX;
          const dy = p.y - centerY;
          return {
            x: centerX + dx * cos - dy * sin,
            y: centerY + dx * sin + dy * cos,
          };
        });

        onAdd({
          id: crypto.randomUUID(),
          annotation_type: 'polygon',
          label_id: activeLabelId.value,
          points,
          locked: false,
          hidden: false,
        });
      } else {
        onAdd({
          id: crypto.randomUUID(),
          annotation_type: 'rectangle',
          label_id: activeLabelId.value,
          points: [
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
          locked: false,
          hidden: false,
        });
      }
      return;
    }

    if (tool === 'polygon') {
      if (!drawState.value.isDrawing) {
        drawState.value = {
          tool: 'polygon',
          isDrawing: true,
          startPoint: worldPt,
          currentPoint: worldPt,
          polygonPoints: [worldPt],
        };
      } else {
        const first = drawState.value.polygonPoints[0]!;
        const dx = worldPt.x - first.x;
        const dy = worldPt.y - first.y;
        const threshold = 10 / transform.value.scale;
        const isNearFirst =
          drawState.value.polygonPoints.length >= 3 && Math.sqrt(dx * dx + dy * dy) < threshold;

        if (isNearFirst) {
          // Delay close to let dblclick cancel if this is a double-click
          clearTimeout(polygonCloseTimer.value);
          polygonCloseTimer.value = window.setTimeout(() => {
            if (drawState.value.isDrawing && drawState.value.tool === 'polygon') {
              onAdd({
                id: crypto.randomUUID(),
                annotation_type: 'polygon',
                label_id: activeLabelId.value,
                points: [...drawState.value.polygonPoints],
                locked: false,
                hidden: false,
              });
              drawState.value = {
                tool: 'polygon',
                isDrawing: false,
                startPoint: null,
                currentPoint: null,
                polygonPoints: [],
              };
            }
          }, 250);
        } else {
          drawState.value.polygonPoints.push(worldPt);
        }
      }
      return;
    }

    // OBB：拖拽创建矩形（松手后可旋转）
    if (tool === 'obb') {
      drawState.value = {
        tool: 'obb',
        isDrawing: true,
        startPoint: worldPt,
        currentPoint: worldPt,
        polygonPoints: [],
      };
      return;
    }

    if (tool === 'rectangle' || tool === 'line' || tool === 'pose') {
      drawState.value = {
        tool,
        isDrawing: true,
        startPoint: worldPt,
        currentPoint: worldPt,
        polygonPoints: [],
      };
      return;
    }
  }

  /**
   * 鼠标移动事件处理。
   * - 更新十字准星位置
   * - 检测 resize 锚点 hover 状态
   * - 处理拖拽（pan/box-select/move/resize）
   * - 更新绘制预览
   */
  function onMouseMove(e: MouseEvent) {
    const canvasPt = getCanvasPoint(e);
    const worldPt = screenToCanvas(canvasPt.x, canvasPt.y);

    // Track mouse position for crosshair / coordinate display
    mouseWorldPos.value = worldPt;
    mouseScreenPos.value = canvasPt;

    // Check resize handle hover (only when not dragging)
    if (!dragState.value.active) {
      let found: HandlePosition | null = null;
      let kpHit = false;
      for (let i = annotations.value.length - 1; i >= 0; i--) {
        const ann = annotations.value[i];
        if (!ann) continue;
        if (ann.hidden) continue;
        if (!selectedIds.value.has(ann.id)) continue;
        const handle = getResizeHandle(ann, worldPt);
        if (handle) {
          found = handle;
          break;
        }
        if (!kpHit && ann.annotation_type === 'pose' && ann.keypoints?.length) {
          kpHit = ann.keypoints.some(
            kp =>
              !!kp && Math.hypot(worldPt.x - kp.x, worldPt.y - kp.y) < 10 / transform.value.scale,
          );
        }
      }
      hoverHandle.value = found;
      if (found !== 'rotate') obbVertexCursorAngle.value = 0;
      overKeypoint.value = kpHit;
    }

    // Handle dragging
    if (dragState.value.active) {
      const dx = canvasPt.x - dragState.value.startMouse.x;
      const dy = canvasPt.y - dragState.value.startMouse.y;
      const dragDistance = Math.sqrt(dx * dx + dy * dy);
      const worldDx = dx / transform.value.scale;
      const worldDy = dy / transform.value.scale;

      // Panning is not affected by threshold
      if (dragState.value.type === 'pan' && dragState.value.panStartOffset) {
        transform.value.offsetX = dragState.value.panStartOffset.x + dx;
        transform.value.offsetY = dragState.value.panStartOffset.y + dy;
        return;
      }

      // Box selection is not affected by threshold
      if (dragState.value.type === 'box-select') {
        dragState.value.boxEnd = worldPt;
        return;
      }

      // Move and resize operations only apply after threshold is exceeded, prevents accidental shift on click
      if (dragDistance < 2) {
        return;
      }

      if (dragState.value.type === 'move' && dragState.value.startPoints) {
        // ---- Pose 关键点拖拽 ----
        if (
          selectedPointIndex.value != null &&
          selectedPointAnnotationId.value &&
          dragState.value.startAnnotation?.keypoints
        ) {
          const ann = annotations.value.find(a => a.id === selectedPointAnnotationId.value);
          if (ann?.keypoints) {
            const kpIdx = selectedPointIndex.value;
            const startKp = dragState.value.startAnnotation.keypoints[kpIdx];
            if (startKp) {
              const updated = ann.keypoints.map((k, i) =>
                i === kpIdx && k ? { ...k, x: startKp.x + worldDx, y: startKp.y + worldDy } : k,
              );
              onUpdate(ann.id, { keypoints: updated });
            }
          }
          return;
        }
        // ---- 普通标注移动 ----
        const selected = annotations.value.filter(a => selectedIds.value.has(a.id));
        selected.forEach((ann, i) => {
          if (dragState.value.startPoints![i]) {
            ann.points = dragState.value.startPoints![i].map(p => ({
              x: p.x + worldDx,
              y: p.y + worldDy,
            }));
            // Pose 关键点跟随 bbox 同步移动（基于起始快照，避免累积漂移）
            if (
              ann.annotation_type === 'pose' &&
              dragState.value.startAnnotation?.keypoints?.length
            ) {
              ann.keypoints = dragState.value.startAnnotation.keypoints.map(k =>
                k ? { ...k, x: k.x + worldDx, y: k.y + worldDy } : null,
              );
            }
          }
        });
        return;
      }

      if (
        dragState.value.type === 'resize' &&
        dragState.value.startAnnotation &&
        dragState.value.handle
      ) {
        const ann = annotations.value.find(a => a.id === dragState.value.startAnnotation!.id);
        if (ann && dragState.value.startPoints && dragState.value.startPoints[0]) {
          if (dragState.value.handle === 'rotate') {
            // OBB 旋转：围绕中心旋转所有角点
            const startPts = dragState.value.startPoints[0];
            const cx = startPts.reduce((s, p) => s + p.x, 0) / startPts.length;
            const cy = startPts.reduce((s, p) => s + p.y, 0) / startPts.length;
            // 用世界坐标计算角度（startMouse 是屏幕坐标，需转换）
            const startWorld = screenToCanvas(
              dragState.value.startMouse.x,
              dragState.value.startMouse.y,
            );
            const startAngle = Math.atan2(startWorld.y - cy, startWorld.x - cx);
            const currentAngle = Math.atan2(worldPt.y - cy, worldPt.x - cx);
            // 光标沿切线方向动态旋转（径向 + 90°）
            obbVertexCursorAngle.value = currentAngle * (180 / Math.PI) + 90;
            const deltaAngle = currentAngle - startAngle;
            const cos = Math.cos(deltaAngle);
            const sin = Math.sin(deltaAngle);
            ann.points = startPts.map(p => {
              const dx = p.x - cx;
              const dy = p.y - cy;
              return {
                x: cx + dx * cos - dy * sin,
                y: cy + dx * sin + dy * cos,
              };
            });
          } else {
            // 保存 resize 前的 bbox（用于计算关键点缩放因子）
            const oldPts = dragState.value.startPoints[0];
            const oldX1 = Math.min(oldPts[0]!.x, oldPts[1]!.x);
            const oldY1 = Math.min(oldPts[0]!.y, oldPts[1]!.y);
            const oldX2 = Math.max(oldPts[0]!.x, oldPts[1]!.x);
            const oldY2 = Math.max(oldPts[0]!.y, oldPts[1]!.y);

            ann.points = applyResize(
              dragState.value.handle,
              dragState.value.startPoints[0],
              worldDx,
              worldDy,
            );

            // Pose 关键点按 bbox 缩放比例同步变换
            if (
              ann.annotation_type === 'pose' &&
              ann.keypoints?.length &&
              dragState.value.startAnnotation?.keypoints
            ) {
              const newX1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
              const newY1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
              const newX2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
              const newY2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);
              const oldW = oldX2 - oldX1 || 1;
              const oldH = oldY2 - oldY1 || 1;
              const sx = (newX2 - newX1) / oldW;
              const sy = (newY2 - newY1) / oldH;
              ann.keypoints = dragState.value.startAnnotation.keypoints.map(k =>
                k ? { ...k, x: newX1 + (k.x - oldX1) * sx, y: newY1 + (k.y - oldY1) * sy } : null,
              );
            }
          }
        }
        return;
      }
    }

    // Handle drawing
    if (drawState.value.isDrawing) {
      drawState.value.currentPoint = worldPt;
      return;
    }
  }

  /**
   * 鼠标抬起事件处理。
   * - 提交 move/resize 操作到 store
   * - 完成 box-select
   * - 完成 rectangle/line 绘制
   */
  function onMouseUp(e: MouseEvent) {
    const canvasPt = getCanvasPoint(e);
    const worldPt = screenToCanvas(canvasPt.x, canvasPt.y);

    if (dragState.value.active) {
      if (dragState.value.type === 'move' && dragState.value.startPoints) {
        const dx = canvasPt.x - dragState.value.startMouse.x;
        const dy = canvasPt.y - dragState.value.startMouse.y;
        const moved = Math.abs(dx) > 2 || Math.abs(dy) > 2;

        if (moved) {
          // Commit move - trigger save（Pose 标注同时保存 keypoints）
          const selected = annotations.value.filter(a => selectedIds.value.has(a.id));
          selected.forEach(ann => {
            if (ann.annotation_type === 'pose' && ann.keypoints?.length) {
              onUpdate(ann.id, { points: [...ann.points], keypoints: [...ann.keypoints] });
            } else {
              onUpdate(ann.id, { points: [...ann.points] });
            }
          });
        } else if (dragState.value.hitId && dragState.value.hitWasSelected) {
          // Click on already-selected annotation with no drag — toggle off
          onSelect(dragState.value.hitId, true);
        }
      }

      if (dragState.value.type === 'resize' && dragState.value.startAnnotation) {
        const ann = annotations.value.find(a => a.id === dragState.value.startAnnotation!.id);
        if (ann) {
          // Pose 标注同时保存缩放后的 keypoints
          if (ann.annotation_type === 'pose' && ann.keypoints?.length) {
            onUpdate(ann.id, { points: [...ann.points], keypoints: [...ann.keypoints] });
          } else {
            onUpdate(ann.id, { points: [...ann.points] });
          }
        }
        // resize 结束后恢复 pose 放置模式
        if (resumePoseAfterResize) {
          resumePoseAfterResize = false;
          const annId = dragState.value.startAnnotation!.id;
          poseState.value = { active: true, annotationId: annId };
        }
      }

      if (
        dragState.value.type === 'box-select' &&
        dragState.value.boxStart &&
        dragState.value.boxEnd
      ) {
        const ids = getAnnotationsInBox(dragState.value.boxStart, dragState.value.boxEnd);
        onSelectInBox(ids);
      }

      dragState.value = {
        active: false,
        type: 'move',
        startMouse: { x: 0, y: 0 },
      };
      return;
    }

    if (drawState.value.isDrawing) {
      if (
        (drawState.value.tool === 'rectangle' || drawState.value.tool === 'pose') &&
        drawState.value.startPoint
      ) {
        const sp = drawState.value.startPoint;
        const ep = worldPt;
        const w = Math.abs(ep.x - sp.x);
        const h = Math.abs(ep.y - sp.y);
        if (w > 2 && h > 2) {
          const isPose = drawState.value.tool === 'pose';
          const ann: Annotation = {
            id: crypto.randomUUID(),
            annotation_type: isPose ? 'pose' : 'rectangle',
            label_id: activeLabelId.value,
            points: [sp, ep],
            locked: false,
            hidden: false,
            ...(isPose ? { keypoints: [] } : {}),
          };
          onAdd(ann);
          // pose 模式：bbox 绘制完成后清除 drawState，进入关键点放置模式
          if (isPose) {
            drawState.value = {
              tool: drawState.value.tool,
              isDrawing: false,
              startPoint: null,
              currentPoint: null,
              polygonPoints: [],
            };
            poseState.value = {
              active: true,
              annotationId: ann.id,
            };
            return;
          }
        }
      }

      if (drawState.value.tool === 'obb' && drawState.value.startPoint) {
        const sp = drawState.value.startPoint;
        const ep = worldPt;
        const w = Math.abs(ep.x - sp.x);
        const h = Math.abs(ep.y - sp.y);
        if (w > 2 && h > 2) {
          const x1 = Math.min(sp.x, ep.x);
          const y1 = Math.min(sp.y, ep.y);
          const x2 = Math.max(sp.x, ep.x);
          const y2 = Math.max(sp.y, ep.y);
          onAdd({
            id: crypto.randomUUID(),
            annotation_type: 'obb',
            label_id: activeLabelId.value,
            points: [
              { x: x1, y: y1 },
              { x: x2, y: y1 },
              { x: x2, y: y2 },
              { x: x1, y: y2 },
            ],
            locked: false,
            hidden: false,
          });
        }
      }

      if (drawState.value.tool === 'line' && drawState.value.startPoint) {
        const sp = drawState.value.startPoint;
        const ep = worldPt;
        const d = Math.sqrt((ep.x - sp.x) ** 2 + (ep.y - sp.y) ** 2);
        if (d > 2) {
          const ann: Annotation = {
            id: crypto.randomUUID(),
            annotation_type: 'line',
            label_id: activeLabelId.value,
            points: [sp, ep],
            locked: false,
            hidden: false,
          };
          onAdd(ann);
        }
      }

      if (drawState.value.tool !== 'polygon') {
        drawState.value = {
          tool: drawState.value.tool,
          isDrawing: false,
          startPoint: null,
          currentPoint: null,
          polygonPoints: [],
        };
      }
    }
  }

  /**
   * 双击事件处理：关闭多边形绘制。
   * 移除双击产生的多余顶点，然后闭合多边形。
   */
  function onDblClick(e: MouseEvent) {
    clearTimeout(polygonCloseTimer.value);
    // 双击会触发两次 mousedown，需要移除多添加的顶点
    if (drawState.value.isDrawing && drawState.value.tool === 'polygon') {
      const pts = drawState.value.polygonPoints;
      // If last point is near first, close logic in mousedown already ran
      // (only 1 extra point from 2nd mousedown); otherwise 2 extra points
      if (pts.length >= 2) {
        const first = pts[0]!;
        const last = pts[pts.length - 1]!;
        const threshold = 10 / transform.value.scale;
        const nearFirst = Math.sqrt((last.x - first.x) ** 2 + (last.y - first.y) ** 2) < threshold;
        pts.pop();
        if (!nearFirst) pts.pop();
      }
      if (pts.length >= 3) {
        onAdd({
          id: crypto.randomUUID(),
          annotation_type: 'polygon',
          label_id: activeLabelId.value,
          points: [...pts],
          locked: false,
          hidden: false,
        });
      }
      drawState.value = {
        tool: drawState.value.tool,
        isDrawing: false,
        startPoint: null,
        currentPoint: null,
        polygonPoints: [],
      };
    }
  }

  /**
   * 滚轮事件处理：以鼠标位置为中心进行缩放。
   * 缩放范围限制在 0.1x ~ 20x。
   */
  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const canvasPt = getCanvasPoint(e);
    const zm = 1.1; // zoomMultiplier 默认值;
    const zoomFactor = e.deltaY < 0 ? zm : 1 / zm;
    const newScale = Math.max(0.1, Math.min(20, transform.value.scale * zoomFactor));
    const ratio = newScale / transform.value.scale;
    transform.value = {
      scale: newScale,
      offsetX: canvasPt.x - (canvasPt.x - transform.value.offsetX) * ratio,
      offsetY: canvasPt.y - (canvasPt.y - transform.value.offsetY) * ratio,
    };
  }

  // ============ 渲染 ============

  /**
   * 主渲染函数，每帧调用一次。
   * 绘制顺序：图片 → 标注 → 绘制预览 → 框选覆盖层 → 十字准星
   */
  function render() {
    const canvas = canvasRef.value;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw image
    if (imageRef.value && imageLoaded.value) {
      ctx.save();
      ctx.translate(transform.value.offsetX, transform.value.offsetY);
      ctx.scale(transform.value.scale, transform.value.scale);
      ctx.drawImage(imageRef.value, 0, 0);
      ctx.restore();
    }

    // Draw annotations
    ctx.save();
    ctx.translate(transform.value.offsetX, transform.value.offsetY);
    ctx.scale(transform.value.scale, transform.value.scale);

    for (const ann of annotations.value) {
      if (ann.hidden) continue;
      const isSelected = selectedIds.value.has(ann.id);
      const color = getLabelColor(ann.label_id);
      drawAnnotation(ctx, ann, color, isSelected);
    }

    // Draw current drawing preview
    if (drawState.value.isDrawing) {
      drawPreview(ctx);
    }

    ctx.restore();

    // Draw box selection overlay (in screen space)
    if (
      dragState.value.active &&
      dragState.value.type === 'box-select' &&
      dragState.value.boxStart &&
      dragState.value.boxEnd
    ) {
      const s = canvasToScreen(dragState.value.boxStart.x, dragState.value.boxStart.y);
      const e2 = canvasToScreen(dragState.value.boxEnd.x, dragState.value.boxEnd.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.8)';
      ctx.fillStyle = 'rgba(99, 102, 241, 0.1)';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(s.x, s.y, e2.x - s.x, e2.y - s.y);
      ctx.strokeRect(s.x, s.y, e2.x - s.x, e2.y - s.y);
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Draw crosshair guidelines (in screen space)
    if (
      auxiliaryEnabled.value &&
      mouseWorldPos.value &&
      !dragState.value.active &&
      !hoverHandle.value &&
      !overKeypoint.value
    ) {
      const sp = canvasToScreen(mouseWorldPos.value.x, mouseWorldPos.value.y);
      const gl = auxiliarySettings.value;
      ctx.save();
      ctx.strokeStyle = gl.color;
      ctx.lineWidth = gl.lineWidth;
      if (gl.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
      else if (gl.lineStyle === 'dotted') ctx.setLineDash([2, 3]);
      else ctx.setLineDash([]);
      const gap = 12;
      // Horizontal line (split around center)
      ctx.beginPath();
      ctx.moveTo(0, sp.y);
      ctx.lineTo(Math.max(0, sp.x - gap), sp.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(Math.min(canvas.width, sp.x + gap), sp.y);
      ctx.lineTo(canvas.width, sp.y);
      ctx.stroke();
      // Vertical line (split around center)
      ctx.beginPath();
      ctx.moveTo(sp.x, 0);
      ctx.lineTo(sp.x, Math.max(0, sp.y - gap));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sp.x, Math.min(canvas.height, sp.y + gap));
      ctx.lineTo(sp.x, canvas.height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  /**
   * 绘制单个标注（边框 + 填充 + 标签文字 + resize 锚点）
   * @param ctx - Canvas 2D 上下文
   * @param ann - 标注对象
   * @param color - 标注颜色
   * @param selected - 是否选中状态
   */
  function drawAnnotation(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    // Locked annotations: reduce opacity
    if (ann.locked) {
      ctx.globalAlpha = 0.5;
    }

    ctx.lineWidth = lineWidth.value / transform.value.scale;
    ctx.strokeStyle = color;
    ctx.fillStyle = selected ? color.replace(')', ', 0.15)').replace('rgb', 'rgba') : 'transparent';

    switch (ann.annotation_type) {
      case 'rectangle':
        drawRect(ctx, ann, color, selected);
        break;
      case 'polygon':
        drawPoly(ctx, ann, color, selected);
        break;
      case 'point':
        drawPt(ctx, ann, color, selected);
        break;
      case 'line':
        drawLn(ctx, ann, color, selected);
        break;
      case 'obb':
        drawObb(ctx, ann, color, selected);
        break;
      case 'pose':
        drawPose(ctx, ann, color, selected);
        break;
    }

    // Draw label
    if (ann.points.length > 0) {
      const labelPos = getLabelPosition(ann);
      const fs = fontSize.value / transform.value.scale;
      ctx.font = `${fs}px sans-serif`;
      const labelName = getLabelName(ann.label_id);
      const textWidth = ctx.measureText(labelName).width;
      const padding = 3 / transform.value.scale;

      ctx.fillStyle = color;
      ctx.fillRect(
        labelPos.x - padding,
        labelPos.y - fs - padding,
        textWidth + padding * 2,
        fs + padding * 2,
      );
      ctx.fillStyle = '#ffffff';
      ctx.fillText(labelName, labelPos.x, labelPos.y);
    }

    // Draw resize handles if selected
    const allowDrawResize =
      (ann.annotation_type === 'rectangle' ||
        ann.annotation_type === 'line' ||
        ann.annotation_type === 'polygon' ||
        ann.annotation_type === 'obb' ||
        ann.annotation_type === 'pose') &&
      ann.points.length >= 2;
    if (selected && allowDrawResize) {
      drawResizeHandles(ctx, ann);
    }

    // Restore global alpha
    if (ann.locked) {
      ctx.globalAlpha = 1;
    }
  }

  /** 绘制 OBB 旋转矩形（闭合路径 + 旋转虚线 + 顶点圆点） */
  function drawObb(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(ann.points[0]!.x, ann.points[0]!.y);
    for (let i = 1; i < ann.points.length; i++) {
      ctx.lineTo(ann.points[i]!.x, ann.points[i]!.y);
    }
    ctx.closePath();
    if (selected) {
      ctx.fillStyle = hexToRgba(color, 0.12);
      ctx.fill();
    }
    ctx.stroke();

    // 旋转角点手柄（选中时显示，拖拽旋转）
    if (selected) {
      const hs = resizeHandleSize.value / transform.value.scale;
      for (let i = 0; i < ann.points.length; i++) {
        const pt = ann.points[i]!;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, hs / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = 'rgba(250,204,21,1)';
        ctx.lineWidth = 2 / transform.value.scale;
        ctx.stroke();
      }
      ctx.lineWidth = lineWidth.value / transform.value.scale;
    }
  }

  /** 绘制姿态标注（bbox + 骨架连线 + 关键点） */
  function drawPose(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length < 2) return;

    // ---- 1. 绘制 bbox（与 drawRect 相同） ----
    const x1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
    const y1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
    const x2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
    const y2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);

    if (selected) {
      ctx.fillStyle = hexToRgba(color, 0.08);
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    }
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

    const kps = ann.keypoints ?? [];
    const defs = keypointDefs?.value;
    const skel = skeleton?.value;
    const s = transform.value.scale;

    // ---- 放置模式指示（在 early return 前，确保空 keypoints 时也能显示） ----
    if (poseState.value.active && poseState.value.annotationId === ann.id) {
      const nextIdx = kps.length;
      if (defs && nextIdx < defs.length) {
        const nextDef = defs[nextIdx]!;
        ctx.save();
        // 已放置的关键点：显示编号
        for (let i = 0; i < kps.length; i++) {
          const kp = kps[i]!;
          if (kp.visibility === 0) continue;
          const fs = 9 / s;
          ctx.font = `bold ${fs}px sans-serif`;
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(String(i + 1), kp.x, kp.y - 6 / s);
        }
        // 下一个关键点提示：彩色圆点 + 名称标签（hover 已有关键点时不显示）
        const cursor = mouseWorldPos.value;
        if (cursor && !overKeypoint.value) {
          const lx = cursor.x;
          const ly = cursor.y;
          ctx.beginPath();
          ctx.arc(lx, ly, 5 / s, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(nextDef.color, 0.4);
          ctx.fill();
          ctx.strokeStyle = hexToRgba(nextDef.color, 0.7);
          ctx.lineWidth = 1.5 / s;
          ctx.stroke();
          const label = `${nextIdx + 1}/${defs.length} ${nextDef.name || ''}`;
          const fs = 10 / s;
          ctx.font = `bold ${fs}px sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          const tw = ctx.measureText(label).width;
          const pad = 3 / s;
          ctx.fillStyle = hexToRgba(nextDef.color, 0.85);
          ctx.fillRect(lx + 8 / s, ly - 4 / s, tw + pad * 2, fs + pad * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(label, lx + 8 / s + pad, ly - 4 / s + fs + pad);
        }
        ctx.restore();
      }
    }

    if (kps.length === 0) return;

    // ---- 2. 绘制骨架连线 ----
    if (skel && skel.length > 0) {
      ctx.save();
      ctx.lineWidth = Math.max(1.5, 2) / s;
      for (const [a, b] of skel) {
        const pa = kps[a];
        const pb = kps[b];
        if (!pa || !pb) continue;
        // 只在两个点都可见时画线
        if (pa.visibility === 0 || pb.visibility === 0) continue;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        // 用关键点颜色渐变
        const colorA = defs?.[a]?.color || color;
        ctx.strokeStyle = hexToRgba(colorA, 0.6);
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- 3. 绘制关键点 ----
    const r = 4 / s;
    for (let i = 0; i < kps.length; i++) {
      const kp = kps[i]!;
      const kpColor = defs?.[i]?.color || color;
      ctx.beginPath();
      ctx.arc(kp.x, kp.y, r, 0, Math.PI * 2);

      if (kp.visibility === 0) {
        // 不可见：空心圆环（同色描边，无填充）
        ctx.fillStyle = 'transparent';
        ctx.fill();
        ctx.strokeStyle = hexToRgba(kpColor, 0.6);
        ctx.lineWidth = 2 / s;
        ctx.stroke();
      } else if (kp.visibility === 2) {
        // 可见：实心圆
        ctx.fillStyle = kpColor;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5 / s;
        ctx.stroke();
      } else {
        // 遮挡 (visibility=1)：半透明实心圆
        ctx.fillStyle = hexToRgba(kpColor, 0.4);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(kpColor, 0.7);
        ctx.lineWidth = 1 / s;
        ctx.stroke();
      }
    }

    // ---- 4. 悬浮关键点时显示名称提示（仅选中标注） ----
    if (selected) {
      const cursor = mouseWorldPos.value;
      if (cursor) {
        for (let i = 0; i < kps.length; i++) {
          const kp = kps[i]!;
          if (Math.hypot(cursor.x - kp.x, cursor.y - kp.y) < 10 / s) {
            const name = `${i}·${defs?.[i]?.name || '?'}`;
            if (!name) break;
            const kpColor = defs?.[i]?.color || color;
            ctx.save();
            const fs = 10 / s;
            ctx.font = `bold ${fs}px sans-serif`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            const tw = ctx.measureText(name).width;
            const pad = 3 / s;
            const lx = cursor.x + 10 / s;
            const ly = cursor.y - 6 / s;
            ctx.fillStyle = hexToRgba(kpColor, 0.9);
            ctx.beginPath();
            const rx = lx - pad;
            const ry = ly - fs - pad;
            const rw = tw + pad * 2;
            const rh = fs + pad * 2;
            const cr = 3 / s;
            ctx.moveTo(rx + cr, ry);
            ctx.lineTo(rx + rw - cr, ry);
            ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + cr);
            ctx.lineTo(rx + rw, ry + rh - cr);
            ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - cr, ry + rh);
            ctx.lineTo(rx + cr, ry + rh);
            ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - cr);
            ctx.lineTo(rx, ry + cr);
            ctx.quadraticCurveTo(rx, ry, rx + cr, ry);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.fillText(name, lx, ly);
            ctx.restore();
            break;
          }
        }
      }
    }
  }

  /** 绘制矩形标注（边框 + 选中半透明填充 + 选中阴影线） */
  function drawRect(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length < 2) return;
    const x1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
    const y1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
    const x2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
    const y2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);

    if (selected) {
      ctx.fillStyle = hexToRgba(color, 0.12);
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    }
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

    // Draw shadow line for selected
    if (selected) {
      ctx.save();
      ctx.lineWidth = (lineWidth.value + 2) / transform.value.scale;
      ctx.strokeStyle = hexToRgba(color, 0.3);
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      ctx.restore();
    }
  }

  /** 绘制多边形标注（闭合路径 + 顶点圆点） */
  function drawPoly(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(ann.points[0]!.x, ann.points[0]!.y);
    for (let i = 1; i < ann.points.length; i++) {
      ctx.lineTo(ann.points[i]!.x, ann.points[i]!.y);
    }
    ctx.closePath();
    if (selected) {
      ctx.fillStyle = hexToRgba(color, 0.12);
      ctx.fill();
    }
    ctx.stroke();

    const isThisSelected = selectedPointAnnotationId.value === ann.id;
    const canDelete = ann.points.length > 3;
    const baseR = 3 / transform.value.scale;

    // Draw vertices
    for (let i = 0; i < ann.points.length; i++) {
      const p = ann.points[i]!;
      const isPointSelected = isThisSelected && selectedPointIndex.value === i;

      ctx.beginPath();
      if (isPointSelected) {
        // 选中节点：更大圆圈 + 边框
        const r = baseR * 2;
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = canDelete ? '#ef4444' : '#94a3b8';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5 / transform.value.scale;
        ctx.stroke();
        ctx.lineWidth = lineWidth.value / transform.value.scale; // restore
      } else {
        ctx.arc(p.x, p.y, baseR, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
  }

  /** 绘制点标注（圆 + 十字准线） */
  function drawPt(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length === 0) return;
    const p = ann.points[0]!;
    const r = 5 / transform.value.scale;

    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = selected ? hexToRgba(color, 0.3) : hexToRgba(color, 0.15);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.stroke();

    const cl = 10 / transform.value.scale;
    ctx.beginPath();
    ctx.moveTo(p.x - cl, p.y);
    ctx.lineTo(p.x + cl, p.y);
    ctx.moveTo(p.x, p.y - cl);
    ctx.lineTo(p.x, p.y + cl);
    ctx.strokeStyle = hexToRgba(color, 0.6);
    ctx.lineWidth = 1 / transform.value.scale;
    ctx.stroke();
  }

  /** 绘制线段标注（线 + 端点圆点） */
  function drawLn(
    ctx: CanvasRenderingContext2D,
    ann: Annotation,
    color: string,
    selected: boolean,
  ) {
    if (ann.points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(ann.points[0]!.x, ann.points[0]!.y);
    ctx.lineTo(ann.points[1]!.x, ann.points[1]!.y);
    ctx.strokeStyle = color;
    ctx.stroke();

    // Endpoints
    for (const p of ann.points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3 / transform.value.scale, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  /** 绘制标注的 resize 锚点（矩形：白色方块 / 线段多边形：白色圆点） */
  function drawResizeHandles(ctx: CanvasRenderingContext2D, ann: Annotation) {
    if (ann.points.length < 2) return;

    switch (ann.annotation_type) {
      case 'rectangle':
      case 'pose': {
        const x1 = Math.min(ann.points[0]!.x, ann.points[1]!.x);
        const y1 = Math.min(ann.points[0]!.y, ann.points[1]!.y);
        const x2 = Math.max(ann.points[0]!.x, ann.points[1]!.x);
        const y2 = Math.max(ann.points[0]!.y, ann.points[1]!.y);

        const handles = [
          { x: x1, y: y1 },
          { x: (x1 + x2) / 2, y: y1 },
          { x: x2, y: y1 },
          { x: x1, y: (y1 + y2) / 2 },
          { x: x2, y: (y1 + y2) / 2 },
          { x: x1, y: y2 },
          { x: (x1 + x2) / 2, y: y2 },
          { x: x2, y: y2 },
        ];

        const hs = resizeHandleSize.value / transform.value.scale;
        for (const h of handles) {
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = 'rgba(250,204,21,1)';
          ctx.lineWidth = 2 / transform.value.scale;
          ctx.fillRect(h.x - hs / 2, h.y - hs / 2, hs, hs);
          ctx.strokeRect(h.x - hs / 2, h.y - hs / 2, hs, hs);
        }

        break;
      }
      case 'line': {
        const handles = [
          { x: ann.points[0]!.x, y: ann.points[0]!.y },
          { x: ann.points[1]!.x, y: ann.points[1]!.y },
        ];
        const hs = resizeHandleSize.value / transform.value.scale;
        for (const h of handles) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, hs / 2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = 'rgba(250,204,21,1)';
          ctx.lineWidth = 2 / transform.value.scale;
          ctx.stroke();
        }

        break;
      }
      // obb 手柄在 drawObb 中绘制，不在此重复
      case 'polygon': {
        const handles = ann.points.map(p => {
          return { x: p.x, y: p.y };
        });
        const hs = resizeHandleSize.value / transform.value.scale;
        for (const h of handles) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, hs / 2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = 'rgba(250,204,21,1)';
          ctx.lineWidth = 2 / transform.value.scale;
          ctx.stroke();
        }

        break;
      }
    }
  }

  /** 绘制正在绘制中的标注预览（虚线样式） */
  function drawPreview(ctx: CanvasRenderingContext2D) {
    const ds = drawState.value;
    const color = getLabelColor(activeLabelId.value);
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth.value / transform.value.scale;
    ctx.setLineDash([6 / transform.value.scale, 4 / transform.value.scale]);

    if ((ds.tool === 'rectangle' || ds.tool === 'pose') && ds.startPoint && ds.currentPoint) {
      const x1 = Math.min(ds.startPoint.x, ds.currentPoint.x);
      const y1 = Math.min(ds.startPoint.y, ds.currentPoint.y);
      const x2 = Math.max(ds.startPoint.x, ds.currentPoint.x);
      const y2 = Math.max(ds.startPoint.y, ds.currentPoint.y);
      ctx.fillStyle = hexToRgba(color, 0.08);
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }

    if (ds.tool === 'line' && ds.startPoint && ds.currentPoint) {
      ctx.beginPath();
      ctx.moveTo(ds.startPoint.x, ds.startPoint.y);
      ctx.lineTo(ds.currentPoint.x, ds.currentPoint.y);
      ctx.stroke();
    }

    if (ds.tool === 'polygon' && ds.polygonPoints.length > 0) {
      ctx.beginPath();
      ctx.moveTo(ds.polygonPoints[0]!.x, ds.polygonPoints[0]!.y);
      for (let i = 1; i < ds.polygonPoints.length; i++) {
        ctx.lineTo(ds.polygonPoints[i]!.x, ds.polygonPoints[i]!.y);
      }
      if (ds.currentPoint) {
        ctx.lineTo(ds.currentPoint.x, ds.currentPoint.y);
      }
      // Line back to first point (preview close)
      if (ds.polygonPoints.length >= 3) {
        ctx.lineTo(ds.polygonPoints[0]!.x, ds.polygonPoints[0]!.y);
      }
      ctx.stroke();

      // Draw vertices — first point is hollow (closing target), rest are filled
      // When mouse hovers near the first point, fill it to indicate ready-to-close
      const first = ds.polygonPoints[0]!;
      const hoverClose =
        ds.polygonPoints.length >= 3 &&
        ds.currentPoint &&
        Math.hypot(ds.currentPoint.x - first.x, ds.currentPoint.y - first.y) <
          10 / transform.value.scale;

      for (let i = 0; i < ds.polygonPoints.length; i++) {
        const p = ds.polygonPoints[i]!;
        const r = (i === 0 && hoverClose ? 5 : 4) / transform.value.scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        if (i === 0 && !hoverClose) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2 / transform.value.scale;
          ctx.stroke();
        } else {
          ctx.fillStyle = color;
          ctx.fill();
        }
      }
    }

    // OBB 拖拽预览（矩形）
    if (ds.tool === 'obb' && ds.startPoint && ds.currentPoint) {
      const sp = ds.startPoint;
      const cp = ds.currentPoint;
      const x1 = Math.min(sp.x, cp.x);
      const y1 = Math.min(sp.y, cp.y);
      const x2 = Math.max(sp.x, cp.x);
      const y2 = Math.max(sp.y, cp.y);
      ctx.beginPath();
      ctx.rect(x1, y1, x2 - x1, y2 - y1);
      ctx.stroke();
    }

    ctx.setLineDash([]);
  }

  /**
   * 计算标签文字的显示位置
   * - 矩形：左上角上方
   * - 其他类型：第一个控制点上方
   */
  function getLabelPosition(ann: Annotation): Point {
    if (
      (ann.annotation_type === 'rectangle' || ann.annotation_type === 'pose') &&
      ann.points.length >= 2
    ) {
      return {
        x: Math.min(ann.points[0]!.x, ann.points[1]!.x),
        y: Math.min(ann.points[0]!.y, ann.points[1]!.y) - 4 / transform.value.scale,
      };
    }
    if (ann.points.length > 0) {
      return {
        x: ann.points[0]!.x,
        y: ann.points[0]!.y - 10 / transform.value.scale,
      };
    }
    return { x: 0, y: 0 };
  }

  /**
   * 将十六进制颜色转换为 rgba 格式
   * @param hex - 十六进制颜色（如 "#ef4444"）
   * @param alpha - 透明度（0-1）
   * @returns rgba 颜色字符串
   */
  function hexToRgba(hex: string, alpha: number): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // ============ 工具函数 ============

  /** 仅调整 Canvas 像素尺寸，保持当前缩放比例和视口中心不变 */
  function resizeCanvasOnly() {
    const canvas = canvasRef.value;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const oldW = canvas.width;
    const oldH = canvas.height;
    const newW = parent.clientWidth;
    const newH = parent.clientHeight;
    if (newW === 0 || newH === 0) return;

    canvas.width = newW;
    canvas.height = newH;
    const cursorCanvas = cursorCanvasRef.value;
    if (cursorCanvas) {
      const dpr = window.devicePixelRatio || 1;
      cursorCanvas.width = newW * dpr;
      cursorCanvas.height = newH * dpr;
      const ctx = cursorCanvas.getContext('2d');
      if (ctx) ctx.scale(dpr, dpr);
    }

    if (imageRef.value && imageLoaded.value && oldW > 0 && oldH > 0) {
      const t = transform.value;
      // 视口中心在旧 canvas 上的屏幕坐标
      const cx = oldW / 2;
      const cy = oldH / 2;
      // 对应的世界坐标
      const wx = (cx - t.offsetX) / t.scale;
      const wy = (cy - t.offsetY) / t.scale;
      // 保持 scale，调整 offset 使世界中心点在新 canvas 上居中
      transform.value = {
        scale: t.scale,
        offsetX: newW / 2 - wx * t.scale,
        offsetY: newH / 2 - wy * t.scale,
      };
      if (mouseScreenPos.value) {
        mouseWorldPos.value = screenToCanvas(mouseScreenPos.value.x, mouseScreenPos.value.y);
      }
    }
  }

  /** 响应窗口大小变化，重新调整 Canvas 尺寸并重新 fit 图片（仅初始加载使用） */
  function resizeCanvasToFit() {
    const canvas = canvasRef.value;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    canvas.width = parent.clientWidth;
    canvas.height = parent.clientHeight;
    const cursorCanvas = cursorCanvasRef.value;
    if (cursorCanvas) {
      const dpr = window.devicePixelRatio || 1;
      cursorCanvas.width = parent.clientWidth * dpr;
      cursorCanvas.height = parent.clientHeight * dpr;
      const ctx = cursorCanvas.getContext('2d');
      if (ctx) ctx.scale(dpr, dpr);
    }
    if (imageRef.value && imageLoaded.value) {
      fitImageToCanvas(imageRef.value.naturalWidth, imageRef.value.naturalHeight);
    }
  }

  /** 清除顶点选中状态（标注被删除或切换图片时调用） */
  function clearSelectedPoint() {
    selectedPointIndex.value = null;
    selectedPointAnnotationId.value = null;
  }

  /** 外部设置顶点高亮（面板 hover 联动）。idx=-1 表示清除。 */
  function setHoveredPoint(annId: string, idx: number) {
    if (idx < 0) {
      clearSelectedPoint();
    } else {
      selectedPointIndex.value = idx;
      selectedPointAnnotationId.value = annId;
    }
    render();
  }

  /** 删除当前选中的多边形顶点。返回是否成功删除。 */
  function deleteSelectedPoint(): boolean {
    const idx = selectedPointIndex.value;
    const annId = selectedPointAnnotationId.value;
    if (idx === null || annId === null) return false;

    const ann = annotations.value.find(a => a.id === annId);
    if (!ann) {
      clearSelectedPoint();
      return false;
    }
    // 仅 polygon/obb 支持删除顶点，且至少保留 3 个点
    if (ann.annotation_type !== 'polygon' && ann.annotation_type !== 'obb') return false;
    if (ann.points.length <= 3) return false;

    const newPts = ann.points.filter((_, i) => i !== idx);
    onUpdate(annId, { points: newPts });
    clearSelectedPoint();
    return true;
  }

  /**
   * 删除指定 pose 标注的某个关键点（及其后续所有关键点）。
   * 关键点是按索引顺序存储的，删除第 N 个意味着第 N+1 个也不再有效。
   */
  function deleteKeypoint(annId: string, kpIndex: number) {
    const ann = annotations.value.find(a => a.id === annId);
    if (!ann || !ann.keypoints) return;
    if (kpIndex < 0 || kpIndex >= ann.keypoints.length) return;
    onDragStart?.();
    // 截断到 kpIndex（保留前 N 个）
    onUpdate(annId, { keypoints: ann.keypoints.slice(0, kpIndex) });
  }

  /** 取消当前正在进行的多边形绘制 */
  function cancelDrawing() {
    drawState.value = {
      tool: drawState.value.tool,
      isDrawing: false,
      startPoint: null,
      currentPoint: null,
      polygonPoints: [],
    };
  }

  function onMouseLeave() {
    mouseWorldPos.value = null;
    mouseScreenPos.value = null;
  }

  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
  }

  /** 将图片居中显示（1.0x 缩放） */
  function centerImage() {
    const canvas = canvasRef.value;
    const img = imageRef.value;
    if (!canvas || !img) return;
    const newScale = 1.0;
    const cw = canvas.width;
    const ch = canvas.height;
    transform.value = {
      scale: newScale,
      offsetX: (cw - img.naturalWidth * newScale) / 2,
      offsetY: (ch - img.naturalHeight * newScale) / 2,
    };
  }

  return {
    drawTool,
    transform,
    imageRef,
    imageLoaded,
    drawState,
    dragState,
    mouseWorldPos,
    auxiliaryEnabled,
    hoverHandle,
    selectedPointIndex,
    selectedPointAnnotationId,
    fixedDrawSettings,
    getLabelName,
    getLabelColor,
    loadImage,
    clearCanvas,
    fitImageToCanvas,
    centerImage,
    screenToCanvas,
    canvasToScreen,
    render,
    onMouseDown,
    onMouseMove,
    onMouseUp,
    onMouseLeave,
    onContextMenu,
    onDblClick,
    onWheel,
    resizeCanvasToFit,
    resizeCanvasOnly,
    cancelDrawing,
    clearSelectedPoint,
    setHoveredPoint,
    deleteSelectedPoint,
    drawCursor,
    obbRotationAngle,
    obbVertexCursorAngle,
    poseState,
    enterPosePlacement,
    cancelPosePlacement,
    deleteKeypoint,
  };
}
