/**
 * engine-bridge 回归测试 —— 锁住 OBB 的 Annotation ↔ 场景图往返。
 *
 * 背景 bug（用户报告）：绘制并旋转 OBB 后退出项目重进，旋转框变成普通多边形且无法再旋转。
 * 根因是 shapeToAnnotation 用 instanceof Polygon 分派，而 OBB extends Polygon，
 * 导致类型在创建那一刻就被降级成 'polygon'；annotationToShape 又没有 obb 分支，
 * 真 obb 记录加载时直接返回 null。
 *
 * 旋转手柄的唯一开关是 shape.className === 'OBB'（PointerMode），所以往返必须保住 className。
 */

import { describe, expect, it } from 'vitest';
import {
  OBB,
  Polygon,
  Group,
  Layer,
  Rect,
  Point as EnginePoint,
} from '@viz-annotate/canvas-engine';
import { obbFromPoints, obbToPoints } from '@viz-annotate/utils';
import type { Annotation, KeypointInstance, LabelDef, Point } from '@viz-annotate/types';
import {
  annotationToShape,
  applyAnnotationFlags,
  applyAnnotationMeta,
  applyAnnotationToShape,
  buildAnnotationNodeIndex,
  getAnnotationMeta,
  setAnnotationMeta,
  shapeToAnnotation,
  annotationOwnerOf,
  annotationTargets,
  attachShapes,
  eventTargets,
  commonEditGroup,
  coveredAnnotationIds,
  exactSelectionNode,
  groupPathOf,
  outermostGroupMemberIds,
  remapKeypoints,
  removalPlan,
  isUserGroup,
  userGroupOf,
} from '../engine-bridge';

const LABELS: LabelDef[] = [{ id: 'l1', name: 'car', color: '#ff0000' }];

/** 用 obb-geometry 造一组真矩形角点（顺时针 TL→TR→BR→BL） */
function rectCorners(cx: number, cy: number, w: number, h: number, angleDeg: number): Point[] {
  return obbToPoints({ cx, cy, w, h, angle: (angleDeg * Math.PI) / 180 });
}

function ann(type: Annotation['annotation_type'], points: Point[]): Annotation {
  return { id: 'a1', annotation_type: type, label_id: 'l1', points, locked: false };
}

describe('engine-bridge OBB 往返', () => {
  it('obb 加载为 OBB 实例（className 必须是 OBB，否则旋转手柄不出现）', () => {
    const shape = annotationToShape(ann('obb', rectCorners(100, 100, 40, 20, 0)), LABELS);
    expect(shape).toBeInstanceOf(OBB);
    expect(shape!.className).toBe('OBB');
  });

  it('旋转后的 OBB 往返后仍是 OBB，且角度与角点逐位保持', () => {
    const points = rectCorners(120, 80, 60, 30, 37.5);
    const shape = annotationToShape(ann('obb', points), LABELS)!;
    expect(shape.className).toBe('OBB');

    const back = shapeToAnnotation(shape, LABELS)!;
    expect(back.annotation_type).toBe('obb');
    expect(back.points).toHaveLength(4);
    back.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(points[i]!.x, 9);
      expect(p.y).toBeCloseTo(points[i]!.y, 9);
    });

    const before = obbFromPoints(points).angle;
    const after = obbFromPoints(back.points).angle;
    expect(after).toBeCloseTo(before, 9);
  });

  it('二次往返（obb → shape → ann → shape）不漂移', () => {
    const points = rectCorners(50, 60, 33, 17, -102);
    const once = annotationToShape(
      shapeToAnnotation(annotationToShape(ann('obb', points), LABELS)!, LABELS)!,
      LABELS,
    )!;
    expect(once.className).toBe('OBB');
    expect(shapeToAnnotation(once, LABELS)!.annotation_type).toBe('obb');
  });

  it('fixed_obb / line_obb 存量记录同样还原成 OBB（三个工具几何完全相同）', () => {
    const points = rectCorners(10, 20, 50, 50, 45);
    for (const type of ['fixed_obb', 'line_obb'] as const) {
      const shape = annotationToShape(ann(type, points), LABELS);
      expect(shape).toBeInstanceOf(OBB);
      expect(shapeToAnnotation(shape!, LABELS)!.annotation_type).toBe('obb');
    }
  });

  it('不会把真正的 4 点多边形误判成 OBB（桥接层不做类型提升）', () => {
    // 任意凸四边形：类型提升只允许发生在 index.vue 且限定 task === 'obb'
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 40, y: 10 },
      { x: 35, y: 50 },
      { x: 5, y: 45 },
    ];
    const shape = annotationToShape(ann('polygon', points), LABELS);
    expect(shape).toBeInstanceOf(Polygon);
    expect(shape!.className).toBe('Polygon');
    expect(shapeToAnnotation(shape!, LABELS)!.annotation_type).toBe('polygon');
  });

  it('点数不是 4 的 obb 不会生成 OBB，也不会写出一个撒谎的 obb 类型', () => {
    const bad = ann('obb', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]);
    expect(annotationToShape(bad, LABELS)).toBeNull();

    const o = new OBB({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      closed: true,
    }).setAttr('annotationId', 'a1');
    expect(shapeToAnnotation(o, LABELS)!.annotation_type).toBe('polygon');
  });
});

describe('engine-bridge 父链平移补偿（Group 内形状）', () => {
  it('顶层形状（parent 是恒等变换）坐标原样回写', () => {
    const pts: Point[] = [
      { x: 12, y: 34 },
      { x: 56, y: 34 },
      { x: 56, y: 78 },
    ];
    const back = shapeToAnnotation(annotationToShape(ann('polygon', pts), LABELS)!, LABELS)!;
    back.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(pts[i]!.x, 9);
      expect(p.y).toBeCloseTo(pts[i]!.y, 9);
    });
  });

  it('被移动过的 Group 内的多边形回写为世界坐标，而不是组内局部坐标', () => {
    const pts: Point[] = [
      { x: 100, y: 100 },
      { x: 140, y: 100 },
      { x: 140, y: 140 },
      { x: 100, y: 140 },
    ];
    const shape = annotationToShape(ann('polygon', pts), LABELS)!;
    const group = new Group();
    group.add(shape);
    group.x(30);
    group.y(-12);

    const back = shapeToAnnotation(shape, LABELS)!;
    back.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(pts[i]!.x + 30, 9);
      expect(p.y).toBeCloseTo(pts[i]!.y - 12, 9);
    });
  });

  it('Group 内的 Rect 同样补偿（rect.x 是节点自身平移，只加父链偏移）', () => {
    const shape = annotationToShape(
      ann('rectangle', [
        { x: 10, y: 20 },
        { x: 50, y: 80 },
      ]),
      LABELS,
    )!;
    const group = new Group();
    group.add(shape);
    group.x(7);
    group.y(9);

    const back = shapeToAnnotation(shape, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(17, 9);
    expect(back.points[0]!.y).toBeCloseTo(29, 9);
    expect(back.points[1]!.x).toBeCloseTo(57, 9);
    expect(back.points[1]!.y).toBeCloseTo(89, 9);
  });
});

describe('engine-bridge 用户组合（group_id）', () => {
  const tri = (id: string, x: number, group_id?: string): Annotation => ({
    id,
    annotation_type: 'polygon',
    label_id: 'l1',
    locked: false,
    group_id,
    points: [
      { x, y: 0 },
      { x: x + 20, y: 0 },
      { x: x + 20, y: 20 },
    ],
  });

  /** 场景里唯一的用户组（没有就说明 attachShapes 没按 group_id 归组） */
  function theUserGroup(layer: Layer): Group {
    const found = layer.getChildren().find(c => isUserGroup(c)) as Group | undefined;
    if (!found) throw new Error('场景里没有用户组');
    return found;
  }

  it('annotationToShape 把 group_id 盖成 groupPath，attachShapes 据此归组，散的留在顶层', () => {
    const layer = new Layer();
    const a = annotationToShape(tri('a', 0, 'g1'), LABELS)!;
    const b = annotationToShape(tri('b', 40, 'g1'), LABELS)!;
    const c = annotationToShape(tri('c', 80), LABELS)!;

    expect(a.getAttr('groupPath')).toBe('g1');
    expect(c.getAttr('groupPath')).toBeUndefined();

    attachShapes(layer, [a, b, c]);

    expect(layer.getChildren()).toHaveLength(2); // 一个组 + 一个散形状
    const group = theUserGroup(layer);
    expect(group.getAttr('groupId')).toBe('g1');
    expect(group.getChildren().map(n => n.id())).toEqual(['a', 'b']);
  });

  it('增量补挂进同一个组，不会把一个组拆成两个', () => {
    // 面板侧逐条改标注会走这条路径（_syncAnnotationToEngine 一次只挂一个形状）
    const layer = new Layer();
    attachShapes(layer, [annotationToShape(tri('a', 0, 'g1'), LABELS)!]);
    attachShapes(layer, [annotationToShape(tri('b', 40, 'g1'), LABELS)!]);

    expect(layer.getChildren()).toHaveLength(1);
    expect(theUserGroup(layer).getChildren()).toHaveLength(2);
  });

  it('groupPathOf / userGroupOf 走父链，顶层形状返回 undefined / null', () => {
    const layer = new Layer();
    const loose = annotationToShape(tri('c', 80), LABELS)!;
    const a = annotationToShape(tri('a', 0, 'g1'), LABELS)!;
    attachShapes(layer, [a, loose]);

    expect(groupPathOf(a)).toBe('g1');
    expect(userGroupOf(a)).toBe(theUserGroup(layer));
    expect(groupPathOf(loose)).toBeUndefined();
    expect(userGroupOf(loose)).toBeNull();
  });

  it('shapeToAnnotation 对用户组返回 null —— 容器本身不是一条标注', () => {
    // 少了这个判定，用户组会被当成 pose 组写出一条 annotation_type:'pose' 的假标注
    const layer = new Layer();
    attachShapes(layer, [
      annotationToShape(tri('a', 0, 'g1'), LABELS)!,
      annotationToShape(tri('b', 40, 'g1'), LABELS)!,
    ]);

    expect(shapeToAnnotation(theUserGroup(layer), LABELS)).toBeNull();
  });

  it('pose 组自身带 annotationId，不算用户组，也不会被 attachShapes 复用', () => {
    const poseAnn: Annotation = {
      id: 'p1',
      annotation_type: 'pose',
      label_id: 'l1',
      locked: false,
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 60 },
      ],
      keypoints: [],
    };
    const pose = annotationToShape(poseAnn, LABELS)!;

    expect(isUserGroup(pose)).toBe(false);
    expect(userGroupOf(pose)).toBeNull();
    expect(shapeToAnnotation(pose, LABELS)!.annotation_type).toBe('pose');

    const layer = new Layer();
    attachShapes(layer, [pose, annotationToShape(tri('a', 0, 'g1'), LABELS)!]);
    // pose 组留在顶层，用户组是另一个节点
    expect(layer.getChildren()).toHaveLength(2);
    expect(theUserGroup(layer).getChildren()).toHaveLength(1);
  });

  it('组被拖动后，成员的世界坐标与 group_id 都还在', () => {
    const layer = new Layer();
    const a = annotationToShape(tri('a', 0, 'g1'), LABELS)!;
    const b = annotationToShape(tri('b', 40, 'g1'), LABELS)!;
    attachShapes(layer, [a, b]);

    const group = theUserGroup(layer);
    group.x(50);
    group.y(25);

    expect(groupPathOf(a)).toBe('g1');
    const back = shapeToAnnotation(a, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(50, 9);
    expect(back.points[0]!.y).toBeCloseTo(25, 9);
    expect(back.points[1]!.x).toBeCloseTo(70, 9);
    expect(back.points[1]!.y).toBeCloseTo(25, 9);
  });

  it('组的 transform 恒为 identity、子形状持绝对坐标（与 _parentOffset 的补偿口径一致）', () => {
    const layer = new Layer();
    const a = annotationToShape(tri('a', 0, 'g1'), LABELS)!;
    attachShapes(layer, [a]);

    const group = theUserGroup(layer);
    expect(group.x()).toBe(0);
    expect(group.y()).toBe(0);
    // 子形状的局部坐标就是世界坐标，不需要任何还原换算
    expect(shapeToAnnotation(a, LABELS)!.points[0]!.x).toBeCloseTo(0, 9);
  });
});

describe('engine-bridge 嵌套用户组合（group_id 是路径）', () => {
  const at = (id: string, x: number, group_id?: string): Annotation => ({
    id,
    annotation_type: 'polygon',
    label_id: 'l1',
    locked: false,
    group_id,
    points: [
      { x, y: 0 },
      { x: x + 20, y: 0 },
      { x: x + 20, y: 20 },
    ],
  });

  const shape = (id: string, x: number, group_id?: string) =>
    annotationToShape(at(id, x, group_id), LABELS)!;

  /** 按 groupId 属性找用户组（嵌套时外层组和内层组都在场景里，必须按 id 认） */
  function groupById(layer: Layer, gid: string): Group {
    let found: Group | null = null;
    layer.walk((n: any) => {
      if (!found && isUserGroup(n) && n.getAttr?.('groupId') === gid) found = n as Group;
    });
    if (!found) throw new Error(`没有 groupId=${gid} 的用户组`);
    return found;
  }

  it('组 A + 形状 b → 外层组 G：路径两段，重载后 A 仍装在 G 里', () => {
    // 落盘形态：A 里的形状带 `G/A`，直接进 G 的形状带 `G`
    const layer = new Layer();
    const a1 = shape('a1', 10, 'G/A');
    const a2 = shape('a2', 30, 'G/A');
    const b = shape('b', 60, 'G');
    attachShapes(layer, [a1, a2, b]);

    expect(layer.getChildren()).toHaveLength(1); // 顶层只有 G
    const G = groupById(layer, 'G');
    const A = groupById(layer, 'A');
    expect(A.parent).toBe(G);
    expect(G.getChildren()).toHaveLength(2); // A + b
    expect(A.getChildren().map(n => n.id())).toEqual(['a1', 'a2']);

    // 路径必须是整条链。只记最近一层的话，重载后 A 会从 G 里掉出来
    expect(groupPathOf(a1)).toBe('G/A');
    expect(groupPathOf(b)).toBe('G');
  });

  it('组 A + 组 B → 外层组 G：两个内层组都留在 G 里', () => {
    const layer = new Layer();
    const a1 = shape('a1', 10, 'G/A');
    const a2 = shape('a2', 30, 'G/A');
    const b1 = shape('b1', 60, 'G/B');
    const b2 = shape('b2', 90, 'G/B');
    attachShapes(layer, [a1, a2, b1, b2]);

    expect(layer.getChildren()).toHaveLength(1);
    const G = groupById(layer, 'G');
    const A = groupById(layer, 'A');
    const B = groupById(layer, 'B');
    expect(A.parent).toBe(G);
    expect(B.parent).toBe(G);
    expect(groupPathOf(a1)).toBe('G/A');
    expect(groupPathOf(b1)).toBe('G/B');
  });

  it('增量补挂也按路径落位，不会把嵌套组拆成平级的两个', () => {
    const layer = new Layer();
    attachShapes(layer, [shape('a1', 10, 'G/A')]);
    attachShapes(layer, [shape('a2', 30, 'G/A')]);
    attachShapes(layer, [shape('b', 60, 'G')]);

    expect(layer.getChildren()).toHaveLength(1);
    const G = groupById(layer, 'G');
    expect(groupById(layer, 'A').getChildren()).toHaveLength(2);
    expect(G.getChildren()).toHaveLength(2);
  });

  it('三层嵌套按路径逐段建组', () => {
    const layer = new Layer();
    const a = shape('a1', 10, 'G/A/A2');
    attachShapes(layer, [a]);

    const G = groupById(layer, 'G');
    const A = groupById(layer, 'A');
    const A2 = groupById(layer, 'A2');
    expect(A2.parent).toBe(A);
    expect(A.parent).toBe(G);
    expect(groupPathOf(a)).toBe('G/A/A2');
  });

  it('外层组被拖动后路径不变，写回 store 的仍是世界坐标', () => {
    const layer = new Layer();
    const a1 = shape('a1', 10, 'G/A');
    attachShapes(layer, [a1]);
    const G = groupById(layer, 'G');
    G.x(50);
    G.y(25);

    expect(groupPathOf(a1)).toBe('G/A');
    // 世界坐标 = 组内局部 + 组的平移，写回 store 时要补回来
    const back = shapeToAnnotation(a1, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(60, 9);
    expect(back.points[0]!.y).toBeCloseTo(25, 9);
  });

  it('挂进被平移过的组时，世界坐标换算成组内局部（不重复平移）', () => {
    // 面板改一次坐标会重建形状再挂回原组；形状带的是世界坐标，
    // 组已被拖过 → 不做换算就等于又平移一次
    const layer = new Layer();
    attachShapes(layer, [shape('a1', 10, 'G/A')]);
    const G = groupById(layer, 'G');
    G.x(50);
    G.y(25);

    const again = shape('a1', 10, 'G/A');
    attachShapes(layer, [again]);

    expect(groupPathOf(again)).toBe('G/A');
    const back = shapeToAnnotation(again, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(10, 9);
    expect(back.points[0]!.y).toBeCloseTo(0, 9);
  });
});

describe('engine-bridge 选中单位（列表 ↔ 画布的共同口径）', () => {
  const at = (id: string, x: number, group_id?: string): Annotation => ({
    id,
    annotation_type: 'polygon',
    label_id: 'l1',
    locked: false,
    group_id,
    points: [
      { x, y: 0 },
      { x: x + 20, y: 0 },
      { x: x + 20, y: 20 },
    ],
  });

  /** G = {A, b}、A = {a1, a2} —— 「组 A + 形状 b」合成 G，正是列表里最容易看错的那套 */
  function nestedScene() {
    const layer = new Layer();
    const a1 = annotationToShape(at('a1', 10, 'G/A'), LABELS)!;
    const a2 = annotationToShape(at('a2', 30, 'G/A'), LABELS)!;
    const b = annotationToShape(at('b', 60, 'G'), LABELS)!;
    attachShapes(layer, [a1, a2, b]);
    const A = userGroupOf(a1)!;
    const G = userGroupOf(A)!;
    return { layer, a1, a2, b, A, G };
  }

  it('annotationTargets 递归到底：外层组拿到所有子孙标注', () => {
    const { a1, A, G } = nestedScene();

    expect(
      annotationTargets(G)
        .map(t => t.annId)
        .sort(),
    ).toEqual(['a1', 'a2', 'b']);
    expect(
      annotationTargets(A)
        .map(t => t.annId)
        .sort(),
    ).toEqual(['a1', 'a2']);
    expect(annotationTargets(a1).map(t => t.annId)).toEqual(['a1']);
  });

  it('exactSelectionNode：成员集整体 → 那个组；只一条 → 那条本身', () => {
    const { layer, a1, b, A, G } = nestedScene();

    expect(exactSelectionNode(new Set(['a1']), layer)).toBe(a1);
    expect(exactSelectionNode(new Set(['a1', 'a2']), layer)).toBe(A);
    expect(exactSelectionNode(new Set(['a1', 'a2', 'b']), layer)).toBe(G);
    // 跨组混合没有单一节点表达得了，交给调用方退化成选中单位
    expect(exactSelectionNode(new Set(['a1', 'b']), layer)).toBeNull();
    expect(exactSelectionNode(new Set(), layer)).toBeNull();
    void b;
  });

  it('exactSelectionNode 取最外层：{a1, a2} 是组 A，不是两个散节点', () => {
    const { layer, A } = nestedScene();
    expect(exactSelectionNode(new Set(['a1', 'a2']), layer)).toBe(A);
  });

  it('commonEditGroup：取能同时装下它们的最深组，散标注返回 null', () => {
    const { layer, a1, a2, b, A, G } = nestedScene();
    const loose = annotationToShape(at('c', 90), LABELS)!;
    attachShapes(layer, [loose]);

    expect(commonEditGroup([a1])).toBe(A);
    expect(commonEditGroup([a1, a2])).toBe(A);
    expect(commonEditGroup([a1, b])).toBe(G);
    expect(commonEditGroup([loose])).toBeNull();
    expect(commonEditGroup([])).toBeNull();
  });

  it('列表点选 →（编辑边界，画布选中）的对照', () => {
    // index.vue 的 store→画布同步就是这条口径：node 决定画布选谁，
    // userGroupOf(node) 决定编辑边界 —— 边界取错了，单条就会被折回整组。
    const { layer, a1, A, G } = nestedScene();

    const cases: [string[], any, any][] = [
      [['a1'], a1, A], // 单条 → 编辑它的组，选中它本身
      [['a1', 'a2'], A, G], // 一个组的全部成员 → 选中那个组（编辑它的上一层）
      [['a1', 'a2', 'b'], G, null], // 整个 G → 选中 G，不需要编辑态
    ];
    for (const [ids, wantNode, wantOwner] of cases) {
      const node = exactSelectionNode(new Set(ids), layer);
      expect(node).toBe(wantNode);
      expect(userGroupOf(node)).toBe(wantOwner);
    }
  });
});

describe('engine-bridge 画布选中覆盖了哪些标注（不改写意图）', () => {
  const at = (id: string, x: number, group_id?: string): Annotation => ({
    id,
    annotation_type: 'polygon',
    label_id: 'l1',
    locked: false,
    group_id,
    points: [
      { x, y: 0 },
      { x: x + 20, y: 0 },
      { x: x + 20, y: 20 },
    ],
  });

  /** G = {A, b}、A = {a1, a2} */
  function nestedScene() {
    const layer = new Layer();
    const a1 = annotationToShape(at('a1', 10, 'G/A'), LABELS)!;
    const a2 = annotationToShape(at('a2', 30, 'G/A'), LABELS)!;
    const b = annotationToShape(at('b', 60, 'G'), LABELS)!;
    attachShapes(layer, [a1, a2, b]);
    const A = userGroupOf(a1)!;
    const G = userGroupOf(A)!;
    return { layer, a1, a2, b, A, G };
  }

  it('「编辑 A、选中 a1+a2」与「选中 A」覆盖同一批标注', () => {
    const { layer, a1, a2, A } = nestedScene();
    const gid = (n: any) => String(n._id);

    // 编辑 A，各选各的
    const deep = coveredAnnotationIds(layer, new Set([gid(a1), gid(a2)]), gid(A));
    // 编辑 G，选中 A 这一个单位
    const wide = coveredAnnotationIds(layer, new Set([gid(A)]), gid(userGroupOf(A)));

    expect([...deep].sort()).toEqual(['a1', 'a2']);
    expect([...deep].sort()).toEqual([...wide].sort());
  });

  it('编辑态不同时，同一批标注的覆盖判定不同 —— 所以不能按节点比对', () => {
    const { layer, a1, A, G } = nestedScene();
    const gid = (n: any) => String(n._id);

    // 只有 a1 被选中
    expect([...coveredAnnotationIds(layer, new Set([gid(a1)]), gid(A))]).toEqual(['a1']);
    // 不在编辑态时 a1 的单位是 G，选中 A 并不覆盖它
    expect([...coveredAnnotationIds(layer, new Set([gid(A)]), null)]).toEqual([]);
    // 选中 G 才覆盖整组
    expect([...coveredAnnotationIds(layer, new Set([gid(G)]), null)].sort()).toEqual([
      'a1',
      'a2',
      'b',
    ]);
  });
});

describe('engine-bridge 列表上浮到整个组（outermostGroupMemberIds）', () => {
  const A = (id: string, group_id?: string) => ({ id, group_id });

  it('平面组：一次上浮就是整组', () => {
    const anns = [A('a1', 'G'), A('a2', 'G'), A('c')];
    expect(outermostGroupMemberIds(anns, 'a1').sort()).toEqual(['a1', 'a2']);
    expect(outermostGroupMemberIds(anns, 'c')).toEqual([]);
  });

  it('嵌套组：上浮到最外层，不是只升一层', () => {
    // G = {A, b}、A = {a1, a2} —— 只升一层会停在 A，看起来就像「没跳到整个组」
    const anns = [A('a1', 'G/A'), A('a2', 'G/A'), A('b', 'G')];
    expect(outermostGroupMemberIds(anns, 'a1').sort()).toEqual(['a1', 'a2', 'b']);
    expect(outermostGroupMemberIds(anns, 'b').sort()).toEqual(['a1', 'a2', 'b']);
  });

  it('三层嵌套同样落到最外层', () => {
    const anns = [A('a', 'G/A/A2'), A('b', 'G/A'), A('c', 'G')];
    expect(outermostGroupMemberIds(anns, 'a').sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('engine-bridge remapKeypoints（定义删/换序时 keypoints 跟着走）', () => {
  const kp = (x: number): KeypointInstance => ({ x, y: x + 1, visibility: 2 });
  const kps = (n: number) => Array.from({ length: n }, (_, i) => kp(i * 10));

  it('换序：keypoints 跟着各自的定义走', () => {
    // 新顺序 = 旧 [1,0,2]
    expect(remapKeypoints(kps(3), [1, 0, 2]).map(k => k?.x)).toEqual([10, 0, 20]);
    expect(remapKeypoints(kps(3), [2, 0, 1]).map(k => k?.x)).toEqual([20, 0, 10]);
  });

  it('删中间一个：后面的归位到各自的定义，不是顶上来', () => {
    expect(remapKeypoints(kps(3), [0, 2]).map(k => k?.x)).toEqual([0, 20]);
  });

  it('删第一个 / 删最后一个', () => {
    expect(remapKeypoints(kps(3), [1, 2]).map(k => k?.x)).toEqual([10, 20]);
    expect(remapKeypoints(kps(3), [0, 1]).map(k => k?.x)).toEqual([0, 10]);
  });

  it('顺序没变时原样返回', () => {
    expect(remapKeypoints(kps(3), [0, 1, 2]).map(k => k?.x)).toEqual([0, 10, 20]);
  });

  it('新增定义（origins 里的 -1）不影响已有的', () => {
    // 新顺序 = [新建, 旧0, 旧1]
    expect(remapKeypoints(kps(2), [-1, 0, 1]).map(k => k?.x ?? null)).toEqual([null, 0, 10]);
  });

  it('产出与 origins 等长，新建槽位是 null 空洞', () => {
    expect(remapKeypoints(kps(2), [-1, 0, 1])).toHaveLength(3);
    expect(remapKeypoints(kps(2), [-1, 0, 1])[0]).toBeNull();
  });

  it('空位在前时**不压缩** —— 压缩就会把别人的坐标顶到空位上', () => {
    // 复现现场：删掉第 0 个定义 → 加回一个新定义 → 把它拖到最前（origins = [2, 0, 1]）。
    // 压缩的旧实现会把 0 号点挪进 0 号槽，于是「nose 被原来的第二个点顶上了」。
    const out = remapKeypoints(kps(2), [2, 0, 1]);
    expect(out.map(k => k?.x ?? null)).toEqual([null, 0, 10]);
    expect(out).toHaveLength(3);
  });

  it('中间挖洞同样保留原位', () => {
    // 旧 [0,1,2]，删掉中间的定义后补一个新定义并插到中间 → origins = [0, -1, 2]
    expect(remapKeypoints(kps(3), [0, -1, 2]).map(k => k?.x ?? null)).toEqual([0, null, 20]);
  });

  it('被删槽位的点不复用到别的槽上', () => {
    // origins 里没有 1 → 旧 1 号点消失，其余各归各位
    expect(remapKeypoints(kps(3), [0, 2]).map(k => k?.x ?? null)).toEqual([0, 20]);
    expect(remapKeypoints(kps(3), [0, 2]).some(k => k?.x === 10)).toBe(false);
  });
});

describe('engine-bridge pose keypoints 持久化（不依赖 keypoint_defs）', () => {
  const DEFS = [
    { name: 'head', color: '#f38ba8' },
    { name: 'hand', color: '#a6e3a1' },
    { name: 'foot', color: '#89b4fa' },
  ];
  const LABELS: LabelDef[] = [{ id: 'l1', name: 'person', color: '#ff0000', keypoint_defs: DEFS }];

  const poseAnn = (): Annotation => ({
    id: 'p1',
    annotation_type: 'pose',
    label_id: 'l1',
    locked: false,
    points: [
      { x: 0, y: 0 },
      { x: 40, y: 60 },
    ],
    keypoints: [
      { x: 10, y: 11, visibility: 2 },
      { x: 20, y: 21, visibility: 1 },
      { x: 30, y: 31, visibility: 0 },
    ],
  });

  it('keypoints 按 keypointIndex 输出，子节点顺序乱了也不变', () => {
    const group = annotationToShape(poseAnn(), LABELS)! as Group;
    const pts = group.getChildren().filter(c => (c as any).className === 'Point');
    for (const p of pts) p.remove();
    for (const p of [...pts].reverse()) group.add(p);

    expect(shapeToAnnotation(group, LABELS)!.keypoints!.map(k => k?.x)).toEqual([10, 20, 30]);
  });

  it('defs 变短也不截断 —— 这是删预设点丢数据的来源', () => {
    const group = annotationToShape(poseAnn(), LABELS)! as Group;
    // 定义被删到只剩 1 个，节点却还有 3 个
    const short: LabelDef[] = [
      { id: 'l1', name: 'person', color: '#f00', keypoint_defs: DEFS.slice(0, 1) },
    ];
    expect(shapeToAnnotation(group, short)!.keypoints).toHaveLength(3);
  });

  it('defs 完全拿不到也不能清空', () => {
    const group = annotationToShape(poseAnn(), LABELS)! as Group;
    const back = shapeToAnnotation(group, []);
    expect(back!.keypoints).toHaveLength(3);
    expect(back!.keypoints!.map(k => k?.x)).toEqual([10, 20, 30]);
  });

  it('空洞 round-trip：缺的那个槽位一直是 null，不会被后面的人填上', () => {
    // 只放了 head 和 foot，中间的 hand 没放
    const sparse: Annotation = {
      ...poseAnn(),
      keypoints: [{ x: 10, y: 11, visibility: 2 }, null, { x: 30, y: 31, visibility: 2 }],
    };
    const back = shapeToAnnotation(annotationToShape(sparse, LABELS)! as Group, LABELS)!;
    expect(back.keypoints!.map(k => k?.x ?? null)).toEqual([10, null, 30]);
    expect(back.keypoints).toHaveLength(3);
  });

  it('类名角标：普通形状挂自己，pose 组挂 bbox，关键点不挂', () => {
    const rect = annotationToShape(
      { ...poseAnn(), annotation_type: 'rectangle', keypoints: undefined },
      LABELS,
    )!;
    expect(rect.name()).toBe('person');
    expect((rect as any).showLabel()).toBe(true);

    const group = annotationToShape(poseAnn(), LABELS)! as Group;
    const kids = group.getChildren() as any[];
    const bbox = kids.find(c => c.className === 'Rect')!;
    const pts = kids.filter(c => c.className === 'Point');
    expect(bbox.name()).toBe('person');
    expect(bbox.showLabel()).toBe(true);
    expect(pts.every(p => p.showLabel() !== true)).toBe(true);
  });

  it('关键点带关节名和 showTooltip，悬浮才认得出是哪一个', () => {
    const group = annotationToShape(poseAnn(), LABELS)! as Group;
    const pts = group.getChildren().filter(c => (c as any).className === 'Point') as any[];
    expect(pts.map(p => p.name())).toEqual(['head', 'hand', 'foot']);
    // 少了 showTooltip，重进项目/撤销重建出来的点不会显示关节名
    expect(pts.every(p => p.showTooltip() === true)).toBe(true);
  });

  it('空洞 round-trip：点的子节点顺序被打乱也不串位', () => {
    const sparse: Annotation = {
      ...poseAnn(),
      keypoints: [null, { x: 20, y: 21, visibility: 2 }, { x: 30, y: 31, visibility: 2 }],
    };
    const group = annotationToShape(sparse, LABELS)! as Group;
    const pts = group.getChildren().filter(c => (c as any).className === 'Point');
    for (const p of pts) p.remove();
    for (const p of [...pts].reverse()) group.add(p);

    expect(shapeToAnnotation(group, LABELS)!.keypoints!.map(k => k?.x ?? null)).toEqual([
      null,
      20,
      30,
    ]);
  });
});

describe('engine-bridge 事件目标解析（pose 子节点归宿主）', () => {
  const DEFS = [
    { name: 'head', color: '#f38ba8' },
    { name: 'hand', color: '#a6e3a1' },
    { name: 'foot', color: '#89b4fa' },
  ];
  const LABELS: LabelDef[] = [{ id: 'l1', name: 'person', color: '#ff0000', keypoint_defs: DEFS }];

  const poseGroup = (): Group =>
    annotationToShape(
      {
        id: 'p1',
        annotation_type: 'pose',
        label_id: 'l1',
        locked: false,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 60 },
        ],
        keypoints: [
          { x: 10, y: 11, visibility: 2 },
          { x: 20, y: 21, visibility: 1 },
          { x: 30, y: 31, visibility: 0 },
        ],
      },
      LABELS,
    )! as Group;

  const childOf = (group: Group, pred: (n: any) => boolean) => group.getChildren().find(pred)!;

  it('拖动关键点（pose 子节点）要归到 pose 那条，宿主是整组', () => {
    const group = poseGroup();
    const kp = childOf(group, n => n.getAttr?.('keypointIndex') === 1);

    const targets = eventTargets(kp);
    expect(targets).toHaveLength(1);
    expect(targets[0]!.annId).toBe('p1');
    // 宿主必须是整组：写回时 bbox 与 keypoints 才一起落盘
    expect(targets[0]!.shape).toBe(group);
    expect(annotationOwnerOf(kp)!.annId).toBe('p1');
  });

  it('pose 的 bbox 同样归宿主', () => {
    const group = poseGroup();
    const bbox = childOf(group, n => n.className === 'Rect');
    expect(eventTargets(bbox)[0]!.shape).toBe(group);
  });

  it('普通形状自带 annotationId，仍然返回自己', () => {
    const rect = annotationToShape(
      {
        id: 'a1',
        annotation_type: 'rectangle',
        label_id: 'l1',
        locked: false,
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
        ],
      },
      LABELS,
    )!;
    const targets = eventTargets(rect);
    expect(targets).toHaveLength(1);
    expect(targets[0]!.annId).toBe('a1');
    expect(targets[0]!.shape).toBe(rect);
  });

  it('annotationTargets 保持子树语义：pose 子节点返回空（删除路径靠它分清「删零件」和「删整条」）', () => {
    const group = poseGroup();
    const kp = childOf(group, n => n.getAttr?.('keypointIndex') === 1);

    expect(annotationTargets(kp)).toHaveLength(0);
    expect(annotationTargets(group).map(t => t.annId)).toEqual(['p1']);
  });
});

describe('engine-bridge 删除计划（删零件 vs 删整条）', () => {
  const DEFS = [
    { name: 'head', color: '#f38ba8' },
    { name: 'hand', color: '#a6e3a1' },
    { name: 'foot', color: '#89b4fa' },
  ];
  const LABELS: LabelDef[] = [{ id: 'l1', name: 'person', color: '#ff0000', keypoint_defs: DEFS }];

  const poseGroup = (): Group =>
    annotationToShape(
      {
        id: 'p1',
        annotation_type: 'pose',
        label_id: 'l1',
        locked: false,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 60 },
        ],
        keypoints: [
          { x: 10, y: 11, visibility: 2 },
          { x: 20, y: 21, visibility: 1 },
          { x: 30, y: 31, visibility: 0 },
        ],
      },
      LABELS,
    )! as Group;

  const rectAnn = (id: string, x = 0, group_id?: string): Annotation => ({
    id,
    annotation_type: 'rectangle',
    label_id: 'l1',
    locked: false,
    group_id,
    points: [
      { x, y: 0 },
      { x: x + 20, y: 20 },
    ],
  });

  it('pose 的关键点是零件：只空掉自己那个槽位', () => {
    const group = poseGroup();
    const kp = group.getChildren().find(n => (n as any).getAttr?.('keypointIndex') === 1)!;
    expect(removalPlan(kp)).toEqual({ kind: 'keypoint', annId: 'p1', index: 1 });
  });

  it('pose 的 bbox 是整条：删掉它就是删掉 pose', () => {
    const group = poseGroup();
    const bbox = group.getChildren().find(n => (n as any).className === 'Rect')!;
    expect(removalPlan(bbox)).toEqual({ kind: 'annotations', annIds: ['p1'] });
  });

  it('标注本体删它自己', () => {
    const rect = annotationToShape(rectAnn('a1'), LABELS)!;
    expect(removalPlan(rect)).toEqual({ kind: 'annotations', annIds: ['a1'] });
  });

  it('用户组删掉全部成员', () => {
    const layer = new Layer();
    const a = annotationToShape(rectAnn('a1', 0, 'g1'), LABELS)!;
    const b = annotationToShape(rectAnn('a2', 40, 'g1'), LABELS)!;
    attachShapes(layer, [a, b]);

    const group = layer.getChildren().find(c => isUserGroup(c))!;
    expect(removalPlan(group)).toEqual({ kind: 'annotations', annIds: ['a1', 'a2'] });
  });

  it('跟标注无关的节点没有计划', () => {
    expect(removalPlan(new Layer())).toBeNull();
  });
});

describe('engine-bridge 标注展示/保护标记投影（hidden / locked）', () => {
  const rectAnn = (extra: Partial<Annotation> = {}): Annotation => ({
    id: 'a1',
    annotation_type: 'rectangle',
    label_id: 'l1',
    points: [
      { x: 10, y: 20 },
      { x: 110, y: 80 },
    ],
    locked: false,
    ...extra,
  });

  const poseAnn = (extra: Partial<Annotation> = {}): Annotation => ({
    id: 'p1',
    annotation_type: 'pose',
    label_id: 'l1',
    points: [
      { x: 10, y: 20 },
      { x: 110, y: 80 },
    ],
    keypoints: [{ x: 30, y: 40, visibility: 2 }],
    locked: false,
    ...extra,
  });

  it('默认两条都开：看得见、也点得中', () => {
    const shape = annotationToShape(rectAnn(), LABELS)!;
    expect(shape.visible()).toBe(true);
    expect(shape.listening()).toBe(true);
  });

  it('hidden → 不可见，渲染与命中一起关', () => {
    const shape = annotationToShape(rectAnn({ hidden: true }), LABELS)!;
    expect(shape.visible()).toBe(false);
    // listening 不跟着动：命中测试本来就会跳过不可见节点，关两遍只是让语义更难懂
    expect(shape.listening()).toBe(true);
  });

  it('locked → 不可交互，画布点不中就进不了选中集，拖不动也缩不了', () => {
    const shape = annotationToShape(rectAnn({ locked: true }), LABELS)!;
    expect(shape.listening()).toBe(false);
    expect(shape.visible()).toBe(true);
  });

  it('两个标记可以叠加', () => {
    const shape = annotationToShape(rectAnn({ hidden: true, locked: true }), LABELS)!;
    expect(shape.visible()).toBe(false);
    expect(shape.listening()).toBe(false);
  });

  it('pose 是容器，标记落在组节点上，子节点跟着一起失效', () => {
    const group = annotationToShape(poseAnn({ hidden: true, locked: true }), LABELS)!;
    expect(group.visible()).toBe(false);
    expect(group.listening()).toBe(false);
  });

  it('applyAnnotationFlags 原地翻转 —— 面板切换走这条路，不重建形状', () => {
    const shape = annotationToShape(rectAnn(), LABELS)!;

    applyAnnotationFlags(shape, rectAnn({ hidden: true, locked: true }));
    expect(shape.visible()).toBe(false);
    expect(shape.listening()).toBe(false);

    applyAnnotationFlags(shape, rectAnn());
    expect(shape.visible()).toBe(true);
    expect(shape.listening()).toBe(true);
  });

  it('hidden / locked / from_predict 随 payload 往返无损', () => {
    // 旧实现是「只去不回」：shapeToAnnotation 故意吐 locked:false，一次往返就把面板加的锁清掉。
    // payload 上了节点之后，这几个字段跟着节点走，往返必须原样回来。
    const shape = annotationToShape(
      rectAnn({ hidden: true, locked: true, from_predict: true }),
      LABELS,
    )!;
    const round = shapeToAnnotation(shape, LABELS)!;
    expect(round.locked).toBe(true);
    expect(round.hidden).toBe(true);
    expect(round.from_predict).toBe(true);
    expect(round.label_id).toBe('l1');
    expect(round.annotation_type).toBe('rectangle');
  });
});

describe('engine-bridge 就地更新（applyAnnotationToShape 不换节点）', () => {
  const rectAnn = (points: Point[], extra: Partial<Annotation> = {}): Annotation => ({
    id: 'a1',
    annotation_type: 'rectangle',
    label_id: 'l1',
    points,
    locked: false,
    ...extra,
  });

  /** 打标记：节点被换掉的话标记就没了 */
  function mark(shape: any, value: unknown) {
    shape.setAttr('probe', value);
    return shape;
  }

  it('几何与样式就地更新，节点身份不变（撤销命令持有的就是它）', () => {
    const shape = mark(
      annotationToShape(
        rectAnn([
          { x: 0, y: 0 },
          { x: 10, y: 10 },
        ]),
        LABELS,
      ),
      'keep-me',
    );

    const ok = applyAnnotationToShape(
      shape,
      rectAnn(
        [
          { x: 40, y: 30 },
          { x: 90, y: 70 },
        ],
        { label_id: 'l2' },
      ),
      [...LABELS, { id: 'l2', name: 'bus', color: '#00ff00' }],
    );

    expect(ok).toBe(true);
    expect(shape.getAttr('probe')).toBe('keep-me'); // 节点没被换掉
    const back = shapeToAnnotation(shape, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(40, 9);
    expect(back.points[0]!.y).toBeCloseTo(30, 9);
    expect(back.points[1]!.x).toBeCloseTo(90, 9);
    expect(back.points[1]!.y).toBeCloseTo(70, 9);
    expect(shape.stroke()).toBe('#00ff00'); // 换标签连颜色一起换
    expect(shape.name()).toBe('bus');
  });

  it('polygon 的顶点就地更新（x/y 是派生量，只动 points）', () => {
    const tri = (o: number): Point[] => [
      { x: 0 + o, y: 0 },
      { x: 40 + o, y: 0 },
      { x: 20 + o, y: 30 },
    ];
    const shape = mark(annotationToShape(ann('polygon', tri(0)), LABELS), 'p');

    expect(applyAnnotationToShape(shape, ann('polygon', tri(25)), LABELS)).toBe(true);
    expect(shape.getAttr('probe')).toBe('p');

    const back = shapeToAnnotation(shape, LABELS)!;
    back.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(tri(25)[i]!.x, 9);
      expect(p.y).toBeCloseTo(tri(25)[i]!.y, 9);
    });
  });

  it('旋转过的 OBB 也走就地更新，className 不变（旋转手柄还看得见）', () => {
    const shape = mark(annotationToShape(ann('obb', rectCorners(50, 50, 30, 20, 0)), LABELS), 'o');
    const rotated = rectCorners(80, 60, 30, 20, 33);

    expect(applyAnnotationToShape(shape, ann('obb', rotated), LABELS)).toBe(true);
    expect(shape.getAttr('probe')).toBe('o');
    expect((shape as any).className).toBe('OBB');
    shapeToAnnotation(shape, LABELS)!.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(rotated[i]!.x, 9);
      expect(p.y).toBeCloseTo(rotated[i]!.y, 9);
    });
  });

  it('类型对不上（polygon 模板 vs OBB 节点）返回 false，让调用方退回重建', () => {
    const shape = annotationToShape(ann('obb', rectCorners(50, 50, 30, 20, 0)), LABELS)!;
    expect(
      applyAnnotationToShape(shape, ann('polygon', rectCorners(50, 50, 30, 20, 0)), LABELS),
    ).toBe(false);
  });

  it('形状在被平移过的组里，也要按世界坐标落点', () => {
    const shape = annotationToShape(
      rectAnn([
        { x: 10, y: 20 },
        { x: 50, y: 80 },
      ]),
      LABELS,
    )!;
    const group = new Group();
    group.add(shape);
    group.x(30);
    group.y(-12);

    expect(
      applyAnnotationToShape(
        shape,
        rectAnn([
          { x: 100, y: 200 },
          { x: 150, y: 260 },
        ]),
        LABELS,
      ),
    ).toBe(true);
    const back = shapeToAnnotation(shape, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(100, 9);
    expect(back.points[0]!.y).toBeCloseTo(200, 9);
  });

  it('pose：bbox 就地更新，关键点按 keypointIndex 复用同一个 Point', () => {
    const DEFS = [
      { name: 'head', color: '#f38ba8' },
      { name: 'hand', color: '#a6e3a1' },
      { name: 'foot', color: '#89b4fa' },
    ];
    const poseLabels: LabelDef[] = [
      { id: 'l1', name: 'person', color: '#ff0000', keypoint_defs: DEFS },
    ];
    const poseAnn = (points: Point[], keypoints: (KeypointInstance | null)[]): Annotation => ({
      id: 'p1',
      annotation_type: 'pose',
      label_id: 'l1',
      locked: false,
      points,
      keypoints,
    });

    const group = annotationToShape(
      poseAnn(
        [
          { x: 0, y: 0 },
          { x: 40, y: 60 },
        ],
        [
          { x: 10, y: 11, visibility: 2 },
          { x: 20, y: 21, visibility: 1 },
          { x: 30, y: 31, visibility: 0 },
        ],
      ),
      poseLabels,
    ) as Group;

    // 每个关键点打标记，节点被换掉的话标记就没了
    const byIndex = new Map<number, any>();
    for (const c of group.getChildren()) {
      const idx = (c as any).getAttr?.('keypointIndex');
      if (typeof idx === 'number') {
        (c as any).setAttr('probe', `kp${idx}`);
        byIndex.set(idx, c);
      }
    }
    (group.getChildren().find(c => c instanceof Rect) as any).setAttr('probe', 'bbox');

    // 第二个槽位清空，前两个挪位、改可见性
    expect(
      applyAnnotationToShape(
        group,
        poseAnn(
          [
            { x: 5, y: 6 },
            { x: 55, y: 76 },
          ],
          [{ x: 11, y: 12, visibility: 1 }, null, { x: 33, y: 34, visibility: 2 }],
        ),
        poseLabels,
      ),
    ).toBe(true);

    expect((group.getChildren().find(c => c instanceof Rect) as any).getAttr('probe')).toBe('bbox');
    expect((byIndex.get(0) as any).getAttr('probe')).toBe('kp0');
    expect((byIndex.get(2) as any).getAttr('probe')).toBe('kp2');
    // 空掉的槽位整颗摘掉，节点不再挂在树上
    expect(byIndex.get(1)!.parent).toBeNull();

    const back = shapeToAnnotation(group, poseLabels)!;
    expect(back.points[0]!.x).toBeCloseTo(5, 9);
    expect(back.keypoints!.map(k => k?.x ?? null)).toEqual([11, null, 33]);
    expect(byIndex.get(0)!.visibility()).toBe(1);
    expect(byIndex.get(2)!.visibility()).toBe(2);
  });

  it('pose 新补的槽位挂在同一个组里，不换组', () => {
    const DEFS = [
      { name: 'head', color: '#f38ba8' },
      { name: 'hand', color: '#a6e3a1' },
    ];
    const poseLabels: LabelDef[] = [
      { id: 'l1', name: 'person', color: '#ff0000', keypoint_defs: DEFS },
    ];
    const mk = (keypoints: (KeypointInstance | null)[]): Annotation => ({
      id: 'p1',
      annotation_type: 'pose',
      label_id: 'l1',
      locked: false,
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 60 },
      ],
      keypoints,
    });

    const group = annotationToShape(
      mk([{ x: 10, y: 11, visibility: 2 }, null]),
      poseLabels,
    ) as Group;
    (group as any).setAttr('probe', 'group');

    expect(
      applyAnnotationToShape(
        group,
        mk([
          { x: 10, y: 11, visibility: 2 },
          { x: 20, y: 21, visibility: 2 },
        ]),
        poseLabels,
      ),
    ).toBe(true);
    expect((group as any).getAttr('probe')).toBe('group');
    expect(group.getChildren().filter(c => c instanceof EnginePoint)).toHaveLength(2);
    expect(shapeToAnnotation(group, poseLabels)!.keypoints!.map(k => k?.x)).toEqual([10, 20]);
  });
});

describe('engine-bridge 业务字段随节点走（payload）', () => {
  const rectAnn = (points: Point[], extra: Partial<Annotation> = {}): Annotation => ({
    id: 'a1',
    annotation_type: 'rectangle',
    label_id: 'l1',
    points,
    locked: false,
    ...extra,
  });

  it('工具产出的形状没有 payload，按 className 正向查表引导类型', () => {
    // 这是唯一一次从渲染形态引导业务字段。旧实现走 instanceof 链，
    // 而 OBB extends Polygon —— 排序漏一次就把旋转框降级成 polygon，重进项目丢旋转手柄。
    const obb = new OBB({ points: rectCorners(60, 60, 30, 20, 15), closed: true }).setAttr(
      'annotationId',
      'a1',
    );
    expect(shapeToAnnotation(obb, LABELS)!.annotation_type).toBe('obb');

    const quad = new Polygon({
      points: rectCorners(60, 60, 30, 20, 15),
      closed: true,
    }).setAttr('annotationId', 'a2');
    expect(shapeToAnnotation(quad, LABELS)!.annotation_type).toBe('polygon');
  });

  it('payload 是快照：改入参不会串进节点', () => {
    const source = rectAnn(
      [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
      { hidden: true },
    );
    const shape = annotationToShape(source, LABELS)!;

    source.hidden = false; // store 侧原地改
    source.label_id = 'l9';

    expect(getAnnotationMeta(shape)!.hidden).toBe(true);
    expect(getAnnotationMeta(shape)!.label_id).toBe('l1');
    expect(shapeToAnnotation(shape, LABELS)!.hidden).toBe(true);
    expect(getAnnotationMeta(shape)).not.toBe(source);
  });

  it('applyAnnotationMeta 只改业务字段，几何不动', () => {
    const shape = annotationToShape(
      rectAnn([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ]),
      LABELS,
    )!;

    applyAnnotationMeta(
      shape,
      rectAnn(
        [
          { x: 99, y: 99 },
          { x: 1, y: 1 },
        ],
        { locked: true, hidden: true },
      ),
    );

    const back = shapeToAnnotation(shape, LABELS)!;
    expect(back.points[0]!.x).toBeCloseTo(0, 9);
    expect(back.points[1]!.x).toBeCloseTo(10, 9);
    expect(back.locked).toBe(true);
    expect(back.hidden).toBe(true);
    expect(shape.listening()).toBe(false);
    expect(shape.visible()).toBe(false);
  });

  it('工具变体归一到落盘形态（fixed_obb / line_obb → obb）', () => {
    // Rust 导出只匹配字面量 "polygon" | "obb"，写工具名会被 YOLO/COCO 静默丢弃
    const pts = rectCorners(20, 20, 10, 10, 0);
    for (const type of ['fixed_obb', 'line_obb'] as const) {
      const shape = annotationToShape(ann(type, pts), LABELS)!;
      expect(getAnnotationMeta(shape)!.annotation_type).toBe('obb');
      expect(shapeToAnnotation(shape, LABELS)!.annotation_type).toBe('obb');
    }
  });

  it('类型与几何自洽：顶点只剩 3 个的 OBB 不再写 obb', () => {
    // 撒谎的类型比类型不准更糟：annotationToShape 对点数 != 4 的 obb 返回 null，
    // 那条标注下次加载就在画布上凭空消失，且再也选不中去修
    const shape = annotationToShape(ann('obb', rectCorners(50, 50, 30, 20, 0)), LABELS)!;
    (shape as unknown as { points: () => unknown[] }).points().pop();
    expect(shapeToAnnotation(shape, LABELS)!.annotation_type).toBe('polygon');
  });
});

describe('buildAnnotationNodeIndex', () => {
  const rectWith = (id?: string) => {
    const r = new Rect({ width: 10, height: 10 });
    if (id) r.setAttr('annotationId', id);
    return r;
  };

  it('只收带 annotationId 的节点，空的与不带的都跳过', () => {
    const layer = new Layer();
    layer.add(rectWith('a1'));
    layer.add(rectWith());
    layer.add(rectWith(''));

    const index = buildAnnotationNodeIndex(layer);
    expect([...index.keys()]).toEqual(['a1']);
    expect(buildAnnotationNodeIndex(null).size).toBe(0);
    expect(buildAnnotationNodeIndex(new Layer()).size).toBe(0);
  });

  it('嵌套用户组里的形状也建进来，组自身不算', () => {
    const layer = new Layer();
    const outer = new Group();
    const inner = new Group();
    inner.setAttr('groupId', 'G2');
    inner.add(rectWith('a2'));
    outer.setAttr('groupId', 'G1');
    outer.add(inner);
    layer.add(outer);

    const index = buildAnnotationNodeIndex(layer);
    expect(index.get('a2')).toBe(inner.getChildren()[0]);
    expect(index.size).toBe(1);
  });

  it('重复 id 取先遍历到的，与逐个 walk 查找同语义', () => {
    const layer = new Layer();
    const first = rectWith('dup');
    layer.add(first);
    layer.add(rectWith('dup'));

    expect(buildAnnotationNodeIndex(layer).get('dup')).toBe(first);
  });
});
