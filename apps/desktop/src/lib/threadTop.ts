/**
 * 顶栏那条「贴顶发言」该显示哪一句。
 *
 * 抽成纯函数是为了能被单测钉住：这类判断的 bug 是「在两条之间来回跳」，
 * 只在特定滚动位置出现，肉眼很难每次都复现。
 */

/** 一条自己的发言在滚动容器里的位置 */
export interface MineRow {
  /** 在完整消息列表里的下标 */
  index: number;
  /** 顶边，容器内坐标 */
  top: number;
  height: number;
}

/**
 * 取压在视口最上那条：顶栏写的是「现在正读到这句」。
 *
 * 一条长发言占满视口时只能是它，不能是刚在底部露个头的那条 —— 后者会让
 * 顶栏在两条之间来回跳。全部划过去了才退到最后一条。
 *
 * @param rows 自己的发言，按文档顺序
 * @param scrollTop 容器滚动位置
 * @param slack 顶边容差，贴到边上时不算划过去
 */
export function topmostMineIndex(rows: readonly MineRow[], scrollTop: number, slack = 8): number {
  let last = 0;
  for (const row of rows) {
    last = row.index;
    if (row.top + row.height > scrollTop + slack) return row.index;
  }
  return last;
}
