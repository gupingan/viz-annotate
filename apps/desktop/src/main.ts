import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { i18n } from '@viz-annotate/i18n';
import { useAppStore } from './stores/app';
import { loadDefaultSettings } from './lib/config';
import App from './App.vue';
import router from './router';

/**
 * 应用启动入口。
 *
 * 初始化顺序：
 * 1. 创建 Vue 实例 + Pinia + Router
 * 2. 从后端加载应用设置（阻塞等待）
 * 3. 挂载到 DOM
 */
async function bootstrap() {
  console.log(`[bootstrap] app initializing...`);

  console.log('[bootstrap] loading default settings...');
  await loadDefaultSettings();

  const app = createApp(App);
  const pinia = createPinia();
  app.use(pinia);
  app.use(router);
  app.use(i18n);

  setActivePinia(pinia);
  const appStore = useAppStore();

  console.log(`[bootstrap] loading local settings...`);
  try {
    await appStore.loadSettings();
    console.log(
      `[bootstrap] settings loaded (version: ${appStore.settings.version}, dir: ${appStore.settings.dataDir})`,
    );
  } catch (err) {
    console.error(`[bootstrap] failed to load settings:`, err);
  }

  app.mount('#app');
  console.log(`[bootstrap] app mounted`);
}

bootstrap();
