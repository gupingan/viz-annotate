import type { Lang } from './i18n';

/** 云同步方式 */
export type SyncProvider = 'none' | 'webdav' | 'nutstore';

/** 快捷键配置 */
export interface ShortcutConfig {
  // 图片导航
  prevImage: string; // 上一张图，默认 'a'
  nextImage: string; // 下一张图，默认 'd'
  // 标签切换
  prevLabel: string; // 上一个标签，默认 'q'
  nextLabel: string; // 下一个标签，默认 'e'
  labelSearch: string; // 标签搜索，默认 '`'
  // 画布操作
  fitImage: string; // 适应画布，默认 'f'
  centerImage: string; // 居中图片，默认 'c'
  toggleAuxiliary: string; // 十字辅助线，默认 'x'
  // 标注操作
  toggleLock: string; // 切换锁定，默认 'l'
  toggleVisibility: string; // 切换可见性，默认 'v'
  toggleSearch: string; // 搜索图片，默认 'ctrl+f'
  undo: string; // 撤销，默认 'ctrl+z'
  redo: string; // 重做，默认 'ctrl+y'
  delete: string; // 删除，默认 'Delete'
  selectAll: string; // 全选，默认 'ctrl+a'
  copy: string; // 复制，默认 'ctrl+c'
  paste: string; // 粘贴，默认 'ctrl+v'
  escape: string; // 取消/清除选中，默认 'Escape'
  trustSelected: string; // 信任选中的辅助标注，默认 't'
}

/**
 * 十字辅助线样式配置。
 *
 * 线宽叫 crosshairWidth，与画笔画宽 DrawingSettings.lineWidth 分开；交给引擎时由
 * auxiliaryForEngine 映射回 AuxiliaryConfig.lineWidth。
 */
export interface AuxiliarySettings {
  enabled: boolean;
  color: string;
  crosshairWidth: number;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  gap: number;
}

/** 鼠标指示线设置 */
export interface RulerIndicatorSettings {
  /** 是否显示指示线 */
  enabled: boolean;
  /** 指示线颜色；空字符串 = 使用预设色 */
  color: string;
}

/**
 * 标尺显示设置。
 *
 * 标尺的底色与文字色跟随主题（见 workspace 的主题变量），不给用户配；
 * 这里只暴露指示线。
 */
export interface RulerSettings {
  /** 是否显示标尺 */
  enabled: boolean;
  /** 鼠标指示线 */
  indicator: RulerIndicatorSettings;
}

/** 拖拽吸附设置 */
export interface SnapSettings {
  /** 是否启用吸附 */
  enabled: boolean;
  /** 网格吸附 */
  gridSnap: boolean;
  /** 形状边缘吸附 */
  edgeSnap: boolean;
  /** 网格边长（世界坐标 = 图片像素） */
  gridSize: number;
}

/** 画布绘制相关设置 */
export interface DrawingSettings {
  auxiliary: AuxiliarySettings;
  ruler: RulerSettings;
  snap: SnapSettings;
  lineWidth: number;
  resizeHandleSize: number;
  /** 类名角标基准字号（屏幕像素）。形状小到托不住时角标会自动缩小 */
  labelFontSize: number;
}

export type PanelKey = 'images' | 'labels' | 'annotations' | 'detail' | 'keypoints' | 'kp_config';

/** 侧区宽度配置（像素） */
export interface ZoneWidths {
  left: number;
  right: number;
}

/** 面板布局设置 */
export interface PanelSettings {
  /** 侧区宽度（像素） */
  zoneWidths: ZoneWidths;
  /** 各面板的 flex-grow 比例（拖拽调整高度后持久化） */
  panelRatios: Record<string, number>;
  /** 用户自定义布局（Custom 预设的持久化存储） */
  customLayout: { leftLayout: PanelKey[]; rightLayout: PanelKey[] };
  /** 用户主动选择的预设 ID（用于 Custom 与预设布局相同时区分） */
  selectedPresetId: string;
  /** Agent 面板宽度（像素）。它盖在右侧区上，宽度单独记 */
  agentWidth: number;
}

/** 工作区设置（绘制 + 面板布局） */
export interface WorkspaceSettings {
  drawing: DrawingSettings;
  panel: PanelSettings;
}

/** 一份 WebDAV 连接配置。凭据只在本机，任何同步路径都不得序列化它。 */
export interface WebDavSettings {
  /** 服务器地址，如 https://dav.example.com/dav/ */
  endpoint: string;
  username: string;
  password: string;
  /** 远端根路径，如 /viz-annotate/ */
  basePath: string;
  /** 一次同步同时发多少个请求 */
  concurrency: number;
  /** 触发限流后，自动推送静默暂停多少分钟 */
  pauseMinutes: number;
}

/** 各同步方式各自的连接配置，一家一份 */
export interface SyncProviders {
  /** 自定义 WebDAV */
  webdav: WebDavSettings;
  /** 坚果云。endpoint 由预设给出 */
  nutstore: WebDavSettings;
}

/** `SyncProviders` 里的配置块 */
export type ProviderBlock = keyof SyncProviders;

/**
 * 应用全局设置（持久化到 settings.json）
 * 与 Rust 侧 AppSettings 结构镜像
 */
export interface AppSettings {
  version: number;
  dataDir: string;
  theme: 'dark' | 'light' | 'system';
  color: string;
  locale: Lang;
  showRecentProjects: boolean;
  /** 首页卡片布局：平铺 / 按任务类型分组。未知值按平铺处理 */
  homeCardLayout: 'grid' | 'grouped';
  workspace: WorkspaceSettings;
  shortcuts: ShortcutConfig;
  syncProvider: SyncProvider;
  providers: SyncProviders;
  /** settings.json 自身要不要跟着同步（默认关） */
  syncSettings: boolean;
  /** 设置变动后自动推送（默认开）。本机决定，不跟着设置上云 */
  autoPushSettings: boolean;
  /** 项目配置与标注变动后自动推送（默认开）。本机决定，不跟着设置上云 */
  autoPushProject: boolean;
}
