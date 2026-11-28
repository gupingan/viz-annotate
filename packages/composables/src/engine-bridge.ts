/**
 * engine-bridge.ts — Annotation ↔ 引擎场景图 双向转换函数
 *
 * Phase 0 核心：
 * - annotationToShape：Annotation → Shape/Group（加载标注时）
 * - shapeToAnnotation：Shape/Group → Annotation（持久化时）
 * - skeletonToNamePairs：索引骨架 → 名称骨架
 * - 工具名映射函数
 */

import type { Annotation, KeypointInstance, LabelDef } from '@viz-annotate/types';
import type { Container } from '@viz-annotate/canvas-engine';
import {
  Rect,
  Point,
  Group,
  Polygon,
  Line,
  Shape,
  Circle,
  Ellipse,
  OBB,
  selectionUnitOf,
  type Node,
} from '@viz-annotate/canvas-engine';

// ── Annotation → Shape ──

/**
 * 将 Annotation 转换为引擎 Shape/Group。
 * - rectangle → Rect（用 annotationId 关联）
 * - polygon → Polygon
 * - point → Point
 * - line → Line
 * - pose → Group(Rect + Points)
 * - obb / fixed_obb / line_obb → OBB
 * - circle / ellipse → Circle / Ellipse
 *
 * 三个 OBB 变体在引擎里几何完全相同（都由三个工具 new OBB(...) 产出，只差绘制方式），
 * 所以统一还原为 OBB；Annotation 侧也只落 'obb'，因为 Rust 导出只匹配字面量
 * "polygon" | "obb"，写 'fixed_obb'/'line_obb' 会被 YOLO/COCO 静默丢弃。
 */
export function annotationToShape(ann: Annotation, labels: LabelDef[]): Shape | Group | null {
  const shape = _annotationToShape(ann, labels);
  if (!shape) return null;
  // groupPath 挂在形状上，attachShapes 靠它把形状挂回原来的位置（含嵌套组合）
  if (ann.group_id) shape.setAttr('groupPath', ann.group_id);
  applyAnnotationMeta(shape, ann);
  return shape;
}

/**
 * 把 store 权威的展示/保护标记投影到引擎节点。
 *
 * - `hidden` → `visible(false)`：Container 的 renderScene / renderHit 都在入口跳过不可见节点，
 *   一个开关同时解决「看不见」和「点不中」，不必再单独关 listening。
 * - `locked` → `listening(false)`：画布点不中，就进不了选中集，自然拖不动也缩不了。
 *   语义是**画布只读** —— 面板侧仍可选中查看、改标签和坐标，那些是 store 操作。
 *
 * 只管这两个标记；要连业务字段一起刷新用 {@link applyAnnotationMeta}。
 *
 * @param shape 已建好的引擎节点（普通形状或 pose 组）
 * @param ann 对应的业务标注，提供 `hidden` / `locked`
 */
export function applyAnnotationFlags(shape: Shape | Group, ann: Annotation): void {
  shape.visible(!ann.hidden);
  shape.listening(!ann.locked);
}

// ── 形状身上的业务字段（payload） ──

/** 业务字段挂在节点上的属性名 */
const ANNOTATION_META = 'annotationMeta';

/**
 * 形状身上携带的业务字段 —— **几何与分组除外**。
 *
 * - `points` / `keypoints` 永远从节点**现读**，这里不放副本，免得有人读到过期数据；
 * - `group_id` 由场景结构现算（见 `groupPathOf`），组合/解组就会变，不能缓存。
 *
 * 其余字段随节点走。反向同步因此不必再从渲染形态**猜**业务语义 ——
 * 「OBB 被 instanceof Polygon 降级成 polygon」「往返一次把面板加的锁冲掉」这两类事故，
 * 根源都是在猜。往 {@link Annotation} 新增业务字段即可自动带上，不用改转换器。
 */
export type AnnotationMeta = Omit<Annotation, 'points' | 'keypoints' | 'group_id'>;

/**
 * 把业务字段挂到节点上（存副本，调用方后续改动不会串进来）。
 *
 * `annotationToShape` / `applyAnnotationToShape` 都会写一次，所以节点上的 payload
 * 与 store 永远同步；工具产出的形状第一次被读回后也要盖一次（见 `shapeToAnnotation`）。
 *
 * @param node 引擎节点（普通形状或 pose 组）
 * @param ann 业务标注
 */
export function setAnnotationMeta(node: Shape | Group, ann: Annotation): void {
  const meta: AnnotationMeta = {
    id: ann.id,
    annotation_type: _persistType(ann.annotation_type),
    label_id: ann.label_id,
    locked: ann.locked,
  };
  if (ann.hidden !== undefined) meta.hidden = ann.hidden;
  if (ann.from_predict !== undefined) meta.from_predict = ann.from_predict;
  node.setAttr(ANNOTATION_META, meta);
}

/**
 * 工具变体归一到**落盘形态**。
 *
 * `fixed_obb` / `line_obb` 是工具的几何预设，不是新的标注类型；
 * Rust 导出只匹配字面量 "polygon" | "obb"，写工具名会被 YOLO/COCO 静默丢弃。
 * （`fixed_rect` 是纯工具类型，压根进不了 `Annotation`。）
 * 归一在写 payload 时做一次，之后读写两边看到的永远是同一个类型。
 */
function _persistType(type: Annotation['annotation_type']): Annotation['annotation_type'] {
  switch (type) {
    case 'fixed_obb':
    case 'line_obb':
      return 'obb';
    default:
      return type;
  }
}

/**
 * 读节点上的业务字段（返回副本，调用方改不到节点里那份）。
 * @param node 引擎节点
 * @returns 没盖过 payload 的节点返回 null，调用方再走引导路径
 */
export function getAnnotationMeta(node: Shape | Group): AnnotationMeta | null {
  const meta = node.getAttr<AnnotationMeta>(ANNOTATION_META);
  return meta ? { ...meta } : null;
}

/**
 * 只刷新业务字段与展示/保护标记，**不碰几何**。
 *
 * 面板翻个锁定/隐藏开关走这条轻量路径：为翻一个布尔去重建一个 pose 组是白费。
 * payload 与 flags 一起写，所以无论走这条还是 {@link applyAnnotationToShape}，
 * 节点上的业务字段都不会变陈旧。
 *
 * @param node 已在场景里的形状
 * @param ann 业务标注
 */
export function applyAnnotationMeta(shape: Shape | Group, ann: Annotation): void {
  setAnnotationMeta(shape, ann);
  applyAnnotationFlags(shape, ann);
}

/**
 * 把标注的几何与样式落到**已有**形状上，不换节点。
 *
 * 与 {@link annotationToShape} 成一对：那条**新建**节点，这条**就地更新**。
 * 为什么必须就地 —— 撤销栈里的命令持有形状对象（`MoveShapeCommand` 存的就是那条
 * Shape 的顶点，`AddShapeCommand` 存的是那条 Shape 本身）。面板同步一旦拆掉重建，
 * 栈里那些命令就全指向已被摘下来的节点，之后的 undo 一步步落空：现象是
 * 「画框 → 拖动 → 面板改标签 → 撤销」只回得去标签，框的位置再也回不来。
 *
 * 坐标口径与 `annotationToShape` 一致：标注给的是**世界坐标**，落到节点前要减掉
 * 祖先链的绝对平移（见 `_parentOffset`）。本函数不动父节点 —— 挪组走 `attachShapes`。
 *
 * @param target 已在场景里的形状（普通形状或 pose 组）
 * @param ann 对应的业务标注
 * @param labels 项目标签（供颜色与类名角标）
 * @returns 节点类型对不上（annotation_type 变了）时返回 false，调用方再退回重建
 */
export function applyAnnotationToShape(
  target: Shape | Group,
  ann: Annotation,
  labels: LabelDef[],
): boolean {
  const label = labels.find(l => l.id === ann.label_id);
  const next = _annotationToShapeInner(ann, label, label?.color ?? '#89b4fa');
  if (!next) return false;

  if (isGroupNode(next)) {
    if (!isGroupNode(target) || !_adoptPoseGroup(target as Group, next as Group)) return false;
  } else {
    if (
      isGroupNode(target) ||
      next.constructor !== (target as unknown as { constructor: unknown }).constructor
    ) {
      return false;
    }
    _shiftBy({ dx: -_parentOffset(target).dx, dy: -_parentOffset(target).dy }, next as Shape);
    _adoptNodeState(target as Shape, next as Shape);
  }

  applyNameLabel(target, label?.name);
  applyAnnotationMeta(target, ann);
  return true;
}

function _annotationToShape(ann: Annotation, labels: LabelDef[]): Shape | Group | null {
  const label = labels.find(l => l.id === ann.label_id);
  const color = label?.color ?? '#89b4fa';
  const shape = _annotationToShapeInner(ann, label, color);
  if (shape) applyNameLabel(shape, label?.name);
  return shape;
}

/**
 * 类名角标挂在形状的客户端矩形左上角。
 *
 * 普通形状挂自己身上；pose 组是容器，挂在 bbox 的 Rect 上（关键点另有关节点名，
 * 不挂角标，否则十几个名字把画面糊住）。
 *
 * 新建形状也得调一次：工具产出的形状不经 annotationToShape，不补就只有重载后才有角标。
 */
export function applyNameLabel(shape: Shape | Group, name: string | undefined): void {
  if (!name) return;
  const target: any = isGroupNode(shape)
    ? (shape as Group)
        .getChildren()
        .find((c: any) => (c as { className?: string }).className === 'Rect')
    : shape;
  if (!target) return;
  target.name(name);
  target.showLabel?.(true);
}

function _annotationToShapeInner(
  ann: Annotation,
  label: LabelDef | undefined,
  color: string,
): Shape | Group | null {
  switch (ann.annotation_type) {
    case 'rectangle':
      return _annotationToRect(ann, color);
    case 'point':
      return _annotationToPoint(ann, color);
    case 'line':
      return _annotationToLine(ann, color);
    case 'polygon':
      return _annotationToPolygon(ann, color);
    case 'circle':
      return _annotationToCircle(ann, color);
    case 'ellipse':
      return _annotationToEllipse(ann, color);
    case 'obb':
    case 'fixed_obb':
    case 'line_obb':
      return _annotationToObb(ann, color);
    case 'pose':
      return _annotationToPoseGroup(ann, label);
    default:
      console.warn(`[engine-bridge] 尚不支持的标注类型: ${ann.annotation_type}`);
      return null;
  }
}

// ── Shape → Annotation ──

/**
 * 把引擎节点读回一条 Annotation：**业务字段取 payload，几何从节点现读**。
 *
 * 与 {@link annotationToShape} 成一对。不再从渲染形态反推业务 —— 类型、标签、锁定、
 * 隐藏、预测标记都由 {@link setAnnotationMeta} 事先挂在节点上，这里只负责
 * 坐标换算（世界坐标）和 pose 关键点按 `keypointIndex` 归位。
 *
 * @param shape 引擎节点（普通形状或 pose 组）
 * @param labels 项目标签（pose 关键点数组长度要对齐 defs）
 * @returns 用户组合、以及不承载标注的节点返回 null
 */
export function shapeToAnnotation(shape: Shape | Group, labels: LabelDef[]): Annotation | null {
  const geometry = _readGeometry(shape, labels);
  if (!geometry) return null;
  const meta = getAnnotationMeta(shape) ?? _bootstrapMeta(shape, geometry.annotation_type);
  return {
    ...meta,
    // 类型必须与几何自洽：obb 定义上恒为 4 点，宁可降级成 polygon 也不写一个撒谎的类型
    annotation_type: _constrainType(meta.annotation_type, geometry.points),
    points: geometry.points,
    ...(geometry.keypoints ? { keypoints: geometry.keypoints } : {}),
  };
}

/** 节点读出来的几何（世界坐标），业务字段不在其中 */
interface ShapeGeometry {
  /**
   * 由引擎类名**正向查表**得到的标注类型。
   * 只在节点没有 payload 时用；有 payload 一律以 payload 为准。
   */
  annotation_type: Annotation['annotation_type'];
  points: Annotation['points'];
  keypoints?: Annotation['keypoints'];
}

/**
 * 引擎类名 → 标注类型。
 *
 * 用 `className` **正向查表**而不是 instanceof 链：`class OBB extends Polygon`，
 * 链式分派必须把 OBB 排在前面，漏排一次就会把旋转框降级成 polygon（历史上真出过）。
 * 查表按精确类名取值，没有顺序契约。
 *
 * `fixed_rect` / `fixed_obb` / `line_obb` 是工具变体，落盘统一归到 rectangle / obb ——
 * Rust 导出只匹配字面量 "polygon" | "obb"，写工具名会被 YOLO/COCO 静默丢弃。
 */
const ANNOTATION_TYPE_BY_CLASS: Record<string, Annotation['annotation_type']> = {
  Rect: 'rectangle',
  Circle: 'circle',
  Ellipse: 'ellipse',
  Line: 'line',
  Polygon: 'polygon',
  OBB: 'obb',
  Point: 'point',
};

/** 从节点读几何（世界坐标）；不承载标注的节点返回 null */
function _readGeometry(shape: Shape | Group, labels: LabelDef[]): ShapeGeometry | null {
  if (isGroupNode(shape)) {
    // 用户组合是容器，本身不是一条标注（子形状各自持有 annotationId）；
    // 只有 pose 组才是「一条标注」。少了这个判定，用户组会被当成 pose 写出假标注。
    if (!shape.getAttr<string>('annotationId')) return null;
    return _readPoseGeometry(shape as Group, labels);
  }

  const s = shape as Shape;
  const o = _parentOffset(s);
  switch (s.className) {
    case 'Rect': {
      const rect = s as Rect;
      return {
        annotation_type: 'rectangle',
        points: [
          { x: rect.x() + o.dx, y: rect.y() + o.dy },
          { x: rect.x() + o.dx + rect.width(), y: rect.y() + o.dy + rect.height() },
        ],
      };
    }
    case 'Point': {
      const p = s as Point;
      return { annotation_type: 'point', points: [{ x: p.x() + o.dx, y: p.y() + o.dy }] };
    }
    case 'Circle': {
      const c = s as Circle;
      const cx = c.x() + o.dx;
      const cy = c.y() + o.dy;
      const r = c.radius();
      return {
        annotation_type: 'circle',
        points: [
          { x: cx, y: cy },
          { x: cx + r, y: cy },
        ],
      };
    }
    case 'Ellipse': {
      const e = s as Ellipse;
      const cx = e.x() + o.dx;
      const cy = e.y() + o.dy;
      return {
        annotation_type: 'ellipse',
        points: [
          { x: cx, y: cy },
          { x: cx + e.radiusX(), y: cy },
          { x: cx, y: cy + e.radiusY() },
        ],
      };
    }
    case 'OBB':
      return { annotation_type: 'obb', points: _offsetPoints(s.points(), o) };
    case 'Polygon':
      return { annotation_type: 'polygon', points: _offsetPoints(s.points(), o) };
    case 'Line':
      return { annotation_type: 'line', points: _offsetPoints(s.points(), o) };
    default:
      return null;
  }
}

/** pose 组的几何：bbox 两个角点 + 按 keypointIndex 归位的关键点 */
function _readPoseGeometry(group: Group, labels: LabelDef[]): ShapeGeometry {
  const children = group.getChildren();
  const rect = children.find((c: any) => c instanceof Rect) as Rect | undefined;

  // Group 的子节点 x()/y() 是**组内局部坐标** → 补上组自身的绝对平移
  const o = _groupOffset(group);
  const points: Annotation['points'] = rect
    ? [
        { x: rect.x() + o.dx, y: rect.y() + o.dy },
        { x: rect.x() + o.dx + rect.width(), y: rect.y() + o.dy + rect.height() },
      ]
    : [];

  // 按 keypointIndex 归位，**留洞**，不看 keypoint_defs：
  // 定义可能正在被改（删/换序），defs 变短或暂时对不上就会把 keypoints 截断甚至清空，
  // 再写回 store 就是静默丢数据。下标是创建点时盖的，本身就是顺序的真相。
  const placed = children.filter((c: any) => c instanceof Point) as unknown as Point[];
  let maxIdx = -1;
  const byIndex = new Map<number, Point>();
  for (let order = 0; order < placed.length; order++) {
    const p = placed[order]!;
    const at = p.getAttr<number>('keypointIndex') ?? order;
    byIndex.set(at, p);
    if (at > maxIdx) maxIdx = at;
  }
  // 长度取「defs 长度」与「最大下标 + 1」的较大者：既对齐 defs 让导出拿到完整一行，
  // 又保证任何已放置的点都不会因为 defs 暂时变短而被截掉。
  const labelId = group.getAttr<string>('labelId') ?? '';
  const len = Math.max(labels.find(l => l.id === labelId)?.keypoint_defs?.length ?? 0, maxIdx + 1);
  const keypoints: NonNullable<Annotation['keypoints']> = [];
  for (let i = 0; i < len; i++) {
    const p = byIndex.get(i);
    keypoints.push(p ? { x: p.x() + o.dx, y: p.y() + o.dy, visibility: p.visibility() } : null);
  }

  return { annotation_type: 'pose', points, keypoints };
}

/**
 * 工具产出的形状第一次被读回时还没有 payload，从节点自身引导出业务字段。
 *
 * 引导完请立刻 {@link setAnnotationMeta}，之后就再也不走这条路。
 *
 * @param shape 引擎节点
 * @param annotationType 由 {@link ANNOTATION_TYPE_BY_CLASS} 正向查表得到的类型
 */
function _bootstrapMeta(
  shape: Shape | Group,
  annotationType: Annotation['annotation_type'],
): AnnotationMeta {
  return {
    id: shape.getAttr<string>('annotationId') ?? shape.id() ?? `ann_${Date.now()}`,
    annotation_type: annotationType,
    label_id: shape.getAttr<string>('labelId') ?? '',
    locked: false,
  };
}

/**
 * 标注类型要与几何自洽：obb 定义上恒为 4 点，点数不对就不能写 obb。
 *
 * 撒谎的类型比类型不准更糟 —— `annotationToShape` 对点数 != 4 的 obb 返回 null，
 * 那条标注下次加载就在画布上凭空消失，且再也选不中去修。
 */
function _constrainType(
  type: Annotation['annotation_type'],
  points: Annotation['points'],
): Annotation['annotation_type'] {
  return type === 'obb' && points.length !== 4 ? 'polygon' : type;
}

// ── 用户组合（多条标注合成一个 Group） ──

/**
 * 是否是 Group 节点。
 *
 * 用 className 而非 instanceof，理由与 shapeToAnnotation 里 OBB 的判定一致：
 * 工作区多份模块实例时 instanceof 会失效，className 不会。
 */
function isGroupNode(node: unknown): boolean {
  return (
    !!node &&
    (node as { className?: string }).className === 'Group' &&
    typeof (node as { getChildren?: unknown }).getChildren === 'function'
  );
}

/**
 * 用户组合：Group 自身**不带** annotationId，组内每个子形状各自是一条标注。
 * 与 pose 组相对 —— pose 组带 annotationId，整组就是一条标注，不是「组合」。
 */
export function isUserGroup(node: unknown): boolean {
  return (
    isGroupNode(node) && !(node as { getAttr?: (k: string) => unknown }).getAttr?.('annotationId')
  );
}

/** 节点所在的用户组合（不含节点自身，取**最近**的那个）；不在组里返回 null。pose 组不算 */
export function userGroupOf(node: { parent?: unknown } | null | undefined): Group | null {
  let cur = (node as { parent?: unknown } | null | undefined)?.parent;
  while (cur) {
    if (isUserGroup(cur)) return cur as Group;
    cur = (cur as { parent?: unknown }).parent;
  }
  return null;
}

/**
 * 分组路径分隔符。
 *
 * 路径 = 从最外层组到最内层组的 id 链：`ggg/aaa` 表示「组 aaa 装在组 ggg 里」。
 * id 由 crypto.randomUUID() 产生，不含 `/`，分隔不会与 id 撞车。
 * 只有一层组合时路径就是那个 id 本身 —— 早期落盘的 group_id 原样有效，无需迁移。
 */
export const GROUP_PATH_SEP = '/';

/**
 * 节点所属的分组路径（最外层组 → 最内层组）；未分组返回 undefined。
 *
 * 是**整条链**而不是最近的那个组：组 A 再被组合进组 G 之后，A 里的形状路径是 `G/A`。
 * 只记最近一层的话，落盘后重载时 A 会从 G 里掉出来变成顶层组 —— 嵌套组合就存不住。
 *
 * 写回 store 时按场景图现算（见 workspace 的 _reconcileAfterUndoRedo），
 * 所以组合/解组/undo/redo 全部自动一致，不必各写一份同步。
 */
export function groupPathOf(node: { parent?: unknown } | null | undefined): string | undefined {
  const ids: string[] = [];
  let cur = (node as { parent?: unknown } | null | undefined)?.parent;
  while (cur) {
    if (isUserGroup(cur)) {
      const gid = (cur as Group).getAttr?.('groupId') as string | undefined;
      if (gid) ids.unshift(gid);
    }
    cur = (cur as { parent?: unknown }).parent;
  }
  return ids.length > 0 ? ids.join(GROUP_PATH_SEP) : undefined;
}

/**
 * 收集一个节点上可归属到标注的 (形状, 标注id) 对。
 *
 * - 普通形状：只有自身（带 annotationId）
 * - Pose Group：Group 自身带 annotationId，子 Rect/Point 不带 —— 整组就是一条标注，不下探
 * - 用户 Group：自身**没有** annotationId，子孙形状各自持有，要递归到底
 *
 * 递归到底不是可选的：用户组可以嵌套（组里还有组），只看直接子节点的话，
 * 选中/拖动外层组时内层组的标注就不落盘，重载后就丢了。
 */
export function annotationTargets(node: unknown): { shape: any; annId: string }[] {
  const out: { shape: any; annId: string }[] = [];
  const visit = (n: any) => {
    if (!n) return;
    const self = n.getAttr?.('annotationId') as string | undefined;
    if (self) {
      out.push({ shape: n, annId: self });
      return;
    }
    if (typeof n.getChildren === 'function') {
      for (const child of n.getChildren()) visit(child);
    }
  };
  visit(node);
  return out;
}

/**
 * 事件节点归属的标注（向上找宿主）。
 *
 * pose 的 bbox / 关键点自己不带 annotationId —— 整组才是那一条标注，
 * 所以它们既不在 {@link annotationTargets} 的子树结果里，也不该当成独立标注。
 */
export function annotationOwnerOf(node: unknown): { shape: any; annId: string } | null {
  for (let n: any = node; n; n = n.parent) {
    const annId = n.getAttr?.('annotationId') as string | undefined;
    if (annId) return { shape: n, annId };
  }
  return null;
}

/**
 * 事件节点要写回的标注：子树里有就用它，没有就归到宿主那条。
 *
 * 直接用 annotationTargets 会在 pose 子节点上返回空 —— 拖动关键点只改了画布、
 * store 里还是旧坐标，undo 看起来「恢复」了其实只是按 store 重建，redo 自然无从恢复。
 * 宿主是整条 pose，所以写回要用宿主形状，bbox 与 keypoints 才一起落盘。
 *
 * **删除不要用它**：删掉 pose 的一个关键点是去掉零件，不是删掉整条标注。
 */
export function eventTargets(node: unknown): { shape: any; annId: string }[] {
  const own = annotationTargets(node);
  if (own.length) return own;
  const owner = annotationOwnerOf(node);
  return owner ? [owner] : [];
}

/** 删除一个场景节点时 store 侧要做的事 */
export type RemovalPlan =
  { kind: 'annotations'; annIds: string[] } | { kind: 'keypoint'; annId: string; index: number };

/**
 * 删掉一个节点意味着什么。
 *
 * 「删零件」和「删整条」必须分清：pose 的关键点是零件，删掉它只是那个槽位空了；
 * 标注本体、用户组、pose 的 bbox 才是整条。Delete 键与 shapeRemove 事件共用这条语义，
 * 各写一份必然演化出「删一个关键点丢掉整条 pose」这类不对称。
 */
export function removalPlan(node: unknown): RemovalPlan | null {
  const own = annotationTargets(node);
  if (own.length) return { kind: 'annotations', annIds: own.map(t => t.annId) };

  const owner = annotationOwnerOf(node);
  if (!owner) return null;
  const index = (node as { getAttr?: (k: string) => unknown }).getAttr?.('keypointIndex') as
    number | undefined;
  if (index === undefined) return { kind: 'annotations', annIds: [owner.annId] };
  return { kind: 'keypoint', annId: owner.annId, index };
}

/**
 * 成员集恰好等于 ids 的**最外层**节点 —— 用户想选中的那个东西。
 *
 * 选中一个组的全部成员时它就是那个组（整体拖动、整体删除）；只选中其中一条时
 * 它就是那条标注本身。取最外层：G = {A, b}、A = {a1, a2} 时，{a1, a2} 命中 A
 * 而不是 a1 + a2 两个散节点 —— 组要作为**一个**单位被选中才谈得上整体拖动。
 *
 * 找不到（成员集对不上，例如同时选中了两个不同组里的一条）返回 null，
 * 由调用方退化成按选中单位归并。
 */
export function exactSelectionNode(ids: ReadonlySet<string>, layer: unknown): any {
  if (ids.size === 0) return null;
  let found: any = null;
  const visit = (n: any) => {
    if (found) return;
    const members = annotationTargets(n).map(t => t.annId);
    if (members.length === ids.size && members.every(id => ids.has(id))) {
      found = n;
      return;
    }
    // pose 组自身就是一条标注，不再下探（与 annotationTargets 同口径）
    if (!n.getAttr?.('annotationId') && typeof n.getChildren === 'function') {
      for (const c of n.getChildren()) visit(c);
    }
  };
  for (const c of (layer as Container).getChildren()) visit(c);
  return found;
}

/**
 * 能同时装下这些形状的**最深**用户组 —— 下钻到单条标注时的编辑边界。
 *
 * 选中 a1（在 A 里）就要把 A 作为编辑边界，a1 才能成为选中单位；
 * 边界取最外层的话，selectionUnitOf 只会把 a1 折回整组。
 * 一个共同组都没有（散标注、跨组混合）返回 null，退化成最外层选中单位。
 */
export function commonEditGroup(shapes: { parent?: unknown }[]): Group | null {
  const chains = shapes.map(sh => {
    const chain: Group[] = [];
    for (let p = (sh as { parent?: unknown }).parent; p; p = (p as { parent?: unknown }).parent) {
      if (isUserGroup(p)) chain.push(p as Group);
    }
    return chain;
  });
  const first = chains[0];
  if (!first) return null;
  for (const g of first) if (chains.every(c => c.includes(g))) return g;
  return null;
}

/**
 * 画布选中所**覆盖**的标注集（每条标注按它自己的选中单位判定）。
 *
 * 回答「画布现在是不是已经在表达这批标注了」。注意比的是**标注**不是节点：
 * 「编辑 A、选中 a1+a2」与「选中 A」覆盖同一批标注，但用户的意思不同
 * （前者是编辑态里框选出来的两条，后者是上浮到整组），两者都合法，
 * 同步不得把其中一个改写成另一个。
 */
export function coveredAnnotationIds(
  layer: unknown,
  selectedIds: ReadonlySet<string>,
  editingGroupId?: string | null,
): Set<string> {
  const out = new Set<string>();
  (layer as Container | undefined)?.walk?.((node: any) => {
    const annId = node.getAttr?.('annotationId') as string | undefined;
    if (!annId) return;
    const unit = selectionUnitOf(node as Node, editingGroupId);
    if (selectedIds.has(String(unit._id))) out.add(annId);
  });
  return out;
}

/**
 * 与 id 同属一个**最外层**组的全部标注 id。
 *
 * 列表里「再点一次」= 上浮到整个组，粒度必须与画布点选一致（点形状选中整组）。
 * 嵌套时不能只升一层：a1 在 A 里、A 又装在 G 里时，升到 A 看起来就像「没跳到整个组」；
 * 平面组只有一层，所以只升一层的写法在那儿碰巧是对的。
 */
export function outermostGroupMemberIds(
  annotations: { id: string; group_id?: string }[],
  id: string,
): string[] {
  const gid = annotations.find(a => a.id === id)?.group_id;
  if (!gid) return [];
  const root = gid.split(GROUP_PATH_SEP)[0]!;
  const prefix = root + GROUP_PATH_SEP;
  return annotations
    .filter(a => a.group_id === root || a.group_id?.startsWith(prefix))
    .map(a => a.id);
}

/**
 * 按 origins 把一条标注的 keypoints 重排：**新第 i 项 ← 旧第 origins[i] 个**（-1 = 新建）。
 *
 * `keypoints[i]` 对齐 `keypoint_defs[i]`，所以定义删了或换了顺序，keypoints 必须
 * 跟着换，否则坐标整体错位到别的关节上（删定义丢数据就是这么来的）。
 *
 * 产出**与 origins 等长**，没对应的槽位是 `null` 空洞，绝不压缩：
 * 压缩会把后面的点整体前移去填别人的槽（「加回 nose 后它顶掉了第二个点」就是这么来的）。
 */
export function remapKeypoints(
  keypoints: readonly (KeypointInstance | null)[],
  origins: readonly number[],
): (KeypointInstance | null)[] {
  const toNew = new Map<number, number>();
  origins.forEach((old, next) => {
    if (old >= 0) toNew.set(old, next);
  });

  const out: (KeypointInstance | null)[] = origins.map(() => null);
  for (let old = 0; old < keypoints.length; old++) {
    const at = toNew.get(old);
    if (at === undefined) continue; // 该槽位的定义被删掉了
    out[at] = keypoints[old] ?? null;
  }
  return out;
}

/**
 * 一次批量同步用的 `annotationId → 节点` 索引。
 *
 * 逐条 `layer.walk` 找同一个 id 是 O(S)，批量刷新就成了 O(M·S)。这里一次遍历建表，
 * 把每条查找降到 O(1)。语义与逐个线性查找对齐：前序遍历，**先命中的算数**，后来者
 * 不覆盖（正常场景一个 id 只有一个节点，重复只可能是脏数据）。
 *
 * pose 组带 annotationId、子 Rect/Point 不带，所以命中的是组本身；用户组自身不带，
 * 下探到子形状 —— 与 `annotationTargets` 的口径一致。
 *
 * 表是**建表时刻**的快照：批内若某条走了重建分支，表里仍是那个被摘掉的旧节点。
 * 所以同一批里一个 id 只允许同步一次。
 */
export function buildAnnotationNodeIndex(root: Container | null | undefined): Map<string, Node> {
  const index = new Map<string, Node>();
  root?.walk((node: Node) => {
    const id = (node as { getAttr?: (key: string) => unknown }).getAttr?.('annotationId');
    if (typeof id === 'string' && id && !index.has(id)) index.set(id, node);
  });
  return index;
}

/**
 * 把形状挂进容器，并按 groupPath 还原用户组合（含嵌套）。
 *
 * 路径逐段建组：`G/A` 会先确保顶层有组 G、再确保 G 里有组 A，最后把形状挂进 A。
 * 已存在的组按路径复用，因此增量补挂（面板改一次坐标一次只挂一个形状）
 * 不会把一个组拆成两个。
 *
 * 形状持的是**世界坐标**（store 里的口径），挂进被平移过的组之前要先反掉组的绝对偏移，
 * 否则「组拖过之后再改组内形状」会把形状甩到别处。补偿与写回 store 的 _parentOffset
 * 互逆，两边口径必须一致。
 */
export function attachShapes(container: Container, shapes: (Shape | Group)[]): void {
  // 现有用户组按「自己的路径」建索引，递归到底 —— 嵌套组也在里面
  const groups = new Map<string, Group>();
  const indexGroups = (parent: Container, prefix: string) => {
    for (const child of parent.getChildren()) {
      if (!isUserGroup(child)) continue;
      const gid = (child as Group).getAttr?.('groupId') as string | undefined;
      if (!gid) continue;
      const path = prefix ? prefix + GROUP_PATH_SEP + gid : gid;
      groups.set(path, child as Group);
      indexGroups(child as Group, path);
    }
  };
  indexGroups(container, '');

  for (const shape of shapes) {
    const path = shape.getAttr?.('groupPath') as string | undefined;
    const segs = path ? path.split(GROUP_PATH_SEP).filter(Boolean) : [];
    if (segs.length === 0) {
      container.add(shape);
      continue;
    }

    let parent: Container = container;
    let acc = '';
    for (const seg of segs) {
      acc = acc ? acc + GROUP_PATH_SEP + seg : seg;
      let group = groups.get(acc);
      if (!group) {
        group = new Group().setAttr('groupId', seg) as Group;
        groups.set(acc, group);
        parent.add(group);
      }
      parent = group;
    }
    const off = parent.getAbsoluteTransform().getTranslation();
    _shiftBy({ dx: -off.x, dy: -off.y }, shape);
    parent.add(shape);
  }
}

// ── 内部转换函数 ──

/**
 * 祖先链（**不含节点自身**）的世界平移偏移。
 *
 * 引擎的 Group 只会被平移（PointerMode._doMove 对无 points 的节点走 x()/y()），
 * 子形状的 points()/x() 表达的是**组内局部坐标**。不做补偿的话，组一旦被拖动，
 * 回写 store 的就是局部坐标 —— 切图重载后形状会跳回原位。
 *
 * 取 `node.parent` 而不是 `node` 本身：rect.x() 已经是节点自己的平移，
 * 再叠加节点自身的绝对平移会重复计算。
 * 顶层形状的 parent 是我们新建的 annotations Layer（无变换）→ 偏移恒为 0，
 * 所以这条补偿对现状是无操作，只在形状进了被移动过的 Group 后才生效。
 */
/**
 * Group 自身的绝对平移。
 *
 * Group 的子节点（bbox 的 Rect、关键点的 Point）持的是**组内局部坐标**，
 * Group 只会被平移，所以世界坐标 = 局部坐标 + 这个偏移。
 * 与 `_parentOffset` 互为一对：那条用于「节点 → 标注」，这条用于组内子节点。
 */
function _groupOffset(group: Group): { dx: number; dy: number } {
  const t = group.getAbsoluteTransform().getTranslation();
  return { dx: t.x, dy: t.y };
}

function _parentOffset(node: { parent?: any } | null | undefined): { dx: number; dy: number } {
  const m = node?.parent?.getAbsoluteTransform?.();
  if (!m) return { dx: 0, dy: 0 };
  const t = m.getTranslation();
  return { dx: t.x, dy: t.y };
}

function _offsetPoints(
  pts: { x: number; y: number }[],
  o: { dx: number; dy: number },
): { x: number; y: number }[] {
  if (o.dx === 0 && o.dy === 0) return pts.map(p => ({ x: p.x, y: p.y }));
  return pts.map(p => ({ x: p.x + o.dx, y: p.y + o.dy }));
}

/**
 * _offsetPoints 的反向：把节点整体平移 o。
 *
 * 用于把世界坐标换算成组内局部坐标（attachShapes 挂进被平移过的组之前）。
 * 口径与 PointerMode._doMove 一致：有点的形状挪点，其余挪 x/y。
 */
function _shiftBy(o: { dx: number; dy: number }, node: Shape | Group): void {
  if (o.dx === 0 && o.dy === 0) return;
  const pts = (node as Shape).points?.() ?? [];
  if (pts.length > 0) {
    for (const p of pts) {
      p.x += o.dx;
      p.y += o.dy;
    }
    return;
  }
  node.x(node.x() + o.dx);
  node.y(node.y() + o.dy);
}

/**
 * 把同类型节点的几何与描边搬进目标，**保留目标的身份**（id / colorKey / 父节点 / attrs）。
 *
 * 口径与 {@link _shiftBy} 一致：有顶点的形状只搬顶点，其余搬 x/y ——
 * Polygon / OBB 的 x() y() 是派生量，写了也不生效，反而会把顶点弄乱。
 * 搬的都是「标注表达得了」的那部分；表达不了的（如矩形圆角）会被重置，
 * 与 `annotationToShape` 重建出来的结果保持一致。
 */
function _adoptNodeState(target: Shape, source: Shape): void {
  const t = target as any;
  const s = source as any;

  const pts = source.points();
  if (pts.length > 0) {
    t.points(pts.map((p: { x: number; y: number }) => ({ x: p.x, y: p.y })));
  } else {
    t.x(s.x());
    t.y(s.y());
  }

  t.fill(s.fill());
  t.stroke(s.stroke());
  t.strokeWidth(s.strokeWidth());
  t.name(s.name());

  if (typeof s.radiusX === 'function') {
    t.radiusX(s.radiusX());
    t.radiusY(s.radiusY());
  } else if (typeof s.radius === 'function') {
    t.radius(s.radius());
  }
  if (typeof s.width === 'function') {
    t.width(s.width());
    t.height(s.height());
  }
  if (typeof s.visibility === 'function') t.visibility(s.visibility());
}

/**
 * pose 组就地同步：bbox 的 Rect 复用原节点，关键点按 `keypointIndex` 归位。
 *
 * 整组替换是不行的 —— `KeypointCommand` 持的是单个 Point，槽位还在就必须复用同一个节点。
 * 认 `keypointIndex` 而不是子节点顺序：remove-undo 会把点加回末尾，顺序不是依据。
 *
 * @returns 双方都不是「bbox + 关键点」结构时返回 false，调用方退回重建
 */
function _adoptPoseGroup(target: Group, source: Group): boolean {
  const srcRect = source.getChildren().find(c => c instanceof Rect);
  const dstRect = target.getChildren().find(c => c instanceof Rect);
  if (!srcRect || !dstRect) return false;

  // 模板里的子节点持世界坐标，搬进被平移过的组前要换算成组内局部坐标
  const o = _groupOffset(target);
  for (const child of source.getChildren()) _shiftBy({ dx: -o.dx, dy: -o.dy }, child as Shape);

  _adoptNodeState(dstRect as Shape, srcRect as Shape);

  const placed = new Map<number, Point>();
  for (const child of target.getChildren()) {
    const idx = (child as Shape).getAttr<number>('keypointIndex');
    if (typeof idx === 'number') placed.set(idx, child as Point);
  }
  for (const child of source.getChildren()) {
    const idx = (child as Shape).getAttr<number>('keypointIndex');
    if (typeof idx !== 'number') continue;
    const owned = placed.get(idx);
    if (owned) {
      _adoptNodeState(owned as Shape, child as Shape);
      placed.delete(idx);
    } else {
      target.add(child as Shape);
    }
  }
  // 槽位被清空的旧点整颗摘掉
  for (const orphan of placed.values()) orphan.remove();
  return true;
}

function _annotationToRect(ann: Annotation, color: string): Rect | null {
  // 用下标取再判空，而不是 `const [p1, p2] = ann.points` —— 解构不会被长度判断收窄
  const p1 = ann.points[0];
  const p2 = ann.points[1];
  if (!p1 || !p2) return null;
  const x = Math.min(p1.x, p2.x);
  const y = Math.min(p1.y, p2.y);
  const w = Math.abs(p2.x - p1.x);
  const h = Math.abs(p2.y - p1.y);
  if (w === 0 && h === 0) return null;

  return new Rect({
    x,
    y,
    width: w,
    height: h,
    fill: color + '14', // 30% alpha，与引擎 shapeConfig 一致
    stroke: color,
    strokeWidth: 2,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

function _annotationToPoint(ann: Annotation, color: string): Point | null {
  const p = ann.points[0];
  if (!p) return null;
  return new Point({
    x: p.x,
    y: p.y,
    fill: color,
    stroke: '#ffffff',
    strokeWidth: 1.5,
    radius: 5,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

function _annotationToLine(ann: Annotation, color: string): Line | null {
  if (ann.points.length < 2) return null;
  const pts = ann.points.map(p => ({ x: p.x, y: p.y }));
  return new Line({
    points: pts,
    stroke: color,
    strokeWidth: 2,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

function _annotationToPolygon(ann: Annotation, color: string): Polygon | null {
  if (ann.points.length < 3) return null;
  const pts = ann.points.map(p => ({ x: p.x, y: p.y }));
  return new Polygon({
    points: pts,
    fill: color + '14',
    stroke: color,
    strokeWidth: 2,
    closed: true,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

function _annotationToPoseGroup(ann: Annotation, label?: LabelDef): Group | null {
  // 至少需要 bbox 的两个点。同样用下标取再判空，解构不会被长度判断收窄
  const p1 = ann.points[0];
  const p2 = ann.points[1];
  if (!p1 || !p2) return null;

  const group = new Group({
    name: 'pose',
    id: ann.id,
    locked: true,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);

  // bbox → Rect
  const x = Math.min(p1.x, p2.x);
  const y = Math.min(p1.y, p2.y);
  const w = Math.abs(p2.x - p1.x);
  const h = Math.abs(p2.y - p1.y);
  const color = label?.color ?? '#89b4fa';

  group.add(
    new Rect({
      x,
      y,
      width: w,
      height: h,
      fill: 'transparent',
      stroke: color,
      strokeWidth: 2,
      name: 'bbox',
    }),
  );

  // keypoints → Points
  if (ann.keypoints && label?.keypoint_defs) {
    for (let i = 0; i < ann.keypoints.length; i++) {
      const kp = ann.keypoints[i];
      const def = label.keypoint_defs[i];
      if (!kp || !def) continue;

      group.add(
        new Point({
          x: kp.x,
          y: kp.y,
          fill: def.color,
          stroke: '#ffffff',
          strokeWidth: 1.5,
          radius: 5,
          visibility: kp.visibility,
          name: def.name,
          showTooltip: true,
        }).setAttr('keypointIndex', i),
      );
    }
  }

  return group;
}

// ── OBB ──

/**
 * Annotation → OBB：4 个角点原样重建，索引序 TL→TR→BR→BL（图片像素坐标）。
 *
 * 引擎 OBB 的朝向完全存在 `_points` 里（OBB 没有 rotation 字段，PointerMode 旋转时
 * 直接改点），所以这里不需要任何角度/弧度换算——点序就是朝向。
 * 点数不足 4 时返回 null，交由调用方决定（merge 式回写会保留 store 原记录，不会删数据）。
 */
function _annotationToObb(ann: Annotation, color: string): OBB | null {
  if (ann.points.length !== 4) return null;
  const pts = ann.points.map(p => ({ x: p.x, y: p.y }));
  return new OBB({
    points: pts,
    closed: true,
    fill: color + '14',
    stroke: color,
    strokeWidth: 2,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

/**
 * OBB → Annotation。
 *
 * 始终写死 `annotation_type: 'obb'`：不回写 'fixed_obb'/'line_obb'，因为 Rust 导出的
 * YOLO/COCO 只匹配字面量 "polygon" | "obb"（yolo.rs:134 / coco.rs:185），
 * 其余字面量落入 `_ => {}` 被静默丢弃，会改变导出结果。
 *
 * 点数不是 4 时降级成 polygon —— 宁可给出类型不符的多边形，也不能写出一个
 * 点数非法的 'obb'（会让详情面板的 obbFromPoints 合成出错误的旋转矩形）。
 */
// ── Circle ──

/** Annotation → Circle：points[0]=圆心，points[1]=圆边点，半径 = 两点距离 */
function _annotationToCircle(ann: Annotation, color: string): Circle | null {
  if (ann.points.length < 2) return null;
  const center = ann.points[0]!;
  const edge = ann.points[1]!;
  const dx = edge.x - center.x;
  const dy = edge.y - center.y;
  const radius = Math.sqrt(dx * dx + dy * dy);
  if (radius === 0) return null;
  return new Circle({
    x: center.x,
    y: center.y,
    radius,
    fill: color + '14',
    stroke: color,
    strokeWidth: 2,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

/** Circle → Annotation */
// ── Ellipse ──

/** Annotation → Ellipse：points[0]=中心，points[1]=水平轴端点 */
function _annotationToEllipse(ann: Annotation, color: string): Ellipse | null {
  if (ann.points.length < 2) return null;
  const center = ann.points[0]!;
  const edge = ann.points[1]!;
  const radiusX = Math.abs(edge.x - center.x);
  const radiusY = ann.points.length >= 3 ? Math.abs(ann.points[2]!.y - center.y) : radiusX * 0.6; // 默认纵横比
  if (radiusX === 0 && radiusY === 0) return null;
  return new Ellipse({
    x: center.x,
    y: center.y,
    radiusX,
    radiusY,
    fill: color + '14',
    stroke: color,
    strokeWidth: 2,
    name: 'annotation',
    id: ann.id,
  })
    .setAttr('annotationId', ann.id)
    .setAttr('labelId', ann.label_id);
}

/** Ellipse → Annotation */
