<script setup lang="ts">
/**
 * 「模型想得多少」这一档控件，头部下拉与模型页共用一份。
 *
 * 两条方言能下发的东西不同：openai 兼容端点有 `reasoning_effort` 可以分档，
 * anthropic 这些模型只认 thinking 的开与关。给一个发不出去的档位只会骗人。
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Label } from '@viz-annotate/ui';
import { AGENT_EFFORTS, PROVIDER_ANTHROPIC } from '@viz-annotate/types';

const props = defineProps<{
  provider: string;
  effort: string;
  thinking: boolean;
  /** 头部下拉空间窄，只留按钮；模型页多一行说明 */
  compact?: boolean;
}>();

const emit = defineEmits<{
  'update:effort': [value: string];
  'update:thinking': [value: boolean];
}>();

const { t } = useI18n();
const isAnthropic = computed(() => props.provider === PROVIDER_ANTHROPIC);
const options = computed(() =>
  isAnthropic.value
    ? [
        { value: 'off', labelKey: 'agent.effort.off' },
        { value: 'on', labelKey: 'agent.effort.on' },
      ]
    : AGENT_EFFORTS.map(e => ({ value: e.value, labelKey: e.labelKey })),
);

/** 当前档位。与 options 的值域同一套写法，两处各写一份映射就会漂 */
const currentValue = computed(() =>
  isAnthropic.value ? (props.thinking ? 'on' : 'off') : props.effort,
);

function picked(value: string): boolean {
  return currentValue.value === value;
}

function choose(value: string) {
  if (picked(value)) return;
  if (isAnthropic.value) emit('update:thinking', value === 'on');
  else emit('update:effort', value);
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <Label class="text-[10px] font-normal text-muted-foreground">
      {{ isAnthropic ? t('agent.model.thinking') : t('agent.effort.label') }}
    </Label>

    <div class="flex flex-wrap items-center gap-1">
      <button
        v-for="opt in options"
        :key="opt.value"
        type="button"
        class="tap rounded border px-1.5 py-0.5 text-[10px]"
        :class="
          picked(opt.value)
            ? 'border-primary/50 bg-primary/10 text-primary'
            : 'border-border text-muted-foreground hover:bg-hover hover:text-foreground'
        "
        @click="choose(opt.value)"
      >
        {{ t(opt.labelKey) }}
      </button>
    </div>

    <p v-if="!compact" class="m-0 text-[10px] leading-snug text-muted-foreground">
      {{ isAnthropic ? t('agent.model.thinkingHint') : t('agent.effort.hint') }}
    </p>
  </div>
</template>
