import { Node } from './Node';
import type { ContainerConfig, IRect } from '../types';

/**
 * Container — 可包含子节点的容器
 *
 * 继承自 Node，添加子节点管理、递归渲染、深度遍历。
 * Stage、Layer、Group 都继承自 Container。
 */
export abstract class Container extends Node {
  /** 子节点列表（数组顺序 = 绘制顺序，后者在上） */
  readonly children: Node[] = [];

  // ---------------------------------------------------------------------------
  // 子节点管理
  // ---------------------------------------------------------------------------

  /**
   * 添加一个或多个子节点到当前容器。
   * 如果节点已属于其他容器，会先从原容器移除。
   *
   * @param nodes - 要添加的子节点
   */
  add(...nodes: Node[]): this {
    for (const node of nodes) {
      if (node.parent) node.remove();
      node.parent = this;
      this.children.push(node);
      node._markTransformDirty();
    }
    return this;
  }

  // ---------------------------------------------------------------------------
  // 批量层级调整（多选 z-index）
  //
  // 位置映射算法：每个选中节点目标位置 = origPos ± 1，
  // 按结果数组位置遍历，目标位置放选中节点，其余按顺序取 remaining。
  // 连续块自然作为整体移动，非连续节点独立移动，相对顺序始终保持。
  // ---------------------------------------------------------------------------

  /**
   * 将指定的多个子节点整体上移一层。
   * 每个选中节点目标位置 = origPos + 1，逐位填充结果数组。
   * 批量操作，只触发一次 zIndexChange 事件。
   *
   * @param nodes - 要移动的子节点数组（应保持原始相对顺序）
   * @param affectedIds - 输出参数，收集所有实际移动的节点 ID
   */
  moveSelectedUp(nodes: Node[], affectedIds?: string[]): void {
    if (nodes.length === 0) return;
    const selectedSet = new Set(nodes);
    const children = this.children as Node[];
    const ids = affectedIds ?? [];
    const N = children.length;

    // 记录原始位置，计算目标位置
    const origPos = new Map<Node, number>();
    const targetMap = new Map<number, Node>(); // targetIndex → node
    for (let i = 0; i < N; i++) origPos.set(children[i]!, i);
    for (const node of nodes) {
      const target = origPos.get(node)! + 1;
      if (target >= N) return; // 任一选中节点已在最顶层 → 整体 no-op
      targetMap.set(target, node);
    }

    // remaining = 未选中节点，保持原序
    const remaining: Node[] = [];
    for (let i = 0; i < N; i++) {
      if (!selectedSet.has(children[i]!)) remaining.push(children[i]!);
    }

    // 逐位填充结果
    let ri = 0;
    const result: Node[] = [];
    for (let i = 0; i < N; i++) {
      const target = targetMap.get(i);
      if (target) {
        result.push(target);
      } else {
        result.push(remaining[ri++]!);
      }
    }

    // 写回 children
    children.length = 0;
    children.push(...result);

    for (const node of nodes) {
      if (children.indexOf(node) !== origPos.get(node)) ids.push(String(node._id));
    }
    if (ids.length > 0) {
      this.fire('zIndexChange', { data: { type: 'zIndexChange', detail: { shapeIds: ids } } });
    }
  }

  /**
   * 将指定的多个子节点整体下移一层。
   * 每个选中节点目标位置 = origPos - 1，逐位填充结果数组。
   * 批量操作，只触发一次 zIndexChange 事件。
   *
   * @param nodes - 要移动的子节点数组（应保持原始相对顺序）
   * @param affectedIds - 输出参数，收集所有实际移动的节点 ID
   */
  moveSelectedDown(nodes: Node[], affectedIds?: string[]): void {
    if (nodes.length === 0) return;
    const selectedSet = new Set(nodes);
    const children = this.children as Node[];
    const ids = affectedIds ?? [];
    const N = children.length;

    // 记录原始位置，计算目标位置
    const origPos = new Map<Node, number>();
    const targetMap = new Map<number, Node>();
    for (let i = 0; i < N; i++) origPos.set(children[i]!, i);
    for (const node of nodes) {
      const target = origPos.get(node)! - 1;
      if (target < 0) return; // 任一选中节点已在最底层 → 整体 no-op
      targetMap.set(target, node);
    }

    const remaining: Node[] = [];
    for (let i = 0; i < N; i++) {
      if (!selectedSet.has(children[i]!)) remaining.push(children[i]!);
    }

    let ri = 0;
    const result: Node[] = [];
    for (let i = 0; i < N; i++) {
      const target = targetMap.get(i);
      if (target) {
        result.push(target);
      } else {
        result.push(remaining[ri++]!);
      }
    }

    children.length = 0;
    children.push(...result);

    for (const node of nodes) {
      if (children.indexOf(node) !== origPos.get(node)) ids.push(String(node._id));
    }
    if (ids.length > 0) {
      this.fire('zIndexChange', { data: { type: 'zIndexChange', detail: { shapeIds: ids } } });
    }
  }

  /**
   * 将指定的多个子节点移到最顶层（保持相对顺序）。
   * 批量操作，只触发一次 zIndexChange 事件。
   * @param nodes - 要移动的子节点数组
   * @param affectedIds - 输出参数，收集所有实际移动的节点 ID
   */
  moveSelectedToTop(nodes: Node[], affectedIds?: string[]): void {
    if (nodes.length === 0) return;
    const selectedSet = new Set(nodes);
    const ids = affectedIds ?? [];
    const remaining = this.children.filter(n => !selectedSet.has(n));
    if (remaining.length === 0) return;

    const origPos = new Map<Node, number>();
    for (let i = 0; i < this.children.length; i++) origPos.set(this.children[i]!, i);
    this.children.length = 0;
    this.children.push(...remaining, ...nodes);

    for (const node of nodes) {
      if (this.children.indexOf(node) !== origPos.get(node)) ids.push(String(node._id));
    }
    if (ids.length > 0) {
      this.fire('zIndexChange', { data: { type: 'zIndexChange', detail: { shapeIds: ids } } });
    }
  }

  /**
   * 将指定的多个子节点移到最底层（保持相对顺序）。
   * 批量操作，只触发一次 zIndexChange 事件。
   * @param nodes - 要移动的子节点数组
   * @param affectedIds - 输出参数，收集所有实际移动的节点 ID
   */
  moveSelectedToBottom(nodes: Node[], affectedIds?: string[]): void {
    if (nodes.length === 0) return;
    const selectedSet = new Set(nodes);
    const ids = affectedIds ?? [];
    const remaining = this.children.filter(n => !selectedSet.has(n));
    if (remaining.length === 0) return;

    const origPos = new Map<Node, number>();
    for (let i = 0; i < this.children.length; i++) origPos.set(this.children[i]!, i);
    this.children.length = 0;
    this.children.push(...nodes, ...remaining);

    for (const node of nodes) {
      if (this.children.indexOf(node) !== origPos.get(node)) ids.push(String(node._id));
    }
    if (ids.length > 0) {
      this.fire('zIndexChange', { data: { type: 'zIndexChange', detail: { shapeIds: ids } } });
    }
  }

  /**
   * 移除所有子节点，将其 parent 置空并标记变换脏。
   * @returns 当前容器实例（支持链式调用）
   */
  removeChildren(): this {
    for (const child of this.children) {
      child.parent = null;
      child._markTransformDirty();
    }
    this.children.length = 0;
    return this;
  }

  /**
   * 获取子节点列表。
   *
   * @param filter - 可选的过滤函数，仅返回满足条件的子节点
   * @returns 子节点数组的副本
   */
  getChildren(filter?: (child: Node) => boolean): Node[] {
    return filter ? this.children.filter(filter) : [...this.children];
  }

  /**
   * 按 name 或 id 递归查找子节点。
   *
   * @param selector - 要匹配的 name 或 id
   * @returns 所有匹配的节点数组
   */
  find(selector: string): Node[] {
    const result: Node[] = [];
    this.walk(node => {
      if (node.name() === selector || node.id() === selector) {
        result.push(node);
      }
    });
    return result;
  }

  /**
   * 按 name 或 id 递归查找第一个匹配的子节点。
   *
   * @param selector - 要匹配的 name 或 id
   * @returns 第一个匹配的节点，未找到则返回 undefined
   */
  findOne(selector: string): Node | undefined {
    return this.find(selector)[0];
  }

  // ---------------------------------------------------------------------------
  // 遍历
  // ---------------------------------------------------------------------------

  /**
   * 深度优先遍历整个子树（包含自身）。
   *
   * @param callback - 对每个节点调用的回调函数
   */
  walk(callback: (node: Node) => void): void {
    callback(this);
    for (const child of this.children) {
      if ('walk' in child) {
        (child as Container).walk(callback);
      } else {
        callback(child);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 渲染（递归调度）
  // ---------------------------------------------------------------------------

  /**
   * 递归渲染场景画布。
   * 按可见性过滤，应用变换和透明度后遍历渲染所有子节点。
   *
   * @param ctx - 场景画布的 2D 渲染上下文
   * @param pixelRatio - 设备像素比（默认 1）
   * @param viewport - 视口状态（缩放和偏移）
   */
  renderScene(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number = 1,
    viewport: { scale: number; offsetX: number; offsetY: number } = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    },
  ): void {
    if (!this.visible()) return;
    ctx.save();
    this._applyTransform(ctx);
    const op = this.opacity();
    if (op < 1) ctx.globalAlpha *= op;
    for (const child of this.children) {
      child.renderScene(ctx, pixelRatio, viewport);
    }
    ctx.restore();
  }

  /**
   * 递归渲染命中画布（离屏，颜色编码）。
   * 仅渲染可见且可监听的节点，用于命中检测。
   *
   * @param ctx - 命中画布的 2D 渲染上下文
   * @param pixelRatio - 设备像素比（默认 1）
   * @param viewport - 视口状态（缩放和偏移）
   */
  renderHit(
    ctx: CanvasRenderingContext2D,
    pixelRatio: number = 1,
    viewport: { scale: number; offsetX: number; offsetY: number } = {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    },
  ): void {
    if (!this.visible() || !this.listening()) return;
    ctx.save();
    this._applyTransform(ctx);
    for (const child of this.children) {
      child.renderHit(ctx, pixelRatio, viewport);
    }
    ctx.restore();
  }

  /** 将节点的变换应用到 canvas context */
  protected _applyTransform(ctx: CanvasRenderingContext2D): void {
    const m = this.getTransform();
    const [a, b, c, d, e, f] = m.toCanvasTransform();
    ctx.transform(a, b, c, d, e, f);
  }

  // ---------------------------------------------------------------------------
  // 边界（合并所有子节点的 AABB）
  // ---------------------------------------------------------------------------

  /**
   * 获取容器的客户端矩形区域，合并所有子节点的 AABB。
   * @returns 包含 x, y, width, height 的矩形对象
   */
  getClientRect(): IRect {
    if (this.children.length === 0) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const child of this.children) {
      const r = child.getClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
      const rx = r.x + r.width;
      const ry = r.y + r.height;
      if (rx > maxX) maxX = rx;
      if (ry > maxY) maxY = ry;
    }
    if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  // ---------------------------------------------------------------------------
  // 销毁（级联）
  // ---------------------------------------------------------------------------

  /**
   * 销毁容器及其所有子节点。
   * 先递归销毁子节点，再清理自身。
   */
  destroy(): void {
    for (const child of [...this.children]) {
      child.destroy();
    }
    this.children.length = 0;
    super.destroy();
  }
}
