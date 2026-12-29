<div align="center">

![Viz Annotate](docs/assets/hero.svg)

[![CI](https://github.com/gupingan/viz-annotate/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gupingan/viz-annotate/actions/workflows/ci.yml)
[![npm: canvas-engine](https://img.shields.io/npm/v/@viz-annotate/canvas-engine)](https://www.npmjs.com/package/@viz-annotate/canvas-engine)
[![license: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

[English](README.en.md) · [简体中文](README.md)

</div>

A cross-platform desktop image annotation tool built on **Tauri v2 + Vue 3 + TypeScript + Rust**.

Ten annotation primitives (rectangles, polygons, points, segments, circles, ellipses, OBBs, pose keypoints), YOLO / COCO / VOC / CSV / JSON export, three AI-assisted inference backends, a conversational annotation agent, and multi-device sync over WebDAV.

## Pro Edition & Customization

For a **Pro edition** aimed at commercial delivery, closed-source integration or private deployment, or for customization of annotation workflows, UI and export formats, contact **gupingan6@outlook.com**.

Built on the complete feature set of the base edition, the Pro edition offers faster updates, more features and closer attention to detail, including enhancements not available in the base edition, along with customization and ongoing support:

- Faster updates: new features and fixes land first in Pro
- More features: additional capabilities beyond the base edition
- Finer polish: continuous improvements to UI, interaction and workflow details
- Customization and support: tailoring UI, workflows, model integration and deployment to real-world needs

The open-source edition remains complete under GPL-3.0-only; you are free to use, modify and share it.

## Preview

**Project home.** One card per project, showing its task type, label color dots and when it was last opened.

<p align="center"><img src="docs/assets/gallery/home-en.png" alt="Project home" width="947"></p>

**Agent annotation.** Describe the request in plain language. Tool calls, reasoning, the audit trail and revert points all live in one panel.

<p align="center"><img src="docs/assets/gallery/04-agent-chat-en.gif" alt="Agent annotation" width="786"></p>

**One-click assisted annotation.** The ONNX model drops boxes across the whole batch, and a task lock blocks manual edits on the image being written.

<p align="center"><img src="docs/assets/gallery/03-predict-onnx-en.gif" alt="One-click assisted annotation" width="600"></p>

**Polygon vertex editing.** Drag a vertex to follow the contour, double-click an edge to insert one, Delete to remove the selected vertex.

<p align="center"><img src="docs/assets/gallery/01-polygon-edit.gif" alt="Polygon vertex editing" width="1022"></p>

**Rotated boxes.** Drag the rotation handle to change orientation, drag a corner to resize, with live ruler and crosshair readouts.

<p align="center"><img src="docs/assets/gallery/02-obb-rotate-snap.gif" alt="Rotated box editing" width="910"></p>

**Pose keypoints.** Place keypoints one by one inside the box: solid means visible, translucent means occluded, hollow means hidden, and hovering shows the skeleton name.

<p align="center"><img src="docs/assets/gallery/06-pose-keypoints.gif" alt="Pose keypoint editing" width="910"></p>

## Features

### Annotation

- Ten annotation types: `rectangle` / `polygon` / `point` / `line` / `circle` / `ellipse` / `obb` / `fixed_obb` / `line_obb` / `pose`
- Fourteen built-in tools, twelve of which place shapes, including constrained variants such as fixed-width rectangles, fixed-width OBBs and fixed-length OBBs
- Five task modes: object detection, instance segmentation, pose estimation, rotated object detection, free mode
- Grouping and nested composition, per-object lock and visibility
- Per-image undo/redo stacks capped at 100 steps, alignment snapping, rulers and crosshair guides, fully remappable shortcuts
- Light and dark themes with dynamic OKLCH color ramps
- Chinese and English user interfaces

### Export

| Format | Output layout                                                         |
| ------ | --------------------------------------------------------------------- |
| YOLO   | `classes.txt` + `images/{train,val,test}` + `labels/{train,val,test}` |
| COCO   | `annotations.json` + `images/`                                        |
| VOC    | `Annotations/*.xml` + `JPEGImages/`                                   |
| CSV    | `annotations.csv` + `images/`                                         |
| JSON   | `annotations.json` (full point coordinates) + `images/`               |

### AI-assisted annotation

Three independent inference backends, selected per project:

- **Local ONNX** — the YOLO family (detect / segment / obb / pose) through ONNX Runtime, no Python required
- **Ultralytics Cloud** — the Ultralytics REST API
- **Custom Python scripts** — user scripts report results back through the `viz_sdk` stdout sentinel protocol

### Annotation agent

A chat interface that edits annotations directly: ask it to "add a person box on the second image" or "relabel the selected ones as bus" and it writes to the record.

- **14 tools**: read and write annotations, add/rename/delete labels, list and open images, delete images, run prediction, export, push sync, drop a rollback point. The panel's Tools tab lists every name, description and required permission, sourced from the very payload sent to the model
- **Per-action permissions**: read-only never prompts; editing annotations, editing labels, reverting, deleting images and pushing sync each have their own switch. When one is off, the agent asks — batched, so relabelling five selections is five calls but a single prompt, and the same kind of change within one message never asks twice. There is no master switch that turns everything on
- **Read before write**: editing a human-annotated record requires `annotation_read` first, and `expect` compares the current values field by field; a mismatch rejects the write
- **Explicit image attribution**: every annotation-writing tool carries an `image` argument matched character for character, so `a.b.jpg` and `a_b.jpg` are never confused
- **Rollback points** hang off user messages and are stacked per image, so a bad agent edit can be reverted to the state before it started
- **Current image only**: selection follows the workspace's active image and clears on switch
- Session transcripts stay on the local machine and are **never synced**

### Cloud sync

- **Two providers**: any WebDAV server and a Nutstore preset, each with its own connection settings plus concurrency and rate-limit parameters
- Project content and application settings sync separately; either can be enabled alone
- **Cross-device delete consistency**: a `deleted.json` tombstone list travels with the project and merges by deletion time, so deleting on both sides never clobbers the other
- **Conflict copies** are named after the provider that wrote them (`<name>.conflict-<provider>-<timestamp>`), and can be restored or cleared
- **Rate-limit breaker**: 429 / 503 pauses automatic push, the pause survives restarts, and manual push/pull always goes through
- Images are not part of the sync manifest; they are uploaded and fetched on demand

## Quick start

### Requirements

| Tool    | Version                     |
| ------- | --------------------------- |
| Node.js | `^20.19.0 \|\| >=22.12.0`   |
| pnpm    | 9 (`corepack enable`)       |
| Rust    | stable                      |

Building the Tauri app on Linux also needs these system libraries:

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
```

### Develop and build

Windows installers (`.exe` / `.msi`) are attached to [Releases](https://github.com/gupingan/viz-annotate/releases) and built by CI. They are unsigned, so Windows may show an "unknown publisher" prompt on first run. To build from source instead:

```sh
pnpm install        # install dependencies
pnpm tauri:dev      # desktop app in development mode (recommended)
pnpm tauri:build    # package the desktop app
```

`pnpm dev` starts the frontend only, which is fine for UI work; anything touching Rust commands needs `pnpm tauri:dev`.

## Repository layout

```text
viz-annotate/
├── apps/
│   ├── desktop/            # the Tauri desktop app
│   │   ├── src/            # Vue / TypeScript frontend
│   │   └── src-tauri/      # Rust backend
│   ├── engine-demo/        # canvas engine demo site
│   └── engine-docs/        # canvas engine documentation (VitePress)
├── packages/
│   ├── canvas-engine/      # framework-agnostic 2D annotation engine
│   ├── canvas-vue/         # Vue 3 integration layer for the engine
│   ├── composables/        # reusable Vue logic
│   ├── ui/                 # component library on top of reka-ui
│   ├── types/              # shared TypeScript types
│   ├── utils/              # utilities
│   └── i18n/               # internationalization
└── sdk_examples/           # Python SDK examples
```

## Data flow

```mermaid
graph TD
    A[Vue components / composables] --> B[Pinia stores]
    B --> C[src/api facade]
    C --> D[Tauri Rust commands]
    D --> E[filesystem / models / cloud storage]
```

- **Pinia stores** are the single runtime source of truth
- **The Rust backend** is the only place persistence happens
- **`packages/ui`** holds no state and talks to stores through props and events

## Core modules

- **Canvas engine** — [packages/canvas-engine/](packages/canvas-engine/): scene graph, rendering, hit testing, tool system, coordinate transforms
- **Vue bridge** — [packages/canvas-vue/](packages/canvas-vue/): Stage lifecycle, reactive viewport projection, rulers
- **Annotation bridge** — [packages/composables/src/engine-bridge.ts](packages/composables/src/engine-bridge.ts): two-way `Annotation` ↔ engine `Shape` conversion
- **Project state** — [apps/desktop/src/stores/project.ts](apps/desktop/src/stores/project.ts): annotation records, labels, image navigation
- **Application settings** — [apps/desktop/src/stores/app.ts](apps/desktop/src/stores/app.ts): theme, shortcuts, canvas parameters
- **Tauri commands** — [apps/desktop/src-tauri/src/commands/](apps/desktop/src-tauri/src/commands/)
- **Agent tool layer** — [apps/desktop/src/lib/agentTools.ts](apps/desktop/src/lib/agentTools.ts): execution of the 14 tools, `expect` comparison, coordinate validation
- **Agent tool declarations** — [apps/desktop/src-tauri/src/llm/](apps/desktop/src-tauri/src/llm/): tool schemas, permission mapping, system prompt
- **Export formats** — [apps/desktop/src-tauri/src/export/](apps/desktop/src-tauri/src/export/)
- **Inference backends** — [apps/desktop/src-tauri/src/inference/](apps/desktop/src-tauri/src/inference/)
- **Cloud sync** — [apps/desktop/src-tauri/src/sync/](apps/desktop/src-tauri/src/sync/)

The engine (`packages/canvas-engine`, `packages/canvas-vue`) is also published to npm with its own documentation site and demo site.

## Common scripts

```sh
pnpm dev              # frontend only
pnpm tauri:dev        # Tauri development mode
pnpm tauri:build      # package the desktop app
pnpm tauri:icon       # regenerate platform icons from icon.png

pnpm build            # build every package
pnpm type-check       # type checking
pnpm test             # all tests
pnpm format           # Prettier formatting
pnpm format:check     # formatting check

pnpm engine-demo      # canvas engine demo site
pnpm docs:dev         # canvas engine documentation
```

## Testing

```sh
pnpm test                                                # frontend
cargo test --lib --manifest-path apps/desktop/src-tauri/Cargo.toml   # backend
```

| Scope                    |   Tests |
| ------------------------ | ------: |
| Rust (`src-tauri`)       |     271 |
| `packages/canvas-engine` |     368 |
| `packages/composables`   |     159 |
| `packages/ui`            |      38 |
| `packages/utils`         |      33 |
| `apps/desktop`           |     209 |
| `packages/canvas-vue`    |      17 |
| `packages/i18n`          |      18 |
| **Frontend total**       | **842** |

Six end-to-end cases in `apps/desktop/src-tauri/src/inference/yolo_onnx/tests.rs` need a local model and sample images from `test_models/`, which is not distributed with the repository. When that directory is missing they skip automatically and the remaining 265 run.

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the same two suites: a Node 20 / 22 matrix for type checking, builds and frontend tests, plus a separate Rust job for the backend.

## Performance

These numbers come from the demo site's `/bench` page (`pnpm engine-demo` → Bench in the nav → measure → copy Markdown). Shapes fill a 1160×640 viewport, `pixelRatio` is pinned to 1, and coordinates come from a fixed-sequence generator. Measured on Windows with Chrome 158, 20 logical cores.

| Shapes | Mean frame | P95 frame | Mean pick | Mean box-select |
| -----: | ---------: | --------: | --------: | --------------: |
|    200 |    0.93 ms |   1.60 ms |   0.006 ms |        0.037 ms |
|   1000 |    2.68 ms |   3.20 ms |   0.009 ms |        0.041 ms |
|   3000 |    8.72 ms |   9.90 ms |   0.019 ms |        0.134 ms |

- One frame includes both the scene canvas and the hit canvas, and scales roughly linearly with shape count; 3000 shapes still fit inside the 16.7 ms budget for 60 fps
- Picking is one O(1) pixel read plus a scene-graph walk matching `colorKeyNumber`; at 3000 nodes it costs 0.019 ms, so the walk is nowhere near the bottleneck
- Box selection compares `getWorldAABB()` per shape: 0.13 ms at 3000 shapes

## Python SDK

`apps/desktop/src-tauri/assets/viz_sdk.py` ships with the application; user scripts `import` it to talk to the backend:

```python
from viz_sdk import parse_args, submit

args = parse_args()
submit([{"label_name": "person", "bbox": [100, 50, 300, 400]}])
```

A result may carry `bbox`, `polygon`, `obb` and `keypoints` at once, and the project's task mode decides which are used. Full examples live in [sdk_examples/](sdk_examples/); the four `inline_editor/` examples run inference inside the script itself.

## Data and privacy

Project data lives on the local machine:

```text
<data directory>/<project id>/
├── cfg.json          # project configuration
├── deleted.json      # deletion tombstones (synced)
├── records/          # one annotation record per image
└── predict.json      # AI predictions (synced on demand)
```

Field boundaries for sync:

- **Never uploaded**: local paths (`imageDir`, model paths, the Python interpreter), `dataDir`, WebDAV credentials, and working state such as `lastUsedAt`
- **Uploaded**: annotation records, project configuration, the deletion list, labels, and API keys on demand (revocable)

The WebDAV password is stored as plaintext in the local `settings.json`, unencrypted. That is a deliberate trade-off, and the cost is that anyone with read access to this machine's files can read the credential. Do not commit `settings.json` to any repository or send it to anyone.

## Public releases

The public branch carries source code and documentation only. The repository cognition index, internal development conventions, MCP configuration and the release tooling stay on the internal line and are not published. The published branch is named `main`, which is what `.changeset/config.json`'s `baseBranch` and all four workflows under `.github/workflows/` point at.

## Design patterns

| Pattern                        | Where                                          |
| ------------------------------ | ---------------------------------------------- |
| Monorepo split by domain       | `packages/*` divided by responsibility         |
| Composition API + `<script setup>` | every Vue component                        |
| Pinia + automatic persistence  | `useAppStore`, `useProjectStore`               |
| API facade                     | `src/api/index.ts`                             |
| Headless UI + CVA              | `packages/ui`                                  |
| Fat composable                 | `useCanvas` carries the canvas core            |
| Callback decoupling            | the canvas hands results back to the store     |
| Command modules in the backend | Rust `commands/` split by domain               |
| Mirrored types                 | TS `packages/types` maps onto Rust `models/`   |

## Theme and styling

Tokens live in one place: [apps/desktop/src/styles/tailwind.css](apps/desktop/src/styles/tailwind.css). `:root` is light, `.dark` is dark, and both blocks declare the same variable names with different values.

- **Values are bare OKLCH triples** (`L C H`, 0-1 scale, e.g. `0.406 0.0256 256.79`); the `oklch(...)` wrapper is applied centrally by [tailwind.config.js](apps/desktop/tailwind.config.js), so never wrap inside a variable
- **Four surface levels strictly increase**: `background` < `surface` < `elevated` < `overlay`. In light mode `elevated` and `overlay` are both pure white and the layering comes from shadows
- **Four text levels**, each checked for contrast against the surface: body >14:1, secondary ≥8.5:1, muted ≥4.5:1, faint ≥3:1
- **The accent is a parameter, not a constant**: eleven selectable theme colors, each with a light-mode and dark-mode lightness, written at runtime by [useTheme.ts](packages/composables/src/useTheme.ts) into `--accent-light` / `--accent-dark`; `--primary` and `--ring` are derived from it
- **Text on the accent switches per mode**: dark accent in light mode gets white text, bright accent in dark mode gets dark text, declared in `--primary-fg-light` / `--primary-fg-dark`
- **Both alias blocks go through `var()` chains** (`--card: var(--surface)`), so changing a level moves everything that follows
- The theme color swatches in Settings show **the color you would actually get in the current mode**, not the brand color
- Motion durations, easing curves, tiering and the explicit not-do list are in [docs/motion-spec.md](docs/motion-spec.md); the single source of the parameters is [apps/desktop/src/lib/motion.ts](apps/desktop/src/lib/motion.ts)

## Notes

- `packages/ui` is built on reka-ui
- Formatting uses Prettier 3 with `prettier-plugin-tailwindcss`
- Line endings are normalized to LF via `.gitattributes`
- Field naming is camelCase across the boundary: every struct crossing IPC, disk or the cloud carries `#[serde(rename_all = "camelCase")]`, the TypeScript side mirrors it verbatim, and `wireNames.test.ts` parses the Rust structs and TS interfaces to compare them, including command parameter names
- **Two external protocols are the exception**: the Python SDK (`label_name` in `viz_sdk.submit()`, absorbed by serde aliases on `PredictResult`) and the agent tool schema (`annotation_type`, `label_id` and friends in `llm/tools.rs`, mapped to camelCase fields by `WIRE_TO_FIELD` in `annotationInput.ts`)
- **No compatibility for old spellings**: `cfg.json`, `records/*.json` and `predict.json` accept camelCase only, so files written before a rename cannot be read back. Development data was converted in one pass
- **Config schema versions start at 1**: three fields were renamed during development (`models[].provider` → `dialect` in `agent.json`, `provider` → `backend` in `predict.json`, `auxiliary.lineWidth` → `crosshairWidth` in `settings.json`), each with a `migrate_step` at the time. Local files already carry the final field names, so the first release resets every schema's `CURRENT` to 1 and deletes those steps. `adopt` re-stamps a version above `CURRENT` rather than failing, so already-migrated files still load; files frozen at an intermediate version are no longer rewritten
- **The pipeline is still there for the next rename**: `adopt` in `versioned.rs` reads the version, fills defaults, runs `migrate_step` per level, drops unknown keys and stamps `CURRENT`

## License

[GPL-3.0-only](LICENSE), with a separate commercial license available.

Derivative works must remain under GPL-3.0-only. Closed-source integration into a commercial product, or any use that cannot fulfil the GPL source-availability obligations, requires a separate commercial license. See [LICENSING.md](LICENSING.md).
