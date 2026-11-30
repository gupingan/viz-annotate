# 动效规格

给 viz-annotate 的界面动效定一份唯一出处：什么该动、动多久、用什么曲线、什么绝对不许动。
参数集中在 [apps/desktop/src/lib/motion.ts](apps/desktop/src/lib/motion.ts)，时长与曲线命名在
[apps/desktop/tailwind.config.js](apps/desktop/tailwind.config.js)。

## 参数

| 档位 | 值 | 用途 |
| --- | --- | --- |
| `duration-fast` | 100ms | 微反馈、菜单、tooltip、所有离场 |
| `duration-base` | 150ms | 弹窗、折叠、淡入淡出、Tab 内容、列表条目 |
| `duration-slow` | 200ms | 抽屉、区域显隐、列表换位 |
| 镜头 | 220ms（节点 > 2000 降到 120ms） | 缩放按钮、Fit、骨架视图复位 |

| 曲线 | 值 | 用途 |
| --- | --- | --- |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | 进入 |
| `ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | 离开 |
| `ease-spring` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 只给按压回弹与 FAB 这类小弹性物件 |

进入慢、离开快。用户等的是「出现」，不是「消失」。

## 分级现状

| 级别 | 效果 | 参数 |
| --- | --- | --- |
| 页面 | 路由切换纯淡入，无位移 | 出 100 / 入 150 |
| 区域 | 左右侧列显隐：淡入 + `scaleX` 0.98，宽度仍瞬时 | 出 150 / 入 200 |
| 浮层 | dialog、alert-dialog、sheet、dropdown、select、popover、tooltip、hover-card、context-menu 的 fade + zoom-95 + slide-2 | 面板 150 / 菜单 100 |
| 组件 | Tab 内容淡入、设置项搜索命中淡入、面板折叠（`grid-template-rows` 0fr↔1fr） | 150 / 200 |
| 元素 | 列表条目增删与换位、缩略图淡入、空态淡入、FAB 逐条错开、多选控制条浮入 | 100–150，FAB 每条间隔 26ms |
| 反馈 | 文字按钮下沉 1px + 底色压到 `active`；图标按钮再叠 0.96 缩放；拖拽手柄悬停 60% 主色、拖动中 100% | 150 |
| 镜头 | 缩放至 X%、Fit、100%，骨架视图的适配与复位 | 220 / 120 |

## 硬约束

- **只动 `transform` 与 `opacity`。** 动 width/height/top/left/margin 会逐帧触发 layout。
  进度条用 `scaleX` + `origin-left`，不用 `width`。
- **手势永远跟手。** 滚轮缩放、拖动平移、绘制、面板拖宽一律零动画；镜头缓动在 `wheel`
  与 `pointerdown` 时立刻让路。
- **虚拟列表不做条目进出场。** 图片列表与标注列表的条目在滚动里反复进出，动画会跟着
  滚动抖，且 `TransitionGroup` 换位要读全部子元素偏移。
- **`TransitionGroup` 的离场条目靠 `onBeforeLeave` 把当前位置钉成内联样式再脱离文档流**，
  不用 `absolute` 类：网格里一 absolute 就丢掉格子跳到容器左上角，block 列表里行自带的
  `relative` 又会压过 `absolute` 类。分组容器仍须 `relative` 做偏移基准。
- **纯淡入用 `animate-fade-in`（只动 opacity 的 keyframes），不用 `animate-in fade-in-0`**：
  后者的 keyframes 带 transform，动画结束回到 `none` 那一帧会重新栅格化，文字抖一下。
- **keyframes 里不写 `filter`。** 给正在动画的内容加 blur，Chromium 按动画中间态光栅化整块，
  字形出现横向波纹，要滚动强制重绘才恢复；流式输出每来一段新建一块时尤其明显。
  淡入用 opacity 与 transform 就够，这两个走合成器。
- **`TransitionGroup` 的直接子节点全部要带 key，静态那一个也算**（「新建项目」之类的
  固定卡片漏 key，开发环境就会告警）。
- **同屏动画控制在几十个以内**；首屏不做全量 stagger。
- **系统开了减弱动态效果就全停**（`prefers-reduced-motion`，用 `0.01ms` 而不是 `0`，
  否则 `transitionend` 不触发，靠它收尾的组件会卡在离场态）。
- 动画类名串必须留在 `apps/desktop/src` 或 `packages/ui/src` 下 —— Tailwind 的 content
  glob 只扫这两处，写在别的包里那些类根本不会被生成。
- `ease-[cubic-bezier(...)]` 会被判成 ambiguous 而一个类都不生成，曲线一律走配置里的命名档。

## 不做

3D 翻转、视差、彩带、超过一次的回弹、页面级大位移滑动、卡片全量 FLIP 重排、
输入框逐字动画、任何 > 250ms 的常规交互（抽屉与镜头除外）。

## 自检

`pnpm --filter @viz-annotate/desktop test` 里的 `interactionPolish`、`keyframesNoBlur` 与 `cameraTween` 钉住：
预设只含合成属性、命名时长与曲线真的编译得出 CSS、reduced-motion 块存在、
keyframes 里不出现 `filter`、`tap` 不与自带 transform 的元素同用、镜头换算精确且可逆。
