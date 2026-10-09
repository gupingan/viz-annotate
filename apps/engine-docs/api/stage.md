# Stage API

`Stage` 是画布根节点，继承自 `Container`。

## 构造

```ts
new Stage(config: StageConfig)
```

### StageConfig

| 属性            | 类型                     | 默认值              | 说明                                 |
| --------------- | ------------------------ | ------------------- | ------------------------------------ |
| `container`     | `HTMLElement \| string`  | 必填                | DOM 容器或 CSS 选择器                |
| `width`         | `number \| string`       | 必填                | 宽度（px 或 `"100%"`）               |
| `height`        | `number \| string`       | 必填                | 高度（px 或 `"100%"`）               |
| `pixelRatio`    | `number`                 | `devicePixelRatio`  | 像素比                               |
| `pointerMode`   | `string`                 | `'separated'`       | `'separated'` \| `'coupled'`         |
| `undoStackSize` | `number`                 | `100`               | 撤销栈最大步数                       |
| `keyBindings`   | `Record<string, string>` | -                   | 快捷键覆盖（actionName → combo）     |
| `cursorMap`     | `CursorMap`              | -                   | 光标映射（context → CSS/SVG cursor） |
| `auxiliary`     | `AuxiliaryConfig`        | -                   | 十字辅助线配置                       |
| `groupConfig`   | `GroupConfig`            | `{ enabled: true }` | Group 交互配置                       |

## 属性

| 属性               | 类型                 | 说明                       |
| ------------------ | -------------------- | -------------------------- |
| `sceneCanvas`      | `CanvasManager`      | 场景画布（用户可见）       |
| `hitCanvas`        | `CanvasManager`      | 命中画布（离屏，颜色编码） |
| `viewport`         | `ViewportController` | 视口控制器                 |
| `hitTest`          | `HitTestManager`     | 命中测试                   |
| `undoManager`      | `UndoRedoManager`    | 撤销重做（直接访问）       |
| `clipboardManager` | `ClipboardManager`   | 剪贴板（直接访问）         |
| `snapManager`      | `SnapManager`        | 吸附管理器（直接访问）     |
| `auxiliary`        | `Auxiliary`          | 十字辅助线                 |
| `animation`        | `AnimationManager`   | 动画管理器                 |
| `postRender`       | `function \| null`   | 后渲染回调                 |

## 懒加载管理器

以下管理器通过 getter 方法访问（首次调用时创建）：

```ts
stage.getToolManager(): ToolManager           // 工具管理器
stage.getSelectionManager(): SelectionManager  // 选择管理器
```

## 方法

### 生命周期

```ts
stage.draw(): void          // 重绘
stage.batchDraw(): void     // rAF 节流重绘（多次调用只执行一次）
stage.bindInput(): void     // 绑定 DOM 输入事件
stage.unbindInput(): void   // 解绑 DOM 输入事件
stage.destroy(): void       // 销毁（断开 ResizeObserver、解绑事件）
```

### 尺寸

```ts
stage.width(): number              // 获取宽度
stage.width(val: number): this     // 设置宽度
stage.height(): number             // 获取高度
stage.height(val: number): this    // 设置高度
stage.setSize(w: number, h: number): void  // 同时设置宽高
```

### 导出

```ts
stage.toDataURL(options?): string           // base64 data URL
stage.toBlob(options?): Promise<Blob>       // Blob 对象
```

| 选项      | 类型     | 默认值        | 说明                 |
| --------- | -------- | ------------- | -------------------- |
| `type`    | `string` | `'image/png'` | MIME 类型            |
| `quality` | `number` | -             | JPEG 质量 (0-1)      |
| `region`  | `IRect`  | -             | 裁剪区域（世界坐标） |

导出时自动处理 HiDPI：输出图片尺寸 = 逻辑尺寸（`width × height`），不含 pixelRatio 放大。

### 后渲染回调

```ts
stage.postRender = (
  ctx: CanvasRenderingContext2D,
  vp: { scale: number; offsetX: number; offsetY: number },
) => {
  // 在场景图绘制完成后调用，用于绘制网格/标尺/叠加层
  drawGrid(ctx, vp, stage.width(), stage.height(), { gridSize: 20 });
};
```

### 事件

```ts
stage.on('sceneChange', handler): void     // 场景数据变化（11 种 SceneEvent）
stage.on('selectionChange', handler): void // 选中状态变化
stage.on('click', handler): void           // 形状点击（冒泡）
stage.on('dblclick', handler): void        // 形状双击（冒泡）
stage.on('wheel', handler): void           // 滚轮事件
stage.fire('eventName', { data }): void    // 手动触发事件
```
