<script setup lang="ts">
import type { SliderRootEmits, SliderRootProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { SliderRange, SliderRoot, SliderThumb, SliderTrack, useForwardPropsEmits } from 'reka-ui';
import { cn } from '@viz-annotate/utils';

const props = defineProps<
  SliderRootProps & { class?: HTMLAttributes['class']; scrollable?: boolean }
>();
const emits = defineEmits<SliderRootEmits>();

const delegatedProps = reactiveOmit(props, 'class', 'scrollable');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

function handleWheel(e: WheelEvent) {
  if (!props.scrollable) return;
  e.preventDefault();
  const step = Number(props.step ?? 1);
  const dir = e.deltaY > 0 ? -1 : 1;
  const current = Array.isArray(props.modelValue) ? props.modelValue : (props.defaultValue ?? [50]);
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const next = current.map(v => Math.min(max, Math.max(min, (v ?? 0) + dir * step)));
  emits('update:modelValue', next);
}
</script>

<template>
  <SliderRoot
    v-slot="{ modelValue }"
    data-slot="slider"
    :data-vertical="props.orientation === 'vertical' ? '' : undefined"
    :class="
      cn(
        'relative flex w-full touch-none select-none items-center data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-40 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col data-[disabled=true]:opacity-50',
        props.class,
      )
    "
    v-bind="forwarded"
    @wheel="handleWheel"
  >
    <SliderTrack
      data-slot="slider-track"
      :data-horizontal="props.orientation !== 'vertical' ? '' : undefined"
      :data-vertical="props.orientation === 'vertical' ? '' : undefined"
      class="bg-border relative grow overflow-hidden rounded-full data-[orientation=horizontal]:h-1 data-[orientation=vertical]:h-full data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-1"
    >
      <SliderRange
        data-slot="slider-range"
        :data-horizontal="props.orientation !== 'vertical' ? '' : undefined"
        :data-vertical="props.orientation === 'vertical' ? '' : undefined"
        class="bg-primary absolute select-none data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
      />
    </SliderTrack>

    <SliderThumb
      v-for="(_, key) in modelValue"
      :key="key"
      data-slot="slider-thumb"
      :data-vertical="props.orientation === 'vertical' ? '' : undefined"
      class="border-ring ring-ring/50 hover:ring-3 focus-visible:ring-3 active:ring-3 relative block size-3 shrink-0 select-none rounded-full border bg-white transition-[color,box-shadow] after:absolute after:-inset-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
    />
  </SliderRoot>
</template>
