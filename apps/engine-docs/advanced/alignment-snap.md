# 对齐与吸附

## 对齐/分布

`AlignmentManager` 提供 8 种对齐/分布模式，纯静态工具类，无状态。

```ts
import { AlignmentManager } from '@viz-annotate/canvas-engine';

// 获取选中形状
const selection = stage.getSelectionManager();
const shapes = layer.getChildren().filter(c => selection.has(String(c._id))) as Shape[];

// 对齐（至少 2 个形状）
AlignmentManager.align(shapes, 'left', stage.undoManager);
AlignmentManager.align(shapes, 'center', stage.undoManager);
AlignmentManager.align(shapes, 'right', stage.undoManager);
AlignmentManager.align(shapes, 'top', stage.undoManager);
AlignmentManager.align(shapes, 'middle', stage.undoManager);
AlignmentManager.align(shapes, 'bottom', stage.undoManager);

// 分布（至少 3 个形状）
AlignmentManager.align(shapes, 'distribute-h', stage.undoManager); // 水平等间距
AlignmentManager.align(shapes, 'distribute-v', stage.undoManager); // 垂直等间距
```

### 模式

| 模式           | 说明           |
| -------------- | -------------- |
| `left`         | 左对齐         |
| `center`       | 水平居中       |
| `right`        | 右对齐         |
| `top`          | 顶对齐         |
| `middle`       | 垂直居中       |
| `bottom`       | 底对齐         |
| `distribute-h` | 水平等间距分布 |
| `distribute-v` | 垂直等间距分布 |

对齐/分布操作自动创建 `MoveShapeCommand`，支持撤销。Polygon 形状的 `_points` 会同步移动。

## 吸附

`SnapManager` 提供网格吸附和形状边缘吸附。

```ts
// 配置
stage.snapManager.setConfig({
  enabled: true, // 总开关（默认 false）
  gridSize: 20, // 网格大小（世界坐标）
  threshold: 8, // 吸附距离（屏幕像素，自动除以 viewport scale）
  gridSnap: true, // 网格吸附
  edgeSnap: true, // 边缘吸附
});

// 运行时开关
stage.snapManager.enabled = false;
```

### 吸附行为

- **移动形状时**：形状位置自动吸附到最近的网格点或形状边缘
- **参考线**：吸附时显示粉色虚线参考线，松手后消失
- **阈值**：基于屏幕像素，自动除以 viewport scale 保持缩放无关

### 网格背景

通过 `Stage.postRender` 钩子绘制网格：

```ts
import { drawGrid } from '@viz-annotate/canvas-engine';

stage.postRender = (ctx, vp) => {
  drawGrid(ctx, vp, stage.width(), stage.height(), {
    gridSize: 20,
    majorEvery: 5, // 每 5 条细线一条粗线
    color: 'rgba(255,255,255,0.06)',
    majorColor: 'rgba(255,255,255,0.12)',
    pixelRatio: stage.sceneCanvas.pixelRatio,
  });
};
```

网格在世界坐标系中绘制（形状可以吸附到网格线），通过 `postRender` 钩子实现，可替换不改核心。
