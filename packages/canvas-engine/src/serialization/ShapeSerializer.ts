/**
 * ShapeSerializer — 形状序列化/反序列化注册表
 *
 * 设计原则：
 * 1. 格式无关：输出纯 JS 对象，上层自行决定序列化为 JSON/protobuf/msgpack
 * 2. 类型可扩展：每个形状类型注册 fromJSON 工厂，新形状零改动核心代码
 * 3. 递归支持：Group 的 children 自动递归序列化/反序列化
 * 4. 向后兼容：schema 包含版本号，支持数据迁移
 *
 * 用法：
 * ```ts
 * // 序列化
 * const data = ShapeSerializer.serialize(shapes);
 * const json = JSON.stringify(data); // 或其他格式
 *
 * // 反序列化
 * const parsed = JSON.parse(json);
 * const shapes = ShapeSerializer.deserialize(parsed);
 * ```
 */
import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';

/** 序列化输出的形状数据 */
export interface SerializedShape {
  className?: string;
  [key: string]: any;
}

/** 序列化输出的场景数据 */
export interface SerializedScene {
  /** schema 版本号（用于数据迁移） */
  version: number;
  /** 形状列表（递归，Group 包含 children） */
  shapes: SerializedShape[];
}

/** 形状反序列化工厂（返回 Shape 或 Container 如 Group） */
export type ShapeFactory = (data: SerializedShape) => Shape | Container;

export class ShapeSerializer {
  /** className → fromJSON 工厂 */
  private static _factories = new Map<string, ShapeFactory>();

  /** 当前 schema 版本 */
  static readonly SCHEMA_VERSION = 1;

  // -------------------------------------------------------------------------
  // 注册
  // -------------------------------------------------------------------------

  /**
   * 注册形状类型的反序列化工厂。
   *
   * @param className - 形状类名（对应序列化数据中的 className 字段）
   * @param factory - 从序列化数据创建形状实例的工厂函数
   */
  static registerType(className: string, factory: ShapeFactory): void {
    ShapeSerializer._factories.set(className, factory);
  }

  /**
   * 批量注册形状类型的反序列化工厂。
   *
   * @param entries - 类名到工厂函数的映射对象
   */
  static registerTypes(entries: Record<string, ShapeFactory>): void {
    for (const [name, factory] of Object.entries(entries)) {
      ShapeSerializer._factories.set(name, factory);
    }
  }

  /**
   * 检查是否已注册指定类型。
   *
   * @param className - 要检查的类名
   * @returns 是否已注册
   */
  static hasType(className: string): boolean {
    return ShapeSerializer._factories.has(className);
  }

  // -------------------------------------------------------------------------
  // 序列化
  // -------------------------------------------------------------------------

  /**
   * 将形状列表序列化为场景数据。
   * 包含 schema 版本号，支持 Group 的递归序列化。
   *
   * @param shapes - 要序列化的形状或容器数组
   * @returns 包含版本号和形状数据的场景对象
   */
  static serialize(shapes: (Shape | Container)[]): SerializedScene {
    return {
      version: ShapeSerializer.SCHEMA_VERSION,
      shapes: shapes.map(s => ShapeSerializer.serializeShape(s)),
    };
  }

  /**
   * 将单个形状序列化为纯 JS 对象。
   * 如果是 Group/Container，会递归序列化子节点。
   *
   * @param shape - 要序列化的形状或容器
   * @returns 序列化后的数据对象
   */
  static serializeShape(shape: Shape | Container): SerializedShape {
    const data = (shape as any).toJSON() as SerializedShape;
    // 递归处理 Group 的 children
    if ('children' in shape && typeof (shape as any).getChildren === 'function') {
      const children = (shape as any).getChildren() as Shape[];
      if (children.length > 0) {
        data.children = children.map(c => ShapeSerializer.serializeShape(c));
      }
    }
    return data;
  }

  // -------------------------------------------------------------------------
  // 反序列化
  // -------------------------------------------------------------------------

  /**
   * 从场景数据反序列化为形状列表。
   * 自动检查 schema 版本兼容性。
   *
   * @param scene - 包含 version 和 shapes 的场景数据
   * @returns 反序列化后的形状/容器数组
   */
  static deserialize(scene: SerializedScene): (Shape | Container)[] {
    if (scene.version !== ShapeSerializer.SCHEMA_VERSION) {
      console.warn(
        `ShapeSerializer: schema version mismatch (got ${scene.version}, expected ${ShapeSerializer.SCHEMA_VERSION})`,
      );
    }
    return scene.shapes.map(d => ShapeSerializer.deserializeShape(d)).filter(Boolean) as Shape[];
  }

  /**
   * 从数据反序列化单个形状。
   * 如果数据包含 children 数组，会递归反序列化并添加到 Group 中。
   *
   * @param data - 形状序列化数据（必须包含 className 字段）
   * @returns 反序列化后的形状/容器，失败返回 null
   */
  static deserializeShape(data: SerializedShape): Shape | Container | null {
    const className = data.className;
    if (!className) {
      console.warn('ShapeSerializer: missing className in data');
      return null;
    }
    const factory = ShapeSerializer._factories.get(className);
    if (!factory) {
      console.warn(`ShapeSerializer: unknown className "${className}"`);
      return null;
    }
    const shape = factory(data);
    // 递归处理 Group children
    if (data.children && Array.isArray(data.children) && 'add' in shape) {
      for (const childData of data.children) {
        const child = ShapeSerializer.deserializeShape(childData);
        if (child) (shape as any).add(child);
      }
    }
    return shape;
  }

  // -------------------------------------------------------------------------
  // 工具方法
  // -------------------------------------------------------------------------

  /**
   * 将形状列表序列化为 JSON 字符串。
   *
   * @param shapes - 要序列化的形状或容器数组
   * @param pretty - 是否格式化输出（缩进 2 空格）
   * @returns JSON 字符串
   */
  static stringify(shapes: (Shape | Container)[], pretty = false): string {
    return JSON.stringify(ShapeSerializer.serialize(shapes), null, pretty ? 2 : undefined);
  }

  /**
   * 从 JSON 字符串反序列化为形状列表。
   *
   * @param json - JSON 字符串
   * @returns 反序列化后的形状/容器数组
   */
  static parse(json: string): (Shape | Container)[] {
    return ShapeSerializer.deserialize(JSON.parse(json));
  }
}
