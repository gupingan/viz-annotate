<script setup lang="ts">
import type { AlertDialogDescriptionProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { AlertDialogDescription } from 'reka-ui';
import { cn } from '@viz-annotate/utils';

const props = defineProps<AlertDialogDescriptionProps & { class?: HTMLAttributes['class'] }>();

const delegatedProps = reactiveOmit(props, 'class');
</script>

<template>
  <AlertDialogDescription
    data-slot="alert-dialog-description"
    v-bind="delegatedProps"
    :class="
      cn(
        'text-muted-foreground [&>a]:hover:text-foreground [&>a]:underline-offset-3 text-balance text-sm md:text-pretty [&>a]:underline',
        props.class,
      )
    "
  >
    <slot />
  </AlertDialogDescription>
</template>
