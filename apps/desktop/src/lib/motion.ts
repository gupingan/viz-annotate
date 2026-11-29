/**
 * 动效预设 —— 全站动画参数的唯一出处。
 *
 * 三条约束，都在这儿集中执行，散在各组件里的写法迟早漂移：
 *
 * - 只动 `transform` 与 `opacity`（合成层）。动 width/height/top/left 会逐帧触发 layout。
 * - 进入慢、离开快：进入 150ms 减速曲线，离开 100ms 加速曲线。用户等的是出现，不是消失。
 * - 幅度与体量成正比：小物件 4px 与 95% 缩放；页面级只淡入、不位移。
 *
 * 类名串由 Vue 的 `<Transition v-bind="...">` 消费，必须留在 apps/desktop/src 下 ——
 * Tailwind 的 content glob 只扫这里与 packages/ui，写到包里这些类根本不会被生成。
 */

/** 页面级：纯 opacity。整页滑动是廉价感来源 */
export const MOTION_PAGE = {
  mode: 'out-in',
  enterActiveClass: 'transition-opacity duration-base ease-standard',
  enterFromClass: 'opacity-0',
  leaveActiveClass: 'transition-opacity duration-fast ease-exit',
  leaveToClass: 'opacity-0',
} as const;

/** 通用淡入淡出：空态、命中过滤、区域内容 */
export const MOTION_FADE = {
  enterActiveClass: 'transition-opacity duration-base ease-standard',
  enterFromClass: 'opacity-0',
  leaveActiveClass: 'transition-opacity duration-fast ease-exit',
  leaveToClass: 'opacity-0',
} as const;

/** 浮层与列表条目：淡入 + 上浮 4px，离开只淡 */
export const MOTION_RISE = {
  enterActiveClass: 'transition-[opacity,transform] duration-base ease-standard',
  enterFromClass: 'translate-y-1 opacity-0',
  leaveActiveClass: 'transition-[opacity,transform] duration-fast ease-exit',
  leaveToClass: 'opacity-0',
} as const;

/**
 * 左右侧列显隐。
 *
 * 宽度仍是瞬时变化的 —— 画布必须马上拿到新尺寸，不能等动画。这里用淡入 + 横向微缩
 * 去盖住那次突变：scaleX 只影响自身合成层，不参与布局。
 */
export const MOTION_ZONE = {
  enterActiveClass: 'transition-[opacity,transform] duration-slow ease-standard',
  enterFromClass: 'scale-x-[0.98] opacity-0',
  leaveActiveClass: 'transition-[opacity,transform] duration-base ease-exit',
  leaveToClass: 'scale-x-[0.98] opacity-0',
} as const;

/**
 * 列表条目的增删与换位。
 *
 * 用在**用户驱动**的增删上：删项目、加标签、搜索过滤。三条边界：
 *
 * - 虚拟列表（图片列表、标注列表）不用它 —— 条目在滚动里反复进出，
 *   动画会跟着滚动抖，而且 TransitionGroup 换位要读全部子元素偏移。
 * - 离场条目要脱离文档流兄弟才会滑拢，靠 `onBeforeLeave` 把当前位置钉成内联样式，
 *   不用 `absolute` 类：网格里一 absolute 就丢掉格子跳到容器左上角；block 列表里
 *   行自带的 `relative` 又会压过 `absolute` 类。分组容器仍须 `relative` 做偏移基准。
 * - 全部直接子节点都要带 key，静态那一个也算。
 */
export const MOTION_LIST = {
  tag: 'div',
  enterActiveClass: 'transition-[opacity,transform] duration-base ease-standard',
  enterFromClass: 'translate-y-1 opacity-0',
  enterToClass: 'translate-y-0 opacity-100',
  leaveActiveClass: 'transition-opacity duration-fast ease-exit',
  leaveFromClass: 'opacity-100',
  leaveToClass: 'opacity-0',
  moveClass: 'transition-transform duration-base ease-standard',
  onBeforeLeave(el: Element) {
    const node = el as HTMLElement;
    node.style.left = `${node.offsetLeft}px`;
    node.style.top = `${node.offsetTop}px`;
    node.style.width = `${node.offsetWidth}px`;
    node.style.height = `${node.offsetHeight}px`;
    node.style.position = 'absolute';
  },
} as const;
