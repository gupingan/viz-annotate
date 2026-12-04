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
- **337 项单元测试**
- **导出 `DEFAULT_AUXILIARY`**：十字辅助线的默认配置此前只在包内。宿主要给空值兜底就得自己抄一份颜色，抄出来的那份会跟引擎默认值漂开

#### 变更

- **边界取值改名**：`Node.getClientRect()` → `getWorldAABB()`，`Stage.getClientRect()` → `getCanvasRect()`。旧名照 Konva 的说法指客户端坐标，实际给的是世界坐标，且各形状并不统一：`Line` / `Polygon` 逐点过绝对变换，其余只取绝对位置加本地尺寸，所以带角度的 Rect 返回未旋转的框、`Point` 不乘 scale。行为不变，名字不再承诺没做的事，也不留旧名别名
- **resize 锚点命中只剩一处**：删掉 `ToolManager.handleSize`。它与 `PointerMode.handleSize` 同名，注释写世界坐标单位，实际没有任何读取方；生效的一直是后者，按屏幕像素除以 viewport scale 算，默认 6

#### 修复

- **锁定组的序列化**：`Group.toJSON()` 此前不落 `locked` 与 `listening`，工厂也不读回，锁定的 pose 组存盘重载后就是未锁定，能被取消组合
- **OBB resize 角点的光标方向**：四个角过去共用同一个方向的箭头。OBB 的角点位置是 `p0`–`p3`，查不到方向表，只能落到无方向兜底。现在 resize 策略按形状朝向给每个角标注方向，光标随 OBB 旋转在两组对角箭头之间切换

### canvas-vue

#### 新增

- **CanvasRenderer 组件**：引擎画布容器，`@ready` 事件传出容器元素
- **useCanvasEngine**：核心组合式函数，管理 Stage 生命周期
- **useCanvasViewport**：视口状态响应式绑定（scale/offsetX/offsetY）
- **useCanvasEvents**：SceneEvent 便捷监听
- **useCanvasInteraction**：工具管理 + 组合式声明
- **RulerConfig**：可选标尺配置（size/step/background/fontSize/color 等）
- **provide/inject**：自动 provide `canvas-viewport` 和 `canvas-stage`

### ui 组件库

#### 变更

- **按钮的悬停曲线**：`buttonVariants` 基线原本是 `transition-all ... ease-spring`，一条
  timing-function 管所有属性，弹簧曲线越过终点再落回，透明跳到 `bg-hover` 的过程中明度先
  冲到 0.296 才回 0.27，看着像闪一下。基线换成 `ease-standard`，弹簧只留在 `active:`，
  按下的位移与缩放仍要回弹，颜色不再过冲
- **`ToggleGroup`** 不再把 `spacing` 透传给 reka-ui 根节点，该属性原本会作为未知属性落在
  DOM 上。组内条目仍通过 provide 拿到间距

### 文档站

- VitePress 文档站（`apps/engine-docs`），15 个页面
- 自定义 Indigo 主题配色
- `llms.txt` / `llms-full.txt` 大模型文档入口
- 14 个 Demo 页面（基础、工具、多边形、交互、标点、OBB、位姿、分类、分组、自定义工具、布局、导出、事件、性能基准）
