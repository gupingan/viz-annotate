# Change Log

## 1.2.0

几何工具补最小面积外接矩形；双击被顶点插入或 `Group` 编辑吃掉时，画图工具收下的那两个点会被撤掉。

### Minor Changes

- 新增 `minAreaRect(pts)`：一组点的最小面积外接矩形

  逐条凸包边试「这条边贴齐 x 轴」，取外接框面积最小的那个朝向，返回 4 个角点。
  角点沿周向排列，顺序与 `obbToPoints` 一致，`obbFromPoints` 直接认得。凸包用
  Andrew 单调链，先求凸包再逐边试朝向。空输入返回空数组，退化成共线或更少的点时
  退回轴对齐外接框。

- 新增 `IInteractionTool.onForeignDblClick?`，双击被别处吃掉时撤掉画图工具收下的点

  双击本身就是两次 mousedown，画图工具已经收下了点。这次双击被顶点插入或 `Group`
  编辑吃掉时，`ToolManager` 调它把放下的点撤回去。`PolygonTool` 实现了这条，撤完
  点集为空就一起退出绘制态。`PointerMode.onDblClick` 的返回值语义随之从
  「`GroupEditor` 是否处理」改成「这次双击是否被吃掉」。

## 1.1.0

大批量选中的性能改造。500 条标注的全选、拖动松手与删除由秒级降到即时，代价是选中数超过阈值时画布装饰退让。

### Minor Changes

- 新增 `SelectionManager.replaceSelection(ids)`：一次换入整个选中集只发一个 `batch` 事件

  集合没变不发事件，换成空集发一次 `clear`，`SelectionChange['type']` 相应增加 `'batch'`。
  全选、框选归一、粘贴、解组与外部同步都应走它。逐条 `select` 会发 n 个事件，而接收方每个
  事件都要重新解析一遍当前选中集，总开销随数量立方增长，500 条要卡几秒就是这么来的。

- 新增 `Stage.isDragging` 与 `ToolManager.isDragging`，拖拽期间跳过命中画布

  指针拖拽或中键平移时 `Stage.draw` 不再画 `renderHit`：移动读的是按下时的快照，框选是纯
  AABB 相交，都不读命中像素。松手、换工具取消拖拽、平移结束三处各补一帧，命中画布不会停在
  空的或拖拽中途的状态。separated 模式下取 PointerTool 那份 `PointerMode` 的状态。

- 新增导出常量 `BULK_SELECTION`（32）与 `SelectionManager.isBulk`，大批量选中时装饰退让

  选中数超过阈值时 `PointerMode.drawPreview` 只画选中框，不画逐形状的缩放与顶点手柄；手柄的
  按下命中与 hover 探测同阈值跳过，不画的东西不会拦点击。角标的「选中就画满、不参与缩放
  隐藏」在大批量拖拽期间退回普通规则，静止后恢复。`Shape` 侧靠 parent 链结构识别舞台，新增的
  `isDragging` / `isBulk` 都是可选成员，没挂 Stage 的场景行为不变。

- 单击多选成员收回选中，`GroupEditor.handleSelect` 返回值改为选中单位 id

  点在多选集合里某一条上且没有拖动时，mouseup 把选中集收回到那一条；按下时仍保留多选，整批
  拖动不受影响。为拿到收回目标，`handleSelect` 从返回布尔改成返回选中单位的 id，
  `PointerMode` 据此记 `_pendingClickUnit`。

## 1.0.0

首次发布。以下是相对内部开发版的公开接口变化，条目来自发布前挂着的 changeset。

### Minor Changes

- 边界取值改名：`Node.getWorldAABB()`，`Stage.getCanvasRect()`

  `getClientRect()` 这个名字承了两种意思：节点的世界包围盒，以及 Stage 的画布矩形。而节点的包围盒此前按 Konva 的叫法写成「客户端矩形」，实际返回的是世界坐标，还因为各形状实现不同而不统一。

  - 节点侧改叫 `getWorldAABB()`，返回世界坐标包围盒。`Line` 与 `Polygon` 逐点过 `getAbsoluteTransform`，旋转后的外廓算进去了；其余形状只取绝对位置加本地尺寸，rotation 不参与，`Point` 不乘 scale，`BackgroundImage` 不含自身偏移。这层差异写进了方法注释，不做行为改动。
  - `Stage` 侧改叫 `getCanvasRect()`，仍是 `{ x: 0, y: 0, width, height }`。
  - 两处都不保留旧名别名。

- resize handle 尺寸只剩一个旋钮，Group 的锁定状态可序列化

  - 删掉 `ToolManager.handleSize`。它与 `PointerMode.handleSize` 同名，注释写「世界坐标单位」，实际生效的那条按屏幕像素除以 viewport scale 折算；前者只被 `Stage` 写过，没有任何读取方。现在唯一入口是 `stage.resizeHandleSize(v)`，也可直接改 `toolMgr.pointerMode.handleSize`，默认 6 屏幕像素。
  - `Group.toJSON()` 补上 `listening` 与 `locked`，`registerDefaultTypes()` 的 Group 工厂读回 `locked`。此前锁定的 pose 组存盘重载后变成未锁定，可以被取消组合。

- OBB 参数化的公式只剩一份

  四个角点与「中心 + 宽 + 高 + 角度」的互换收敛到引擎的 `Geometry.ts`，`@viz-annotate/utils` 的 `obb-geometry` 改为只做字段名适配（`w`/`h` 对 `width`/`height`），不再各自维护一份公式。

  `obbFromPoints` 与 `obbCenter` 的入参从 `Vector2[]` 放宽为 `Vector2d[]`（`Vector2` 天然满足，调用方无感），返回类型不变，属兼容性扩展。

- OBB 四个 resize 角按形状朝向显示各自方向的光标

  `ResizeHandleInfo` 新增可选 `dir` 字段，用于声明 handle 的 resize 轴方向；`ResizeHandleManager.getHoveredHandle` 改为返回整个 `ResizeHandleInfo`（原先只返回 `HandlePosition`），以便调用方读到该方向。

- 新增 `vertexSelect` 交互场景事件

  画布上选中的顶点此前只存在 `VertexEditor` 的 `selectedShape` / `selectedIndex` 两个字段里，选中、取消、删除顶点都不发任何事件，上层无法观察。现在按 `hoverChange` 的同一形态补一条交互状态事件：

  ```ts
  stage.on('sceneChange', e => {
    const data = e.data as SceneEvent;
    if (data.type === 'vertexSelect') {
      // data.detail = { shapeId: string | null, vertexIndex: number }
    }
  });
  ```

  - 纯新增：`InteractionEventType` 多一个成员，不改动任何既有事件的形状
  - 选中/取消切换、ESC 清空、Delete 删顶点、切换工具时都会发出
  - 与 `hoverChange` 一样带去重，状态没变不会重复触发
  - `PointerMode.cancel()` 增加可选的 `ctx` 参数，传了才上报清空（不传行为不变）

- 剔除零引用的导出

  全仓扫描（含测试与文档）后没有任何引用面的公开符号，删除只涉及声明本身，内部实现与调用点都没动：

  - `IOBB` 类型。OBB 在场景图里就是四个点的 Polygon，序列化与命中都按点走，这个五元组结构没人构造也没人消费。
  - `NodeConfig.draggable` 与 `Node.draggable()`。拖拽由 `ToolManager` 与 `PointerMode` 决定，交互层从不读这个位，`toJSON` 也不落盘。
