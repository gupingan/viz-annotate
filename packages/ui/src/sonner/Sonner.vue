<script lang="ts" setup>
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
  XIcon,
} from '@lucide/vue';

import type { ToasterProps } from 'vue-sonner';
import { watch } from 'vue';
import { Toaster as Sonner } from 'vue-sonner';
import { cn } from '@viz-annotate/utils';
import { setToastCopyable } from './state';

const props = withDefaults(defineProps<ToasterProps & { copyable?: boolean }>(), {
  copyable: true,
});

// 复制开关是组件自己的配置，改一次同步给 useToast
watch(
  () => props.copyable,
  on => setToastCopyable(on),
  { immediate: true },
);
</script>

<template>
  <Sonner
    :class="cn('toaster group', props.class)"
    :data-copyable="copyable ? 'on' : 'off'"
    :style="{
      '--normal-bg': 'var(--popover-color)',
      '--normal-text': 'oklch(var(--popover-foreground))',
      '--normal-border': 'var(--border-color)',
      '--border-radius': 'var(--radius)',
      '--gray2': 'color-mix(in oklch, var(--popover-color) 90%, transparent)',
      '--gray3': 'var(--border-color)',
      '--gray4': 'var(--border-color)',
      '--gray5': 'var(--border-color)',
      '--gray12': 'oklch(var(--popover-foreground))',
    }"
    v-bind="props"
    :toast-options="{
      ...props.toastOptions,
      classes: {
        ...props.toastOptions?.classes,
        toast: 'rounded-2xl whitespace-pre-line',
      },
    }"
  >
    <template #success-icon>
      <CircleCheckIcon class="size-4" />
    </template>
    <template #info-icon>
      <InfoIcon class="size-4" />
    </template>
    <template #warning-icon>
      <TriangleAlertIcon class="size-4" />
    </template>
    <template #error-icon>
      <OctagonXIcon class="size-4" />
    </template>
    <template #loading-icon>
      <div>
        <Loader2Icon class="size-4 animate-spin" />
      </div>
    </template>
    <template #close-icon>
      <XIcon class="size-4" />
    </template>
  </Sonner>
</template>

<style>
/* toast 文案的选择权跟组件的 copyable 走，不跟 #app 的 user-select 走 */
.toaster[data-copyable='on'] [data-sonner-toast] {
  user-select: text;
}

.toaster[data-copyable='off'] [data-sonner-toast] {
  user-select: none;
}
</style>
