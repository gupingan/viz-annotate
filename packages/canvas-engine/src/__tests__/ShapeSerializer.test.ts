import { describe, it, expect, beforeAll } from 'vitest';
import { ShapeSerializer } from '../serialization/ShapeSerializer';
import { registerDefaultTypes } from '../serialization/registerDefaultTypes';
import { Rect } from '../shapes/Rect';
import { Circle } from '../shapes/Circle';
import { Ellipse } from '../shapes/Ellipse';
import { Polygon } from '../shapes/Polygon';
import { Line } from '../shapes/Line';
import { Text } from '../shapes/Text';
import { Point } from '../shapes/Point';
import { OBB } from '../shapes/OBB';
import { NumberBadge } from '../shapes/NumberBadge';
import { Group } from '../core/Group';

beforeAll(() => registerDefaultTypes());

describe('ShapeSerializer', () => {
  // ── 基础往返测试 ──

  describe('Rect 序列化/反序列化', () => {
    it('基础属性往返', () => {
      const original = new Rect({
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        fill: '#fff',
        stroke: '#000',
        strokeWidth: 2,
      });
      const scene = ShapeSerializer.serialize([original]);
      const restored = ShapeSerializer.deserialize(scene) as Rect[];

      expect(restored).toHaveLength(1);
      expect(restored[0]!.className).toBe('Rect');
      expect(restored[0]!.x()).toBe(10);
      expect(restored[0]!.y()).toBe(20);
      expect(restored[0]!.width()).toBe(100);
      expect(restored[0]!.height()).toBe(50);
      expect(restored[0]!.fill()).toBe('#fff');
      expect(restored[0]!.stroke()).toBe('#000');
      expect(restored[0]!.strokeWidth()).toBe(2);
    });

    it('cornerRadius 往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 100, height: 50, cornerRadius: 8 });
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.cornerRadius()).toBe(8);
    });

    it('Node 级属性往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 10, height: 10 });
      original.scaleX(2);
      original.scaleY(0.5);
      original.rotation(45);
      original.opacity(0.7);
      original.name('myRect');
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.scaleX()).toBe(2);
      expect(restored[0]!.scaleY()).toBe(0.5);
      expect(restored[0]!.rotation()).toBe(45);
      expect(restored[0]!.opacity()).toBe(0.7);
      expect(restored[0]!.name()).toBe('myRect');
    });
  });

  describe('Circle 序列化/反序列化', () => {
    it('基础属性往返', () => {
      const original = new Circle({ x: 50, y: 50, radius: 25, fill: 'red' });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Circle[];
      expect(restored[0]!.className).toBe('Circle');
      expect(restored[0]!.radius()).toBe(25);
      expect(restored[0]!.x()).toBe(50);
    });
  });

  describe('Ellipse 序列化/反序列化', () => {
    it('基础属性往返', () => {
      const original = new Ellipse({ x: 10, y: 20, radiusX: 30, radiusY: 15 });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Ellipse[];
      expect(restored[0]!.className).toBe('Ellipse');
      expect(restored[0]!.radiusX()).toBe(30);
      expect(restored[0]!.radiusY()).toBe(15);
    });
  });

  describe('Polygon 序列化/反序列化', () => {
    it('closed 多边形往返', () => {
      const pts = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ];
      const original = new Polygon({ points: pts, closed: true, fill: 'blue' });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Polygon[];
      expect(restored[0]!.className).toBe('Polygon');
      expect(restored[0]!.points()).toHaveLength(4);
      expect(restored[0]!.points()[0]!.x).toBe(0);
      expect(restored[0]!.points()[2]!.y).toBe(100);
      expect(restored[0]!.closed()).toBe(true);
    });

    it('open 多边形往返（closed=false）', () => {
      const pts = [
        { x: 0, y: 0 },
        { x: 50, y: 50 },
      ];
      const original = new Polygon({ points: pts, closed: false });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Polygon[];
      expect(restored[0]!.closed()).toBe(false);
      expect(restored[0]!.points()).toHaveLength(2);
    });
  });

  describe('Line 序列化/反序列化', () => {
    it('折线往返', () => {
      const pts = [
        { x: 0, y: 0 },
        { x: 10, y: 20 },
        { x: 30, y: 5 },
      ];
      const original = new Line({ points: pts, stroke: '#f00', strokeWidth: 3 });
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Line[];
      expect(restored[0]!.className).toBe('Line');
      expect(restored[0]!.points()).toHaveLength(3);
      expect(restored[0]!.stroke()).toBe('#f00');
    });
  });

  describe('Text 序列化/反序列化', () => {
    it('文本内容和样式往返', () => {
      const original = new Text({
        x: 10,
        y: 20,
        text: 'Hello 你好',
        fontSize: 18,
        fontFamily: 'Arial',
        padding: 12,
      });
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Text[];
      expect(restored[0]!.className).toBe('Text');
      expect(restored[0]!.text()).toBe('Hello 你好');
      expect(restored[0]!.fontSize()).toBe(18);
      expect(restored[0]!.fontFamily()).toBe('Arial');
      expect(restored[0]!.padding()).toBe(12);
    });
  });

  describe('Point 序列化/反序列化', () => {
    it('默认半径往返', () => {
      const original = new Point({ x: 5, y: 10 });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Point[];
      expect(restored[0]!.className).toBe('Point');
      expect(restored[0]!.x()).toBe(5);
      expect(restored[0]!.radius()).toBe(5);
    });

    it('自定义半径往返', () => {
      const original = new Point({ x: 0, y: 0, radius: 12 });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Point[];
      expect(restored[0]!.radius()).toBe(12);
    });
  });

  describe('OBB 序列化/反序列化', () => {
    it('OBB 四点往返', () => {
      const pts = [
        { x: 10, y: 10 },
        { x: 110, y: 10 },
        { x: 110, y: 60 },
        { x: 10, y: 60 },
      ];
      const original = new OBB({ points: pts, fill: 'green' });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as Polygon[];
      expect(restored[0]!.className).toBe('OBB');
      expect(restored[0]!.points()).toHaveLength(4);
      expect(restored[0]!.closed()).toBe(true);
    });
  });

  describe('NumberBadge 序列化/反序列化', () => {
    it('序号和样式往返', () => {
      const original = new NumberBadge({
        x: 100,
        y: 200,
        radius: 20,
        number: 42,
        textColor: '#ff0',
        fontSize: 12,
      });
      const restored = ShapeSerializer.deserialize(
        ShapeSerializer.serialize([original]),
      ) as NumberBadge[];
      expect(restored[0]!.className).toBe('NumberBadge');
      expect(restored[0]!.number()).toBe(42);
      expect(restored[0]!.textColor()).toBe('#ff0');
      expect(restored[0]!.fontSize()).toBe(12);
      expect(restored[0]!.radius()).toBe(20);
    });
  });

  // ── Group 递归 ──

  describe('Group 递归序列化', () => {
    it('Group 包含子形状往返', () => {
      const group = new Group();
      group.add(new Rect({ x: 0, y: 0, width: 50, height: 50 }));
      group.add(new Circle({ x: 25, y: 25, radius: 10 }));
      group.x(100);
      group.y(200);

      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([group])) as Group[];
      expect(restored[0]!.className).toBe('Group');
      expect(restored[0]!.x()).toBe(100);
      expect(restored[0]!.y()).toBe(200);
      const children = restored[0]!.getChildren() as any[];
      expect(children).toHaveLength(2);
      expect(children[0]!.className).toBe('Rect');
      expect(children[1]!.className).toBe('Circle');
    });

    it('locked 与 listening 往返', () => {
      const group = new Group({ locked: true, listening: false });
      group.add(new Rect({ x: 0, y: 0, width: 10, height: 10 }));

      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([group])) as Group[];
      expect(restored[0]!.locked()).toBe(true);
      expect(restored[0]!.listening()).toBe(false);
    });

    it('嵌套 Group 往返', () => {
      const outer = new Group();
      const inner = new Group();
      inner.add(new Rect({ x: 0, y: 0, width: 10, height: 10 }));
      outer.add(inner);
      outer.add(new Circle({ x: 0, y: 0, radius: 5 }));

      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([outer])) as Group[];
      const innerRestored = restored[0]!.getChildren()[0] as Group;
      expect(innerRestored.className).toBe('Group');
      expect((innerRestored.getChildren() as any[])[0]!.className).toBe('Rect');
    });
  });

  // ── 多形状混合 ──

  describe('多形状混合序列化', () => {
    it('不同类型混合往返', () => {
      const shapes = [
        new Rect({ x: 0, y: 0, width: 100, height: 50 }),
        new Circle({ x: 50, y: 50, radius: 25 }),
        new Polygon({
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 5, y: 10 },
          ],
        }),
      ];
      const scene = ShapeSerializer.serialize(shapes);
      expect(scene.version).toBe(1);
      expect(scene.shapes).toHaveLength(3);
      expect(scene.shapes[0]!.className).toBe('Rect');
      expect(scene.shapes[1]!.className).toBe('Circle');
      expect(scene.shapes[2]!.className).toBe('Polygon');
    });
  });

  // ── stringify / parse ──

  describe('stringify / parse 快捷方法', () => {
    it('往返 JSON 字符串', () => {
      const original = [new Rect({ x: 1, y: 2, width: 3, height: 4 })];
      const json = ShapeSerializer.stringify(original);
      const restored = ShapeSerializer.parse(json);
      expect(restored).toHaveLength(1);
      expect((restored[0] as any).className).toBe('Rect');
      expect((restored[0] as any).x()).toBe(1);
    });

    it('pretty print 参数', () => {
      const shapes = [new Rect({ x: 0, y: 0, width: 1, height: 1 })];
      const compact = ShapeSerializer.stringify(shapes, false);
      const pretty = ShapeSerializer.stringify(shapes, true);
      expect(pretty.length).toBeGreaterThan(compact.length);
      expect(pretty).toContain('\n');
    });
  });

  // ── 错误处理 ──

  describe('错误处理', () => {
    it('未知 className 跳过（返回 null）', () => {
      const result = ShapeSerializer.deserializeShape({ className: 'UnknownType' });
      expect(result).toBeNull();
    });

    it('缺失 className 跳过', () => {
      const result = ShapeSerializer.deserializeShape({ x: 1, y: 2 });
      expect(result).toBeNull();
    });

    it('hasType 检查', () => {
      expect(ShapeSerializer.hasType('Rect')).toBe(true);
      expect(ShapeSerializer.hasType('NonExistent')).toBe(false);
    });
  });

  // ── 自定义类型扩展 ──

  describe('自定义类型扩展', () => {
    it('registerType 注册后可反序列化', () => {
      // 模拟自定义形状
      class CustomShape extends Rect {
        get className(): string {
          return 'CustomShape';
        }
      }
      ShapeSerializer.registerType('CustomShape', data => {
        const s = new CustomShape({
          x: data.x,
          y: data.y,
          width: data.width ?? 0,
          height: data.height ?? 0,
        });
        return s;
      });

      const original = new CustomShape({ x: 5, y: 10, width: 30, height: 20 });
      const scene = ShapeSerializer.serialize([original]);
      expect(scene.shapes[0]!.className).toBe('CustomShape');

      const restored = ShapeSerializer.deserialize(scene) as CustomShape[];
      expect(restored[0]!.className).toBe('CustomShape');
      expect(restored[0]!.x()).toBe(5);
      expect(restored[0]!.width()).toBe(30);
    });
  });

  // ── 样式属性完整往返 ──

  describe('样式属性完整性', () => {
    it('dash/dashOffset/lineCap/lineJoin 往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 10, height: 10 });
      original.dash([5, 3]);
      original.dashOffset(2);
      original.lineCap('round');
      original.lineJoin('bevel');
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.dash()).toEqual([5, 3]);
      expect(restored[0]!.dashOffset()).toBe(2);
      expect(restored[0]!.lineCap()).toBe('round');
      expect(restored[0]!.lineJoin()).toBe('bevel');
    });

    it('visible=false/listening=false 往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 10, height: 10 });
      original.visible(false);
      original.listening(false);
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.visible()).toBe(false);
      expect(restored[0]!.listening()).toBe(false);
    });

    it('showTooltip 往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 10, height: 10, showTooltip: true });
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.showTooltip()).toBe(true);
    });

    it('showLabel 往返', () => {
      const original = new Rect({ x: 0, y: 0, width: 10, height: 10, showLabel: true });
      const restored = ShapeSerializer.deserialize(ShapeSerializer.serialize([original])) as Rect[];
      expect(restored[0]!.showLabel()).toBe(true);
    });
  });
});
