<script setup lang="ts">
/**
 * 设置区里的动作按钮。
 *
 * 空闲与忙碌两条文案字宽不同，两条叠在同一个格子里、只显其中一条，按钮宽度才不随
 * busy 变。宽度一变，左边的说明文字重新换行，整行高度跟着跳，下面整块跟着晃。
 */
import { Button } from '@viz-annotate/ui';

defineProps<{
  label: string;
  busyLabel: string;
  busy?: boolean;
  disabled?: boolean;
}>();
</script>

<template>
  <Button size="sm" variant="outline" class="inline-grid h-7 px-3 text-xs" :disabled="disabled">
    <span class="col-start-1 row-start-1" :class="busy ? 'invisible' : ''">{{ label }}</span>
    <span class="col-start-1 row-start-1" :class="busy ? '' : 'invisible'">{{ busyLabel }}</span>
  </Button>
</template>
