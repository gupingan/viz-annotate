import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('./views/HomeView.vue'),
    },
    {
      path: '/math',
      name: 'math',
      component: () => import('./views/MathDemo.vue'),
    },
    {
      path: '/geometry',
      name: 'geometry',
      component: () => import('./views/GeometryDemo.vue'),
    },
    {
      path: '/scene-graph',
      name: 'scene-graph',
      component: () => import('./views/SceneGraphDemo.vue'),
    },
    {
      path: '/events',
      name: 'events',
      component: () => import('./views/EventDemo.vue'),
    },
    {
      path: '/viewport',
      name: 'viewport',
      component: () => import('./views/ViewportDemo.vue'),
    },
    {
      path: '/tools',
      name: 'tools',
      component: () => import('./views/ToolDemo.vue'),
    },
    {
      path: '/animation',
      name: 'animation',
      component: () => import('./views/AnimationDemo.vue'),
    },
    {
      path: '/phase9',
      name: 'phase9',
      component: () => import('./views/Phase9Demo.vue'),
    },
    {
      path: '/zindex',
      name: 'zindex',
      component: () => import('./views/ZIndexDemo.vue'),
    },
    {
      path: '/custom-tool',
      name: 'custom-tool',
      component: () => import('./views/CustomToolDemo.vue'),
    },
    {
      path: '/layout',
      name: 'layout',
      component: () => import('./views/LayoutDemo.vue'),
    },
    {
      path: '/export',
      name: 'export',
      component: () => import('./views/ExportDemo.vue'),
    },
    {
      path: '/multi-stage',
      name: 'multi-stage',
      component: () => import('./views/MultiStageDemo.vue'),
    },
    {
      path: '/pose',
      name: 'pose',
      component: () => import('./views/PoseDemo.vue'),
    },
    {
      path: '/bench',
      name: 'bench',
      component: () => import('./views/BenchDemo.vue'),
    },
  ],
});

// ---------------------------------------------------------------------------
// 挂载
// ---------------------------------------------------------------------------

const app = createApp(App);
app.use(router);
app.mount('#app');
