import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useTheme, useToast } from '@viz-annotate/composables';
import { i18n, setLocale } from '@viz-annotate/i18n';
import type { AppSettings } from '@viz-annotate/types';
import { tauri } from '@/api';
import { defaultSettings, layoutPresets } from '@/lib/config';
import { announcePause } from '@/lib/syncPause';

/** 改完设置静默这么久才自动推送 */
const AUTO_PUSH_DELAY = 5000;

/**
 * 应用全局设置 store。
 *
 * 管理应用级别的配置（数据目录、画布绘制参数、面板布局等），
 * 所有设置通过 Tauri IPC 持久化到后端 settings.json。
 */
export const useAppStore = defineStore('app', () => {
  const settings = ref<AppSettings>(defaultSettings);
  const loaded = ref(false);
  const theme = useTheme();

  /** 从后端加载设置 */
  async function loadSettings() {
    settings.value = await tauri.getSettings();
    theme.applyTheme(settings.value.theme);
    theme.applyColor(settings.value.color);
    setLocale(settings.value.locale);
    theme.startWatching();
    loaded.value = true;
  }

  /** 保存设置到后端（替换 settings.value，同步主题/语言） */
  /** 落盘队列：串行 + 永远写当前状态，免得并发写让旧快照后落盘把新设置盖掉 */
  let writeQueue: Promise<unknown> = Promise.resolve();

  function enqueueSave(): Promise<unknown> {
    writeQueue = writeQueue
      .then(() => tauri.saveSettings(settings.value))
      .catch(e => console.error('[app] 设置落盘失败:', e));
    scheduleAutoPushSettings();
    return writeQueue;
  }

  /** 设置自动推送的计时器，重复保存就重新计时 */
  let autoPushTimer: ReturnType<typeof setTimeout> | undefined;

  // 静默之后推一次。立刻推会被连续改动打断，每次都推只是重写同样的字节
  function scheduleAutoPushSettings() {
    clearTimeout(autoPushTimer);
    autoPushTimer = setTimeout(async () => {
      const s = settings.value;
      if (!s.autoPushSettings || !s.syncSettings || s.syncProvider === 'none') return;
      // 限流暂停中不发请求，改动攒着等恢复
      const paused = await tauri.syncRateLimitState().catch(() => null);
      if (paused) {
        announcePause(paused.until);
        return;
      }
      try {
        const report = await tauri.syncAutoPushSettings();
        if (report.remoteChanged) {
          useToast().warning(i18n.global.t('settings.sync.autoBlocked'));
        }
      } catch (e) {
        console.error('[app] 设置自动推送失败:', e);
      }
    }, AUTO_PUSH_DELAY);
  }

  async function saveSettings(newSettings: AppSettings) {
    // 先更新状态再落盘：设置面板要立刻有反馈，等 IPC 往返回来才变就显得「按了没反应」
    settings.value = newSettings;
    theme.applyTheme(newSettings.theme);
    theme.applyColor(newSettings.color);
    setLocale(newSettings.locale);
    await enqueueSave();
  }

  /** 将当前 settings.value 持久化到后端 */
  async function persistSettings() {
    await enqueueSave();
  }

  /** 获取布局预设 */
  function getLayoutPresets() {
    return layoutPresets;
  }

  /** 获取默认快捷键配置 */
  function getDefaultShortcuts() {
    return defaultSettings.shortcuts;
  }

  /** 重置画布绘制相关设置为默认值 */
  async function resetDrawingSettings() {
    const defaults = await tauri.getDefaultSettings();
    const newSettings = { ...settings.value };
    newSettings.workspace.drawing = { ...defaults.workspace.drawing };
    await saveSettings(newSettings);
  }

  /** 重置面板布局设置为默认值 */
  async function resetPanelSettings() {
    const defaults = await tauri.getDefaultSettings();
    const newSettings = { ...settings.value };
    newSettings.workspace.panel = { ...defaults.workspace.panel };
    await saveSettings(newSettings);
  }

  /** 重置所有设置为默认值（保留 dataDir） */
  async function resetAllSettings() {
    const defaults = await tauri.getDefaultSettings();
    defaults.dataDir = settings.value.dataDir;
    await saveSettings(defaults);
  }

  /** 根据 selected_preset_id 推导当前面板布局 */
  const currentLayout = computed(() => {
    const { selectedPresetId: selected_preset_id, customLayout: custom_layout } =
      settings.value.workspace.panel;
    if (selected_preset_id === 'custom') {
      return { left: [...custom_layout.leftLayout], right: [...custom_layout.rightLayout] };
    }
    const preset = layoutPresets.find(p => p.id === selected_preset_id);
    if (preset) {
      return { left: [...preset.leftLayout], right: [...preset.rightLayout] };
    }
    // fallback: 不存在的预设 ID → 使用 default
    const fallback = layoutPresets[0]!;
    return { left: [...fallback.leftLayout], right: [...fallback.rightLayout] };
  });

  return {
    settings,
    loaded,
    currentLayout,
    loadSettings,
    saveSettings,
    persistSettings,
    getLayoutPresets,
    getDefaultShortcuts,
    resetDrawingSettings,
    resetPanelSettings,
    resetAllSettings,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAppStore, import.meta.hot));
}
