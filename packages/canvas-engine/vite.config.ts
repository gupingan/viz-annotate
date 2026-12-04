import { defineConfig } from 'vite';
import { resolve } from 'path';
import dts from 'vite-plugin-dts';

export default defineConfig({
  plugins: [
    dts({
      rollupTypes: true,
      tsconfigPath: './tsconfig.json',
      // tsconfig 把 __tests__ 也收进来了，不排除就有 23 个空的 *.test.d.ts 进 tarball
      exclude: ['src/**/__tests__/**', 'src/**/*.test.ts'],
    }),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'VizAnnotateCanvasEngine',
      formats: ['es', 'cjs'],
      fileName: format => `index.${format === 'es' ? 'mjs' : 'cjs'}`,
    },
    rollupOptions: {
      // 不打包任何依赖，引擎本身无外部依赖
      external: [],
    },
  },
});
