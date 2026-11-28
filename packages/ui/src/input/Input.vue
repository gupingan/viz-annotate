<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { ref, computed } from 'vue';
import { useVModel } from '@vueuse/core';
import { cn } from '@viz-annotate/utils';
import { EyeIcon, EyeOffIcon } from '@lucide/vue';
import { useTextUndo } from '../useTextUndo';

const props = withDefaults(
  defineProps<{
    defaultValue?: string | number;
    modelValue?: string | number;
    type?: string;
    class?: HTMLAttributes['class'];
  }>(),
  {
    type: 'text',
  },
);

const emits = defineEmits<{
  (e: 'update:modelValue', payload: string | number): void;
}>();

const modelValue = useVModel(props, 'modelValue', emits, {
  passive: true,
  defaultValue: props.defaultValue,
});

const showPassword = ref(false);
const isPassword = computed(() => props.type === 'password');
const inputType = computed(() => (isPassword.value && showPassword.value ? 'text' : props.type));
const inputRef = ref<HTMLInputElement>();
// 撤销按框隔离，别让浏览器跨框乱撤
useTextUndo(inputRef);

const focusClasses =
  'focus-visible:shadow-[shadow:var(--field-shadow-focus)] aria-invalid:shadow-[shadow:var(--field-shadow-invalid)]';

defineExpose({
  focus: () => inputRef.value?.focus(),
  blur: () => inputRef.value?.blur(),
  select: () => inputRef.value?.select(),
  get inputEl() {
    return inputRef.value;
  },
});
</script>

<template>
  <div v-if="isPassword" class="relative w-full">
    <input
      ref="inputRef"
      v-model="modelValue"
      :type="inputType"
      data-slot="input"
      :class="
        cn(
          'bg-elevated disabled:bg-surface file:text-foreground placeholder:text-foreground-muted shadow-[shadow:var(--field-shadow)] h-8 w-full min-w-0 rounded-lg px-2.5 py-1 pr-8 text-base outline-none transition-all file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
          focusClasses,
          props.class,
        )
      "
    />
    <button
      type="button"
      tabindex="-1"
      class="text-foreground-muted hover:text-foreground absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 outline-none transition-[color,transform] active:scale-95"
      @click="showPassword = !showPassword"
    >
      <EyeOffIcon v-if="showPassword" class="size-3.5" />
      <EyeIcon v-else class="size-3.5" />
    </button>
  </div>
  <input
    v-else
    ref="inputRef"
    v-model="modelValue"
    :type="type"
    data-slot="input"
    :class="
      cn(
        'bg-elevated disabled:bg-surface file:text-foreground placeholder:text-foreground-muted shadow-[shadow:var(--field-shadow)] h-8 w-full min-w-0 rounded-lg px-2.5 py-1 text-base outline-none transition-all file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        focusClasses,
        props.class,
      )
    "
  />
</template>
