/**
 * CursorManager — 交互上下文光标系统
 *
 * 职责：
 * 1. 管理交互上下文 → 光标映射
 * 2. 合并 PointerMode 上下文和工具上下文，按优先级取最高
 * 3. 应用到 canvas 元素
 * 4. 支持 CSS 内置光标和 SVG/图片自定义光标
 *
 * 上下文共 19 种：基础 11 种 + 8 种方向性 resize handle。
 */

import type { HandleCursorDir, HandlePosition } from '../types';

// ── 基础上下文（无方向信息） ──
type CursorContextBase =
  | 'idle' // 工具激活，无交互
  | 'drawing' // 正在绘制形状
  | 'hover-shape' // 悬浮在可交互形状上
  | 'hover-handle' // 悬浮在 resize handle 上（方向未知时的回退上下文）
  | 'hover-rotate' // 悬浮在旋转 handle 上
  | 'hover-vertex' // 悬浮在多边形顶点上
  | 'dragging' // 拖拽移动形状中
  | 'resizing' // 调整大小中（方向未知时的回退上下文）
  | 'rotating' // 旋转中
  | 'box-selecting' // 框选中
  | 'panning'; // 平移画布中

// ── 方向性 resize handle 上下文（hover 阶段） ──
type ResizeHandleHoverContext =
  | 'hover-handle-nw' // 西北（左上）
  | 'hover-handle-n' // 北（上）
  | 'hover-handle-ne' // 东北（右上）
  | 'hover-handle-e' // 东（右）
  | 'hover-handle-se' // 东南（右下）
  | 'hover-handle-s' // 南（下）
  | 'hover-handle-sw' // 西南（左下）
  | 'hover-handle-w'; // 西（左）

// ── 方向性 resize handle 上下文（actively resizing） ──
type ResizeHandleActiveContext =
  | 'resizing-nw'
  | 'resizing-n'
  | 'resizing-ne'
  | 'resizing-e'
  | 'resizing-se'
  | 'resizing-s'
  | 'resizing-sw'
  | 'resizing-w';

/** 交互上下文枚举（19 种） */
export type CursorContext =
  CursorContextBase | ResizeHandleHoverContext | ResizeHandleActiveContext;

/** Handle 方向 → hover 上下文的映射（供 PointerMode 使用） */
export const HANDLE_TO_HOVER_CONTEXT: Record<string, ResizeHandleHoverContext> = {
  tl: 'hover-handle-nw',
  tc: 'hover-handle-n',
  tr: 'hover-handle-ne',
  ml: 'hover-handle-w',
  mr: 'hover-handle-e',
  bl: 'hover-handle-sw',
  bc: 'hover-handle-s',
  br: 'hover-handle-se',
  // 兼容短名
  nw: 'hover-handle-nw',
  n: 'hover-handle-n',
  ne: 'hover-handle-ne',
  e: 'hover-handle-e',
  se: 'hover-handle-se',
  s: 'hover-handle-s',
  sw: 'hover-handle-sw',
  w: 'hover-handle-w',
};

/** Handle 方向 → active resizing 上下文的映射 */
export const HANDLE_TO_RESIZING_CONTEXT: Record<string, ResizeHandleActiveContext> = {
  tl: 'resizing-nw',
  tc: 'resizing-n',
  tr: 'resizing-ne',
  ml: 'resizing-w',
  mr: 'resizing-e',
  bl: 'resizing-sw',
  bc: 'resizing-s',
  br: 'resizing-se',
  // 兼容短名
  nw: 'resizing-nw',
  n: 'resizing-n',
  ne: 'resizing-ne',
  e: 'resizing-e',
  se: 'resizing-se',
  s: 'resizing-s',
  sw: 'resizing-sw',
  w: 'resizing-w',
};

/**
 * 解析 handle 的方向性光标上下文。
 *
 * handle 自带方向（OBB 角点随形状旋转）时按 `dir` 取，否则按 handle 位置查表，
 * 两者都查不到时取无方向的回退上下文。HandleCursorDir 的 8 个值与位置表里的短名
 * （nw/n/ne/…）同形，所以两张方向表共用一份方向项，不需要第二份映射。
 * @param phase hover 还是 actively resizing
 * @param pos handle 位置标识
 * @param dir handle 自带的方向提示（可选）
 * @returns 对应阶段的方向性光标上下文
 */
export function handleCursorContext(
  phase: 'hover' | 'resizing',
  pos: HandlePosition,
  dir?: HandleCursorDir,
): CursorContext {
  const map: Record<string, CursorContext> =
    phase === 'hover' ? HANDLE_TO_HOVER_CONTEXT : HANDLE_TO_RESIZING_CONTEXT;
  return (
    (dir ? map[dir] : undefined) ?? map[pos] ?? (phase === 'hover' ? 'hover-handle' : 'resizing')
  );
}

/** 光标定义：CSS 关键字 或 SVG/图片光标 */
export type CursorDef =
  | string // CSS 内置关键字
  | { url: string; fallback: string; hotspot?: [number, number] }; // SVG/图片

/** 光标映射：上下文 → 光标定义 */
export type CursorMap = Partial<Record<CursorContext, CursorDef>>;

/** 上下文优先级（数值越大越优先） */
const CONTEXT_PRIORITY: Record<CursorContext, number> = {
  idle: 0,
  drawing: 1,
  'hover-shape': 2,
  'hover-vertex': 3,
  'hover-rotate': 4,
  // 方向性 hover handle 共享同一优先级（比 hover-shape 高，比 dragging 低）
  'hover-handle': 5,
  'hover-handle-nw': 5,
  'hover-handle-n': 5,
  'hover-handle-ne': 5,
  'hover-handle-e': 5,
  'hover-handle-se': 5,
  'hover-handle-s': 5,
  'hover-handle-sw': 5,
  'hover-handle-w': 5,
  dragging: 6,
  // 方向性 resizing 共享同一优先级（比 hover 高）
  resizing: 7,
  'resizing-nw': 7,
  'resizing-n': 7,
  'resizing-ne': 7,
  'resizing-e': 7,
  'resizing-se': 7,
  'resizing-s': 7,
  'resizing-sw': 7,
  'resizing-w': 7,
  rotating: 8,
  'box-selecting': 9,
  panning: 10,
};

/** 默认光标映射 */
const DEFAULT_CURSORS: Record<CursorContext, CursorDef> = {
  idle: 'default',
  drawing: 'crosshair',
  'hover-shape': 'pointer',
  'hover-handle': 'nwse-resize', // 方向未知时的回退上下文
  'hover-rotate': 'grab',
  'hover-vertex': 'move',
  dragging: 'move',
  resizing: 'nwse-resize', // 方向未知时的回退上下文
  rotating: 'grabbing',
  'box-selecting': 'crosshair',
  panning: 'grabbing',

  // ── 方向性 resize handle（hover） ──
  'hover-handle-nw': 'nwse-resize',
  'hover-handle-n': 'ns-resize',
  'hover-handle-ne': 'nesw-resize',
  'hover-handle-e': 'ew-resize',
  'hover-handle-se': 'nwse-resize',
  'hover-handle-s': 'ns-resize',
  'hover-handle-sw': 'nesw-resize',
  'hover-handle-w': 'ew-resize',

  // ── 方向性 resize handle（actively resizing） ──
  'resizing-nw': 'nwse-resize',
  'resizing-n': 'ns-resize',
  'resizing-ne': 'nesw-resize',
  'resizing-e': 'ew-resize',
  'resizing-se': 'nwse-resize',
  'resizing-s': 'ns-resize',
  'resizing-sw': 'nesw-resize',
  'resizing-w': 'ew-resize',
};

export class CursorManager {
  /** 用户配置的光标映射（覆盖默认） */
  private _userMap: CursorMap = {};
  /** 当前 PointerMode 上下文 */
  private _pointerContext: CursorContext = 'idle';
  /** 当前工具上下文 */
  private _toolContext: CursorContext = 'idle';

  /** 当前生效的上下文（优先级合并后） */
  get activeContext(): CursorContext {
    const pPri = CONTEXT_PRIORITY[this._pointerContext];
    const tPri = CONTEXT_PRIORITY[this._toolContext];
    return pPri >= tPri ? this._pointerContext : this._toolContext;
  }
  /** 上一次应用的光标字符串（避免重复设置 DOM） */
  private _lastApplied = '';

  // -------------------------------------------------------------------------
  // 公共 API
  // -------------------------------------------------------------------------

  /** 设置光标映射（合并到现有映射） */
  setCursorMap(map: CursorMap): void {
    Object.assign(this._userMap, map);
  }

  /**
   * 获取当前用户配置的光标映射副本（调试用）
   * @returns 光标映射的浅拷贝
   */
  getCursorMap(): CursorMap {
    return { ...this._userMap };
  }

  /**
   * 恢复默认光标映射（清空用户自定义配置）
   */
  resetCursorMap(): void {
    this._userMap = {};
  }

  // -------------------------------------------------------------------------
  // 内部 API（ToolManager / PointerMode 调用）
  // -------------------------------------------------------------------------

  /** 设置 PointerMode 当前上下文（由 PointerMode 调用） */
  setPointerContext(ctx: CursorContext): void {
    this._pointerContext = ctx;
  }

  /** 设置工具当前上下文（由 ToolManager / 工具调用） */
  setToolContext(ctx: CursorContext): void {
    this._toolContext = ctx;
  }

  /**
   * 应用当前光标到 canvas。
   * 按优先级取最高级上下文，查找光标定义，设置 canvas.style.cursor。
   */
  applyToCanvas(canvas: HTMLCanvasElement): void {
    // 取优先级最高的上下文
    const pPri = CONTEXT_PRIORITY[this._pointerContext];
    const tPri = CONTEXT_PRIORITY[this._toolContext];
    const finalCtx = pPri >= tPri ? this._pointerContext : this._toolContext;

    // 查找光标：用户配置 > 默认
    const cursor = this._userMap[finalCtx] ?? DEFAULT_CURSORS[finalCtx];
    const cssValue = this._toCss(cursor);

    if (cssValue !== this._lastApplied) {
      canvas.style.cursor = cssValue;
      this._lastApplied = cssValue;
    }
  }

  /**
   * 重置所有上下文为 idle（每帧/每次事件开始时调用）
   */
  resetContext(): void {
    this._pointerContext = 'idle';
    this._toolContext = 'idle';
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  /** 将 CursorDef 转为 CSS cursor 值 */
  private _toCss(cursor: CursorDef): string {
    if (typeof cursor === 'string') return cursor;
    const hotspot = cursor.hotspot ? ` ${cursor.hotspot[0]} ${cursor.hotspot[1]}` : '';
    // 必须加引号：data URL 里几乎必然带括号（SVG 的 transform="translate(10 7)"），
    // 未加引号的 url() 词法会在第一个 ) 处收尾，整条 cursor 声明直接非法
    return `url("${cursor.url}")${hotspot}, ${cursor.fallback}`;
  }
}
