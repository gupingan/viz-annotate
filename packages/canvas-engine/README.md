# @viz-annotate/canvas-engine

[![npm](https://img.shields.io/npm/v/@viz-annotate/canvas-engine)](https://www.npmjs.com/package/@viz-annotate/canvas-engine)
[![license: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

A high-performance, framework-agnostic 2D canvas engine for building annotation tools.

## Features

- **Scene Graph** — Stage → Layer → Group → Shape hierarchy with transform caching and event bubbling
- **10 Shape Types** — Rect, Circle, Ellipse, Polygon, Line, Point, Text, OBB, NumberBadge, Group
- **Dual-Canvas Rendering** — Scene canvas (HiDPI) + Hit canvas (color-coded hit testing)
- **Tool System** — 14 built-in tools with `IInteractionTool` interface for custom tools
- **Undo/Redo** — Command Pattern with 11 command types, auto-detection of shape creation
- **Viewport** — Pan/zoom with screen↔world coordinate transforms
- **Serialization** — ShapeSerializer with registry pattern, schema versioning, recursive Group support
- **Scene Events** — 11 event types (shapeAdd/Remove/Change, group/ungroup, zIndexChange, vertexAdd/Remove, undo/redo, hoverChange)
- **Keyboard Shortcuts** — Action-Centric KeyboardShortcutManager with per-action scope (`window` | `canvas`)
- **Alignment & Snapping** — AlignmentManager (8 modes), SnapManager (grid + edge snapping)
- **Grid & Export** — drawGrid utility, Stage.toDataURL/toBlob with HiDPI support

## Quick Start

```bash
npm install @viz-annotate/canvas-engine
```

```ts
import { Stage, Layer, Rect, PointerTool } from '@viz-annotate/canvas-engine';

// Create stage
const stage = new Stage({
  container: document.getElementById('canvas')!,
  width: 800,
  height: 600,
});

// Add layer and shapes
const layer = new Layer();
layer.add(
  new Rect({
    x: 50,
    y: 50,
    width: 200,
    height: 120,
    fill: 'rgba(137, 180, 250, 0.6)',
    stroke: '#89b4fa',
    strokeWidth: 2,
  }),
);
stage.add(layer);

// Register tools and bind input
stage.getToolManager().register(new PointerTool());
stage.bindInput();
stage.draw();
```

## Architecture

```
Stage (dual canvas + viewport + tool manager)
  └─ Layer (render unit)
       └─ Group (transformable container)
            └─ Shape (Rect / Circle / Polygon / ...)
```

### Core Modules

| Module                                | Description                                                   |
| ------------------------------------- | ------------------------------------------------------------- |
| `core/Stage`                          | Root container, dual canvas, viewport, draw loop              |
| `core/Node`                           | Base class with transform, events, z-index                    |
| `core/Container`                      | Child management, recursive render, batch z-index             |
| `shapes/Shape`                        | Base shape with fill/stroke/opacity/rotation                  |
| `shapes/*`                            | 10 shape implementations with self-declared resize strategies |
| `interaction/ToolManager`             | Tool registration, event routing (separated/coupled modes)    |
| `interaction/PointerMode`             | Selection, move, resize, rotate, vertex edit, box select      |
| `interaction/UndoRedoManager`         | Command pattern undo/redo stack                               |
| `interaction/KeyboardShortcutManager` | Action-centric configurable shortcuts                         |
| `interaction/SnapManager`             | Grid + edge snapping                                          |
| `interaction/AlignmentManager`        | 8 alignment/distribution modes                                |
| `serialization/ShapeSerializer`       | Registry-based serialization with schema versioning           |
| `canvas/grid.ts`                      | Grid drawing utility for `Stage.postRender`                   |

## Custom Tool

```ts
import type { IInteractionTool, ToolContext } from '@viz-annotate/canvas-engine';

class MyTool implements IInteractionTool {
  readonly name = 'my-tool';

  onMouseDown(ctx: ToolContext): void {
    // Create shape at click position
    const { x, y } = ctx.event.worldPos;
    // ... add shape to layer
  }

  onMouseMove(ctx: ToolContext): void {
    // Update preview
    ctx.requestRender();
  }

  onMouseUp(ctx: ToolContext): void {
    // Commit shape (auto-detected by ToolManager for undo)
  }

  cancel(): void {
    // Clean up on ESC
  }

  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; offsetX: number; offsetY: number },
  ): void {
    // Draw preview overlay
  }
}

// Register
stage.getToolManager().register(new MyTool());
stage.getToolManager().setActive('my-tool');
```

## Serialization

```ts
import { ShapeSerializer, registerDefaultTypes } from '@viz-annotate/canvas-engine';

registerDefaultTypes();

// Export
const json = ShapeSerializer.stringify(layer.getChildren(), true);

// Import
const shapes = ShapeSerializer.parse(json);
for (const s of shapes) layer.add(s);
```

## Scene Events

```ts
stage.on('sceneChange', e => {
  const event = e.data as SceneEvent;
  switch (event.type) {
    case 'shapeAdd': // New shapes created
    case 'shapeRemove': // Shapes deleted
    case 'shapeChange': // move / resize / rotate / vertexEdit
    case 'group': // Shapes grouped
    case 'ungroup': // Group dissolved
    case 'zIndexChange': // Layer order changed
    case 'undo': // Undo executed
    case 'redo': // Redo executed
    case 'hoverChange': // Hover state changed
  }
});
```

## Image Export

```ts
// Data URL (base64)
const url = stage.toDataURL();
const jpeg = stage.toDataURL({ type: 'image/jpeg', quality: 0.9 });

// Blob (memory efficient)
const blob = await stage.toBlob();

// Region crop
const cropped = stage.toDataURL({
  region: { x: 0, y: 0, width: 400, height: 300 },
});
```

## Configuration

```ts
const stage = new Stage({
  container: el,
  width: 800, // or '100%' for responsive
  height: 600, // or '100%'
  pixelRatio: 2, // default: window.devicePixelRatio
  pointerMode: 'coupled', // 'separated' (default) | 'coupled'
  undoStackSize: 200, // default: 100
  keyBindings: { undo: 'cmd+z' }, // override built-in combos
  cursorMap: { idle: 'crosshair' }, // override cursor per context
  auxiliary: { enabled: true, gap: 16 }, // crosshair guide
});

// Runtime configuration
stage.snapManager.setConfig({ enabled: true, gridSize: 20 });
stage.undoManager.maxSteps = 500;
stage.postRender = (ctx, vp) => {
  /* custom overlay */
};
```

## Testing

```bash
npx vitest run
```

337 unit tests covering: Matrix3, Geometry, Animation, HitTestManager, UndoRedo, Commands, ShapeSerializer, SceneEvent, ZIndex, CursorManager, Auxiliary.

## License

GPL-3.0-only, with a separate commercial license available from the
copyright holder. See [LICENSING.md](../../LICENSING.md).
