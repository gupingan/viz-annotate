<script setup lang="ts">
/**
 * Markdown 预览。
 *
 * 解析交给 marked，不手写解析器。原始 HTML 一律转义成文字：模型说什么是模型的事，
 * 不该变成页面上的标记。
 */
import { computed } from 'vue';
import { marked, type Tokens } from 'marked';

const props = defineProps<{ text: string }>();

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"]/g, c => ENTITIES[c]!);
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
  },
});

const html = computed(() => marked.parse(props.text) as string);
</script>

<template>
  <div class="markdown" v-html="html" />
</template>

<style scoped>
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
  background-color: color-mix(in oklch, var(--muted-color) 55%, transparent);
  border-radius: 3px;
  padding: 0.1em 0.35em;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.92em;
}

.markdown :deep(pre) {
  background-color: color-mix(in oklch, var(--muted-color) 55%, transparent);
  border-radius: 6px;
  padding: 0.6em 0.75em;
  overflow-x: auto;
}

.markdown :deep(pre code) {
  background: none;
  padding: 0;
  font-size: 0.9em;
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
