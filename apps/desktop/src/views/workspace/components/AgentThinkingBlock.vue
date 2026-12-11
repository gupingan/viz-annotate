<script setup lang="ts">
/**
 * 展开的思考正文，流式那块与历史消息共用一份。
 *
 * 右下角常驻一枚收起钮：正文一长，页头那枚早被滚出视野。这枚贴着滚动口底边走，
 * 读到哪儿都点得到，块露到底了才落回自己的角落。
 */
import { useI18n } from 'vue-i18n';
import { Icon } from '@/components/icons';

defineProps<{ text: string }>();

const emit = defineEmits<{ collapse: [] }>();

const { t } = useI18n();
</script>

<template>
  <div
    class="relative w-full rounded-md border border-dashed px-2 py-1 text-[11px] leading-snug text-muted-foreground"
  >
    <p class="m-0 whitespace-pre-wrap break-words">{{ text }}</p>
    <div class="sticky bottom-1 flex justify-end">
      <button
        type="button"
        class="tap rounded border bg-background/80 p-1 text-muted-foreground backdrop-blur hover:text-foreground"
        :title="t('agent.fold')"
        @click="emit('collapse')"
      >
        <Icon name="chevron-down" :size="11" class="rotate-180" />
      </button>
    </div>
  </div>
</template>
