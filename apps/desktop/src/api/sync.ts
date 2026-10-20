import { invoke } from '@tauri-apps/api/core';
import type { SyncPullReport } from '@viz-annotate/types';

const api = {
  /** 测试连接，返回远端根目录下各条目的 href */
  syncTestConnection: () => invoke<string[]>('sync_test_connection'),

  /** 云端已有的项目名 */
  syncListRemoteProjects: () => invoke<string[]>('sync_list_remote_projects'),

  /** 把一个项目的远端内容拉回本地，机器相关字段保留 */
  syncPullProject: (project: string) => invoke<SyncPullReport>('sync_pull_project', { project }),
};

export default api;
