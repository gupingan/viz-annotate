<div align="center">

![Viz Annotate](docs/assets/hero.svg)

[![CI](https://github.com/gupingan/viz-annotate/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gupingan/viz-annotate/actions/workflows/ci.yml)
[![npm: canvas-engine](https://img.shields.io/npm/v/@viz-annotate/canvas-engine)](https://www.npmjs.com/package/@viz-annotate/canvas-engine)
[![license: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

[English](README.en.md) · 简体中文

</div>

跨平台桌面图像标注工具，基于 **Tauri v2 + Vue 3 + TypeScript + Rust**。

支持矩形、多边形、点、线段、圆、椭圆、OBB 与姿态关键点等十类标注对象，导出 YOLO / COCO / VOC / CSV / JSON，内置三种 AI 辅助标注后端与一个对话式标注 Agent，并通过 WebDAV 做多设备云同步。

## Pro 版与定制

需要面向商业交付、闭源集成或私有化部署的 **Pro 版**，或希望定制标注流程、界面与导出格式，欢迎联系 **gupingan6@outlook.com**。

Pro 版在基础版完整功能之上，提供更快的更新节奏、更丰富的功能和更细致的体验打磨，包含基础版没有的增强功能，并支持按业务需求的定制与持续维护：

- 更新更快：新功能与问题修复优先在 Pro 版落地
- 功能更多：提供基础版没有的增强功能
- 细节打磨：持续优化界面、交互与工作流细节
- 定制与支持：可按实际业务场景定制界面、工作流、模型接入与部署方式

开源版保持完整可用，继续遵循 GPL-3.0-only，欢迎自由使用、修改与反馈。

## 预览

**项目首页**：每个项目一张卡片，任务类型、标签色点与最近打开时间都在卡片上。

<p align="center"><img src="docs/assets/gallery/home-zhcn.png" alt="项目首页" width="947"></p>

**Agent 对话式标注**：自然语言提需求，工具调用、思考过程、审计日志与回滚点都在同一个面板。

<p align="center"><img src="docs/assets/gallery/04-agent-chat-zhcn.gif" alt="Agent 对话式标注" width="791"></p>

**一键辅助标注**：ONNX 模型对整批图片落框，执行期间这张图被任务锁挡住手动编辑。

<p align="center"><img src="docs/assets/gallery/03-predict-onnx-zhcn.gif" alt="一键辅助标注" width="600"></p>

**多边形顶点编辑**：拖动顶点贴合轮廓，选中顶点红色高亮，双击边插入顶点，Delete 删除。

<p align="center"><img src="docs/assets/gallery/01-polygon-edit.gif" alt="多边形顶点编辑" width="1022"></p>

**OBB 旋转框**：拖旋转手柄改变朝向，拖角点改尺寸，标尺与准星给出实时坐标读数。

<p align="center"><img src="docs/assets/gallery/02-obb-rotate-snap.gif" alt="OBB 旋转框" width="910"></p>

**姿态关键点**：在包围盒内逐个落关键点，实心为可见、半透明为遮挡、空心为隐藏，悬停显示骨骼名称。

<p align="center"><img src="docs/assets/gallery/06-pose-keypoints.gif" alt="姿态关键点" width="910"></p>

## 功能

### 标注

- 十种标注对象：`rectangle` / `polygon` / `point` / `line` / `circle` / `ellipse` / `obb` / `fixed_obb` / `line_obb` / `pose`
- 十四种内置工具，其中十二种负责落形状，含定宽矩形、定宽 OBB、定长 OBB 等按约束落点的变体
- 五种任务类型：目标检测、实例分割、姿态估计、旋转目标检测、自由模式
- 分组与嵌套组合、单对象锁定与隐藏
- 逐图独立的撤销栈（上限 100 步）、对齐吸附、标尺与准星、可自定义快捷键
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

三个推理后端互不依赖，按项目配置选择：

- **本地 ONNX** — YOLO 系列 detect / segment / obb / pose，走 ONNX Runtime，无需 Python
- **Ultralytics Cloud** — Ultralytics REST API
- **自定义 Python 脚本** — 用户脚本经 `viz_sdk` 的 stdout 哨兵协议回传结果

### Agent 标注助手

对话式改标注：说「给第二张图加一个 person 框」「把选中的那条标签换成 bus」，助手直接落盘。

- **14 件工具**：读写标注、增删改标签、列图与切图、删图、跑预测、导出、云同步、撤回滚点；面板的「工具」页签列全每件的名字、说明与所需权限，内容取自发给模型的那一份
- **权限逐条控制**：只读永远放行；增删改标注、增删改标签、回滚、删图、推同步各自独立开关，关着就问人，一次问一批（选中五条改标签是五条调用，只弹一次），同一条消息里同类改动不重复问，没有一开全开的总开关
- **读后再写**：改人工标过的标注前必须先 `annotation_read`，`expect` 逐字段比对当前值，对不上就拒
- **多图明确归属**：动标注的工具都带 `image`，文件名逐字符对齐，`a.b.jpg` 与 `a_b.jpg` 不会认错
- **可回滚点**挂在用户发言上，按图分栈；助手自己改坏了能一键退回动手之前
- **只动当前图**：选中状态跟着工作区当前图走，切图即清
- 会话记录只存本机，**不参与同步**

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

Windows 安装包（`.exe` / `.msi`）在 [Releases](https://github.com/gupingan/viz-annotate/releases) 下载，由 CI 构建。安装包未做代码签名，首次运行 Windows 可能提示「未知发布者」。也可以从源码构建：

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
└── sdk_examples/           # Python SDK 示例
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
- **Agent 工具层** — [apps/desktop/src/lib/agentTools.ts](apps/desktop/src/lib/agentTools.ts)：14 件工具的执行、`expect` 比对、坐标校验
- **Agent 工具声明** — [apps/desktop/src-tauri/src/llm/](apps/desktop/src-tauri/src/llm/)：工具 schema、权限归属、系统提示词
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
| Rust（`src-tauri`）      |     271 |
| `packages/canvas-engine` |     368 |
| `packages/composables`   |     159 |
| `packages/ui`            |      38 |
| `packages/utils`         |      33 |
| `apps/desktop`           |     209 |
| `packages/canvas-vue`    |      17 |
| `packages/i18n`          |      18 |
| **前端合计**             | **842** |

`apps/desktop/src-tauri/src/inference/yolo_onnx/tests.rs` 里的 6 条端到端用例需要本地模型与样图，位于未随仓库分发的 `test_models/`；目录不存在时这些用例自动跳过，其余 265 条照常运行。

CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）跑同样的两组检查：Node 20 / 22 矩阵做类型检查、构建与前端测试，Rust job 单独跑后端测试。

## 性能

数字来自演示站的 `/bench` 页（`pnpm engine-demo` → 导航 Bench → 开始测量 → 复制 Markdown）。
形状铺满 1160×640 视口，`pixelRatio` 钉在 1，坐标由定种子序列生成，测量机是 Windows + Chrome 158（20 核）。

| 形状数 | 帧时长均值 | 帧时长 P95 | 拾取均值 | 框选均值 |
| -----: | ---------: | ---------: | -------: | -------: |
|    200 |    0.93 ms |    1.60 ms | 0.006 ms |  0.037 ms |
|   1000 |    2.68 ms |    3.20 ms | 0.009 ms |  0.041 ms |
|   3000 |    8.72 ms |    9.90 ms | 0.019 ms |  0.134 ms |

- 一次帧时长含场景画布与命中画布两次重绘，随形状数近似线性；3000 个形状仍在 60fps 的 16.7ms 预算内
- 拾取是一次 O(1) 像素读加一趟场景图遍历（按 `colorKeyNumber` 找形状），3000 节点下 0.019ms，遍历还远不构成瓶颈
- 框选逐个比对 `getWorldAABB()`，3000 形状 0.13ms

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

- **不上传**：本机路径（`imageDir`、模型路径、Python 解释器）、`dataDir`、WebDAV 连接凭据、`lastUsedAt` 等工作状态
- **上传**：标注记录、项目配置、删除清单、标签，以及按需的 API Key（可撤销）

WebDAV 密码明文保存在本机 `settings.json`，不加密。这是有意的取舍，代价是拿到这台机器的文件就能读到凭据；请不要把 `settings.json` 提交进任何仓库或发给别人。

## 开源发布

公开分支只带源码与文档：仓库认知索引、开发约定文档、MCP 配置与发布脚本留在内部开发线，
不随公开分支发布。做法是从主线切出一条只含前者的分支再推，分支名用 `main`——
`.changeset/config.json` 的 `baseBranch` 与 `.github/workflows/` 下四条流水线都指着它。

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

令牌表集中在 [apps/desktop/src/styles/tailwind.css](apps/desktop/src/styles/tailwind.css)，`:root` 是亮色、`.dark` 是暗色，两块同名变量只换值。

- **值是裸 OKLCH 三元组**（`L C H`，0-1 制，如 `0.406 0.0256 256.79`），`oklch(...)` 包裹由 [tailwind.config.js](apps/desktop/tailwind.config.js) 统一做，别在变量里写包裹
- **表面四级严格递进**：`background` < `surface` < `elevated` < `overlay`。亮色下 `elevated` / `overlay` 同为纯白，层高由阴影决定
- **文字四档**，每档对着 surface 验过对比度：正文 >14:1、次级 ≥8.5:1、弱化 ≥4.5:1、极淡 ≥3:1
- **主色是参数不是常量**：11 个可选主题色，亮暗各有一档明度，由 [useTheme.ts](packages/composables/src/useTheme.ts) 运行时写进 `--accent-light` / `--accent-dark`，`--primary` / `--ring` 全部从它派生
- **主色上的字按模式分档**：亮色档主色深用白字，暗色档主色亮用深字，写在 `--primary-fg-light` / `--primary-fg-dark`
- **别名层两块都走 `var()` 链**（`--card: var(--surface)`），改层级才都跟着走
- 设置里的主题色色块显示**当前主题下会得到的那个颜色**，不是品牌本色
- 界面动效的时长、曲线、分级与禁则在 [docs/motion-spec.md](docs/motion-spec.md)，参数唯一出处是 [apps/desktop/src/lib/motion.ts](apps/desktop/src/lib/motion.ts)

## 注意事项

- `packages/ui` 基于 reka-ui
- 格式化使用 Prettier 3 + `prettier-plugin-tailwindcss`
- 换行符统一为 LF，`.gitattributes` 已配置
- 跨语言的字段命名统一 camelCase：所有过 IPC / 落盘 / 上云的结构体都带 `#[serde(rename_all = "camelCase")]`，TS 侧逐字对齐，`wireNames.test.ts` 会解析 Rust 结构体与 TS 接口做比对，命令参数名同样校验
- **例外是两个对外协议**：Python SDK（`viz_sdk.submit()` 的 `label_name`，由 `PredictResult` 上的 serde alias 接住）与 Agent 工具 schema（`llm/tools.rs` 里的 `annotation_type`、`label_id` 等，由 `annotationInput.ts` 的 `WIRE_TO_FIELD` 映射到驼峰字段）
- **不保留老拼写兼容**：`cfg.json` / `records/*.json` / `predict.json` 只认 camelCase，改名之前落盘的文件读不进来。开发期数据已一次性转好
- **配置版本号从 1 起算**：开发期改过三次名（`agent.json` 的 `models[].provider` → `dialect`、`predict.json` 的 `provider` → `backend`、`settings.json` 的 `auxiliary.lineWidth` → `crosshairWidth`），当时各写了 `migrate_step`。本机文件早已是最终字段，首版发布把每个 schema 的 `CURRENT` 归回 1 并清掉那些迁移步骤。`adopt` 对高于 `CURRENT` 的版本只盖戳不报错，所以已迁移过的文件照常读；真正停在中间版本的老文件不再自动搬运，要手动改
- **改名字段仍走管道**：`versioned.rs` 的 `adopt`（先读版本 → 补缺 → 逐级 `migrate_step` → 丢未知键 → 盖 CURRENT）保留着，下次改名照它加步骤并递增版本

## 许可证

[GPL-3.0-only](LICENSE)，并提供单独的商业许可。

二次开发的衍生作品必须继续以 GPL-3.0-only 开源；想闭源集成进商业产品、或无法履行
GPL 源码义务的企业用途，需要另行取得商业许可（有偿或无偿）。完整说明见
[LICENSING.md](LICENSING.md)。
