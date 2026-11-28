<script setup lang="ts">
/**
 * Markdown 预览。
 *
 * 解析交给 marked，不手写解析器。原始 HTML 一律转义成文字：模型说什么是模型的事，
 * 不该变成页面上的标记。
 */
import { computed } from 'vue';
// 只带项目里真会出现的那几种，不是 lib/common 的全部 —— 那会多出一百来 kB。
// 没登记的语言照样显示，只是不着色
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import ini from 'highlight.js/lib/languages/ini';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { marked, type Tokens } from 'marked';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('css', css);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('python', python);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);
// 单文件组件的代码块常标 vue，它没有自己的语法，按标签处理
hljs.registerAliases('vue', { languageName: 'xml' });

const props = defineProps<{
  text: string;
  /** 只出内联标记，不套 `<p>`。流式按行切块时用它，行与行靠块级容器分 */
  inline?: boolean;
}>();

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"]/g, c => ENTITIES[c]!);
}

/** 代码块按语言着色。认不出语言就不上色，原样转义显示 */
function highlightCode(body: string, lang?: string): string {
  const language = (lang ?? '').trim().split(/\s+/)[0];
  if (!language || !hljs.getLanguage(language)) return escapeHtml(body);
  try {
    return hljs.highlight(body, { language, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(body);
  }
}

marked.use({
  async: false,
  // 一个换行就换行：对话里很少有人刻意写两个
  breaks: true,
  gfm: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escapeHtml(text);
    },
    code({ text, lang }: Tokens.Code): string {
      const language = (lang ?? '').trim().split(/\s+/)[0];
      const cls = language ? ` class="language-${escapeHtml(language)}"` : '';
      return `<pre><code${cls}>${highlightCode(text, lang)}</code></pre>`;
    },
  },
});

const html = computed(() =>
  (props.inline ? marked.parseInline(props.text) : marked.parse(props.text)) as string,
);
</script>

<template>
  <!-- 内联模式出的是行内标记，套 span 才不会各占一行 -->
  <component :is="inline ? 'span' : 'div'" class="markdown" v-html="html" />
</template>

<style scoped>
.markdown {
  /* 末行不留孤字。做不到绝对，浏览器按它自己的排版规则尽量收 */
  text-wrap: pretty;
}

.markdown :deep(> *:first-child) {
  margin-top: 0;
}

.markdown :deep(> *:last-child) {
  margin-bottom: 0;
}

.markdown :deep(p),
.markdown :deep(ul),
.markdown :deep(ol),
.markdown :deep(pre),
.markdown :deep(blockquote),
.markdown :deep(table) {
  margin: 0 0 0.5em;
}

.markdown :deep(ul),
.markdown :deep(ol) {
  padding-left: 1.25em;
}

.markdown :deep(ul) {
  list-style: disc;
}

.markdown :deep(ol) {
  list-style: decimal;
}

.markdown :deep(li > p) {
  margin: 0;
}

.markdown :deep(code) {
  background-color: oklch(var(--code-surface));
  border-radius: 3px;
  padding: 0.1em 0.35em;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.92em;
}

.markdown :deep(pre) {
  background-color: oklch(var(--code-surface));
  border-radius: 6px;
  padding: 0.6em 0.75em;
  overflow-x: auto;
}

.markdown :deep(pre code) {
  background: none;
  padding: 0;
  font-size: 0.9em;
}

/* 语法着色。类名是 highlight.js 出的，五档色相在 tailwind.css 的 --code-* 里 */
.markdown :deep(.hljs-comment),
.markdown :deep(.hljs-quote) {
  color: oklch(var(--foreground-faint));
  font-style: italic;
}

.markdown :deep(.hljs-keyword),
.markdown :deep(.hljs-selector-tag),
.markdown :deep(.hljs-doctag),
.markdown :deep(.hljs-meta) {
  color: oklch(var(--code-keyword));
}

.markdown :deep(.hljs-string),
.markdown :deep(.hljs-regexp),
.markdown :deep(.hljs-addition),
.markdown :deep(.hljs-attribute) {
  color: oklch(var(--code-string));
}

.markdown :deep(.hljs-number),
.markdown :deep(.hljs-literal),
.markdown :deep(.hljs-symbol),
.markdown :deep(.hljs-bullet),
.markdown :deep(.hljs-built_in) {
  color: oklch(var(--code-number));
}

.markdown :deep(.hljs-type),
.markdown :deep(.hljs-params),
.markdown :deep(.hljs-attr),
.markdown :deep(.hljs-variable),
.markdown :deep(.hljs-class .hljs-title) {
  color: oklch(var(--code-type));
}

.markdown :deep(.hljs-title),
.markdown :deep(.hljs-title.function_),
.markdown :deep(.hljs-section),
.markdown :deep(.hljs-name),
.markdown :deep(.hljs-selector-id),
.markdown :deep(.hljs-selector-class) {
  color: oklch(var(--code-fn));
}

.markdown :deep(.hljs-punctuation) {
  color: oklch(var(--foreground-muted));
}

.markdown :deep(blockquote) {
  border-left: 2px solid color-mix(in oklch, var(--muted-color) 90%, transparent);
  padding-left: 0.75em;
  color: oklch(var(--muted-foreground));
}

.markdown :deep(a) {
  color: oklch(var(--primary));
  text-decoration: underline;
  text-underline-offset: 2px;
}

.markdown :deep(table) {
  border-collapse: collapse;
  font-size: 0.92em;
}

.markdown :deep(th),
.markdown :deep(td) {
  border: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
  padding: 0.25em 0.5em;
  text-align: left;
}

.markdown :deep(hr) {
  border: none;
  border-top: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
  margin: 0.75em 0;
}
</style>
