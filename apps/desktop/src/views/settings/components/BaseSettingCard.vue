<script setup lang="ts">
import { useSettingsSections } from '@viz-annotate/composables';
import { Card, CardContent, CardHeader, CardTitle } from '@viz-annotate/ui';

defineProps<{
  title?: string;
  cardId?: string;
}>();

const { register, isCardSearched } = useSettingsSections();
</script>

<template>
  <div
    v-if="isCardSearched(cardId)"
    :data-card-id="cardId"
    :ref="
      (el: any) => {
        if (cardId && el) register(cardId, el as HTMLElement);
      }
    "
  >
    <Card class="mb-4 overflow-hidden py-0">
      <CardHeader v-if="title" class="border-b bg-muted/40 px-5 py-2.5">
        <CardTitle class="text-[13px] font-semibold">{{ title }}</CardTitle>
      </CardHeader>
      <CardContent class="p-0">
        <slot />
      </CardContent>
    </Card>
  </div>
</template>
