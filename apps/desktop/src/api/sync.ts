import { invoke } from './invoke';
import type {
  AgentConflict,
  AgentSyncReport,
  CloudDuplicatePolicy,
  CloudImageList,
  RateLimitState,
  SettingsConflict,
  SettingsSyncReport,
  SyncConflictItem,
  SyncConnectionTest,
  SyncPullReport,
  SyncPushReport,
  RemoteProject,
  TransferJobSummary,
} from '@viz-annotate/types';

const api = {
  /** 测试连接，返回远端根目录下各条目的路径 */
  syncTestConnection: () => invoke<SyncConnectionTest>('sync_test_connection'),

  /** 云端已有的项目：ID 与显示名 */
  syncListRemoteProjects: () => invoke<RemoteProject[]>('sync_list_remote_projects'),

  /** 把一个项目的远端内容拉回本地，机器相关字段保留 */
  syncPullProject: (projectId: string) =>
    invoke<SyncPullReport>('sync_pull_project', { projectId }),

  /** 把一个项目的本地内容推送到云端 */
  syncPushProject: (projectId: string) =>
    invoke<SyncPushReport>('sync_push_project', { projectId }),

  /** 自动推送一个项目：只写本地改过、云端没被动过的文件 */
  syncAutoPushProject: (projectId: string) =>
    invoke<SyncPushReport>('sync_auto_push_project', { projectId }),

  /** 删掉云端的项目目录及其全部内容，不可撤销 */
  syncDeleteRemoteProject: (projectId: string) =>
    invoke<void>('sync_delete_remote_project', { projectId }),

  /** 云端有没有 predict.json */
  syncRemoteHasPredict: (projectId: string) =>
    invoke<boolean>('sync_remote_has_predict', { projectId }),

  /** 删掉云端的 predict.json，没有就当成功 */
  syncDeleteRemotePredict: (projectId: string) =>
    invoke<void>('sync_delete_remote_predict', { projectId }),

  /** 项目里的冲突副本，按产生时间倒序 */
  syncListProjectConflicts: (projectId: string) =>
    invoke<SyncConflictItem[]>('sync_list_project_conflicts', { projectId }),

  /** 把副本写回原文件，成功后删除副本 */
  syncRestoreProjectConflict: (projectId: string, relativePath: string) =>
    invoke<void>('sync_restore_project_conflict', { projectId, relativePath }),

  /** 删掉一个副本 */
  syncDeleteProjectConflict: (projectId: string, relativePath: string) =>
    invoke<void>('sync_delete_project_conflict', { projectId, relativePath }),

  /** 删掉全部副本，返回删除条数 */
  syncClearProjectConflicts: (projectId: string) =>
    invoke<number>('sync_clear_project_conflicts', { projectId }),

  /** 本机删掉、云端还留着的标注备份，按名字排序 */
  syncListDeletedRecords: (projectId: string) =>
    invoke<string[]>('sync_list_deleted_records', { projectId }),

  /** 清掉云端上属于已删标注的备份，返回删了哪些 */
  syncCleanupDeletedRecords: (projectId: string) =>
    invoke<string[]>('sync_cleanup_deleted_records', { projectId }),

  /** 云管理弹窗一次要的现状：云端图片、本地缺失、图片目录状态 */
  syncListCloudImages: (projectId: string) =>
    invoke<CloudImageList>('sync_list_cloud_images', { projectId }),

  /** 传输前对账，本地侧：这批名字里盘上已有的各是多大 */
  syncLocalPresence: (projectId: string, names: string[]) =>
    invoke<Record<string, number>>('sync_local_presence', { projectId, names }),

  /** 传输前对账，云端侧：这批名字里远端已有的是哪些 */
  syncRemotePresence: (projectId: string, names: string[]) =>
    invoke<string[]>('sync_remote_presence', { projectId, names }),

  /** 改一个云端图片的名字，只改云端 */
  syncRenameCloudImage: (projectId: string, from: string, to: string) =>
    invoke<void>('sync_rename_cloud_image', { projectId, from, to }),

  /** 删掉若干云端图片，返回条数 */
  syncDeleteCloudImages: (projectId: string, names: string[]) =>
    invoke<number>('sync_delete_cloud_images', { projectId, names }),

  /** 清空云端图片，返回清掉的条数 */
  syncClearCloudImages: (projectId: string) =>
    invoke<number>('sync_clear_cloud_images', { projectId }),

  /** 开一个上传任务，立刻返回任务号 */
  syncStartUpload: (projectId: string, sources: string[], policy: CloudDuplicatePolicy) =>
    invoke<string>('sync_start_upload', { projectId, sources, policy }),

  /** 开一个下载任务，立刻返回任务号 */
  syncStartDownload: (projectId: string, names: string[], policy: CloudDuplicatePolicy) =>
    invoke<string>('sync_start_download', { projectId, names, policy }),

  /** 让一个任务停下 */
  syncCancelTransfer: (jobId: string) => invoke<boolean>('sync_cancel_transfer', { jobId }),

  /** 一个项目的在跑任务 */
  syncTransferJobs: (projectId: string) =>
    invoke<TransferJobSummary[]>('sync_transfer_jobs', { projectId }),

  /** 把本机设置推送到云端，覆盖前留底 */
  syncPushSettings: () => invoke<SettingsSyncReport>('sync_push_settings'),

  /** 自动推送本机设置：云端被别的设备改过就一个字节不写 */
  syncAutoPushSettings: () => invoke<SettingsSyncReport>('sync_auto_push_settings'),

  /** 把云端设置拉回本机，机器相关字段保持本机那份 */
  syncPullSettings: () => invoke<SettingsSyncReport>('sync_pull_settings'),

  /** 删掉云端的 settings.json，本机那份与副本不动 */
  syncDeleteRemoteSettings: () => invoke<void>('sync_delete_remote_settings'),

  /** settings.json 的冲突副本，按产生时间倒序 */
  syncListSettingsConflicts: () => invoke<SettingsConflict[]>('sync_list_settings_conflicts'),

  /** 把副本写回 settings.json，成功后删除副本 */
  syncRestoreSettingsConflict: (name: string) =>
    invoke<void>('sync_restore_settings_conflict', { name }),

  /** 删掉一个设置副本 */
  syncDeleteSettingsConflict: (name: string) =>
    invoke<void>('sync_delete_settings_conflict', { name }),

  /** 删掉全部设置副本，返回删除条数 */
  syncClearSettingsConflicts: () => invoke<number>('sync_clear_settings_conflicts'),

  /** 限流暂停的状态。没在暂停时是 null */
  syncRateLimitState: () => invoke<RateLimitState | null>('sync_rate_limit_state'),

  /** 解除限流暂停并把攒下的改动补推，返回送走了几项 */
  syncRateLimitResume: () => invoke<number>('sync_rate_limit_resume'),

  /** 把攒下的改动送出去，返回送走了几项 */
  syncFlushPending: () => invoke<number>('sync_flush_pending'),

  // ---- agent.json：与 settings.json 同一套语义 ----

  /** 把本机 Agent 配置推送到云端，覆盖前留底 */
  syncPushAgent: () => invoke<AgentSyncReport>('sync_push_agent'),

  /** 自动推送本机 Agent 配置，两个开关没开就一个请求都不发 */
  syncAutoPushAgent: () => invoke<AgentSyncReport>('sync_auto_push_agent'),

  /** 把云端 Agent 配置拉回本机，两个同步开关保持本机那份 */
  syncPullAgent: () => invoke<AgentSyncReport>('sync_pull_agent'),

  /** 删掉云端的 agent.json，本机那份与副本不动 */
  syncDeleteRemoteAgent: () => invoke<void>('sync_delete_remote_agent'),

  /** agent.json 的冲突副本，按产生时间倒序 */
  syncListAgentConflicts: () => invoke<AgentConflict[]>('sync_list_agent_conflicts'),

  /** 把副本写回 agent.json，成功后删除副本 */
  syncRestoreAgentConflict: (name: string) => invoke<void>('sync_restore_agent_conflict', { name }),

  /** 删掉一个 Agent 配置副本 */
  syncDeleteAgentConflict: (name: string) => invoke<void>('sync_delete_agent_conflict', { name }),

  /** 删掉全部 Agent 配置副本，返回删除条数 */
  syncClearAgentConflicts: () => invoke<number>('sync_clear_agent_conflicts'),
};

export default api;
