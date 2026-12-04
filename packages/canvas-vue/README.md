# @viz-annotate/canvas-vue

[![npm](https://img.shields.io/npm/v/@viz-annotate/canvas-vue)](https://www.npmjs.com/package/@viz-annotate/canvas-vue)
[![license: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

Vue 3 bridge for `@viz-annotate/canvas-engine`. Provides composables and components for integrating the canvas engine into Vue applications.

## Features

- **`useCanvasEngine`** — Composable that manages Stage lifecycle, provides reactive refs for viewport/selection/ready state
- **`CanvasRenderer`** — Container component with `@ready` event, responsive sizing, optional ruler overlay
- **`provide/inject`** — Viewport and Stage automatically provided to child components
- **Ruler Support** — Built-in configurable ruler overlay (size, step, colors, fonts) with mouse indicator lines and live coordinate chips

## Quick Start

```bash
npm install @viz-annotate/canvas-engine @viz-annotate/canvas-vue
```

```vue
<script setup lang="ts">
import { useCanvasEngine, CanvasRenderer } from '@viz-annotate/canvas-vue';
import { Layer, Rect, PointerTool } from '@viz-annotate/canvas-engine';

const engine = useCanvasEngine({ pointerMode: 'coupled' });

function onReady(el: HTMLDivElement) {
  engine.init(el);
  const stage = engine.stage.value!;

  const layer = new Layer();
  layer.add(new Rect({ x: 50, y: 50, width: 200, height: 120, fill: '#89b4fa' }));
  stage.add(layer);

  stage.getToolManager().register(new PointerTool());
  engine.setActiveTool('pointer');
  stage.draw();
}
</script>

<template>
  <CanvasRenderer width="800" height="600" @ready="onReady" />
</template>
```

## API

### `useCanvasEngine(options?)`

```ts
const engine = useCanvasEngine({
  width: '100%', // Canvas width (number px or string %)
  height: '100%', // Canvas height
  pointerMode: 'coupled', // 'separated' | 'coupled'
  bindInput: true, // false for direct-draw mode
  auxiliary: { gap: 16 }, // Crosshair guide config
});
```

**Returns:**

| Property                       | Type                              | Description                              |
| ------------------------------ | --------------------------------- | ---------------------------------------- |
| `stage`                        | `Ref<Stage \| null>`              | Engine stage instance                    |
| `viewport`                     | `Ref<ViewportController \| null>` | Viewport controller                      |
| `selection`                    | `Ref<SelectionManager \| null>`   | Selection manager                        |
| `ready`                        | `Ref<boolean>`                    | Whether init() has been called           |
| `activeTool`                   | `Ref<string>`                     | Current tool name                        |
| `init(el)`                     | `function`                        | Initialize engine with container element |
| `setActiveTool(name, config?)` | `function`                        | Switch active tool                       |
| `registerTool(name, tool)`     | `function`                        | Register a tool                          |
| `render()`                     | `function`                        | Force redraw                             |
| `getCanvas()`                  | `function`                        | Get canvas element                       |

### `CanvasRenderer`

```vue
<CanvasRenderer
  width="100%"
  height="100%"
  :ruler-config="{ size: 24, step: 50, fontSize: '9px' }"
  @ready="onReady"
/>
```

**Props:**

| Prop          | Type                       | Default     | Description                 |
| ------------- | -------------------------- | ----------- | --------------------------- |
| `width`       | `number \| string`         | `'100%'`    | Container width             |
| `height`      | `number \| string`         | `'100%'`    | Container height            |
| `rulerConfig` | `RulerConfig \| undefined` | `undefined` | Ruler config (omit to hide) |

**RulerConfig:**

| Field         | Type                   | Default            | Description                                   |
| ------------- | ---------------------- | ------------------ | --------------------------------------------- |
| `size`        | `number`               | `24`               | Ruler width/height in px                      |
| `step`        | `number`               | `50`               | Tick interval (world coordinates)             |
| `background`  | `string`               | CSS theme          | Background color                              |
| `fontSize`    | `string`               | `'8px'`            | Tick label font size                          |
| `color`       | `string`               | CSS theme          | Tick label color                              |
| `fontFamily`  | `string`               | `'monospace'`      | Tick label font family                        |
| `borderColor` | `string`               | `RULER_LINE_COLOR` | Ruler band outer border color                 |
| `tickColor`   | `string`               | `RULER_LINE_COLOR` | Tick line color                               |
| `indicator`   | `RulerIndicatorConfig` | on, preset         | Mouse indicator lines (omit for the defaults) |

`borderColor` and `tickColor` share one default (`RULER_LINE_COLOR`, i.e.
`var(--color-border, #313244)`) but are independent knobs — setting one never
touches the other.

**RulerIndicatorConfig:**

| Field     | Type      | Default     | Description                                                      |
| --------- | --------- | ----------- | ---------------------------------------------------------------- |
| `enabled` | `boolean` | `true`      | Show indicator lines while the pointer is over the canvas        |
| `color`   | `string`  | `'#22d3ee'` | Indicator line + value chip color (chip text flips by luminance) |

While the pointer is over the canvas, each ruler draws an indicator line at the
pointer coordinate with the current value in a chip sitting above the line. Both
use the indicator color so they never read as ordinary tick marks. The chip is
painted with the indicator color as its background and a luminance-picked text
color, so any custom color stays legible. The value keeps two decimals, unlike
tick labels which round to whole units.

```vue
<CanvasRenderer
  :ruler-config="{
    size: 24,
    step: 50,
    indicator: { enabled: true, color: '#f472b6' },
  }"
/>
```

**Styles:** in this monorepo the component's scoped styles are injected by the
bundler. Consuming the published `dist` build requires one extra import:

```ts
import '@viz-annotate/canvas-vue/style.css';
```

**Events:**

| Event   | Payload          | Description                                 |
| ------- | ---------------- | ------------------------------------------- |
| `ready` | `HTMLDivElement` | Container element ready for `engine.init()` |

### Provide/Inject

`useCanvasEngine` automatically provides these via Vue's `provide`:

| Key                 | Type                              | Description                                   |
| ------------------- | --------------------------------- | --------------------------------------------- |
| `'canvas-viewport'` | `Ref<ViewportController \| null>` | Viewport state (used by CanvasRenderer ruler) |
| `'canvas-stage'`    | `Ref<Stage \| null>`              | Stage instance                                |

Child components can `inject` these to access viewport state without prop drilling.

## Patterns

### Tool Registration

```vue
<script setup lang="ts">
import { PointerTool, RectTool, CircleTool } from '@viz-annotate/canvas-engine';

function onReady(el: HTMLDivElement) {
  engine.init(el);
  const stage = engine.stage.value!;
  const shapeLayer = new Layer();
  stage.add(shapeLayer);

  // Register tools (must be before setActiveTool)
  stage.getToolManager().register(new PointerTool());
  stage.getToolManager().register(new RectTool({ shapeLayer }));
  stage.getToolManager().register(new CircleTool({ shapeLayer }));
  engine.setActiveTool('pointer');
}
</script>
```

### Undo/Redo

```ts
// Via keyboard shortcut (Ctrl+Z / Ctrl+Shift+Z) — automatic

// Via API
engine.stage.value?.undoManager.undo();
engine.stage.value?.undoManager.redo();
engine.stage.value?.undoManager.canUndo; // boolean
```

### Scene Events

```ts
engine.stage.value?.on('sceneChange', e => {
  const event = e.data;
  if (event.type === 'shapeChange') {
    // Save to disk
  }
});
```

### Responsive Canvas

```vue
<!-- Fill parent container -->
<CanvasRenderer width="100%" height="100%" @ready="onReady" />

<!-- Fixed size -->
<CanvasRenderer :width="800" :height="600" @ready="onReady" />
```

### Direct Draw Mode (no input)

```ts
const engine = useCanvasEngine({ bindInput: false });
// No tool manager, no mouse events — pure rendering
```

## License

GPL-3.0-only, with a separate commercial license available from the
copyright holder. See [LICENSING.md](../../LICENSING.md).
