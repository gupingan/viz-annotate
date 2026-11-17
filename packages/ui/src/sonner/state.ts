/**
 * toast 组件的运行时配置。
 *
 * 只有「能不能复制」这一项，由 `<Toaster>` 的 prop 驱动。它不进 settings：
 * 这是组件自己的展示偏好，不是应用配置。
 */
let copyable = true;

export function setToastCopyable(on: boolean) {
  copyable = on;
}

export function isToastCopyable() {
  return copyable;
}
