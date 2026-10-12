/**
 * SceneEvent — 场景事件定义
 *
 * 统一的场景事件类型系统。分两类：
 *
 * **数据变化事件**（触发持久化）：
 * shapeAdd / shapeRemove / shapeChange / group / ungroup /
 * zIndexChange / vertexAdd / vertexRemove / undo / redo
 *
 * **交互状态事件**（UI 响应）：
 * hoverChange — hover 状态变化（形状/resize handle/旋转 handle/顶点）
 * vertexSelect — 顶点选中状态变化（画布上那个红色选中点）
 *
 * 上层通过 `stage.on('sceneChange', handler)` 统一监听，
 * 通过 `e.data` 获取具体事件详情。
 *
 * @example
 * ```ts
 * // 持久化：任何数据变化触发保存
 * stage.on('sceneChange', (e) => {
 *   const data = e.data as SceneEvent;
 *   if (data.type !== 'hoverChange') saveToDisk();
 * });
 *
 * // UI：hover 提示
 * stage.on('sceneChange', (e) => {
 *   const data = e.data as SceneEvent;
 *   if (data.type === 'hoverChange' && data.detail.vertexIndex >= 0) {
 *     showVertexTooltip(data.detail.shapeId, data.detail.vertexIndex);
 *   }
 * });
 * ```
 */

// ── 数据变化事件类型 ──

/** 数据变化事件类型（触发持久化） */
export type DataEventType =
  | 'shapeAdd'
  | 'shapeRemove'
  | 'shapeChange'
  | 'group'
  | 'ungroup'
  | 'zIndexChange'
  | 'vertexAdd'
  | 'vertexRemove'
  | 'undo'
  | 'redo';

/** 交互状态事件类型 */
export type InteractionEventType = 'hoverChange' | 'vertexSelect';

/** 所有场景事件类型 */
export type SceneEventType = DataEventType | InteractionEventType;

// ── 事件数据 ──

/** hover 状态变化详情 */
export interface HoverChangeDetail {
  /** 当前 hover 的形状 ID（null = 无 hover） */
  shapeId: string | null;
  /** 当前 hover 的 resize handle 方向（null = 不在 handle 上） */
  handleDirection: string | null;
  /** 当前 hover 的旋转 handle（false = 不在旋转 handle 上） */
  rotateHandle: boolean;
  /** 当前 hover 的顶点索引（-1 = 不在顶点上） */
  vertexIndex: number;
}

/**
 * 顶点选中状态变化详情。
 *
 * 画布上那个红色高亮的顶点是 `VertexEditor` 的内部状态，选中/取消时本来不发任何事件，
 * 上层拿不到。补这条交互事件它才可观察 —— 面板要「跳到画布选中的那个顶点」就得靠它。
 */
export interface VertexSelectDetail {
  /** 当前选中顶点的形状 ID（null = 无选中） */
  shapeId: string | null;
  /** 当前选中的顶点索引（-1 = 无选中） */
  vertexIndex: number;
}

/**
 * 场景事件联合类型
 *
 * 通过 `type` 字段区分，`detail` 携带对应数据。
 */
export type SceneEvent =
  | { type: 'shapeAdd'; detail: { shapeIds: string[] } }
  | { type: 'shapeRemove'; detail: { shapeIds: string[] } }
  | {
      type: 'shapeChange';
      detail: { shapeIds: string[]; changeType: 'move' | 'resize' | 'rotate' | 'vertexEdit' };
    }
  | { type: 'group'; detail: { groupId: string; childIds: string[] } }
  | { type: 'ungroup'; detail: { groupId: string; childIds: string[] } }
  | { type: 'zIndexChange'; detail: { shapeIds: string[] } }
  | { type: 'vertexAdd'; detail: { shapeId: string; index: number } }
  | { type: 'vertexRemove'; detail: { shapeId: string; index: number } }
  | { type: 'undo'; detail: { commandName: string } }
  | { type: 'redo'; detail: { commandName: string } }
  | { type: 'hoverChange'; detail: HoverChangeDetail }
  | { type: 'vertexSelect'; detail: VertexSelectDetail };
