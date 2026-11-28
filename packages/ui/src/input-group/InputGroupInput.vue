<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { ref } from 'vue';
import { cn } from '@viz-annotate/utils';
import { Input } from '../input';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();

const inputRef = ref<InstanceType<typeof Input>>();

defineExpose({
  focus: () => inputRef.value?.focus(),
  blur: () => inputRef.value?.blur(),
  select: () => inputRef.value?.select(),
  get inputEl() {
    return inputRef.value?.inputEl;
  },
});
</script>

<template>
  <Input
    ref="inputRef"
    data-slot="input-group-control"
    :class="
      cn(
        'aria-invalid:ring-0 flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:shadow-none aria-invalid:shadow-none ring-0 focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent',
        props.class,
      )
    "
  />
</template>
