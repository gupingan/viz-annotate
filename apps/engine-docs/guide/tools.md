# 工具系统

viz-annotate 的工具系统基于 `IInteractionTool` 接口，支持 14 种内置工具和自定义扩展。

## 内置工具

| 工具     | 类名            | 功能                                   |
| -------- | --------------- | -------------------------------------- |
| 指针     | `PointerTool`   | 选择、移动、缩放、旋转、顶点编辑、框选 |
| 矩形     | `RectTool`      | 拖拽绘制矩形                           |
| 圆形     | `CircleTool`    | 拖拽绘制圆形                           |
| 椭圆     | `EllipseTool`   | 拖拽绘制椭圆                           |
| 多边形   | `PolygonTool`   | 逐点绘制多边形（双击/首点闭合）        |
| 折线     | `LineTool`      | 逐点绘制折线                           |
| 点       | `PointTool`     | 单击放置关键点标记                     |
| OBB      | `OBBTool`       | 绘制有向包围盒（旋转矩形）             |
| 固定矩形 | `FixedRectTool` | 预设宽高+锚点，单击放置                |
| 固定 OBB | `FixedOBBTool`  | 预设宽高+锚点+角度的 OBB               |
| 主轴 OBB | `LineOBBTool`   | 主轴线定位 OBB                         |
| 骨骼标   | `PoseRectTool`  | bbox + 关键点放置                      |
| 顺序标   | `OrderTool`     | 数字编号标注（NumberBadge）            |
| 文本     | `TextTool`      | 文本标注                               |

## 注册与切换

```ts
import { PointerTool, RectTool, CircleTool } from '@viz-annotate/canvas-engine';

const tm = stage.getToolManager();

// 注册工具（必须在 setActive 之前）
tm.register(new PointerTool());
tm.register(new RectTool({ shapeLayer, shapeConfig: () => ({ fill: '#89b4fa' }) }));
tm.register(new CircleTool({ shapeLayer }));

// 切换工具
tm.setActive('rectangle');
tm.setActive('pointer'); // 回到指针模式
```

## 指针模式

| 模式          | 说明                                                 |
| ------------- | ---------------------------------------------------- |
| `'separated'` | 默认。指针工具独立，绘图工具不响应选择/移动          |
| `'coupled'`   | 所有工具共享指针能力。右键万能指针，左键 handle 优先 |

```ts
const stage = new Stage({ pointerMode: 'coupled', ... });
```

`coupled` 模式下：

- **左键点击空白**：清除选中
- **左键点击 handle**：resize/rotate
- **左键拖拽形状**：移动
- **右键任意位置**：万能指针（选中 + 平移）
- **ESC**：多级取消（退出编辑 → 清除顶点 → 清除选中 → 取消拖拽）

## 快捷键

| 快捷键                    | 动作               |
| ------------------------- | ------------------ |
| `Escape`                  | 多级取消           |
| `Delete` / `Backspace`    | 删除选中形状或顶点 |
| `Ctrl+G`                  | 组合选中形状       |
| `Ctrl+Shift+G`            | 取消组合           |
| `Ctrl+Z`                  | 撤销               |
| `Ctrl+Shift+Z` / `Ctrl+Y` | 重做               |
| `Ctrl+A`                  | 全选               |
| `Ctrl+C` / `Ctrl+V`       | 复制/粘贴          |
| `Ctrl+D`                  | 再制               |
| `Ctrl+=` / `Ctrl+-`       | 放大/缩小          |
| `Ctrl+0`                  | 缩放至适合         |

### 自定义快捷键

```ts
// 重映射内置动作
const stage = new Stage({
  keyBindings: { undo: 'cmd+z' }, // macOS Command
});

// 运行时修改
stage.getToolManager().keyManager.setCombo('undo', 'cmd+z');
stage.getToolManager().keyManager.disable('delete');
stage.getToolManager().keyManager.enable('delete');
```

### 作用域

```ts
km.registerAction({
  name: 'my-action',
  combo: 'ctrl+k',
  scope: 'canvas', // 仅 canvas 聚焦时响应
  handler: () => {
    /* ... */
  },
});
```

| 作用域     | 行为                                         |
| ---------- | -------------------------------------------- |
| `'window'` | 全局响应（默认），排除 input/textarea/select |
| `'canvas'` | 仅 canvas 聚焦时响应                         |

## 自定义工具

参见 [自定义工具](/advanced/custom-tool)。

## 下一步

- [事件系统](/guide/events) — 监听工具操作产生的事件
- [撤销重做](/guide/undo-redo) — 操作可逆
