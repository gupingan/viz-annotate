# viz-annotate

基于 **Tauri v2 + Vue 3 + TypeScript** 的桌面端图像标注工具，支持矩形、多边形、点、线段、OBB 等标注类型，提供 YOLO / COCO / VOC / CSV / JSON 导出与 AI 辅助标注。

## 技术栈

- **前端**：Vue 3.5 + Vite 6 + Pinia + Vue Router + vue-i18n
- **后端**：Rust + Tauri v2
- **UI 组件库**：reka-ui + Tailwind CSS 3（位于 `packages/ui`）
- **推理**：ONNX Runtime、Python 脚本、Ultralytics API

## 仓库结构

```text
viz-annotate/
├── apps/desktop/          # Tauri 桌面应用
│   ├── src/               # Vue/TS 前端源码
│   └── src-tauri/         # Rust 后端源码
├── packages/
│   ├── types/             # 共享 TS 类型
│   ├── ui/                # 基于 reka-ui 的 UI 组件库
│   ├── composables/       # 可复用 Vue 逻辑（useCanvas 等）
│   ├── utils/             # 工具函数
│   └── i18n/              # 国际化配置
```

## 数据流

```mermaid
graph TD
    A[Vue 组件 / Composable] --> B[Pinia Store]
    B --> C[src/api 外观层]
    C --> D[Tauri Rust 命令]
    D --> E[文件系统 / 模型 / 导出]
```

- **Pinia store** 是运行时唯一数据源
- **Rust 后端** 是持久化唯一来源
- **`packages/ui`** 不持有状态，通过 props/events 与 store 交互

## 核心模块

- **画布引擎**：[packages/canvas-engine/](packages/canvas-engine/) — 渲染、命中测试、交互、坐标转换
- **引擎 Vue 桥接**：[packages/canvas-vue/](packages/canvas-vue/) — Stage 生命周期、视口响应式投影、标尺
- **标注桥接**：[packages/composables/src/engine-bridge.ts](packages/composables/src/engine-bridge.ts) — Annotation ↔ 引擎 Shape 双向转换
- **项目状态**：[apps/desktop/src/stores/project.ts](apps/desktop/src/stores/project.ts) — 标注记录、标签、图片导航
- **应用设置**：[apps/desktop/src/stores/app.ts](apps/desktop/src/stores/app.ts) — 主题、快捷键、画布参数
- **Tauri 命令**：[apps/desktop/src-tauri/src/commands/](apps/desktop/src-tauri/src/commands/)
- **导出格式**：[apps/desktop/src-tauri/src/export/](apps/desktop/src-tauri/src/export/)
- **推理后端**：[apps/desktop/src-tauri/src/predict/](apps/desktop/src-tauri/src/predict/)

## 常用脚本

```sh
pnpm install
pnpm dev              # 前端开发
pnpm tauri:dev        # Tauri 开发模式
pnpm build            # 全仓库构建
pnpm type-check       # 类型检查
pnpm format           # Prettier 格式化
pnpm format:check     # 检查格式化
pnpm tauri:build      # 打包桌面应用
```

## 主题与样式

- 使用 Tailwind CSS 3 + OKLCH CSS 变量管理主题色
- `--primary` 等变量存储 **OKLCH 分量**（如 `0.205 0 0`），供 Tailwind 读取
- `--primary-color` 等别名存储完整 `oklch(...)`，供普通 CSS 使用
- 主题色动态切换逻辑位于 [packages/composables/src/useTheme.ts](packages/composables/src/useTheme.ts)

## 设计模式

| 模式                               | 体现                                       |
| ---------------------------------- | ------------------------------------------ |
| Monorepo + 领域分包                | `packages/*` 按职责拆分                    |
| Composition API + `<script setup>` | 所有 Vue 组件                              |
| Pinia + 自动持久化                 | `useAppStore`、`useProjectStore`           |
| API Facade                         | `src/api/index.ts`                         |
| Headless UI + CVA                  | `packages/ui`                              |
| Fat Composable                     | `useCanvas` 承载画布核心                   |
| 回调解耦                           | canvas 通过回调交回 store                  |
| 命令模块化后端                     | Rust `commands/` 按领域拆分                |
| 类型镜像                           | TS `packages/types` 与 Rust `models/` 对应 |

## 注意事项

- `packages/ui` 基于 **reka-ui**
- 格式化使用 Prettier 3 + `prettier-plugin-tailwindcss`
- 换行符统一为 LF，`.gitattributes` 已配置
