<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { MinusIcon, Maximize2Icon, Minimize2Icon, XIcon } from '@lucide/vue';
import { Button } from '@viz-annotate/ui';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    title?: string;
    border?: boolean;
  }>(),
  {
    border: true,
  },
);

const isMaximized = ref(false);
const appWindow = getCurrentWindow();

/** `onResized` 返回的解绑函数。不解掉的话，每挂载一次就多留一份监听器 */
let unlistenResized: (() => void) | null = null;

onMounted(async () => {
  isMaximized.value = await appWindow.isMaximized();
  unlistenResized = await appWindow.onResized(async () => {
    isMaximized.value = await appWindow.isMaximized();
  });
});

onUnmounted(() => {
  unlistenResized?.();
  unlistenResized = null;
});

async function minimize() {
  await appWindow.minimize();
}
async function toggleMaximize() {
  await appWindow.toggleMaximize();
}
async function close() {
  await appWindow.close();
}
</script>

<template>
  <div
    class="flex h-10 shrink-0 items-center bg-card"
    :class="{ 'border-b': props.border }"
    style="z-index: 60; position: relative"
  >
    <!-- Left slot -->
    <div class="flex shrink-0 items-center gap-2 pl-3" data-tauri-drag-region>
      <slot name="left" />
    </div>

    <!-- Center slot -->
    <div
      class="flex h-full min-w-0 flex-1 items-center justify-center gap-2 px-2"
      data-tauri-drag-region
    >
      <span v-if="title" class="text-xs font-semibold tracking-wide text-secondary-foreground">{{
        title
      }}</span>
      <slot name="center" />
    </div>

    <!-- Right: user actions + window controls -->
    <div class="flex shrink-0 items-center gap-1" style="-webkit-app-region: no-drag">
      <slot name="right" />
      <div class="ml-1 flex h-10 items-center" style="pointer-events: all">
        <Button
          variant="ghost"
          class="h-10 w-11 rounded-none text-muted-foreground"
          :title="t('common.titleBar.minimize')"
          @click="minimize"
        >
          <MinusIcon />
        </Button>
        <Button
          variant="ghost"
          class="h-10 w-11 rounded-none text-muted-foreground"
          :title="isMaximized ? t('common.titleBar.restore') : t('common.titleBar.maximize')"
          @click="toggleMaximize"
        >
          <Maximize2Icon v-if="!isMaximized" />
          <Minimize2Icon v-else />
        </Button>
        <Button
          class="h-10 w-11 rounded-none border-none bg-transparent text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
          :title="t('common.titleBar.close')"
          @click="close"
        >
          <XIcon />
        </Button>
      </div>
    </div>
  </div>
</template>
