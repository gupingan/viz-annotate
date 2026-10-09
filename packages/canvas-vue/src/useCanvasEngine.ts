import { ref, shallowRef, computed, onUnmounted, readonly, provide, type Ref } from 'vue';
import {
  Stage,
  ViewportController,
  SelectionManager,
  ToolManager,
  AnimationManager,
  type ToolName,
  type ToolConfig,
  type PointerModeConfig,
  type GroupConfig,
  type KeyBindings,
  type CursorMap,
  type AuxiliaryConfig,
  type SizeValue,
} from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// 配置接口
// ---------------------------------------------------------------------------

/** 视口状态的响应式快照（与 `ViewportController.getState()` 同形） */
export interface ViewportState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface UseCanvasEngineOptions {
  /** 初始宽度（默认 '100%'，填满容器）。支持 "100%" 等百分比字符串（相对容器） */
  width?: SizeValue;
  /** 初始高度（默认 '100%'，填满容器）。支持 "100%" 等百分比字符串（相对容器） */
  height?: SizeValue;
  /** 像素比（默认 window.devicePixelRatio） */
  pixelRatio?: number;
  /** 是否绑定输入管理器（滚轮缩放、工具事件等）。默认 true。直接绘制模式可设为 false。 */
  bindInput?: boolean;
  /** 指针模式（默认 'separated'）。'coupled' 所有工具共享右键指针能力。 */
  pointerMode?: PointerModeConfig;
  /** Group 交互配置（默认 { enabled: true }）。enabled=false 禁用 Ctrl+G 组合。 */
  groupConfig?: GroupConfig;
  /** 快捷键配置（合并到默认绑定） */
  keyBindings?: KeyBindings;
  /** 光标映射（覆盖默认上下文光标） */
  cursorMap?: CursorMap;
  /** 辅助十字线配置 */
  auxiliary?: AuxiliaryConfig;
  /** resize 锚点尺寸（像素，默认 6） */
  resizeHandleSize?: number;
  /** 类名角标基准字号（屏幕像素，默认 12） */
  labelFontSize?: number;
}

// ---------------------------------------------------------------------------
// 返回值接口
// ---------------------------------------------------------------------------

export interface UseCanvasEngineReturn {
  /** 引擎 Stage 实例 */
  stage: Readonly<Ref<Stage | null>>;
  /** 视口控制器 */
  viewport: Readonly<Ref<ViewportController | null>>;
  /** 选择管理器 */
  selection: Readonly<Ref<SelectionManager | null>>;
  /** 当前是否已初始化 */
  ready: Readonly<Ref<boolean>>;
  /** 当前活动工具名称 */
  activeTool: Readonly<Ref<string>>;
  /**
   * 视口状态的响应式投影。视口不是响应式对象，模板里读 `viewport.value.getState()`
   * 不会因缩放/平移而重渲染，请改读这个。
   */
  viewportState: Readonly<Ref<ViewportState>>;
  /** 动画管理器 */
  animation: Readonly<Ref<AnimationManager | null>>;

  /**
   * 初始化引擎（在容器 DOM 元素就绪后调用）。
   * 由 <CanvasRenderer @ready="engine.init" /> 触发。
   * Stage 在容器内创建自己的 canvas。
   */
  init: (container: HTMLDivElement) => void;
  /** 注册工具（在 init 后调用） */
  registerTool: (name: string, tool: any) => void;
  /** 切换活动工具 */
  setActiveTool: (name: string, config?: ToolConfig) => void;
  /** 强制重绘 */
  render: () => void;
  /** 设置画布尺寸 */
  setSize: (width: number, height: number) => void;
  /** 获取当前主画布元素 */
  getCanvas: () => HTMLCanvasElement | null;
}

// ---------------------------------------------------------------------------
// Composable
// ---------------------------------------------------------------------------

/**
 * Vue 桥接层 — 将 canvas-engine 核心能力接入 Vue 响应式系统。
 *
 * 使用方式：
 * ```ts
 * const engine = useCanvasEngine({ width: 800, height: 600 });
 * // template: <CanvasRenderer @canvas-ready="engine.init" />
 * // 注册工具
 * engine.registerTool('pointer', new PointerTool());
 * engine.setActiveTool('pointer');
 * ```
 */
export function useCanvasEngine(options: UseCanvasEngineOptions = {}): UseCanvasEngineReturn {
  const {
    width = '100%',
    height = '100%',
    pixelRatio = window.devicePixelRatio,
    bindInput = true,
    pointerMode,
    groupConfig,
    keyBindings,
    cursorMap,
    auxiliary,
    resizeHandleSize,
    labelFontSize,
  } = options;

  const stage = shallowRef<Stage | null>(null) as Ref<Stage | null>;
  const viewport = shallowRef<ViewportController | null>(null) as Ref<ViewportController | null>;
  const selection = shallowRef<SelectionManager | null>(null) as Ref<SelectionManager | null>;
  const ready = ref(false);
  const activeTool = ref('pointer');

  /**
   * 视口状态的响应式投影。
   *
   * `ViewportController` 是普通类、不是响应式对象，模板里读 `getState().scale`
   * 只会追踪到 `viewport` 这个 shallowRef（init 之后再也不变），
   * 于是滚轮缩放改了 scale 也不会重渲染 —— 得等别的 ref 变化才顺带刷出来，
   * 表现就是缩放率读数卡住、鼠标一动才跳。
   *
   * `ViewportController.onChange` 是**单槽**回调，这里由 useCanvasEngine 接管；
   * 需要感知视口变化就读这个 ref，不要再覆盖 onChange。
   */
  const viewportState = ref<ViewportState>({ scale: 1, offsetX: 0, offsetY: 0 });

  /** 状态没变就别换对象：每帧都换会让依赖它的计算/列表整段重算 */
  function syncViewportState(): void {
    const vp = viewport.value;
    if (!vp) return;
    const s = vp.getState();
    const cur = viewportState.value;
    if (s.scale !== cur.scale || s.offsetX !== cur.offsetX || s.offsetY !== cur.offsetY) {
      viewportState.value = s;
    }
  }

  // setup 阶段 provide（ref 初始为 null，init 后自动更新）
  provide('canvas-viewport', viewport);
  provide('canvas-stage', stage);

  let containerEl: HTMLDivElement | null = null;

  // ---------------------------------------------------------------------------
  // 初始化
  // ---------------------------------------------------------------------------

  function init(container: HTMLDivElement) {
    containerEl = container;

    const s = new Stage({
      container,
      width,
      height,
      pixelRatio,
      pointerMode,
      groupConfig,
      keyBindings,
      cursorMap,
      auxiliary,
      resizeHandleSize,
      labelFontSize,
    });
    if (bindInput) s.bindInput();

    stage.value = s;
    viewport.value = s.viewport;
    selection.value = s.getSelectionManager();
    // 接管单槽 onChange：视口一变就把状态投影进 viewportState
    s.viewport.onChange = syncViewportState;
    syncViewportState();
    ready.value = true;

    s.draw();
  }

  // ---------------------------------------------------------------------------
  // 工具管理
  // ---------------------------------------------------------------------------

  function registerTool(name: string, tool: any): void {
    stage.value?.getToolManager().register(tool);
  }

  function setActiveTool(name: string, config?: ToolConfig): void {
    stage.value?.getToolManager().setActive(name, config);
    activeTool.value = name;
    stage.value?.draw();
  }

  // ---------------------------------------------------------------------------
  // 清理
  // ---------------------------------------------------------------------------

  onUnmounted(() => {
    stage.value?.destroy();
    stage.value = null;
    viewport.value = null;
    selection.value = null;
    containerEl = null;
    ready.value = false;
  });

  // ---------------------------------------------------------------------------
  // 操作方法
  // ---------------------------------------------------------------------------

  function render() {
    stage.value?.draw();
  }

  function setSize(w: number, h: number) {
    stage.value?.width(w);
    stage.value?.height(h);
    stage.value?.draw();
  }

  function getCanvas(): HTMLCanvasElement | null {
    return (stage.value?.sceneCanvas?.element as HTMLCanvasElement) ?? null;
  }

  // ---------------------------------------------------------------------------
  // 返回
  // ---------------------------------------------------------------------------

  return {
    stage: stage as unknown as Readonly<Ref<Stage | null>>,
    viewport: viewport as unknown as Readonly<Ref<ViewportController | null>>,
    selection: selection as unknown as Readonly<Ref<SelectionManager | null>>,
    animation: computed(() => stage.value?.animation ?? null) as unknown as Readonly<
      Ref<AnimationManager | null>
    >,
    ready: readonly(ready),
    activeTool: readonly(activeTool),
    viewportState: readonly(viewportState),
    init,
    registerTool,
    setActiveTool,
    render,
    setSize,
    getCanvas,
  };
}
