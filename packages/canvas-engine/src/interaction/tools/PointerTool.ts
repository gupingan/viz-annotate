import type { IInteractionTool, ToolContext } from '../types';
import { PointerMode } from '../PointerMode';

/**
 * PointerTool — 默认交互工具（separated 模式下的指针工具）
 *
 * 所有指针交互委托给 PointerMode。
 * 快捷键由 ToolManager 统一管理（通过 keyManager），
 * PointerTool 不再自行处理键盘事件。
 */
export class PointerTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'pointer';

  /** 共享的指针交互模块，负责实际的选中、拖拽、缩放等操作 */
  readonly pointerMode = new PointerMode();

  /** 当前是否处于活跃状态（正在拖拽或缩放等） */
  isActive(): boolean {
    return this.pointerMode.isActive();
  }

  /** 鼠标按下事件，仅响应左键，委托给 PointerMode 处理 */
  onMouseDown(ctx: ToolContext): void {
    const button = (ctx.event.evt as MouseEvent).button;
    if (button !== 0) return;
    this.pointerMode.onMouseDown(ctx);
  }

  /** 鼠标移动事件，活跃时委托拖拽，否则更新 hover 状态并请求重绘 */
  onMouseMove(ctx: ToolContext): void {
    if (this.pointerMode.isActive()) {
      this.pointerMode.onMouseMove(ctx);
    } else {
      this.pointerMode.updateHover(ctx);
      ctx.requestRender();
    }
  }

  /** 鼠标抬起事件，委托给 PointerMode 处理 */
  onMouseUp(ctx: ToolContext): void {
    this.pointerMode.onMouseUp(ctx);
  }

  /** 取消当前操作，重置 PointerMode 状态 */
  cancel(): void {
    this.pointerMode.cancel();
  }

  /** 双击事件，委托给 PointerMode 处理（如进入 Group 编辑模式） */
  onDblClick(ctx: ToolContext): void {
    this.pointerMode.onDblClick(ctx);
  }

  /** 绘制预览内容（如框选矩形、Group 编辑指示器等） */
  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; stage: any; selection: any },
  ): void {
    this.pointerMode.drawPreview(ctx, info);
  }
}
