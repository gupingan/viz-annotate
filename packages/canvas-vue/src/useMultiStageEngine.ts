import { ref, shallowRef, computed, readonly, provide, type Ref } from 'vue';
import {
  Stage,
  ViewportController,
  SelectionManager,
  AnimationManager,
  type ToolConfig,
  type PointerModeConfig,
  type GroupConfig,
  type KeyBindings,
  type CursorMap,
  type AuxiliaryConfig,
  type SizeValue,
} from '@viz-annotate/canvas-engine';
import type { IInteractionTool } from '@viz-annotate/canvas-engine';

// ---------------------------------------------------------------------------
// Stage 实例数据
// ---------------------------------------------------------------------------

interface StageEntry {
  stage: Stage;
  container: HTMLDivElement;
}

// ---------------------------------------------------------------------------
// 配置接口
// ---------------------------------------------------------------------------

export interface UseMultiStageEngineOptions {
  /** 宽度（默认 '100%'）。支持百分比，相对容器尺寸 */
  width?: SizeValue;
  /** 高度（默认 '100%'）。支持百分比，相对容器尺寸 */
  height?: SizeValue;
  /** 像素比（默认 window.devicePixelRatio） */
  pixelRatio?: number;
  /** 是否绑定输入管理器（默认 true） */
  bindInput?: boolean;
  /** 指针模式（默认 'separated'） */
  pointerMode?: PointerModeConfig;
  /** Group 交互配置 */
  groupConfig?: GroupConfig;
  /** 快捷键覆盖 */
  keyBindings?: KeyBindings;
  /** 光标映射 */
  cursorMap?: CursorMap;
  /** 辅助十字线配置 */
  auxiliary?: AuxiliaryConfig;
  /** 最大缓存 Stage 数（默认 10） */
  maxStages?: number;
  /**
   * Stage 创建回调。用于注册工具、添加图层等初始化操作。
   * 在 Stage 创建并挂载后、switchTo 之前调用。
   */
  onStageCreate?: (id: string, stage: Stage) => void;
}

// ---------------------------------------------------------------------------
// 返回值接口
// ---------------------------------------------------------------------------

export interface UseMultiStageEngineReturn {
  /** 根容器 ref，传给 <MultiStageRenderer> 或自行挂载到 DOM */
  containerRef: Ref<HTMLDivElement | null>;

  // ── 当前活跃状态（响应式） ──
  /** 当前活跃 Stage 的 ID */
  activeStageId: Readonly<Ref<string | null>>;
  /** 当前活跃 Stage 实例 */
  stage: Readonly<Ref<Stage | null>>;
  /** 当前活跃 Stage 的视口控制器 */
  viewport: Readonly<Ref<ViewportController | null>>;
  /** 当前活跃 Stage 的选择管理器 */
  selection: Readonly<Ref<SelectionManager | null>>;
  /** 是否至少有一个 Stage 已创建 */
  ready: Readonly<Ref<boolean>>;
  /** 当前活动工具名称 */
  activeTool: Readonly<Ref<string>>;
  /**
   * 数据版本号。每次 undo/redo/shapeAdd/shapeRemove 等数据变化时递增。
   * 用于驱动 Vue computed 重算 undoInfo 等依赖引擎内部状态的值。
   */
  dataVersion: Readonly<Ref<number>>;

  // ── Stage 生命周期 ──
  /** 创建 Stage 并挂载到根容器（初始隐藏，首次创建自动切换） */
  createStage(id: string): Stage;
  /** 切换到指定 Stage */
  switchTo(id: string): void;
  /** 销毁指定 Stage */
  destroyStage(id: string): void;
  /** 检查 Stage 是否存在 */
  hasStage(id: string): boolean;
  /** 获取所有已创建的 Stage ID */
  getStageIds(): string[];

  // ── 工具管理（作用于当前活跃 Stage） ──
  /** 注册工具到当前活跃 Stage */
  registerTool(name: string, tool: IInteractionTool): void;
  /** 切换当前活跃 Stage 的活动工具 */
  setActiveTool(name: string, config?: ToolConfig): void;

  // ── 便捷方法 ──
  /** 强制重绘当前活跃 Stage */
  render(): void;
}

// ---------------------------------------------------------------------------
// Composable
// ---------------------------------------------------------------------------

/**
 * 多 Stage 管理引擎 — 每张图片拥有独立 Stage，撤销重做完全隔离。
 *
 * 使用方式：
 * ```ts
 * const engine = useMultiStageEngine({
 *   pointerMode: 'coupled',
 *   onStageCreate: (id, stage) => {
 *     stage.getToolManager().register(new PointerTool());
 *   },
 * });
 *
 * // 创建并切换到图片 A
 * engine.createStage('img-A');
 * engine.switchTo('img-A');
 *
 * // template: <MultiStageRenderer :container-ref="engine.containerRef" />
 * ```
 */
export function useMultiStageEngine(
  options: UseMultiStageEngineOptions = {},
): UseMultiStageEngineReturn {
  const {
    width = '100%',
    height = '100%',
    pixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    bindInput = true,
    pointerMode,
    groupConfig,
    keyBindings,
    cursorMap,
    auxiliary,
    maxStages = 10,
    onStageCreate,
  } = options;

  // ── 状态 ──
  const containerRef = ref<HTMLDivElement | null>(null) as Ref<HTMLDivElement | null>;
  const activeStageId = ref<string | null>(null) as Ref<string | null>;
  const stage = shallowRef<Stage | null>(null) as Ref<Stage | null>;
  const viewport = shallowRef<ViewportController | null>(null) as Ref<ViewportController | null>;
  const selection = shallowRef<SelectionManager | null>(null) as Ref<SelectionManager | null>;
  const ready = ref(false);
  const activeTool = ref('pointer');
  /** 每次数据变化递增，驱动 undoInfo computed 重算 */
  const dataVersion = ref(0);

  // ── 内部存储 ──
  const stages = new Map<string, StageEntry>();
  const toolRegistry = new Map<string, IInteractionTool>();

  // ── Provide（子组件可通过 inject 获取当前 viewport） ──
  provide('canvas-viewport', viewport);
  provide('canvas-stage', stage);

  // ---------------------------------------------------------------------------
  // 内部辅助
  // ---------------------------------------------------------------------------

  function _syncToEntry(entry: StageEntry): void {
    // 解绑旧 Stage 的输入（防止键盘快捷键被所有 Stage 响应）
    if (stage.value && stage.value !== entry.stage) {
      stage.value.unbindInput();
      // 移除旧 Stage 的 sceneChange 监听
      stage.value.off('sceneChange', _onSceneChange);
    }

    stage.value = entry.stage;
    viewport.value = entry.stage.viewport;
    selection.value = entry.stage.getSelectionManager();
    ready.value = true;

    // 绑定新 Stage 的输入
    if (bindInput) entry.stage.bindInput();

    // 监听 sceneChange 驱动 dataVersion（排除 hoverChange）
    entry.stage.on('sceneChange', _onSceneChange);

    // 同步已注册的工具到新 Stage
    const tm = entry.stage.getToolManager();
    for (const [name, tool] of toolRegistry) {
      tm.register(tool);
    }
    tm.setActive(activeTool.value);

    // 触发一次 dataVersion 更新
    dataVersion.value++;
  }

  function _onSceneChange(e: any): void {
    const eventData = e?.data;
    if (eventData && eventData.type !== 'hoverChange') {
      dataVersion.value++;
    }
  }

  // ---------------------------------------------------------------------------
  // Stage 生命周期
  // ---------------------------------------------------------------------------

  function createStage(id: string): Stage {
    if (stages.has(id)) return stages.get(id)!.stage;

    const root = containerRef.value;
    if (!root) throw new Error('useMultiStageEngine: containerRef not mounted yet');

    // 创建子容器（绝对定位，填满根容器）
    const childDiv = document.createElement('div');
    childDiv.dataset.stageId = id;
    childDiv.style.cssText = 'position:absolute;inset:0;display:none;';
    root.appendChild(childDiv);

    // 创建 Stage（子容器作为 container）
    const s = new Stage({
      container: childDiv,
      width,
      height,
      pixelRatio,
      pointerMode,
      groupConfig,
      keyBindings,
      cursorMap,
      auxiliary,
    });
    // 注意：不在此处 bindInput，由 switchTo/_syncToEntry 统一管理
    // 确保只有活跃 Stage 接收键盘事件

    const entry: StageEntry = { stage: s, container: childDiv };
    stages.set(id, entry);

    // 用户回调（注册工具等）
    onStageCreate?.(id, s);

    // 首次创建自动切换
    if (!activeStageId.value) {
      switchTo(id);
    }

    return s;
  }

  function switchTo(id: string): void {
    const entry = stages.get(id);
    if (!entry) throw new Error(`Stage "${id}" not found. Call createStage first.`);

    // 隐藏当前
    if (activeStageId.value) {
      const current = stages.get(activeStageId.value);
      if (current) current.container.style.display = 'none';
    }

    // 显示目标
    entry.container.style.display = 'block';
    activeStageId.value = id;

    // 同步响应式状态
    _syncToEntry(entry);

    // 等浏览器完成布局后再更新尺寸并重绘
    requestAnimationFrame(() => {
      const w = entry.container.clientWidth;
      const h = entry.container.clientHeight;
      if (w > 0 && h > 0) {
        entry.stage.width(w);
        entry.stage.height(h);
      }
      entry.stage.draw();
    });
  }

  function destroyStage(id: string): void {
    const entry = stages.get(id);
    if (!entry) return;

    entry.stage.destroy();
    entry.container.remove();
    stages.delete(id);

    // 如果销毁的是当前活跃 Stage，切换到下一个或清空
    if (activeStageId.value === id) {
      const nextId = stages.keys().next().value ?? null;
      if (nextId) {
        switchTo(nextId);
      } else {
        activeStageId.value = null;
        stage.value = null;
        viewport.value = null;
        selection.value = null;
        ready.value = false;
      }
    }
  }

  function hasStage(id: string): boolean {
    return stages.has(id);
  }

  function getStageIds(): string[] {
    return [...stages.keys()];
  }

  // ---------------------------------------------------------------------------
  // 工具管理（作用于当前活跃 Stage）
  // ---------------------------------------------------------------------------

  function registerTool(name: string, tool: IInteractionTool): void {
    toolRegistry.set(name, tool);
    stage.value?.getToolManager().register(tool);
  }

  function setActiveTool(name: string, config?: ToolConfig): void {
    activeTool.value = name;
    stage.value?.getToolManager().setActive(name, config);
    stage.value?.draw();
  }

  // ---------------------------------------------------------------------------
  // 便捷方法
  // ---------------------------------------------------------------------------

  function render(): void {
    stage.value?.draw();
  }

  // ---------------------------------------------------------------------------
  // 返回
  // ---------------------------------------------------------------------------

  return {
    containerRef,
    activeStageId: readonly(activeStageId),
    stage: readonly(stage) as unknown as Readonly<Ref<Stage | null>>,
    viewport: readonly(viewport) as unknown as Readonly<Ref<ViewportController | null>>,
    selection: readonly(selection) as unknown as Readonly<Ref<SelectionManager | null>>,
    ready: readonly(ready),
    activeTool: readonly(activeTool),
    dataVersion: readonly(dataVersion),
    createStage,
    switchTo,
    destroyStage,
    hasStage,
    getStageIds,
    registerTool,
    setActiveTool,
    render,
  };
}
