# 视口与坐标

viz-annotate 的视口系统管理缩放、平移和坐标变换。

## 基本操作

```ts
const vp = stage.viewport;

// 缩放
vp.zoomAt(screenPoint, 1.5); // 以屏幕点为中心放大 1.5 倍
vp.zoom(1.5, canvasWidth, canvasHeight); // 以画布中心放大 1.5 倍

// 平移
vp.pan(dx, dy); // 像素偏移

// 适配
vp.fitToRect(worldRect, canvasWidth, canvasHeight); // 缩放至适合指定区域

// 重置
vp.resetToCenter(worldCenter, canvasWidth, canvasHeight); // 居中并 1:1
```

## 坐标变换

```ts
// 屏幕坐标 → 世界坐标
const worldPos = vp.screenToWorld(screenX, screenY);

// 世界坐标 → 屏幕坐标
const screenPos = vp.worldToScreen(worldX, worldY);
```

| 坐标系       | 说明                                          |
| ------------ | --------------------------------------------- |
| **屏幕坐标** | 相对于 canvas 元素的像素位置                  |
| **世界坐标** | 场景图中的逻辑坐标（形状的 x/y 使用此坐标系） |

缩放和平移改变的是视口的 `scale` 和 `offset`，形状的世界坐标不变。

## 状态

```ts
// 只读属性
vp.scale; // 当前缩放比（1.0 = 原始大小）
vp.offsetX; // 水平偏移量（屏幕像素）
vp.offsetY; // 垂直偏移量（屏幕像素）

// 状态快照
const state = vp.getState();
// { scale: number, offsetX: number, offsetY: number }
```

## 缩放限制

```ts
vp.setScaleLimits(0.05, 50); // 最小 5%，最大 50 倍（默认值）
```

## onChange 回调

`onChange` 在每次 pan / zoom / fitToRect / resetToCenter 后自动调用，用于通知外部视口状态已变化。

```ts
vp.onChange = () => {
  console.log('视口变化:', vp.scale, vp.offsetX, vp.offsetY);
  updateZoomIndicator(vp.scale); // 如：更新 UI 缩放百分比
};

// 取消监听
vp.onChange = null;
```

## Canvas Context 应用

```ts
// 累加式：通过 translate + scale 叠加（调用前应已设置 pixelRatio）
vp.applyToContext(ctx);

// 自包含式：一次性 setTransform（含 pixelRatio，覆盖而非叠加）
vp.setTransform(ctx, pixelRatio);
```

## 键盘快捷键

| 快捷键   | 操作                 |
| -------- | -------------------- |
| `Ctrl+=` | 放大                 |
| `Ctrl+-` | 缩小                 |
| `Ctrl+0` | 缩放至适合画布       |
| 中键拖拽 | 平移                 |
| 滚轮     | 以鼠标位置为中心缩放 |

## 下一步

- [工具系统](/guide/tools) — 交互工具
- [事件系统](/guide/events) — 监听视口变化
