/**
 * 默认形状类型注册 — 注册所有内置形状的反序列化工厂。
 *
 * 在引擎初始化时调用 `registerDefaultTypes()` 即可支持所有内置形状。
 * 自定义形状通过 `ShapeSerializer.registerType()` 单独注册。
 */
import { ShapeSerializer } from './ShapeSerializer';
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

/**
 * 从通用属性恢复 Node/Shape 级状态。
 * 在反序列化时，将序列化数据中的通用属性（位置、变换、样式等）应用到形状实例。
 *
 * @param shape - 目标形状实例
 * @param data - 序列化数据对象
 */
function applyBaseProps(shape: any, data: Record<string, any>): void {
  if (data.x !== undefined) shape.x(data.x);
  if (data.y !== undefined) shape.y(data.y);
  if (data.scaleX !== undefined) shape.scaleX(data.scaleX);
  if (data.scaleY !== undefined) shape.scaleY(data.scaleY);
  if (data.rotation !== undefined) shape.rotation(data.rotation);
  if (data.opacity !== undefined) shape.opacity(data.opacity);
  if (data.visible !== undefined && !data.visible) shape.visible(false);
  if (data.listening !== undefined && !data.listening) shape.listening(false);
  if (data.name) shape.name(data.name);
  if (data.fill) shape.fill(data.fill);
  if (data.stroke) shape.stroke(data.stroke);
  if (data.strokeWidth !== undefined) shape.strokeWidth(data.strokeWidth);
  if (data.lineCap) shape.lineCap(data.lineCap);
  if (data.lineJoin) shape.lineJoin(data.lineJoin);
  if (data.dash) shape.dash(data.dash);
  if (data.dashOffset) shape.dashOffset(data.dashOffset);
  if (data.showTooltip) shape.showTooltip(data.showTooltip);
  if (data.showLabel) shape.showLabel(data.showLabel);
}

/**
 * 注册所有内置形状类型到 ShapeSerializer。
 *
 * 包含以下内置形状：Rect、Circle、Ellipse、Polygon、Line、Text、Point、OBB、NumberBadge、Group。
 * 在引擎初始化时调用一次即可，自定义形状通过 {@link ShapeSerializer.registerType} 单独注册。
 */
export function registerDefaultTypes(): void {
  ShapeSerializer.registerTypes({
    Rect: data => {
      const s = new Rect({
        x: data.x,
        y: data.y,
        width: data.width ?? 0,
        height: data.height ?? 0,
        cornerRadius: data.cornerRadius,
      });
      applyBaseProps(s, data);
      return s;
    },
    Circle: data => {
      const s = new Circle({ x: data.x, y: data.y, radius: data.radius ?? 0 });
      applyBaseProps(s, data);
      return s;
    },
    Ellipse: data => {
      const s = new Ellipse({
        x: data.x,
        y: data.y,
        radiusX: data.radiusX ?? 0,
        radiusY: data.radiusY ?? 0,
      });
      applyBaseProps(s, data);
      return s;
    },
    Polygon: data => {
      const s = new Polygon({
        x: data.x,
        y: data.y,
        points: data.points ?? [],
        closed: data.closed ?? true,
      });
      applyBaseProps(s, data);
      return s;
    },
    Line: data => {
      const s = new Line({ x: data.x, y: data.y, points: data.points ?? [] });
      applyBaseProps(s, data);
      return s;
    },
    Text: data => {
      const s = new Text({
        x: data.x,
        y: data.y,
        text: data.text ?? '',
        fontSize: data.fontSize,
        fontFamily: data.fontFamily,
        padding: data.padding,
      });
      applyBaseProps(s, data);
      return s;
    },
    Point: data => {
      const s = new Point({ x: data.x, y: data.y, radius: data.radius });
      applyBaseProps(s, data);
      return s;
    },
    OBB: data => {
      const s = new OBB({ x: data.x, y: data.y, points: data.points ?? [], closed: true });
      applyBaseProps(s, data);
      return s;
    },
    NumberBadge: data => {
      const s = new NumberBadge({
        x: data.x,
        y: data.y,
        radius: data.radius ?? 16,
        number: data.number ?? 1,
        textColor: data.textColor,
        fontSize: data.fontSize,
      });
      applyBaseProps(s, data);
      return s;
    },
    Group: data => {
      const g = new Group();
      applyBaseProps(g, data);
      if (data.locked) g.locked(true);
      return g;
    },
  });
}
