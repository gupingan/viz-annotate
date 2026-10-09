import { ref } from 'vue';

interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

const visible = ref(false);
const options = ref<ConfirmOptions>({ message: '' });
let resolvePromise: ((value: boolean) => void) | null = null;

/**
 * 全局确认对话框 composable（模块级单例）。
 *
 * 用法：
 * ```ts
 * const { confirm } = useConfirm();
 * const ok = await confirm({ message: '确定删除？', danger: true });
 * ```
 *
 * 需要在 App.vue 中挂载 <ConfirmDialog /> 组件。
 */
export function useConfirm() {
  function confirm(opts: ConfirmOptions): Promise<boolean> {
    options.value = opts;
    visible.value = true;
    return new Promise<boolean>(resolve => {
      resolvePromise = resolve;
    });
  }

  function handleConfirm() {
    visible.value = false;
    resolvePromise?.(true);
    resolvePromise = null;
  }

  function handleCancel() {
    visible.value = false;
    resolvePromise?.(false);
    resolvePromise = null;
  }

  return {
    visible,
    options,
    confirm,
    handleConfirm,
    handleCancel,
  };
}
