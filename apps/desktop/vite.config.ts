import { defineConfig } from 'vite';
import { fileURLToPath } from 'url';
import vue from '@vitejs/plugin-vue';
import vueDevTools from 'vite-plugin-vue-devtools';

export default defineConfig({
  plugins: [vue(), vueDevTools()],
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
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
