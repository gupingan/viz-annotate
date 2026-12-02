<script setup lang="ts">
/**
 * 一条消息随行的图片。
 *
 * 两张以内直接摆名字，多的收成 +N 点开清单。点名字就打开那张图，
 * 打开走工作区的 selectImage，跟在图片列表面板里点它同一条路。
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@viz-annotate/ui';
import { Icon } from '@/components/icons';

const props = defineProps<{ images: string[] }>();
const emit = defineEmits<{ (e: 'open', name: string): void }>();
const { t } = useI18n();

const shown = computed(() => props.images.slice(0, 2));
const overflow = computed(() => props.images.length - shown.value.length);
</script>

<template>
  <div class="flex min-w-0 items-center gap-1">
    <button
      v-for="name in shown"
      :key="name"
      type="button"
      class="tap inline-flex min-w-0 items-center gap-1 rounded-md border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
      :title="t('agent.session.openImage')"
      @click="emit('open', name)"
    >
      <Icon name="image" :size="10" class="shrink-0" />
      <span class="max-w-[120px] truncate">{{ name }}</span>
    </button>

    <DropdownMenu v-if="overflow > 0">
      <DropdownMenuTrigger as-child>
        <button
          type="button"
          class="tap rounded-md border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
          :title="t('agent.session.attachedList')"
        >
          +{{ overflow }}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-[220px]">
        <DropdownMenuLabel>{{ t('agent.session.attachedList') }}</DropdownMenuLabel>
        <div class="max-h-[200px] overflow-y-auto">
          <DropdownMenuItem
            v-for="name in images"
            :key="name"
            class="cursor-pointer gap-1.5 text-[11px]"
            @click="emit('open', name)"
          >
            <Icon name="image" :size="10" class="shrink-0" />
            <span class="truncate">{{ name }}</span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
