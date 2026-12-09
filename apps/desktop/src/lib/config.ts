import { assign } from '@viz-annotate/utils';
import type { AppSettings, PanelKey } from '@viz-annotate/types';
import { tauri } from '@/api';

/** 默认设置，初始空占位，无实际含义 */
export const defaultSettings: AppSettings = {
  version: 0,
  dataDir: '',
  theme: 'dark',
  color: 'green',
  locale: 'en',
  showRecentProjects: true,
  homeCardLayout: 'grid',
  workspace: {
    drawing: {
      auxiliary: { enabled: true, color: '', crosshairWidth: 0, lineStyle: 'solid' as const, gap: 16 },
      ruler: { enabled: false, indicator: { enabled: true, color: '' } },
      snap: { enabled: false, gridSnap: false, edgeSnap: false, gridSize: 50 },
      lineWidth: 0,
      resizeHandleSize: 0,
      labelFontSize: 12,
    },
    panel: {
      zoneWidths: { left: 250, right: 280 },
      panelRatios: {},
      customLayout: {
        leftLayout: ['images', 'labels', 'kp_config'],
        rightLayout: ['detail', 'annotations', 'keypoints'],
      },
      selectedPresetId: 'default',
      agentWidth: 360,
    },
  },
  shortcuts: {
    prevImage: 'a',
    nextImage: 'd',
    prevLabel: 'q',
    nextLabel: 'e',
    labelSearch: '`',
    fitImage: 'f',
    centerImage: 'c',
    toggleAuxiliary: 'x',
    toggleLock: 'l',
    toggleVisibility: 'v',
    toggleSearch: 'ctrl+f',
    undo: 'ctrl+z',
    redo: 'ctrl+y',
    delete: 'Delete',
    selectAll: 'ctrl+a',
    copy: 'ctrl+c',
    paste: 'ctrl+v',
    escape: 'Escape',
    trustSelected: 't',
  },
  syncProvider: 'none',
  providers: {
    webdav: {
      endpoint: '',
      username: '',
      password: '',
      basePath: '',
      concurrency: 4,
      pauseMinutes: 10,
    },
    // 与 Rust 的 SyncProviders::default 对齐，落盘时才不会把预设写成空
    nutstore: {
      endpoint: 'https://dav.jianguoyun.com/dav/',
      username: '',
      password: '',
      basePath: '',
      concurrency: 2,
      pauseMinutes: 15,
    },
  },
  syncSettings: false,
  autoPushSettings: true,
  autoPushProject: true,
};

/** 从 Rust 侧获取默认设置配置 */
export async function loadDefaultSettings() {
  const backendDefaultSettings = await tauri.getDefaultSettings();

  assign(defaultSettings, backendDefaultSettings);

  return defaultSettings;
}

/** 面板布局预设 */
export const layoutPresets: { id: string; leftLayout: PanelKey[]; rightLayout: PanelKey[] }[] = [
  {
    id: 'default',
    leftLayout: ['images', 'labels', 'kp_config'],
    rightLayout: ['detail', 'annotations', 'keypoints'],
  },
  {
    id: 'left-heavy',
    leftLayout: ['images', 'labels', 'kp_config', 'keypoints'],
    rightLayout: ['detail', 'annotations'],
  },
  {
    id: 'right-heavy',
    leftLayout: ['images', 'detail'],
    rightLayout: ['labels', 'kp_config', 'annotations', 'keypoints'],
  },
];
