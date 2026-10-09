// ============================================================================
// @viz-annotate/canvas-vue — 入口
// ============================================================================

// 单 Stage（向后兼容）
export {
  useCanvasEngine,
  type UseCanvasEngineOptions,
  type UseCanvasEngineReturn,
} from './useCanvasEngine';
export { default as CanvasRenderer } from './CanvasRenderer.vue';

// 标尺（两种渲染器共用一套配置与坐标计算）
export {
  RULER_INDICATOR_COLOR,
  RULER_LINE_COLOR,
  resolveTickStep,
  type RulerConfig,
  type RulerIndicatorConfig,
  type RulerMark,
  type RulerMarks,
  type RulerStep,
  type RulerViewportState,
} from './ruler';

// 多 Stage（多图片标注场景）
export {
  useMultiStageEngine,
  type UseMultiStageEngineOptions,
  type UseMultiStageEngineReturn,
} from './useMultiStageEngine';
export { default as MultiStageRenderer } from './MultiStageRenderer.vue';
