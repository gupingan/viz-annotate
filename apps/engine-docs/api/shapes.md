# 形状 API

## Shape 基类

所有形状继承自 `Shape`，具备通用属性和方法。

### 样式

```ts
shape.fill(color: string): this
shape.stroke(color: string): this
shape.strokeWidth(width: number): this
shape.dash(segments: number[]): this
shape.lineCap(cap: 'butt' | 'round' | 'square'): this
shape.lineJoin(join: 'miter' | 'round' | 'bevel'): this
shape.opacity(value: number): this    // 0-1
shape.rotation(radians: number): this
```

### 变换

```ts
shape.x(val?: number): number | this
shape.y(val?: number): number | this
shape.scaleX(val?: number): number | this
shape.scaleY(val?: number): number | this
shape.getAbsolutePosition(): Vector2
shape.setAbsolutePosition(pos: Vector2): this
```

### 查询

```ts
shape.getClientRect(): IRect         // AABB 包围盒
shape.getResizeStrategy(): ResizeStrategy
shape.name(): string
shape.id(): string
shape.className(): string
```

### 序列化

```ts
shape.toJSON(): Record<string, any>
```

## Rect

```ts
new Rect({
  x: 50,
  y: 50,
  width: 200,
  height: 120,
  cornerRadius: 8,
  fill: '#89b4fa',
  stroke: '#4f8ef7',
  strokeWidth: 2,
});
```

## Circle

```ts
new Circle({
  x: 300,
  y: 200, // 圆心
  radius: 50,
  fill: '#a6e3a1',
});
```

## Ellipse

```ts
new Ellipse({
  x: 300,
  y: 200,
  radiusX: 60,
  radiusY: 40,
});
```

## Polygon

```ts
new Polygon({
  points: [
    { x: 100, y: 50 },
    { x: 200, y: 80 },
    { x: 180, y: 160 },
    { x: 120, y: 140 },
  ],
  closed: true, // 默认 true
});
```

### 顶点操作

```ts
polygon.points(): Vector2d[]                          // 获取所有顶点
polygon.points(val: Vector2d[]): this                 // 设置所有顶点
polygon.insertPoint(index: number, x: number, y: number): this  // 插入顶点
polygon.removePoint(index: number): this              // 删除顶点
polygon.closed(): boolean                             // 是否闭合
polygon.closed(val: boolean): this                    // 设置闭合
```

## Line

```ts
new Line({
  points: [
    { x: 50, y: 50 },
    { x: 200, y: 100 },
  ],
  stroke: '#f38ba8',
  strokeWidth: 2,
});
```

## Text

```ts
new Text({
  x: 100,
  y: 50,
  text: 'Hello World',
  fontSize: 16,
  fontFamily: 'sans-serif',
  fill: '#cdd6f4',
});
```

## NumberBadge

```ts
new NumberBadge({
  x: 100,
  y: 50,
  number: 1,
  fill: '#f38ba8',
  textColor: '#ffffff',
  fontSize: 12,
});
```

## OBB（有向包围盒）

继承自 `Polygon`，4 个顶点表示旋转矩形。

```ts
new OBB({
  points: [
    { x: 100, y: 100 },
    { x: 200, y: 80 },
    { x: 220, y: 150 },
    { x: 120, y: 170 },
  ],
  fill: 'rgba(203, 166, 247, 0.5)',
});
```

## Group

```ts
const group = new Group({ name: 'my-group' });
group.add(rect1, rect2, circle1);
layer.add(group);

group.locked(true); // 不可取消组合
group.name('my-group');
```
