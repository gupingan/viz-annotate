# 序列化 API

## ShapeSerializer

```ts
import { ShapeSerializer, registerDefaultTypes } from '@viz-annotate/canvas-engine';

// 注册内置类型（Rect, Circle, Ellipse, Polygon, Line, Text, Point, OBB, NumberBadge, Group）
registerDefaultTypes();
```

### 方法

```ts
// 序列化
ShapeSerializer.serialize(shapes: (Shape | Container)[]): SerializedScene
ShapeSerializer.serializeShape(shape: Shape | Container): SerializedShape

// 反序列化
ShapeSerializer.deserialize(scene: SerializedScene): (Shape | Container)[]
ShapeSerializer.deserializeShape(data: SerializedShape): Shape | Container | null

// 便捷方法
ShapeSerializer.stringify(shapes: (Shape | Container)[], pretty?: boolean): string
ShapeSerializer.parse(json: string): (Shape | Container)[]

// 自定义类型注册
ShapeSerializer.registerType(className: string, factory: (data: any) => Shape): void
```

### SerializedScene

```ts
interface SerializedScene {
  version: number; // Schema 版本（当前 1）
  shapes: SerializedShape[];
}
```

### SerializedShape

```ts
interface SerializedShape {
  className: string; // 'Rect' | 'Circle' | 'Polygon' | ...
  [key: string]: any; // 形状属性（由各形状的 toJSON() 决定）
  children?: SerializedShape[]; // Group 的子节点（递归）
}
```

## 图片导出

### toDataURL

```ts
stage.toDataURL(options?: {
  type?: string;       // 'image/png' (默认) | 'image/jpeg' | 'image/webp'
  quality?: number;    // 0-1，仅 JPEG/WebP
  region?: IRect;      // 裁剪区域（世界坐标）
}): string             // 返回 data:image/...;base64,...
```

### toBlob

```ts
stage.toBlob(options?: {
  type?: string;
  quality?: number;
  region?: IRect;
}): Promise<Blob>
```

两个方法都自动处理 HiDPI：导出图片尺寸 = 逻辑尺寸（`width × height`），不含 pixelRatio 放大。
