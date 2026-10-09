# 场景图

viz-annotate 使用经典的场景图层级结构管理画布内容。

## 层级结构

```
Stage                    ← 根节点（双画布 + 视口 + 工具管理器）
  └─ Layer               ← 渲染单元（可多个，独立渲染）
       ├─ Rect            ← 叶节点（具体形状）
       ├─ Circle
       ├─ Group           ← 容器节点（可嵌套）
       │    ├─ Polygon
       │    └─ Line
       └─ Text
```

## 节点基础

所有节点继承自 `Node`，具备：

```ts
// 位置与变换
node.x(100).y(200);
node.rotation(Math.PI / 4);
node.scaleX(1.5).scaleY(1.5);
node.opacity(0.8);

// 可见性与交互
node.visible(false); // 隐藏
node.listening(false); // 不响应事件
node.draggable(true); // 可拖拽
node.name('my-shape'); // 命名（用于查询）

// 层级调整
node.moveToTop(); // 移到最顶层
node.moveToBottom(); // 移到最底层
node.moveUp(); // 上移一层
node.moveDown(); // 下移一层
```

## Container

`Container` 是可包含子节点的基类，`Stage`、`Layer`、`Group` 都继承自它。

```ts
// 子节点管理
container.add(child1, child2);
container.removeChildren();
container.getChildren();
container.find('my-shape'); // 按 name 或 id 查找
container.findOne('my-shape'); // 查找第一个

// 批量层级调整（多选）
container.moveSelectedUp([node1, node2]);
container.moveSelectedDown([node1, node2]);
container.moveSelectedToTop([node1, node2]);
container.moveSelectedToBottom([node1, node2]);

// 深度遍历
container.walk(node => {
  console.log(node.name());
});
```

## Layer

Layer 是渲染的基本单元。Stage 按顺序渲染所有 Layer。

```ts
const layer = new Layer({ name: 'annotations' });
layer.clearBeforeDraw = true; // 默认 true
stage.add(layer);
```

## Group

Group 是可变换的容器，支持穿透编辑。

```ts
const group = new Group({ name: 'my-group' });
group.add(rect1, rect2, rect3);
layer.add(group);

// Group 整体变换
group.x(100).y(100);
group.rotation(Math.PI / 6);

// 锁定（不可取消组合，用于引擎内部复合形状）
group.locked(true);
```

### 穿透编辑

在 `pointerMode: 'coupled'` 下：

| 操作         | 行为                            |
| ------------ | ------------------------------- |
| 单击 Group   | 选中整个 Group，可整体移动/缩放 |
| 双击 Group   | 进入编辑模式，可单独操作子节点  |
| Esc          | 退出编辑模式                    |
| Ctrl+G       | 组合选中形状                    |
| Ctrl+Shift+G | 取消组合                        |

## 形状

所有形状继承自 `Shape`，具备通用样式属性：

```ts
rect.fill('rgba(137, 180, 250, 0.6)');
rect.stroke('#89b4fa');
rect.strokeWidth(2);
rect.dash([5, 3]);
rect.lineCap('round');
rect.lineJoin('round');
```

### 支持的形状类型

| 类型   | 类名          | 关键属性                    |
| ------ | ------------- | --------------------------- |
| 矩形   | `Rect`        | width, height, cornerRadius |
| 圆形   | `Circle`      | radius                      |
| 椭圆   | `Ellipse`     | radiusX, radiusY            |
| 多边形 | `Polygon`     | points[], closed            |
| 折线   | `Line`        | points[]                    |
| 点     | `Point`       | radius                      |
| 文本   | `Text`        | text, fontSize, fontFamily  |
| OBB    | `OBB`         | 有向包围盒（继承 Polygon）  |
| 数字标 | `NumberBadge` | number, textColor, fontSize |
| 组     | `Group`       | children（递归）            |

## 渲染流程

```
Stage.draw()
  ├─ 清空 sceneCanvas + hitCanvas
  ├─ 遍历 Layer
  │    ├─ renderScene(ctx, pixelRatio, viewport)  → 可见画布
  │    └─ renderHit(ctx, pixelRatio, viewport)    → 命中画布（颜色编码）
  ├─ ToolManager.renderPreview()                   → 工具预览叠加层
  └─ postRender()                                  → 自定义叠加层（网格等）
```

## 下一步

- [视口与坐标](/guide/viewport) — 缩放、平移、坐标变换
- [工具系统](/guide/tools) — 交互工具
