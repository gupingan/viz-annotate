import { defineConfig } from 'vite';
import { resolve } from 'path';
import vue from '@vitejs/plugin-vue';
import dts from 'vite-plugin-dts';

export default defineConfig({
  plugins: [
    vue(),
    dts({
      tsconfigPath: './tsconfig.json',
      // tsconfig 把 __tests__ 也收进来了，不排除就有空的 *.test.d.ts 进 tarball
      exclude: ['src/**/__tests__/**', 'src/**/*.test.ts'],
    }),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'VizAnnotateCanvasVue',
      formats: ['es', 'cjs'],
      fileName: format => `index.${format === 'es' ? 'mjs' : 'cjs'}`,
    },
    rollupOptions: {
      external: ['vue', '@viz-annotate/canvas-engine'],
      output: {
        globals: {
          vue: 'Vue',
          '@viz-annotate/canvas-engine': 'VizAnnotateCanvasEngine',
        },
      },
    },
  },
});
