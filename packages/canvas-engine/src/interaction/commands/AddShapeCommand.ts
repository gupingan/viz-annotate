import type { Command } from './Command';
import type { Shape } from '../../shapes/Shape';
import type { Container } from '../../core/Container';

/**
 * AddShapeCommand — 添加形状到图层的撤销/重做命令
 *
 * - execute: 将形状添加到指定图层（Container）中
 * - undo:    将形状从其当前父节点移除
 *
 * @remarks
 * undo 时使用 `shape.remove()` 而非直接从图层移除，以兼容
 * 形状已被添加到 Group 等其他容器的情况。
 */
export class AddShapeCommand implements Command {
  /** 命令名称，固定为 'add-shape' */
  readonly name = 'add-shape';
  private _shape: Shape;
  private _layer: Container;

  /**
   * 创建添加形状命令
   * @param shape - 要添加的形状实例
   * @param layer - 目标图层（Container），形状将被添加到此容器中
   */
  constructor(shape: Shape, layer: Container) {
    this._shape = shape;
    this._layer = layer;
  }

  /**
   * 执行命令：将形状添加到目标图层
   * @remarks 调用 `layer.add(shape)` 将形状插入图层子节点列表
   */
  execute(): void {
    this._layer.add(this._shape);
  }

  /**
   * 撤销命令：将形状从其父节点移除
   * @remarks 使用 `shape.remove()` 从当前父节点中移除形状
   */
  undo(): void {
    this._shape.remove();
  }
}
