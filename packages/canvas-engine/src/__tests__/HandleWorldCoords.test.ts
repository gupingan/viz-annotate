import { describe, it, expect } from 'vitest';
import { Layer } from '../core/Layer';
import { Group } from '../core/Group';
import { Polygon } from '../shapes/Polygon';
import { OBB } from '../shapes/OBB';
import { Line } from '../shapes/Line';

/**
 * 顶点类形状（Polygon / Line / OBB）的坐标口径回归。
 *
 * 背景 bug（用户报告）：组内放一个多边形或旋转框，隐藏组里另一个形状后拖动整个组，
 * 这两种形状的 resize 锚点停在移动前的位置，跟形状对不上。
 *
 * 根因：顶点存在 `_points` 里，是**父级局部坐标**；而命中检测、手柄绘制、鼠标比对
 * 全在**世界坐标**。父级（用户组合）被平移过之后两者不等，直接拿 `points()` 去比
 * 就会算出旧位置。`Shape.DEFAULT_RESIZE_STRATEGY` 用的是 `getAbsolutePosition()`，
 * 所以 Rect 一类没这个问题，只有顶点类形状踩坑。
 */
describe('顶点类形状的父级局部坐标 vs 世界坐标', () => {
  /** 造一个「组内、组已被平移」的形状 */
  function inMovedGroup(make: () => Polygon | OBB | Line) {
    const layer = new Layer();
    const group = new Group();
    group.x(100);
    group.y(50);
    const shape = make();
    group.add(shape);
    layer.add(group);
    return { layer, group, shape };
  }

  const triPoints = () => [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ];

  const quadPoints = () => [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];

  it('points() 仍是父级局部坐标，worldPoints() 才是世界坐标', () => {
    const { shape } = inMovedGroup(() => new Polygon({ points: triPoints() }));

    expect(shape.points()[0]).toEqual({ x: 0, y: 0 });
    const world = shape.worldPoints();
    expect(world[0]!.x).toBeCloseTo(100);
    expect(world[0]!.y).toBeCloseTo(50);
    expect(world[1]!.x).toBeCloseTo(110);
    expect(world[1]!.y).toBeCloseTo(50);
  });

  it('worldPoints() 返回副本，改它不会写脏 _points', () => {
    const { shape } = inMovedGroup(() => new Polygon({ points: triPoints() }));
    shape.worldPoints()[0]!.x = 999;
    expect(shape.points()[0]!.x).toBe(0);
  });

  it('Polygon 的 getHandles 给世界坐标，跟着组一起走', () => {
    const { shape, group } = inMovedGroup(() => new Polygon({ points: triPoints() }));
    const before = shape.getResizeStrategy().getHandles(shape);

    group.x(300);
    group.y(200);
    const after = shape.getResizeStrategy().getHandles(shape);

    expect(before[0]).toMatchObject({ pos: 'p0', x: 100, y: 50 });
    // 组挪了，锚点必须跟着挪 —— 这正是回归的那一步
    expect(after[0]!.x).toBeCloseTo(300);
    expect(after[0]!.y).toBeCloseTo(200);
  });

  it('Line 的 getHandles 同样是世界坐标', () => {
    const { shape } = inMovedGroup(
      () =>
        new Line({
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
        }),
    );
    const handles = shape.getResizeStrategy().getHandles(shape);
    expect(handles[0]!.x).toBeCloseTo(100);
    expect(handles[1]!.y).toBeCloseTo(60);
  });

  it('OBB 的 getHandles 位置是世界坐标，方向不受平移影响', () => {
    const { shape } = inMovedGroup(() => new OBB({ points: quadPoints() }));
    const handles = shape.getResizeStrategy().getHandles(shape);

    expect(handles[0]!.x).toBeCloseTo(100);
    expect(handles[0]!.y).toBeCloseTo(50);
    expect(handles[2]!.x).toBeCloseTo(120);
    expect(handles[2]!.y).toBeCloseTo(60);
    // 平移不改变朝向，四个角的光标方向不该跟着变
    expect(handles.map(h => h.dir)).toEqual(['se', 'sw', 'nw', 'ne']);
  });

  it('顶层形状（父链是恒等变换）worldPoints 与 points 一致，不引入偏移', () => {
    const layer = new Layer();
    const poly = new Polygon({ points: triPoints() });
    layer.add(poly);

    expect(poly.worldPoints()).toEqual(poly.points());
    expect(poly.getResizeStrategy().getHandles(poly)[0]).toMatchObject({ pos: 'p0', x: 0, y: 0 });
  });
});
