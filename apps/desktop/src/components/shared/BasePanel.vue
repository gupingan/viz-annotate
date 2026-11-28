<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRightIcon } from '@lucide/vue';

withDefaults(
  defineProps<{
    title?: string;
    collapsible?: boolean;
  }>(),
  {
    collapsible: false,
  },
);

const collapsed = defineModel<boolean>('collapsed', { default: false });
const isCollapsed = computed(() => collapsed.value ?? false);

function toggle() {
  collapsed.value = !isCollapsed.value;
}
</script>

<template>
  <aside
    class="flex min-h-0 flex-col overflow-hidden border bg-card"
    :class="isCollapsed ? 'shrink-0' : 'flex-1'"
  >
    <div v-if="title" class="flex shrink-0 items-center justify-between border-b px-3 py-2">
      <div
        class="group flex min-w-0 items-center gap-1.5"
        :class="{ 'cursor-pointer select-none': collapsible }"
        @click="collapsible ? toggle() : undefined"
      >
        <ChevronRightIcon
          v-if="collapsible"
          class="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground"
          :class="isCollapsed ? 'rotate-0' : 'rotate-90'"
        />
        <span
          class="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          :class="{ 'group-hover:text-foreground': collapsible }"
        >
          {{ title }}
        </span>
      </div>
      <div class="flex items-center">
        <slot name="actions" />
      </div>
    </div>
    <!-- 标题栏下方的通栏细条：放加载进度之类。紧贴 header，轨道透明，与面板融为一体 -->
    <div class="shrink-0">
      <slot name="progress" />
    </div>
    <!--
      折叠走 grid-template-rows 的 1fr→0fr：不量高度，也不卸载内容，行内改名与滚动位置都留得住。
      展开时这一格由 flex-1 撑开；收起时按内容高，否则 0fr 拿不到可过渡的起点。
    -->
    <div
      class="grid min-h-0 transition-[grid-template-rows] duration-200 ease-out"
      :class="isCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr] flex-1'"
    >
      <div
        class="flex min-h-0 flex-col overflow-hidden transition-[opacity,transform,visibility] duration-200 ease-out"
        :class="isCollapsed ? 'invisible translate-y-1 opacity-0' : 'visible opacity-100'"
      >
        <div class="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2">
          <slot />
        </div>
        <div
          v-if="$slots.footer"
          class="flex shrink-0 items-center gap-2 border-t px-3 py-1.5"
        >
          <slot name="footer" />
        </div>
      </div>
    </div>
  </aside>
</template>
