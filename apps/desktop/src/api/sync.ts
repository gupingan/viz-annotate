import { invoke } from '@tauri-apps/api/core';
import type {
  SyncConflictItem,
  SyncConnectionTest,
  SyncPullReport,
  SyncPushReport,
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
};

export default api;
