import type { Shape } from '../shapes/Shape';
import type { Container } from '../core/Container';
import type { IRect } from '../types';
import { MoveShapeCommand } from './commands/MoveShapeCommand';
import { BatchCommand } from './commands/Command';
import type { UndoRedoManager } from './UndoRedoManager';

/**
 * 对齐/分布模式
 *
 * - `left` / `center` / `right`：水平方向对齐
 * - `top` / `middle` / `bottom`：垂直方向对齐
 * - `distribute-h` / `distribute-v`：水平/垂直等间距分布
 */
export type AlignMode =
  'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'distribute-h' | 'distribute-v';

/**
 * AlignmentManager — 多形状对齐/分布
 *
 * 纯静态工具类，无状态。所有方法接收形状数组 + UndoRedoManager，
 * 内部创建 MoveShapeCommand 实现撤销重做。
 *
 * @example
 * ```ts
 * AlignmentManager.align(selectedShapes, 'left', stage.undoManager);
 * AlignmentManager.distribute(selectedShapes, 'h', stage.undoManager);
 * ```
 */
export class AlignmentManager {
  /**
   * 对齐或分布选中形状。
   *
   * @param shapes - 要操作的形状数组（至少 2 个）
   * @param mode - 对齐/分布模式
   * @param undoManager - 撤销重做管理器
   */
  static align(shapes: Shape[], mode: AlignMode, undoManager: UndoRedoManager): void {
    if (shapes.length < 2) return;

    if (mode.startsWith('distribute-')) {
      AlignmentManager._distribute(shapes, mode === 'distribute-h' ? 'h' : 'v', undoManager);
      return;
    }

    const boxes = shapes.map(s => s.getClientRect());
    const total = AlignmentManager._unionRect(boxes);
    const commands: MoveShapeCommand[] = [];

    for (let i = 0; i < shapes.length; i++) {
      const shape = shapes[i]!;
      const box = boxes[i]!;
      let dx = 0,
        dy = 0;

      switch (mode) {
        case 'left':
          dx = total.x - box.x;
          break;
        case 'center':
          dx = total.x + total.width / 2 - (box.x + box.width / 2);
          break;
        case 'right':
          dx = total.x + total.width - (box.x + box.width);
          break;
        case 'top':
          dy = total.y - box.y;
          break;
        case 'middle':
          dy = total.y + total.height / 2 - (box.y + box.height / 2);
          break;
        case 'bottom':
          dy = total.y + total.height - (box.y + box.height);
          break;
      }

      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
      commands.push(AlignmentManager._moveCommand(shape, dx, dy));
    }

    AlignmentManager._execute(commands, undoManager);
  }

  /**
   * 等间距分布。
   *
   * @param shapes - 要操作的形状数组（至少 3 个）
   * @param axis - 'h' 水平 / 'v' 垂直
   * @param undoManager - 撤销重做管理器
   */
  static distribute(shapes: Shape[], axis: 'h' | 'v', undoManager: UndoRedoManager): void {
    if (shapes.length < 3) return;
    AlignmentManager._distribute(shapes, axis, undoManager);
  }

  // ── 内部 ──

  private static _distribute(shapes: Shape[], axis: 'h' | 'v', undoManager: UndoRedoManager): void {
    const isH = axis === 'h';
    const key = isH ? 'x' : 'y';
    const sizeKey = isH ? 'width' : 'height';

    // 按当前位置排序
    const indexed = shapes.map((s, i) => ({ shape: s, box: s.getClientRect(), origIdx: i }));
    indexed.sort((a, b) => a.box[key] - b.box[key]);

    const first = indexed[0]!.box;
    const last = indexed[indexed.length - 1]!.box;
    const totalSpan = last[key] + last[sizeKey] - first[key];
    const totalShapeSize = indexed.reduce((sum, e) => sum + e.box[sizeKey], 0);
    const gap = (totalSpan - totalShapeSize) / (shapes.length - 1);

    const commands: MoveShapeCommand[] = [];
    let pos = first[key];

    for (const entry of indexed) {
      const delta = pos - entry.box[key];
      if (Math.abs(delta) >= 0.01) {
        commands.push(AlignmentManager._moveCommand(entry.shape, isH ? delta : 0, isH ? 0 : delta));
      }
      pos += entry.box[sizeKey] + gap;
    }

    AlignmentManager._execute(commands, undoManager);
  }

  /** 创建 MoveShapeCommand（dx/dy 偏移） */
  private static _moveCommand(shape: Shape, dx: number, dy: number): MoveShapeCommand {
    const oldX = shape.x();
    const oldY = shape.y();
    const cmd = new MoveShapeCommand(shape, oldX, oldY, oldX + dx, oldY + dy);
    shape.x(oldX + dx);
    shape.y(oldY + dy);
    // Polygon/Line: 同步移动 points
    if ('points' in shape) {
      const pts = (shape as any).points?.();
      if (pts) {
        for (const pt of pts) {
          pt.x += dx;
          pt.y += dy;
        }
      }
    }
    cmd.captureAfter();
    return cmd;
  }

  /** 批量执行命令 */
  private static _execute(commands: MoveShapeCommand[], undoManager: UndoRedoManager): void {
    if (commands.length === 0) return;
    const cmd = commands.length === 1 ? commands[0]! : new BatchCommand('align', commands);
    undoManager.pushUndo(cmd);
  }

  /** 计算多个矩形的并集 */
  private static _unionRect(rects: IRect[]): IRect {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const r of rects) {
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
      if (r.x + r.width > maxX) maxX = r.x + r.width;
      if (r.y + r.height > maxY) maxY = r.y + r.height;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }
}
