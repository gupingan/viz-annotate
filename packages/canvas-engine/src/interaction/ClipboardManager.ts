import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';
import type { Vector2d } from '../types';
import { Rect } from '../shapes/Rect';
import { Circle } from '../shapes/Circle';
import { Ellipse } from '../shapes/Ellipse';
import { Line } from '../shapes/Line';
import { Polygon } from '../shapes/Polygon';
import { Point } from '../shapes/Point';
import { Text } from '../shapes/Text';
import { NumberBadge } from '../shapes/NumberBadge';
import { OBB } from '../shapes/OBB';

/**
 * ClipboardManager — 形状剪贴板
 *
 * 存储复制的形状数据（序列化快照），支持粘贴到指定图层。
 * 粘贴时自动偏移避免重叠。
 */
export class ClipboardManager {
  private _items: ClipboardItem[] = [];
  /** 粘贴偏移量（每次粘贴后累加，复制时重置） */
  private _pasteOffset = 0;
  /** 每次粘贴的偏移增量（世界坐标），防止粘贴形状与原位置重叠 */
  pasteStep = 20;

  /** 剪贴板是否有内容 */
  get hasContent(): boolean {
    return this._items.length > 0;
  }

  /**
   * 复制形状到剪贴板
   * 序列化形状快照，重置粘贴偏移
   * @param shapes 要复制的 Shape 数组
   */
  copy(shapes: Shape[]): void {
    this._items = shapes.map(s => serializeShape(s));
    this._pasteOffset = 0;
  }

  /**
   * 粘贴到目标图层
   * 自动应用偏移避免与原位置重叠，连续粘贴时偏移递增
   * @param layer 目标图层容器
   * @returns 新创建的 Shape 数组
   */
  paste(layer: Container): Shape[] {
    if (this._items.length === 0) return [];
    this._pasteOffset++;
    const offset = this._pasteOffset * this.pasteStep;
    const created: Shape[] = [];
    for (const item of this._items) {
      const shape = deserializeShape(item, offset);
      if (shape) {
        layer.add(shape);
        created.push(shape);
      }
    }
    return created;
  }

  /**
   * 清空剪贴板内容并重置粘贴偏移
   */
  clear(): void {
    this._items = [];
    this._pasteOffset = 0;
  }
}

// ============================================================================
// 序列化 / 反序列化
// ============================================================================

interface ClipboardItem {
  className: string;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  radiusX: number;
  radiusY: number;
  fontSize: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  points: Vector2d[];
  /** 子形状（Group 用） */
  children?: ClipboardItem[];
}

function serializeShape(shape: Shape): ClipboardItem {
  const snap = shape.getResizeStrategy().createSnapshot(shape);
  return {
    className: shape.className,
    x: snap.x,
    y: snap.y,
    width: snap.width,
    height: snap.height,
    radius: snap.radius,
    radiusX: snap.radiusX,
    radiusY: snap.radiusY,
    fontSize: snap.fontSize,
    fill: shape.fill?.() ?? '',
    stroke: shape.stroke?.() ?? '',
    strokeWidth: shape.strokeWidth?.() ?? 1,
    points: snap.points.map(p => ({ x: p.x, y: p.y })),
  };
}

/** 反序列化形状（粘贴时调用） */
function deserializeShape(item: ClipboardItem, offset: number): Shape | null {
  const x = item.x + offset;
  const y = item.y + offset;
  const style = { fill: item.fill, stroke: item.stroke, strokeWidth: item.strokeWidth };

  switch (item.className) {
    case 'Rect':
      return new Rect({ x, y, width: item.width, height: item.height, ...style });
    case 'Circle':
      return new Circle({ x, y, radius: item.radius, ...style });
    case 'Ellipse':
      return new Ellipse({ x, y, radiusX: item.radiusX, radiusY: item.radiusY, ...style });
    case 'Point':
      return new Point({ x, y, ...style });
    case 'Text':
      return new Text({ x, y, text: '', ...style });
    case 'NumberBadge':
      return new NumberBadge({ x, y, radius: item.radius, number: 1, ...style });
    case 'Line':
      return new Line({
        points: item.points.map(p => ({ x: p.x + offset, y: p.y + offset })),
        ...style,
      });
    case 'Polygon':
      return new Polygon({
        points: item.points.map(p => ({ x: p.x + offset, y: p.y + offset })),
        closed: true,
        ...style,
      });
    case 'OBB':
      return new OBB({
        points: item.points.map(p => ({ x: p.x + offset, y: p.y + offset })),
        ...style,
      });
    default:
      return null;
  }
}
