/** 测试连接的结果 */
export interface SyncConnectionTest {
  /** 远端根目录下现有的条目路径 */
  entries: string[];
  /** 配置的远端根目录还不存在，推送时会自动建 */
  rootMissing: boolean;
}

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

/** 副本对应的对象 */
export type SyncConflictKind = 'config' | 'predict' | 'record';

/** 一个冲突副本 */
export interface SyncConflictItem {
  /** 相对项目目录的副本路径，如 `records/a.jpg.json.conflict-1719000000` */
  relativePath: string;
  /** 它对应的正主文件相对路径 */
  originalPath: string;
  /** 副本产生时间，秒级时间戳 */
  createdAt: number;
  /** 副本对应的对象 */
  kind: SyncConflictKind;
  /** 标注记录副本所属的图片文件名，其余两类为 null */
  imageFilename: string | null;
}

/** 一次推送的结果 */
export interface SyncPushReport {
  /** 写入成功的远端相对路径 */
  pushed: string[];
  /** 其中覆盖了远端不同版本的，旧版已存成本地副本 */
  overwritten: string[];
  /** 远端内容与本地要写的一致，没有写入的远端相对路径 */
  unchanged: string[];
  /** 每项形如 `远端路径: 原因` */
  errors: string[];
}
