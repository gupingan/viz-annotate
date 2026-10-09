import { Text } from '../../shapes/Text';
import type { TextConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * TextTool — 单击位置弹出输入框，回车保存。
 * 引擎层提供回调，实际的 DOM 输入框由上层应用实现。
 */
export class TextTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'text';

  /**
   * 请求文本输入的回调。
   * 上层应用应弹出输入框，完成后调用 onSave(text)。
   * @param x 世界坐标 X
   * @param y 世界坐标 Y
   * @param onSave 保存回调（传入输入的文本）
   */
  onRequestInput: ((x: number, y: number, onSave: (text: string) => void) => void) | null = null;

  private _shapeLayer?: ToolOptions<TextConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<TextConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x: number, y: number, text: string) => void) | null = null;

  constructor(opts?: ToolOptions<TextConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 始终返回 false，此工具无需持续活跃状态 */
  isActive(): boolean {
    return false;
  }

  /** 鼠标按下事件，仅响应左键，触发 onRequestInput 回调请求用户输入文本 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;

    if (this.onRequestInput) {
      this.onRequestInput(p.x, p.y, (text: string) => {
        if (text.trim()) {
          if (this._shapeLayer) {
            const extra = this._shapeConfig?.() ?? {};
            this._shapeLayer.add(new Text({ x: p.x, y: p.y, text, ...extra }));
          }
          this.onComplete?.(p.x, p.y, text);
          ctx.requestRender();
        }
      });
    }
  }

  /** 鼠标移动事件（单击放置工具，无需处理） */
  onMouseMove(): void {}
  /** 鼠标抬起事件（单击放置工具，无需处理） */
  onMouseUp(): void {}
  /** 取消操作（单击放置工具，无需处理） */
  cancel(): void {}
}
