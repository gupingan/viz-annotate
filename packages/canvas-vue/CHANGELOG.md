# Change Log

## 1.0.2

### Patch Changes

- 修复类型声明产物：`vite-plugin-dts` 升到 5，构建出的 `dist/index.d.ts` 不再是空的 `export {}`，导出的组件、组合式函数与标尺常量都能被下游引用

## 1.0.1

跟上 `@viz-annotate/canvas-engine` 的 1.2.0。

### Patch Changes

- 依赖的 canvas-engine 升到 1.2.0，连带拿到 `minAreaRect` 与画图工具的 `onForeignDblClick`。本包自身代码没动

## 1.0.0

首次发布。引擎的 Vue 3 集成层，无额外运行时依赖（只依赖 `@viz-annotate/canvas-engine` 与 `vue`）。

### Major Features

- **`CanvasRenderer`**：画布容器组件，`@ready` 事件传出容器元素，尺寸随容器响应，可挂标尺层
- **`useCanvasEngine`**：创建并管理 `Stage` 生命周期，透出 `stage` / `viewport` / `selection` 引用
- **`useCanvasViewport`**：把视口状态（`scale` / `offsetX` / `offsetY`）投影成响应式值，宿主改动直接回写
- **`useCanvasEvents`**：按场景事件类型注册监听的便捷入口
- **`useCanvasInteraction`**：工具注册与组合式声明
- **`useMultiStageEngine`**：多图并排场景下的多 `Stage` 管理
- **标尺**：`RulerConfig` 可配尺寸、步长、底色、字号与颜色；鼠标指示线默认开启并用预设色 `RULER_INDICATOR_COLOR`，贴边时气泡自动改成从指示线往外长，避免被容器裁掉
- **provide / inject**：自动提供 `canvas-viewport` 与 `canvas-stage`，子组件无需逐层透传
- 样式按需引入：`@viz-annotate/canvas-vue/style.css`
