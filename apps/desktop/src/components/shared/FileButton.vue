<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { open } from '@tauri-apps/plugin-dialog';
import { Button } from '@viz-annotate/ui';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    directory?: boolean;
    multiple?: boolean;
    filters?: { name: string; extensions: string[] }[];
    label?: string;
  }>(),
  { directory: false, multiple: false, label: '' },
);

const emit = defineEmits<{
  change: [value: string | string[]];
}>();

async function handleClick() {
  const result = await open({
    directory: props.directory,
    multiple: props.multiple,
    filters: props.filters?.length ? props.filters : undefined,
  });
  if (result) emit('change', result);
}
</script>

<template>
  <Button variant="outline" size="sm" class="h-8 whitespace-nowrap text-xs" @click="handleClick">
    <slot>{{ label || t('common.browse') }}</slot>
  </Button>
</template>
