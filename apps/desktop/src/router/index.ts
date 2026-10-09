import { createRouter, createWebHistory } from 'vue-router';

/**
 * 应用路由配置。
 *
 * - `/` — 首页（项目列表）
 * - `/project/:name` — 工作区（图片标注）
 * - `/settings` — 设置页
 */
const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('@/views/home/index.vue'),
    },
    {
      path: '/project/:name',
      name: 'project',
      component: () => import('@/views/workspace/index.vue'),
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/settings/index.vue'),
    },
  ],
});

export default router;
