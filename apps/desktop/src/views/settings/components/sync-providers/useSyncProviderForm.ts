/**
 * 云同步表单共用的落盘骨架。
 *
 * 表单只负责渲染自己的配置块，落盘时机统一在这里。
 *
 * - `save()`：立即写 settings.json
 * - `saveDebounced()`：合并连续输入后写
 */
import { debounce } from '@viz-annotate/utils';
import { useAppStore } from '@/stores/app';

export function useSyncProviderForm() {
  const appStore = useAppStore();

  /** 立即把当前 settings 整体落盘 */
  const save = () => appStore.saveSettings({ ...appStore.settings });

  /** 文本输入合并落盘 */
  const saveDebounced = debounce({ delay: 300 }, () => void save());

  return { appStore, save, saveDebounced };
}
