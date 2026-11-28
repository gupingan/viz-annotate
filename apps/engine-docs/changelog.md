<p align="center">
  <img src="/icon.png" alt="viz-annotate logo" width="128" />
</p>

# 更新日志

所有重要变更都记录在此文件。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)。

## [Unreleased]

### canvas-engine

#### 新增

- **场景图**：Node → Shape → Container 继承链，Stage / Layer / Group 三层结构
- **形状系统**：Rect、Circle、Ellipse、Polygon、Line、Point、Text、OBB、NumberBadge、Group 共 10 种形状
- **交互工具**：PointerTool、RectTool、CircleTool、EllipseTool、PolygonTool、LineTool、PointTool、OBBTool、TextTool、FixedRectTool、FixedOBBTool、LineOBBTool、PoseRectTool、OrderTool 共 14 种内置工具
- **自定义工具**：实现 `IInteractionTool` 接口即可扩展，支持 `keyBindings` 快捷键绑定（函数或字符串动作名）
- **撤销重做**：Command Pattern，11 种命令类型（Move/Resize/Rotate/EditVertex/Add/Remove/Group/Ungroup/InsertVertex/DeleteVertex/Batch），自动检测形状创建
- **视口控制**：缩放（Ctrl+滚轮）、平移（中键/Space+左键）、自适应（Ctrl+0）、100%（Ctrl+9）
- **对齐与分布**：AlignmentManager，8 种模式（left/center/right/top/middle/bottom/distribute-h/distribute-v）
- **吸附系统**：SnapManager，网格吸附 + 形状边缘吸附，实时参考线
- **网格绘制**：`drawGrid()` 工具函数，支持细线/粗线/HiDPI
- **序列化**：ShapeSerializer 注册表模式，JSON round-trip，`registerDefaultTypes()` 注册所有内置类型
- **图片导出**：`stage.toDataURL()` / `stage.toBlob()`，自动处理 HiDPI，支持区域裁剪
- **后渲染钩子**：`stage.postRender` 回调，用于网格/标尺/叠加层
- **事件系统**：11 种 SceneEvent + 36 种 DOM 事件自动代理
- **辅助功能**：十字辅助线（Auxiliary）、光标管理（CursorManager）、剪贴板（ClipboardManager）
- **动画系统**：AnimationManager + Easings 缓动函数
- **几何工具**：SegmentBVH 加速、OBB 计算、pointInPolygon 等
- **336 项单元测试**
- **导出 `DEFAULT_AUXILIARY`**：十字辅助线的默认配置此前只在包内。宿主要给空值兜底就得自己抄一份颜色，抄出来的那份会跟引擎默认值漂开

#### 修复

- **OBB resize 角点的光标方向**：四个角过去共用同一个方向的箭头——OBB 的角点位置是 `p0`–`p3`，查不到方向表，只能落到无方向兜底。现在 resize 策略按形状朝向给每个角标注方向，光标随 OBB 旋转在两组对角箭头之间切换

### canvas-vue

#### 新增

- **CanvasRenderer 组件**：引擎画布容器，`@ready` 事件传出容器元素
- **useCanvasEngine**：核心组合式函数，管理 Stage 生命周期
- **useCanvasViewport**：视口状态响应式绑定（scale/offsetX/offsetY）
- **useCanvasEvents**：SceneEvent 便捷监听
- **useCanvasInteraction**：工具管理 + 组合式声明
- **RulerConfig**：可选标尺配置（size/step/background/fontSize/color 等）
- **provide/inject**：自动 provide `canvas-viewport` 和 `canvas-stage`

### 文档站

- VitePress 文档站（`apps/engine-docs`），15 个页面
- 自定义 Indigo 主题配色
- `llms.txt` / `llms-full.txt` 大模型文档入口
- 13 个 Demo 页面（基础、工具、多边形、交互、标点、OBB、位姿、分类、分组、自定义工具、布局、导出、事件）
