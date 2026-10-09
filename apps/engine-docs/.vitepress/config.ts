import { defineConfig } from 'vitepress';
import type { Plugin } from 'vite';

/** 为 .txt 文件添加 charset=utf-8 响应头（解决中文乱码） */
function txtCharsetPlugin(): Plugin {
  return {
    name: 'txt-charset',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.endsWith('.txt')) {
          const origSetHeader = res.setHeader.bind(res);
          res.setHeader = (name: string, value: any) => {
            if (name.toLowerCase() === 'content-type') {
              return origSetHeader(name, 'text/plain; charset=utf-8');
            }
            return origSetHeader(name, value);
          };
        }
        next();
      });
    },
  };
}

export default defineConfig({
  title: 'viz-annotate',
  description: 'High-performance 2D canvas engine for building annotation tools',
  lang: 'zh-CN',
  base: '/viz-annotate/',

  themeConfig: {
    logo: '/icon.png',
    siteTitle: 'viz-annotate',

    nav: [
      { text: '指南', link: '/guide/getting-started' },
      { text: 'API', link: '/api/stage' },
      { text: '进阶', link: '/advanced/custom-tool' },
      {
        text: '链接',
        items: [
          { text: 'GitHub', link: 'https://github.com/gupingan/viz-annotate' },
          { text: 'Changelog', link: '/changelog' },
          { text: 'Demo', link: 'https://gupingan.github.io/viz-annotate/demo/' },
        ],
      },
    ],

    sidebar: {
      '/guide/': [
        {
          text: '入门',
          items: [
            { text: '快速开始', link: '/guide/getting-started' },
            { text: '场景图', link: '/guide/scene-graph' },
            { text: '视口与坐标', link: '/guide/viewport' },
          ],
        },
        {
          text: '核心功能',
          items: [
            { text: '工具系统', link: '/guide/tools' },
            { text: '事件系统', link: '/guide/events' },
            { text: '撤销重做', link: '/guide/undo-redo' },
            { text: '序列化', link: '/guide/serialization' },
          ],
        },
      ],
      '/api/': [
        {
          text: 'API 参考',
          items: [
            { text: 'Stage', link: '/api/stage' },
            { text: '形状', link: '/api/shapes' },
            { text: '交互', link: '/api/interaction' },
            { text: '序列化', link: '/api/serialization' },
          ],
        },
      ],
      '/advanced/': [
        {
          text: '进阶',
          items: [
            { text: '自定义工具', link: '/advanced/custom-tool' },
            { text: '对齐与吸附', link: '/advanced/alignment-snap' },
          ],
        },
      ],
    },

    socialLinks: [{ icon: 'github', link: 'https://github.com/gupingan/viz-annotate' }],

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 viz-annotate',
    },

    search: {
      provider: 'local',
    },

    outline: {
      level: [2, 3],
      label: '页面导航',
    },
  },

  vite: {
    plugins: [txtCharsetPlugin()],
  },

  // 自定义 CSS 变量（配色方案）
  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/viz-annotate/icon.png' }],
    [
      'style',
      {},
      `
      :root {
        /* 主色：深靛蓝 — 专业、沉稳、适合开发者工具 */
        --vp-c-brand-1: #6366f1;
        --vp-c-brand-2: #818cf8;
        --vp-c-brand-3: #a5b4fc;
        --vp-c-brand-soft: rgba(99, 102, 241, 0.14);

        /* 按钮 */
        --vp-button-brand-1: var(--vp-c-brand-1);
        --vp-button-brand-2: var(--vp-c-brand-2);
        --vp-button-brand-3: var(--vp-c-brand-3);
        --vp-button-brand-active: var(--vp-c-brand-1);
      }

      .dark {
        /* 暗色模式：柔和蓝紫 */
        --vp-c-brand-1: #818cf8;
        --vp-c-brand-2: #a5b4fc;
        --vp-c-brand-3: #c7d2fe;
        --vp-c-brand-soft: rgba(129, 140, 248, 0.16);
      }
    `,
    ],
  ],
});
