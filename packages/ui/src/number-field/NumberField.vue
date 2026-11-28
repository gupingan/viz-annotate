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
      /**
       * 数值框自身的类。
       *
       * 数值默认居中，两种布局一致。要改对齐从这里覆盖，比如 `text-left`。
       */
      inputClass?: HTMLAttributes['class'];
      /** 输入框占位文本。reka 的 NumberFieldRoot 不吃它，只能绑到里面的 input 上 */
      placeholder?: string;
      /**
       * 数值单位，显示在框内数值之后，比如 `px`。
       *
       * 不给就不显示。它是给人看的标注，不参与数值解析。
       * 符号类单位（`px`、`%`、`KB`）语言无关，直接写字面量；词类单位
       * （分钟、个）要走 i18n，别写死。
       */
      unit?: string;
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

const delegatedProps = reactiveOmit(
  props,
  'class',
  'inputClass',
  'placeholder',
  'unit',
  'size',
  'layout',
);

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <!-- Stepper 布局：输入框 + 右侧堆叠按钮 -->
  <NumberFieldRoot
    v-if="layout === 'stepper'"
    data-slot="number-field"
    data-layout="stepper"
    :data-size="size"
    v-bind="forwarded"
    :class="
      cn(
        'bg-elevated shadow-[shadow:var(--field-shadow)] focus-within:shadow-[shadow:var(--field-shadow-focus)] aria-invalid:shadow-[shadow:var(--field-shadow-invalid)] disabled:bg-surface group/number-field relative flex h-8 w-full min-w-0 items-center rounded-lg text-sm transition-all data-[disabled=true]:pointer-events-none data-[size=sm]:h-7 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50',
        props.class,
      )
    "
  >
    <NumberFieldInput
      data-slot="number-field-input"
      :placeholder="placeholder"
      :class="
        cn(
          'placeholder:text-foreground-muted w-full flex-1 bg-transparent py-1 pl-2.5 text-center text-base outline-none disabled:cursor-not-allowed md:text-sm',
          unit ? 'pr-1' : 'pr-2.5',
          props.inputClass,
        )
      "
    />

    <!-- 单位只是给人看的标注，不参与数值解析；不给就不占位 -->
    <span v-if="unit" class="shrink-0 pr-2.5 text-sm text-foreground-muted" aria-hidden="true">{{
      unit
    }}</span>

    <!-- 分隔线用 border 画（比 background 更吃像素对齐），且内缩 3px：贴到框边会压住聚焦时的主题色内环 -->
    <div class="my-[3px] w-0 shrink-0 self-stretch border-l border-[var(--border-color)]"></div>
    <div class="flex h-full shrink-0 flex-col">
      <NumberFieldIncrement
        data-slot="number-field-increment"
        class="text-foreground-muted hover:text-foreground flex h-1/2 w-6 shrink-0 items-center justify-center outline-none first:rounded-tr-[7px] disabled:pointer-events-none disabled:opacity-50 group-data-[size=sm]/number-field:w-5"
      >
        <slot name="increment-icon">
          <ChevronUpIcon class="size-3" />
        </slot>
      </NumberFieldIncrement>

      <div class="mr-[3px] h-0 shrink-0 border-t border-[var(--border-color)]" />

      <NumberFieldDecrement
        data-slot="number-field-decrement"
        class="text-foreground-muted hover:text-foreground flex h-1/2 w-6 shrink-0 items-center justify-center outline-none last:rounded-br-[7px] disabled:pointer-events-none disabled:opacity-50 group-data-[size=sm]/number-field:w-5"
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
    :data-size="size"
    v-bind="forwarded"
    :class="
      cn(
        'bg-elevated shadow-[shadow:var(--field-shadow)] focus-within:shadow-[shadow:var(--field-shadow-focus)] aria-invalid:shadow-[shadow:var(--field-shadow-invalid)] disabled:bg-surface group/number-field relative flex h-8 w-full min-w-0 items-center rounded-lg text-sm transition-all data-[disabled=true]:pointer-events-none data-[size=sm]:h-7 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50',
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
          unit ? 'pr-1' : '',
          props.inputClass,
        )
      "
    />

    <span v-if="unit" class="shrink-0 pr-1.5 text-sm text-foreground-muted" aria-hidden="true">{{
      unit
    }}</span>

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
