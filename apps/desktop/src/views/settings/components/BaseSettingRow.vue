<script setup lang="ts">
import { Label } from '@viz-annotate/ui';

defineProps<{
  label?: string;
  hint?: string;
  actions?: boolean;
}>();
</script>

<template>
  <div
    class="px-5 py-4"
    :class="actions ? 'flex items-center justify-between gap-4' : 'flex flex-col gap-2'"
  >
    <div class="flex min-w-0 flex-col gap-2" v-if="label || hint || !$slots.actions">
      <Label v-if="label" class="text-[13px] font-medium text-secondary-foreground">{{
        label
      }}</Label>
      <p v-if="hint" class="m-0 text-[11px] leading-relaxed text-muted-foreground">
        {{ hint }}
      </p>
      <slot />
    </div>
    <slot name="actions" />
  </div>
</template>
