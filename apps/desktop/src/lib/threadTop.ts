/**
 * 顶栏那条「贴顶发言」该显示哪一句。
 *
 * 语义是**当前正在读的那一轮**：一轮从自己的一条发言起，到下一条自己的发言之前。
 * 所以取最后一条已经到达或越过视口顶边的发言 —— 读它的回复时仍算这一轮，
 * 直到滚进上一轮的内容才换。
 *
 * 抽成纯函数是为了能被单测钉住：这类判断的 bug 是「在两条之间来回跳」或
 * 「跳早了一轮」，只在特定滚动位置出现，肉眼很难每次都复现。
 */

/** 一条自己的发言在滚动容器里的位置 */
export interface MineRow {
  /** 在完整消息列表里的下标 */
  index: number;
  /** 顶边，容器内坐标 */
  top: number;
}

/**
 * @param rows 自己的发言，按文档顺序
 * @param scrollTop 容器滚动位置
 * @param slack 顶边容差，贴到边上时算已到达
 */
export function currentTurnIndex(rows: readonly MineRow[], scrollTop: number, slack = 8): number {
  let current = rows[0]?.index ?? 0;
  for (const row of rows) {
    if (row.top > scrollTop + slack) break;
    current = row.index;
  }
  return current;
}
