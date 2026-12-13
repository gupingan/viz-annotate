<script setup lang="ts">
/**
 * 标题加一枚 info 图标，说明文字放悬浮里。
 *
 * 说明是次要信息，不该跟标题抢一行版面。
 */
import { InfoIcon } from '@lucide/vue';
import { Label, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@viz-annotate/ui';

const props = defineProps<{
  label: string;
  hint: string;
  /** 标题排版跟所在表单走。缺省是辅助标注弹窗那套小号大写 */
  labelClass?: string;
}>();
</script>

<template>
  <div class="flex items-center gap-1.5">
    <Label :class="props.labelClass ?? 'text-xs uppercase tracking-wider text-secondary-foreground'">{{
      label
    }}</Label>
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger as-child>
          <button
            type="button"
            class="tap flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <InfoIcon class="size-3" />
            <span class="sr-only">{{ hint }}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent class="max-w-[280px] text-pretty">{{ hint }}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>
</template>
