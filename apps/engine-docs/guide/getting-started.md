# 快速开始

## 安装

::: code-group

```bash [npm]
npm install @viz-annotate/canvas-engine
```

```bash [pnpm]
pnpm add @viz-annotate/canvas-engine
```

:::

## 第一个画布

```ts
import { Stage, Layer, Rect, Circle, PointerTool, RectTool } from '@viz-annotate/canvas-engine';

// 1. 创建 Stage（自动创建 canvas 并挂载到容器）
const stage = new Stage({
  container: document.getElementById('app')!,
  width: 800,
  height: 600,
});

// 2. 添加图层和形状
const layer = new Layer();
layer.add(
  new Rect({
    x: 50,
    y: 50,
    width: 200,
    height: 120,
    fill: 'rgba(137, 180, 250, 0.6)',
    stroke: '#89b4fa',
    strokeWidth: 2,
    name: 'my-rect',
  }),
  new Circle({
    x: 350,
    y: 110,
    radius: 55,
    fill: 'rgba(166, 227, 161, 0.6)',
    stroke: '#a6e3a1',
    strokeWidth: 2,
  }),
);
stage.add(layer);

// 3. 注册工具
const tm = stage.getToolManager();
tm.register(new PointerTool());
tm.register(new RectTool({ shapeLayer: layer }));
tm.setActive('pointer');

// 4. 绑定输入事件并首次渲染
stage.bindInput();
stage.draw();
```

## 核心概念

| 概念         | 说明                                                    |
| ------------ | ------------------------------------------------------- |
| **Stage**    | 画布根节点，管理双画布（场景 + 命中）、视口、工具管理器 |
| **Layer**    | 渲染单元，Stage 按顺序渲染所有 Layer                    |
| **Group**    | 可变换的容器，支持穿透编辑（双击进入/ESC 退出）         |
| **Shape**    | 具体形状（Rect、Circle、Polygon、OBB 等 10 种）         |
| **Tool**     | 交互工具（指针、绘图、标注等 14 种内置工具）            |
| **Viewport** | 视口状态（缩放、平移、屏幕↔世界坐标转换）               |

## 响应式尺寸

`width` / `height` 支持百分比字符串，自动通过 `ResizeObserver` 跟随容器变化：

```ts
const stage = new Stage({
  container: document.getElementById('app')!,
  width: '100%', // 填满容器宽度
  height: '100%', // 填满容器高度
});
```

## 工具切换

```ts
const tm = stage.getToolManager();

// 切换到矩形绘制工具
tm.setActive('rectangle');

// 切换回指针
tm.setActive('pointer');

// 快捷键自动绑定（Ctrl+Z 撤销、Delete 删除等）
```

## LLM 文档

如果你正在使用 LLM 辅助开发，可以通过以下入口获取完整的机器可读文档：

- [llms.txt](/llms.txt) — 项目概述与文档导航索引
- [llms-full.txt](/llms-full.txt) — 所有文档内容内联（一次性获取全部）

## 下一步

- [场景图](/guide/scene-graph) — 了解节点层级和变换
- [视口与坐标](/guide/viewport) — 缩放、平移、坐标变换
- [工具系统](/guide/tools) — 使用内置工具或创建自定义工具
- [事件系统](/guide/events) — 监听场景变化
