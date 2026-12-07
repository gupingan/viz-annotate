<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { DialogClose } from 'reka-ui';
import { cn } from '@viz-annotate/utils';
import { i18n } from '@viz-annotate/i18n';
import { Button } from '../button';

const props = withDefaults(
  defineProps<{
    class?: HTMLAttributes['class'];
    showCloseButton?: boolean;
  }>(),
  {
    showCloseButton: false,
  },
);

/** 内置文案跟界面语言走。全局实例不要求宿主装 i18n 插件，useI18n 要求 */
const t = i18n.global.t;
</script>

<template>
  <div
    data-slot="dialog-footer"
    :class="
      cn(
        'bg-muted/50 -mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t p-4 sm:flex-row sm:justify-end',
        props.class,
      )
    "
  >
    <slot />
    <DialogClose v-if="showCloseButton" as-child>
      <Button variant="outline">{{ t('common.close') }}</Button>
    </DialogClose>
  </div>
</template>
