<script setup lang="ts">
import { Loader2Icon } from '@lucide/vue';

import type { HTMLAttributes } from 'vue';
import { cn } from '@viz-annotate/utils';
import { i18n } from '@viz-annotate/i18n';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();

/** 内置文案跟界面语言走。全局实例不要求宿主装 i18n 插件，useI18n 要求 */
const t = i18n.global.t;
</script>

<template>
  <Loader2Icon role="status" :aria-label="t('common.loading')" :class="cn('size-4 animate-spin', props.class)" />
</template>
