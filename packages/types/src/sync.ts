import type { AppText, ReportError } from './error';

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
  /** 远端还是上次同步那版，没有拉的远端相对路径 */
  unchanged: string[];
  /** 远端还在、本机已经删掉的远端相对路径，不复活 */
  deletedLocally: string[];
  /** 拉到了 cfg 但本机缺少图片目录 */
  needsRelink: boolean;
  /** 每项是出错的远端相对路径与原因 */
  errors: ReportError[];
}

/** 副本对应的对象 */
export type SyncConflictKind = 'config' | 'predict' | 'record';

/** 一个冲突副本 */
export interface SyncConflictItem {
  /** 相对项目目录的副本路径，如 `records/a.jpg.json.conflict-nutstore-1719000000` */
  relativePath: string;
  /** 对应的原文件相对路径 */
  originalPath: string;
  /** 副本产生时间，秒级时间戳 */
  createdAtSec: number;
  /** 留下副本的是哪台同步方式。旧格式的副本为 null */
  provider: string | null;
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
  /** 云端自上次同步后被别的设备改过，本次没有覆盖的远端相对路径 */
  remoteChanged: string[];
  /** 每项是出错的远端相对路径与原因 */
  errors: ReportError[];
}

/** 云端的一个项目。目录名是 ID，显示名取自那份 cfg.json */
export interface RemoteProject {
  id: string;
  name: string;
}

/** 一次设置同步的结果 */
export interface SettingsSyncReport {
  /** 本次有没有真的写盘或落地 */
  changed: boolean;
  /** 云端被别的设备改过，自动推送没有覆盖 */
  remoteChanged: boolean;
  /** 覆盖前留下的本地副本路径 */
  conflictCopy: string | null;
  /** 给 toast 用的一句话 */
  message: AppText;
}

/** settings.json 的一个冲突副本 */
export interface SettingsConflict {
  /** 副本文件名，恢复与删除按它定位 */
  name: string;
  /** 留下副本的是哪台同步方式。旧格式的副本为 null */
  provider: string | null;
  /** 副本产生时间，秒级时间戳 */
  createdAtSec: number;
}

/** 同名文件怎么处理 */
export type CloudDuplicatePolicy = 'skip' | 'overwrite';

/** 同名对话框的五条路。「始终」那两条在本次传输内一直有效 */
export type CloudDuplicateDecision = 'cancel' | 'skip' | 'overwrite' | 'skipAll' | 'overwriteAll';

/** 传输方向 */
export type TransferDirection = 'upload' | 'download';

/** 一条的下场 */
export type TransferItemState =
  | { kind: 'pending' }
  | { kind: 'running' }
  | { kind: 'done' }
  | { kind: 'skipped' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: AppText };

/** 本地图盘的一个文件 */
export interface LocalImage {
  name: string;
  size: number;
}

/** 本地图盘的状态 */
export interface LocalImageDir {
  /** 项目还没选图片目录 */
  unset: boolean;
  path: string;
  /** 选了但目录不在 */
  exists: boolean;
}

/** 云管理列表的一行 */
export interface CloudImage {
  name: string;
  size: number;
  /** 云端最后修改时间，秒级时间戳 */
  modified: number | null;
  /** 扩展名认得出是图片。杂物也列出来，否则永远清不掉 */
  isImage: boolean;
  /** 本地图盘那份的字节数，没有就为空 */
  localSize: number | null;
}

/** 云管理弹窗一次要的全部现状 */
export interface CloudImageList {
  /** 云端图片目录还不存在 */
  dirMissing: boolean;
  images: CloudImage[];
  /** 本地有、云端没有的文件 */
  localOnly: LocalImage[];
  localDir: LocalImageDir;
}

/** 传输进度。约每 200ms 一条 */
export interface TransferProgress {
  jobId: string;
  /** 项目 id，与 Rust 侧 project_id 的 camelCase 对齐 */
  projectId: string;
  direction: TransferDirection;
  files: number;
  filesTotal: number;
  bytes: number;
  bytesTotal: number;
  /** 正在传的文件名，没有就为空 */
  current: string;
  /** 平均每秒字节 */
  speed: number;
  /** 剩余秒数，估不出来就为空 */
  eta: number | null;
}

/** 一条的下场变了 */
export interface TransferItemEvent {
  jobId: string;
  name: string;
  state: TransferItemState;
}

/** 整个任务跑完了 */
export interface TransferDone {
  jobId: string;
  /** 项目 id，与 Rust 侧 project_id 的 camelCase 对齐 */
  projectId: string;
  direction: TransferDirection;
  done: number;
  skipped: number;
  /** 每项是出错的文件名与原因 */
  failed: ReportError[];
  cancelled: boolean;
}

/** 任务概况 */
export interface TransferJobSummary {
  id: string;
  /** 项目 id，与 Rust 侧 project_id 的 camelCase 对齐 */
  projectId: string;
  direction: TransferDirection;
  files: number;
  filesTotal: number;
  bytes: number;
  bytesTotal: number;
  current: string;
  cancelled: boolean;
  finished: boolean;
}

/** 限流暂停的状态 */
export interface RateLimitState {
  /** 恢复时刻，RFC3339 */
  until: string;
}
