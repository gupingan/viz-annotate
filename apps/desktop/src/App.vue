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
  <Toaster />
  <ConfirmDialog />
</template>
