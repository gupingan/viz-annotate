# viz-annotate

跨平台桌面图像标注工具，基于 **Tauri v2 + Vue 3 + TypeScript + Rust**。

支持矩形、多边形、点、线段、OBB、姿态关键点六类标注，导出 YOLO / COCO / VOC / CSV / JSON，内置四种 AI 辅助标注后端，并通过 WebDAV 做多设备云同步。

## 功能

### 标注

- 六种标注对象：`rectangle` / `polygon` / `point` / `line` / `obb` / `pose`
- 五种任务类型：目标检测、实例分割、姿态估计、旋转目标检测、自由模式
- 分组与嵌套组合、单对象锁定与隐藏
- 无限撤销重做、对齐吸附、标尺与准星、可自定义快捷键
- 亮暗主题与动态配色（OKLCH）
- 中文 / 英文界面

### 导出

| 格式 | 输出结构                                                              |
| ---- | --------------------------------------------------------------------- |
| YOLO | `classes.txt` + `images/{train,val,test}` + `labels/{train,val,test}` |
| COCO | `annotations.json` + `images/`                                        |
| VOC  | `Annotations/*.xml` + `JPEGImages/`                                   |
| CSV  | `annotations.csv` + `images/`                                         |
| JSON | `annotations.json`（含完整点坐标）+ `images/`                         |

### AI 辅助标注

四个推理后端互不依赖，按项目配置选择：

- **本地 ONNX** — YOLO 系列 detect / segment / obb / pose，走 ONNX Runtime，无需 Python
- **远程视觉大模型** — OpenAI 兼容的视觉 API
- **自定义 Python 脚本** — 用户脚本经 `viz_sdk` 的 stdout 哨兵协议回传结果
- **Ultralytics Cloud** — Ultralytics REST API

### 云同步

- **两种同步方式**：自定义 WebDAV 服务器、坚果云预设，各自持有独立的一套连接配置与并发 / 限流参数
- **项目内容与应用设置分开同步**，可以只同步其一
- **跨设备删除一致性**：`deleted.json` 墓碑清单随项目推拉，按删除时刻取并集，两边同时删除不互相覆盖
- **冲突副本**命名带同步方式标识（`<原名>.conflict-<方式>-<时间戳>`），可恢复、可清理
- **限流熔断**：429 / 503 自动暂停自动推送，暂停状态跨重启保留，手动推拉始终放行
- 图片不进同步清单，由云管理按需上传下载

## 快速开始

### 环境要求

| 工具    | 版本                        |
| ------- | --------------------------- |
| Node.js | `^20.19.0 \|\| >=22.12.0`   |
| pnpm    | 9（`corepack enable` 即可） |
| Rust    | stable                      |

Linux 上编译 Tauri 还需要系统库：

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
```

### 开发与构建

暂未提供预编译安装包，请从源码构建。

```sh
pnpm install        # 安装依赖
pnpm tauri:dev      # 桌面应用开发模式（推荐）
pnpm tauri:build    # 打包桌面应用
```

`pnpm dev` 只起前端，适合调 UI；涉及 Rust 命令的功能要用 `pnpm tauri:dev`。

## 仓库结构

```text
viz-annotate/
├── apps/
│   ├── desktop/            # Tauri 桌面应用
│   │   ├── src/            # Vue / TS 前端
│   │   └── src-tauri/      # Rust 后端
│   ├── engine-demo/        # 画布引擎演示站
│   └── engine-docs/        # 画布引擎文档（VitePress）
├── packages/
│   ├── canvas-engine/      # 框架无关的 2D 标注引擎
│   ├── canvas-vue/         # 引擎的 Vue 3 集成层
│   ├── composables/        # 可复用 Vue 逻辑
│   ├── ui/                 # 基于 reka-ui 的组件库
│   ├── types/              # 共享 TS 类型
│   ├── utils/              # 工具函数
│   └── i18n/               # 国际化
├── sdk_examples/           # Python SDK 示例
└── scripts/                # 发布脚本
```

## 数据流

```mermaid
graph TD
    A[Vue 组件 / Composable] --> B[Pinia Store]
    B --> C[src/api 外观层]
    C --> D[Tauri Rust 命令]
    D --> E[文件系统 / 模型 / 云存储]
```

- **Pinia store** 是运行时唯一数据源
- **Rust 后端**是持久化唯一来源
- **`packages/ui`** 不持有状态，通过 props / events 与 store 交互

## 核心模块

- **画布引擎** — [packages/canvas-engine/](packages/canvas-engine/)：场景图、渲染、命中测试、工具系统、坐标转换
- **引擎 Vue 桥接** — [packages/canvas-vue/](packages/canvas-vue/)：Stage 生命周期、视口响应式投影、标尺
- **标注桥接** — [packages/composables/src/engine-bridge.ts](packages/composables/src/engine-bridge.ts)：Annotation ↔ 引擎 Shape 双向转换
- **项目状态** — [apps/desktop/src/stores/project.ts](apps/desktop/src/stores/project.ts)：标注记录、标签、图片导航
- **应用设置** — [apps/desktop/src/stores/app.ts](apps/desktop/src/stores/app.ts)：主题、快捷键、画布参数
- **Tauri 命令** — [apps/desktop/src-tauri/src/commands/](apps/desktop/src-tauri/src/commands/)
- **导出格式** — [apps/desktop/src-tauri/src/export/](apps/desktop/src-tauri/src/export/)
- **推理后端** — [apps/desktop/src-tauri/src/inference/](apps/desktop/src-tauri/src/inference/)
- **云同步** — [apps/desktop/src-tauri/src/sync/](apps/desktop/src-tauri/src/sync/)

引擎（`packages/canvas-engine`、`packages/canvas-vue`）也发布到 npm，附带独立的文档与演示站。

## 常用脚本

```sh
pnpm dev              # 只起前端
pnpm tauri:dev        # Tauri 开发模式
pnpm tauri:build      # 打包桌面应用
pnpm tauri:icon       # 由 icon.png 重新生成各平台图标

pnpm build            # 全仓库构建
pnpm type-check       # 类型检查
pnpm lint             # Lint
pnpm test             # 全部测试
pnpm format           # Prettier 格式化
pnpm format:check     # 检查格式化

pnpm engine-demo      # 画布引擎演示站
pnpm docs:dev         # 画布引擎文档
```

## 测试

```sh
pnpm test                                                # 前端
cargo test --lib --manifest-path apps/desktop/src-tauri/Cargo.toml   # 后端
```

| 范围                     |  用例数 |
| ------------------------ | ------: |
| Rust（`src-tauri`）      |     158 |
| `packages/canvas-engine` |     336 |
| `packages/composables`   |     132 |
| `packages/utils`         |      26 |
| `packages/canvas-vue`    |      17 |
| **前端合计**             | **511** |

`apps/desktop/src-tauri/src/inference/yolo_onnx/tests.rs` 里的端到端用例需要本地模型与样图，位于未随仓库分发的 `test_models/`；目录不存在时这些用例自动跳过，其余 152 条照常运行。

CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）跑同样的两组检查：Node 20 / 22 矩阵做类型检查、构建与前端测试，Rust job 单独跑后端测试。

## Python SDK

`apps/desktop/src-tauri/assets/viz_sdk.py` 随应用打包，用户脚本 `import` 它与后端通信：

```python
from viz_sdk import parse_args, submit

args = parse_args()
submit([{"label_name": "person", "bbox": [100, 50, 300, 400]}])
```

支持同时返回 `bbox`、`polygon`、`obb`、`keypoints` 四类字段，按项目任务类型取用。完整示例见 [sdk_examples/](sdk_examples/)，四个 `inline_editor/` 示例演示在脚本里内联跑推理。

## 数据与隐私

项目数据存放在本机，布局如下：

```text
<数据目录>/<项目 id>/
├── cfg.json          # 项目配置
├── deleted.json      # 删除墓碑清单（参与同步）
├── records/          # 每张图一个标注记录
└── predict.json      # AI 预测结果（可选同步）
```

同步时的字段边界：

- **不上传**：本机路径（`image_dir`、模型路径、Python 解释器）、`data_dir`、WebDAV 连接凭据、`last_used_at` 等工作状态
- **上传**：标注记录、项目配置、删除清单、标签，以及按需的 API Key（可撤销）

WebDAV 密码明文保存在本机 `settings.json`，不加密。这是有意的取舍，代价是拿到这台机器的文件就能读到凭据；请不要把 `settings.json` 提交进任何仓库或发给别人。

## 开源发布

公开分支不带 AOCI 认知资产与本机配置：

```sh
bash scripts/make-public-branch.sh   # 默认切出 public 分支
git push -u origin public
```

脚本会剔除 `.aoci/`、`aoci*.txt`、`AGENTS.md`、`.mcp.json`、`scripts/`，并把它们追加进 `.gitignore`。推之前可以 `git ls-files | grep -i aoci` 确认干净。

## 设计模式

| 模式                               | 体现                                       |
| ---------------------------------- | ------------------------------------------ |
| Monorepo + 领域分包                | `packages/*` 按职责拆分                    |
| Composition API + `<script setup>` | 所有 Vue 组件                              |
| Pinia + 自动持久化                 | `useAppStore`、`useProjectStore`           |
| API Facade                         | `src/api/index.ts`                         |
| Headless UI + CVA                  | `packages/ui`                              |
| Fat Composable                     | `useCanvas` 承载画布核心                   |
| 回调解耦                           | 画布通过回调交回 store                     |
| 命令模块化后端                     | Rust `commands/` 按领域拆分                |
| 类型镜像                           | TS `packages/types` 与 Rust `models/` 对应 |

## 主题与样式

- Tailwind CSS 3 + OKLCH CSS 变量管理主题色
- `--primary` 等变量存 **OKLCH 分量**（如 `0.205 0 0`），供 Tailwind 读取
- `--primary-color` 等别名存完整 `oklch(...)`，供普通 CSS 使用
- 主题切换逻辑在 [packages/composables/src/useTheme.ts](packages/composables/src/useTheme.ts)

## 注意事项

- `packages/ui` 基于 reka-ui
- 格式化使用 Prettier 3 + `prettier-plugin-tailwindcss`
- 换行符统一为 LF，`.gitattributes` 已配置

## 许可证

[GPL-3.0-only](LICENSE)，并提供单独的商业许可。

二次开发的衍生作品必须继续以 GPL-3.0-only 开源；想闭源集成进商业产品、或无法履行
GPL 源码义务的企业用途，需要另行取得商业许可（有偿或无偿）。完整说明见
[LICENSING.md](LICENSING.md)。
