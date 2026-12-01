<script setup lang="ts">
import { onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { Toaster } from '@viz-annotate/ui';
import CloudImageModal from '@/views/home/components/CloudImageModal.vue';
import ConfirmDialog from '@/components/shared/ConfirmDialog.vue';
import TransferBar from '@/components/shared/TransferBar.vue';
import { initSyncPause } from '@/lib/syncPause';
import { MOTION_PAGE } from '@/lib/motion';
import 'vue-sonner/style.css';

const route = useRoute();

// 启动就接上上次攒下的推送与限流暂停，不等用户操作触发
onMounted(() => void initSyncPause());
</script>

<template>
  <!--
    按完整路径重挂载：/project/A → /project/B 是同一条路由、同一个组件，
    不加 key 会复用实例，把上一个项目的形状寄存、撤销栈、缩略图缓存一起带过去。
    走 v-slot 取组件本身再包 Transition：router-view 自己不是被替换的那个元素。
    只淡入不位移：整页滑动显得廉价。
  -->
  <router-view v-slot="{ Component }">
    <Transition v-bind="MOTION_PAGE">
      <component :is="Component" :key="route.fullPath" />
    </Transition>
  </router-view>
  <!--
    消息贴在下边中间：右下角是项目管理悬浮按钮，弹在右下会被它压住。
    与安卓 snackbar 的惯例一致：不占 FAB 所在的角。
  -->
  <Toaster position="bottom-center" :offset="24" />
  <!-- 传输是后台任务，进度与云图管理都挂在全局，切页面不随之卸载 -->
  <TransferBar />
  <CloudImageModal />
  <!-- 确认框排在最后：层级相同或更高时，后挂载者盖过前面的浮层 -->
  <ConfirmDialog />
</template>
