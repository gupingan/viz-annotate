/**
 * @viz-annotate/canvas-engine — 入口
 */

// 公共类型
export * from './types';

// 数学库
export { Vector2 } from './math/Vector2';
export { Matrix3 } from './math/Matrix3';

// 工具函数
export {
  // 几何
  pointToSegmentDistance,
  pointToSegmentProjection,
  pointInPolygon,
  pointToPolygonEdgeDistance,
  SegmentBVH,
  hitTestPolygon,
  computeAABB,
  hitTestRect,
  obbFromPoints,
  obbToPoints,
  obbCenter,
  minAreaRect,
  hitTestPoint,
  hitTestLine,
  angleBetween,
  type ObbParams,
  // 颜色
  rgbaToHex,
  getAlpha,
  hexToRgba,
  colorWithAlpha,
  isLightColor,
  numberToColorKey,
  colorKeyToNumber,
  // ID
  nextInstanceId,
  nextColorKey,
} from './utils';

// 画布
export { CanvasManager } from './canvas/CanvasManager';

// 动画系统
export { AnimationManager } from './animation/AnimationManager';
export { Animation, type AnimationState } from './animation/Animation';
export * as Easings from './animation/Easings';

// 输入管理
export { InputManager } from './input/InputManager';

// 视口控制
export { ViewportController } from './interaction/ViewportController';

// 命中测试
export { HitTestManager } from './hittest/HitTestManager';

// 工具系统
export { SelectionManager } from './interaction/SelectionManager';
export type { SelectionChange } from './interaction/SelectionManager';
export { ResizeHandleManager } from './interaction/ResizeHandleManager';
export { DEFAULT_AUXILIARY } from './interaction/Auxiliary';
export { ToolManager } from './interaction/ToolManager';
export { PointerMode } from './interaction/PointerMode';
export { KeyboardShortcutManager } from './interaction/KeyboardShortcutManager';
export type {
  ShortcutAction,
  ShortcutActionInfo,
  KeyboardScope,
} from './interaction/KeyboardShortcutManager';
export { CursorManager, handleCursorContext } from './interaction/CursorManager';
export type { CursorContext, CursorDef, CursorMap } from './interaction/CursorManager';
export { HANDLE_TO_HOVER_CONTEXT, HANDLE_TO_RESIZING_CONTEXT } from './interaction/CursorManager';
export { Auxiliary } from './interaction/Auxiliary';
export type { AuxiliaryConfig } from './interaction/Auxiliary';
// 场景事件
export type {
  SceneEvent,
  SceneEventType,
  DataEventType,
  InteractionEventType,
  HoverChangeDetail,
} from './interaction/SceneEvent';

// 序列化
export { ShapeSerializer } from './serialization/ShapeSerializer';
export type {
  SerializedShape,
  SerializedScene,
  ShapeFactory,
} from './serialization/ShapeSerializer';
export { registerDefaultTypes } from './serialization/registerDefaultTypes';
export { UndoRedoManager } from './interaction/UndoRedoManager';
export { ClipboardManager } from './interaction/ClipboardManager';
export type { Command } from './interaction/commands/Command';
export { BatchCommand } from './interaction/commands/Command';
export { PatchCommand } from './interaction/commands/PatchCommand';
export { MoveShapeCommand } from './interaction/commands/MoveShapeCommand';
export { ResizeShapeCommand } from './interaction/commands/ResizeShapeCommand';
export { RotateShapeCommand } from './interaction/commands/RotateShapeCommand';
export { EditVertexCommand } from './interaction/commands/EditVertexCommand';
export { AddShapeCommand } from './interaction/commands/AddShapeCommand';
export { RemoveShapeCommand } from './interaction/commands/RemoveShapeCommand';
export { GroupCommand } from './interaction/commands/GroupCommand';
export { UngroupCommand } from './interaction/commands/UngroupCommand';
export { DeleteVertexCommand } from './interaction/commands/DeleteVertexCommand';
export { InsertVertexCommand } from './interaction/commands/InsertVertexCommand';
export { CycleVisibilityCommand } from './interaction/commands/CycleVisibilityCommand';
export { KeypointCommand } from './interaction/commands/KeypointCommand';
export type {
  IInteractionTool,
  ToolContext,
  ToolEvent,
  ToolConfig,
  ToolOptions,
} from './interaction/types';
export { PointerTool } from './interaction/tools/PointerTool';
export { RectTool } from './interaction/tools/RectTool';
export { PointTool } from './interaction/tools/PointTool';
export { LineTool } from './interaction/tools/LineTool';
export { CircleTool } from './interaction/tools/CircleTool';
export { EllipseTool } from './interaction/tools/EllipseTool';
export { PolygonTool } from './interaction/tools/PolygonTool';
export { FixedRectTool, type AnchorType } from './interaction/tools/FixedRectTool';
export { OBBTool } from './interaction/tools/OBBTool';
export { FixedOBBTool } from './interaction/tools/FixedOBBTool';
export { LineOBBTool, type AxisPosition } from './interaction/tools/LineOBBTool';
export { PoseRectTool } from './interaction/tools/PoseRectTool';
export { OrderTool } from './interaction/tools/OrderTool';
export { TextTool } from './interaction/tools/TextTool';
export { AlignmentManager, type AlignMode } from './interaction/AlignmentManager';
export {
  SnapManager,
  type SnapConfig,
  type SnapResult,
  type SnapGuide,
} from './interaction/SnapManager';
export { drawGrid, type GridOptions } from './canvas/grid';

// 场景图核心
export { Node } from './core/Node';
export { Container } from './core/Container';
export { Stage } from './core/Stage';
export { Layer } from './core/Layer';
export { Group, isInsideGroup, selectionUnitOf } from './core/Group';

// 形状系统
export { Shape } from './shapes/Shape';
export { Rect } from './shapes/Rect';
export { Polygon } from './shapes/Polygon';
export { Line } from './shapes/Line';
export { Point } from './shapes/Point';
export { Circle } from './shapes/Circle';
export { Ellipse } from './shapes/Ellipse';
export { Text } from './shapes/Text';
export { OBB } from './shapes/OBB';
export { NumberBadge } from './shapes/NumberBadge';
export { BackgroundImage } from './shapes/BackgroundImage';
export { ShapeRegistry, defaultRegistry, type ShapeConstructor } from './shapes/ShapeRegistry';
