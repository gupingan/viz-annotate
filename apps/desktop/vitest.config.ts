import { fileURLToPath } from 'url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  // 与 vite.config.ts 同一套别名：store 与 lib 都按 `@/` 引，缺了它这些模块在测试里解析不到
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@viz-annotate/ui': fileURLToPath(new URL('../../packages/ui/src', import.meta.url)),
      '@viz-annotate/utils': fileURLToPath(new URL('../../packages/utils/src', import.meta.url)),
      '@viz-annotate/composables': fileURLToPath(
        new URL('../../packages/composables/src', import.meta.url),
      ),
      '@viz-annotate/types': fileURLToPath(new URL('../../packages/types/src', import.meta.url)),
      '@viz-annotate/canvas-engine': fileURLToPath(
        new URL('../../packages/canvas-engine/src', import.meta.url),
      ),
      '@viz-annotate/canvas-vue': fileURLToPath(
        new URL('../../packages/canvas-vue/src', import.meta.url),
      ),
    },
  },
});
