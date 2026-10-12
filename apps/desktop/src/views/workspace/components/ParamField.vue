<script setup lang="ts">
import { ref, watch } from 'vue';
import { Label, NumberField } from '@viz-annotate/ui';

/**
 * 详情面板的单个数值参数项。
 *
 * 三件事在这里统一，免得每个字段各写一遍：
 *
 * 1. **一次用户意图 = 一步撤销**：拖 stepper 会连发 `change`，父级拿 `coalesceKey`
 *    合并成一步；失焦 / Enter / Esc 才发 `commit`，父级到此关掉合并窗口。
 * 2. **焦点保护**：正在输入时不同步外部值。否则画布上拖一下形状、或者撤销一次，
 *    光标所在的数字就被顶掉（这是旧面板 `editPoints` 镜像的已知坑）。
 * 3. **Esc 恢复**：取消这次编辑，回到进入编辑时的值。
 */
const props = withDefaults(
  defineProps<{
    /** 字段名（左侧标签） */
    label: string;
    modelValue: number;
    /** stepper 步长 */
    step?: number;
    disabled?: boolean;
    /** 输入越界就地标红；换算层不静默钳制，这里也不替用户改值 */
    invalid?: boolean;
  }>(),
  { step: 0.01, disabled: false, invalid: false },
);

const emit = defineEmits<{
  /** 实时改动（父级合并成一步撤销） */
  change: [value: number];
  /** 编辑结束：blur / Enter / Esc，父级结束合并窗口 */
  commit: [];
}>();

/**
 * 显示用的两位小数。
 *
 * **显示 2 位、提交保留原值精度**：形状里存的是参数对象的全精度值，
 * 这里只影响输入框里的字样。把草稿也取成同样的两位，是为了让「显示的就是比较基准」——
 * 否则失焦时 reka 把显示文本再解析一遍送回来，会把 12.345 悄悄写成 12.35。
 */
function roundForDisplay(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

/**
 * 重挂一次 NumberField。
 *
 * reka 的 NumberFieldInput 自己维护一份 input 文本，并用 `inputEl.value = ...`
 * 直写 DOM 绕过 Vue 的 `:value` 绑定 —— 外部改值时两边一旦不同步，
 * 输入框里就会出现拼接出来的脏文本（观察到过「472.38」变成「472.38472.38」）。
 * 换 key 重挂让它带着正确文本重新挂载。**只在不聚焦时递增**，打字途中不会被打断。
 */
const syncTick = ref(0);
function remount(): void {
  syncTick.value++;
}

/** 焦点是否在本字段 */
const focused = ref(false);
/** 本地草稿：焦点期间以外部值为准的同步会跳过它 */
const draft = ref(roundForDisplay(props.modelValue));
/** 外层 div，用来找到里面的 input 做 blur */
const fieldRef = ref<HTMLDivElement | null>(null);

watch(
  () => props.modelValue,
  v => {
    if (focused.value || !Number.isFinite(v)) return;
    draft.value = roundForDisplay(v);
    remount();
  },
);

/**
 * 实时改动。
 *
 * **非有限值一律丢掉**：reka 的 NumberField 在解析失败时会 emit `undefined`
 * （`applyInputValue` 里 `isNaN(parsed) ? void 0 : ...`），放行就会把 `undefined`
 * 灌进参数对象，再被 `roundForDisplay` 显示成 0 —— 也就是「输入框突然变红 0.00」。
 */
function handleChange(v: number) {
  if (!Number.isFinite(v)) return;
  // 没真正改动就不写回：格式化只作用于显示，不该变成一次几何改动
  if (Object.is(v, draft.value)) return;
  draft.value = v;
  emit('change', v);
}

/**
 * 焦点离开本字段。
 *
 * 焦点只是在字段内部挪动（点 stepper 加减按钮）时**不算结束** ——
 * 那样每点一次加号就关一次合并窗口，三下变成三步撤销，正好违背「一次意图一步撤销」。
 */
function handleBlur(e: FocusEvent) {
  const next = e.relatedTarget as Node | null;
  if (next && fieldRef.value?.contains(next)) return;
  if (!focused.value) return;
  focused.value = false;
  // 收尾时对齐显示值：外部可能已经把值归一化过（例如角度折进 (-180, 180]）
  if (Number.isFinite(props.modelValue)) draft.value = roundForDisplay(props.modelValue);
  remount();
  emit('commit');
}

function blurInput(): void {
  fieldRef.value?.querySelector('input')?.blur();
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    blurInput();
  } else if (e.key === 'Escape') {
    // 取消：回到进入编辑时的值，再失焦（blur 会发 commit 收掉合并窗口）
    if (Number.isFinite(props.modelValue)) {
      draft.value = roundForDisplay(props.modelValue);
      emit('change', props.modelValue);
    }
    blurInput();
  }
}
</script>

<template>
  <div
    ref="fieldRef"
    class="flex min-w-0 flex-1 items-center gap-1.5"
    @keydown="handleKeydown"
    @focusin="focused = true"
    @focusout="handleBlur"
  >
    <Label class="shrink-0 font-mono text-[10px] text-muted-foreground">{{ label }}</Label>
    <NumberField
      :key="syncTick"
      :model-value="draft"
      :step="step"
      :disabled="disabled"
      :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
      size="sm"
      class="w-full"
      :class="
        invalid ? '[&_input]:text-destructive [&_input]:ring-1 [&_input]:ring-destructive/50' : ''
      "
      @update:model-value="(v: number) => handleChange(v)"
    />
  </div>
</template>
