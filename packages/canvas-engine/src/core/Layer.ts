import { Container } from './Container';
import type { LayerConfig } from '../types';

/**
 * Layer — 渲染图层
 *
 * Layer 是 Stage 的直接子节点，代表一个独立的渲染分层。
 * 在我们的架构中，所有 Layer 共享 Stage 的一对 canvas（scene + hit），
 * Layer 本身不持有独立 canvas（与 Konva 不同，简化 DOM 结构）。
 *
 * Layer 的主要作用：
 * 1. 逻辑分组（背景层、标注层、UI 覆盖层）
 * 2. 独立的可见性控制
 * 3. 未来可扩展为独立 canvas（如需滚动视口）
 */
export class Layer extends Container {
  /** 绘制前是否清空画布（默认 true，第一个 Layer 负责清屏） */
  clearBeforeDraw: boolean = true;

  /**
   * 创建 Layer 实例。
   *
   * @param config - 可选的图层配置，可指定 clearBeforeDraw 等属性
   */
  constructor(config?: LayerConfig) {
    super(config);
    if (config?.clearBeforeDraw !== undefined) {
      this.clearBeforeDraw = config.clearBeforeDraw;
    }
  }

  get className(): string {
    return 'Layer';
  }
}
