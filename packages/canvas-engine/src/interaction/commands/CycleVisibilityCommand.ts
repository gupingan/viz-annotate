import type { Command } from './Command';
import type { Point } from '../../shapes/Point';

/**
 * CycleVisibilityCommand — 切换关键点可见性的撤销/重做命令
 *
 * 记录 Point 的旧可见性和新可见性，支持撤销恢复。
 */
export class CycleVisibilityCommand implements Command {
  readonly name = 'cycle-visibility';
  private _point: Point;
  private _oldVis: 0 | 1 | 2;
  private _newVis: 0 | 1 | 2;

  constructor(point: Point, oldVis: 0 | 1 | 2, newVis: 0 | 1 | 2) {
    this._point = point;
    this._oldVis = oldVis;
    this._newVis = newVis;
  }

  execute(): void {
    this._point.visibility(this._newVis);
  }

  undo(): void {
    this._point.visibility(this._oldVis);
  }
}
