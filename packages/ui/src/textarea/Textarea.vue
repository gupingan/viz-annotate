<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { ref } from 'vue';
import { useVModel } from '@vueuse/core';
import { cn } from '@viz-annotate/utils';
import { useTextUndo } from '../useTextUndo';

const props = defineProps<{
  class?: HTMLAttributes['class'];
  defaultValue?: string | number;
  modelValue?: string | number;
}>();

const emits = defineEmits<{
  (e: 'update:modelValue', payload: string | number): void;
}>();

const modelValue = useVModel(props, 'modelValue', emits, {
  passive: true,
  defaultValue: props.defaultValue,
});
const inputRef = ref<HTMLTextAreaElement>();
// 撤销按框隔离，别让浏览器跨框乱撤
useTextUndo(inputRef);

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
  <textarea
    ref="inputRef"
    v-model="modelValue"
    data-slot="textarea"
    :class="
      cn(
        'bg-elevated shadow-[shadow:var(--field-shadow)] focus-visible:shadow-[shadow:var(--field-shadow-focus)] aria-invalid:shadow-[shadow:var(--field-shadow-invalid)] disabled:bg-surface field-sizing-content placeholder:text-foreground-muted flex min-h-16 w-full rounded-lg px-2.5 py-2 text-base outline-none transition-all disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        props.class,
      )
    "
  />
</template>
