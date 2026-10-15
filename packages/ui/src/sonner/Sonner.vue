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
import { Toaster as Sonner } from 'vue-sonner';
import { cn } from '@viz-annotate/utils';

const props = defineProps<ToasterProps>();
</script>

<template>
  <Sonner
    :class="cn('toaster group', props.class)"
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
