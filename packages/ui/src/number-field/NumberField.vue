<script setup lang="ts">
import type { NumberFieldRootEmits, NumberFieldRootProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import {
  NumberFieldDecrement,
  NumberFieldIncrement,
  NumberFieldInput,
  NumberFieldRoot,
  useForwardPropsEmits,
} from 'reka-ui';
import { cn } from '@viz-annotate/utils';
import { ChevronDownIcon, ChevronUpIcon, MinusIcon, PlusIcon } from '@lucide/vue';

const props = withDefaults(
  defineProps<
    NumberFieldRootProps & {
      class?: HTMLAttributes['class'];
      inputClass?: HTMLAttributes['class'];
      /** 输入框占位文本。reka 的 NumberFieldRoot 不吃它，只能绑到里面的 input 上 */
      placeholder?: string;
      size?: 'sm' | 'default';
      /**
       * 布局模式：
       * - 'stepper'：增减按钮堆叠在右侧（上加下减），默认
       * - 'split'：左侧减、右侧加
       */
      layout?: 'stepper' | 'split';
    }
  >(),
  {
    invertWheelChange: true,
    size: 'default',
    layout: 'stepper',
  },
);

const emits = defineEmits<NumberFieldRootEmits>();

const delegatedProps = reactiveOmit(props, 'class', 'inputClass', 'placeholder', 'size', 'layout');

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <!-- Stepper 布局：输入框 + 右侧堆叠按钮 -->
  <NumberFieldRoot
    v-if="layout === 'stepper'"
    data-slot="number-field"
    data-layout="stepper"
    v-bind="forwarded"
    :class="
      cn(
        'border-border bg-elevated focus-within:border-primary aria-invalid:border-destructive/70 dark:aria-invalid:border-destructive/60 disabled:bg-surface group/number-field relative flex h-8 w-full min-w-0 items-center rounded-lg border text-sm transition-colors data-[disabled=true]:pointer-events-none data-[size=sm]:h-7 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50',
        props.class,
      )
    "
  >
    <NumberFieldInput
      data-slot="number-field-input"
      :placeholder="placeholder"
      :class="
        cn(
          'placeholder:text-foreground-muted w-full flex-1 bg-transparent px-2.5 py-1 text-left text-base outline-none disabled:cursor-not-allowed md:text-sm',
          props.inputClass,
        )
      "
    />

    <div class="border-(--border-color) flex h-full shrink-0 flex-col border-l">
      <NumberFieldIncrement
        data-slot="number-field-increment"
        class="text-foreground-muted hover:text-foreground flex h-1/2 w-6 shrink-0 items-center justify-center outline-none first:rounded-tr-[7px] disabled:pointer-events-none disabled:opacity-50 data-[size=sm]:w-5"
      >
        <slot name="increment-icon">
          <ChevronUpIcon class="size-3" />
        </slot>
      </NumberFieldIncrement>

      <div class="bg-(--border-color) h-px w-full" />

      <NumberFieldDecrement
        data-slot="number-field-decrement"
        class="text-foreground-muted hover:text-foreground flex h-1/2 w-6 shrink-0 items-center justify-center outline-none last:rounded-br-[7px] disabled:pointer-events-none disabled:opacity-50 data-[size=sm]:w-5"
      >
        <slot name="decrement-icon">
          <ChevronDownIcon class="size-3" />
        </slot>
      </NumberFieldDecrement>
    </div>
  </NumberFieldRoot>

  <!-- Split 布局：左侧减 - 输入框 - 右侧加 -->
  <NumberFieldRoot
    v-else
    data-slot="number-field"
    data-layout="split"
    v-bind="forwarded"
    :class="
      cn(
        'border-border bg-elevated focus-within:border-primary aria-invalid:border-destructive/70 dark:aria-invalid:border-destructive/60 disabled:bg-surface group/number-field relative flex h-8 w-full min-w-0 items-center rounded-lg border text-sm transition-colors data-[disabled=true]:pointer-events-none data-[size=sm]:h-7 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50',
        props.class,
      )
    "
  >
    <NumberFieldDecrement
      data-slot="number-field-decrement"
      class="text-foreground-muted hover:text-foreground flex h-full shrink-0 items-center justify-center rounded-l-lg pl-1.5 pr-1 outline-none disabled:pointer-events-none disabled:opacity-50"
    >
      <slot name="decrement-icon">
        <MinusIcon class="size-3.5" />
      </slot>
    </NumberFieldDecrement>

    <NumberFieldInput
      data-slot="number-field-input"
      :placeholder="placeholder"
      :class="
        cn(
          'placeholder:text-foreground-muted w-full flex-1 bg-transparent py-1 text-center text-base outline-none disabled:cursor-not-allowed md:text-sm',
          props.inputClass,
        )
      "
    />

    <NumberFieldIncrement
      data-slot="number-field-increment"
      class="text-foreground-muted hover:text-foreground flex h-full shrink-0 items-center justify-center rounded-r-lg pl-1 pr-1.5 outline-none disabled:pointer-events-none disabled:opacity-50"
    >
      <slot name="increment-icon">
        <PlusIcon class="size-3.5" />
      </slot>
    </NumberFieldIncrement>
  </NumberFieldRoot>
</template>
