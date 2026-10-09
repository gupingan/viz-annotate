import { invoke } from '@tauri-apps/api/core';
import type { AppSettings } from '@viz-annotate/types';

const api = {
  getSettings: () => invoke<AppSettings>('get_app_settings'),
  getDefaultSettings: () => invoke<AppSettings>('get_default_settings'),
  saveSettings: (settings: AppSettings) => invoke('save_app_settings', { settings }),
  migrateDataDir: (newPath: string) => invoke('migrate_data_dir', { newPath }),
  openInExplorer: (path: string) => invoke('open_in_explorer', { path }),
};

export default api;
