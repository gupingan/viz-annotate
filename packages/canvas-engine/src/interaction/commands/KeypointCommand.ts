import type { Command } from './Command';
import type { Point } from '../../shapes/Point';
import type { Group } from '../../core/Group';

/**
 * KeypointCommand — 添加/删除 pose 关键点的撤销/重做命令
 */
export class KeypointCommand implements Command {
  readonly name = 'keypoint';
  private _mode: 'add' | 'remove';
  private _group: Group;
  private _point: Point;
  private _index: number;
  private _removedPoints: Point[];

  constructor(
    mode: 'add' | 'remove',
    group: Group,
    point: Point,
    index: number,
    removedPoints?: Point[],
  ) {
    this._mode = mode;
    this._group = group;
    this._point = point;
    this._index = index;
    this._removedPoints = removedPoints ?? [point];
  }

  /** 添加模式：将 Point 添加到 Group 的指定位置 */
  static add(group: Group, point: Point, index: number): KeypointCommand {
    return new KeypointCommand('add', group, point, index);
  }

  /**
   * 删除模式：从 Group 移除指定的关键点
   * @param group - pose Group
   * @param index - 要删除的索引（用于 undo 恢复位置参考）
   * @param points - 要移除的 Point 数组（通常只有一个）
   */
  static remove(group: Group, index: number, points: Point[]): KeypointCommand | null {
    if (points.length === 0) return null;
    return new KeypointCommand('remove', group, points[0]!, index, points);
  }

  execute(): void {
    if (this._mode === 'add') {
      this._group.add(this._point);
    } else {
      for (const p of this._removedPoints) {
        p.remove();
      }
    }
  }

  undo(): void {
    if (this._mode === 'add') {
      this._point.remove();
    } else {
      for (const p of this._removedPoints) {
        this._group.add(p);
      }
    }
  }
}
