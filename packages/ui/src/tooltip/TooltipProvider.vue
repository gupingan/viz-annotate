<script setup lang="ts">
import type { TooltipProviderProps } from 'reka-ui';
import { TooltipProvider } from 'reka-ui';

const props = withDefaults(defineProps<TooltipProviderProps>(), {
  // 悬停即弹是噪声：鼠标扫过工具栏会连续弹出提示。400ms 是「真想看的都等得到」的档位；
  // 提示之间连续移动由 skipDelayDuration 免掉等待，不反悔已经在看的那串。
  delayDuration: 400,
  skipDelayDuration: 200,
});
</script>

<template>
  <TooltipProvider v-bind="props">
    <slot />
  </TooltipProvider>
</template>
