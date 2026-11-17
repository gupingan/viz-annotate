<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Toaster } from '@viz-annotate/ui';
import { setToastCopyable } from '@viz-annotate/composables';
import { useAppStore } from '@/stores/app';
import CloudImageModal from '@/views/home/components/CloudImageModal.vue';
import ConfirmDialog from '@/components/shared/ConfirmDialog.vue';
import TransferBar from '@/components/shared/TransferBar.vue';
import { initSyncPause } from '@/lib/syncPause';
import 'vue-sonner/style.css';

const route = useRoute();
const appStore = useAppStore();

// toast 能不能被复制是设置里的开关，改一次同步一次
watch(
  () => appStore.settings.toastCopy,
  on => setToastCopyable(on),
  { immediate: true },
);

// 上次攒下的推送与限流暂停都接着用，不能等用户再动一下才想起来
onMounted(() => void initSyncPause());
</script>

<template>
  <!--
    按完整路径重挂载：/project/A → /project/B 是同一条路由、同一个组件，
    不加 key 会复用实例，把上一个项目的形状寄存、撤销栈、缩略图缓存一起带过去。
  -->
  <router-view :key="route.fullPath" />
  <!--
    消息贴在下边中间：右下角是项目管理悬浮按钮，弹在右下会被它压住。
    这里也是安卓 snackbar 的老规矩 —— 有 FAB 就别占它的角。
  -->
  <Toaster
    position="bottom-center"
    :offset="24"
    :data-copyable="appStore.settings.toastCopy ? 'on' : 'off'"
  />
  <!-- 传输是后台任务，进度与云图管理都挂在全局，切页面不能跟着走 -->
  <TransferBar />
  <CloudImageModal />
  <!-- 确认框排在最后：层级相同或更高时靠后挂载压住别人 -->
  <ConfirmDialog />
</template>

<style>
/* toast 文案的选择权跟设置走，不跟 #app 的 user-select 走 */
.toaster[data-copyable='on'] [data-sonner-toast] {
  user-select: text;
}

.toaster[data-copyable='off'] [data-sonner-toast] {
  user-select: none;
}
</style>
