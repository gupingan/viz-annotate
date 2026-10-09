import { Shape } from './Shape';
import { Rect } from './Rect';
import { Polygon } from './Polygon';
import { Line } from './Line';
import { Point } from './Point';
import { Circle } from './Circle';
import { Ellipse } from './Ellipse';
import { Text } from './Text';
import { OBB } from './OBB';
import { NumberBadge } from './NumberBadge';

/**
 * ShapeRegistry — 形状注册表
 *
 * 管理形状类型名 → 构造函数的映射。
 * 用于：
 * 1. 从 JSON/Annotation 数据反序列化创建 Shape
 * 2. 上层工具根据 annotation_type 查找对应 Shape 类
 */

/** 形状构造函数（接受任意 config，返回 Shape 基类引用） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ShapeConstructor = new (config: any) => Shape<any>;

export class ShapeRegistry {
  private _registry = new Map<string, ShapeConstructor>();

  /** 注册形状类型 */
  register(type: string, ctor: ShapeConstructor): void {
    this._registry.set(type, ctor);
  }

  /** 根据类型名创建形状实例 */
  create(type: string, config: Record<string, unknown>): Shape | null {
    const Ctor = this._registry.get(type);
    if (!Ctor) return null;
    return new Ctor(config);
  }

  /** 获取已注册的类型名列表 */
  getRegisteredTypes(): string[] {
    return [...this._registry.keys()];
  }

  /** 是否已注册该类型 */
  has(type: string): boolean {
    return this._registry.has(type);
  }

  /**
   * 注册所有内建形状。
   * 调用一次即可注册全部默认形状。
   */
  registerBuiltin(): void {
    this.register('rect', Rect);
    this.register('rectangle', Rect);
    this.register('polygon', Polygon);
    this.register('obb', OBB);
    this.register('line', Line);
    this.register('point', Point);
    this.register('circle', Circle);
    this.register('ellipse', Ellipse);
    this.register('text', Text);
    this.register('number_badge', NumberBadge);
  }
}

/** 默认全局注册表实例（已注册所有内建形状） */
export const defaultRegistry = new ShapeRegistry();
defaultRegistry.registerBuiltin();
