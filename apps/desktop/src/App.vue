<script setup lang="ts">
import { useRoute } from 'vue-router';
import { Toaster } from '@viz-annotate/ui';
import ConfirmDialog from '@/components/shared/ConfirmDialog.vue';
import 'vue-sonner/style.css';

const route = useRoute();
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
  <Toaster position="bottom-center" :offset="24" />
  <ConfirmDialog />
</template>
