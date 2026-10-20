/** 一次拉取的结果 */
export interface SyncPullReport {
  /** 写入成功的远端相对路径 */
  pulled: string[];
  /** 不是同步目标而跳过的远端相对路径 */
  skipped: string[];
  /** 拉到了 cfg 但本机缺少图片目录 */
  needsRelink: boolean;
  /** 每项形如 `远端路径: 原因` */
  errors: string[];
}
