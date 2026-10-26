import { invoke } from '@tauri-apps/api/core';
import type {
  CloudDuplicatePolicy,
  CloudImageList,
  SyncConflictItem,
  SyncConnectionTest,
  SyncPullReport,
  SyncPushReport,
  TransferJobSummary,
} from '@viz-annotate/types';

const api = {
  /** 测试连接，返回远端根目录下各条目的路径 */
  syncTestConnection: () => invoke<SyncConnectionTest>('sync_test_connection'),

  /** 云端已有的项目名 */
  syncListRemoteProjects: () => invoke<string[]>('sync_list_remote_projects'),

  /** 把一个项目的远端内容拉回本地，机器相关字段保留 */
  syncPullProject: (project: string) => invoke<SyncPullReport>('sync_pull_project', { project }),

  /** 把一个项目的本地内容推送到云端 */
  syncPushProject: (project: string) => invoke<SyncPushReport>('sync_push_project', { project }),

  /** 删掉云端的项目目录及其全部内容，不可撤销 */
  syncDeleteRemoteProject: (project: string) =>
    invoke<void>('sync_delete_remote_project', { project }),

  /** 云端有没有 predict.json */
  syncRemoteHasPredict: (project: string) =>
    invoke<boolean>('sync_remote_has_predict', { project }),

  /** 删掉云端的 predict.json，没有就当成功 */
  syncDeleteRemotePredict: (project: string) =>
    invoke<void>('sync_delete_remote_predict', { project }),

  /** 项目里的冲突副本，按产生时间倒序 */
  syncListConflicts: (project: string) =>
    invoke<SyncConflictItem[]>('sync_list_conflicts', { project }),

  /** 把副本写回正主文件，成功后删除副本 */
  syncRestoreConflict: (project: string, relativePath: string) =>
    invoke<void>('sync_restore_conflict', { project, relativePath }),

  /** 删掉一个副本 */
  syncDeleteConflict: (project: string, relativePath: string) =>
    invoke<void>('sync_delete_conflict', { project, relativePath }),

  /** 删掉全部副本，返回删除条数 */
  syncClearConflicts: (project: string) => invoke<number>('sync_clear_conflicts', { project }),

  /** 云管理弹窗一次要的现状：云端图片、本地缺失、图片目录状态 */
  syncCloudImages: (project: string) => invoke<CloudImageList>('sync_cloud_images', { project }),

  /** 传输前对账，本地侧：这批名字里盘上已有的各是多大 */
  syncLocalPresence: (project: string, names: string[]) =>
    invoke<Record<string, number>>('sync_local_presence', { project, names }),

  /** 传输前对账，云端侧：这批名字里远端已有的是哪些 */
  syncRemotePresence: (project: string, names: string[]) =>
    invoke<string[]>('sync_remote_presence', { project, names }),

  /** 改一个云端图片的名字，只改云端 */
  syncRenameCloudImage: (project: string, from: string, to: string) =>
    invoke<void>('sync_rename_cloud_image', { project, from, to }),

  /** 删掉若干云端图片，返回条数 */
  syncDeleteCloudImages: (project: string, names: string[]) =>
    invoke<number>('sync_delete_cloud_images', { project, names }),

  /** 清空云端图片，返回清掉的条数 */
  syncClearCloudImages: (project: string) => invoke<number>('sync_clear_cloud_images', { project }),

  /** 开一个上传任务，立刻返回任务号 */
  syncStartUpload: (project: string, sources: string[], policy: CloudDuplicatePolicy) =>
    invoke<string>('sync_start_upload', { project, sources, policy }),

  /** 开一个下载任务，立刻返回任务号 */
  syncStartDownload: (project: string, names: string[], policy: CloudDuplicatePolicy) =>
    invoke<string>('sync_start_download', { project, names, policy }),

  /** 让一个任务停下 */
  syncCancelTransfer: (jobId: string) => invoke<boolean>('sync_cancel_transfer', { jobId }),

  /** 一个项目的任务概况 */
  syncTransferJobs: (project: string) =>
    invoke<TransferJobSummary[]>('sync_transfer_jobs', { project }),
};

export default api;
