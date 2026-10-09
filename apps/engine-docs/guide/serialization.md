# 序列化

viz-annotate 提供 `ShapeSerializer` 进行场景图的导出/导入。

## 快速使用

```ts
import { ShapeSerializer, registerDefaultTypes } from '@viz-annotate/canvas-engine';

// 注册内置类型（只需调用一次）
registerDefaultTypes();

// 导出
const json = ShapeSerializer.stringify(layer.getChildren(), true);

// 导入
const shapes = ShapeSerializer.parse(json);
for (const s of shapes) layer.add(s);
```

## API

```ts
// 序列化（输出 JS 对象）
const scene = ShapeSerializer.serialize(shapes);
// → { version: 1, shapes: [...] }

// 反序列化
const shapes = ShapeSerializer.deserialize(scene);

// 便捷方法
const json = ShapeSerializer.stringify(shapes, true); // pretty print
const shapes = ShapeSerializer.parse(json);
```

## 内置类型

`registerDefaultTypes()` 注册以下 10 种形状：

Rect · Circle · Ellipse · Polygon · Line · Text · Point · OBB · NumberBadge · Group

Group 递归序列化/反序列化，自动保留子节点层级。

## 自定义类型

```ts
ShapeSerializer.registerType('MyShape', data => {
  const shape = new MyShape({
    x: data.x,
    y: data.y,
    // ... 恢复自定义属性
  });
  return shape;
});

// 每个形状子类实现 toJSON()
class MyShape extends Shape {
  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      customProp: this._customProp,
    };
  }
}
```

## Schema 版本

序列化输出包含 `version` 字段，支持未来的数据迁移：

```ts
const scene = ShapeSerializer.serialize(shapes);
console.log(scene.version); // 1
```

## 图片导出

```ts
// PNG
const dataUrl = stage.toDataURL();

// JPEG（指定质量）
const jpeg = stage.toDataURL({ type: 'image/jpeg', quality: 0.9 });

// Blob（内存效率更高）
const blob = await stage.toBlob();

// 区域裁剪
const cropped = stage.toDataURL({
  region: { x: 0, y: 0, width: 400, height: 300 },
});
```

图片导出自动处理 HiDPI：导出尺寸 = 逻辑尺寸（不含 pixelRatio 放大）。
