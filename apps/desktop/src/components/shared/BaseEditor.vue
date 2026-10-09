<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, shallowRef } from 'vue';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { EditorState, type Extension } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { lintGutter, linter, type Diagnostic } from '@codemirror/lint';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    language?: Extension[];
    readonly?: boolean;
    placeholder?: string;
    minHeight?: string;
    diagnostics?: Diagnostic[];
  }>(),
  {
    language: () => [],
    readonly: false,
    placeholder: '',
    minHeight: '200px',
    diagnostics: () => [] as Diagnostic[],
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
}>();

const editorRef = ref<HTMLDivElement>();
const view = shallowRef<EditorView>();

const baseTheme = EditorView.theme({
  '&': {
    fontSize: '12px',
    fontFamily: 'var(--font-mono)',
    backgroundColor: 'var(--card-color)',
    color: 'var(--foreground-color)',
  },
  '.cm-content': { caretColor: 'var(--primary-color)', padding: '8px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--primary-color)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in oklch, var(--muted-color) 80%, transparent)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--card-color)',
    color: 'oklch(var(--muted-foreground))',
    border: 'none',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'color-mix(in oklch, var(--muted-color) 80%, transparent)',
    color: 'var(--foreground-color)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 8px 0 4px',
    fontSize: '11px',
    minWidth: '24px',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'color-mix(in oklch, var(--primary-color) 10%, transparent) !important',
  },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(59, 130, 246, 0.2) !important' },
  '.cm-searchMatch': { backgroundColor: 'rgba(234, 179, 8, 0.3)' },
  '.cm-matchingBracket': {
    backgroundColor: 'rgba(59, 130, 246, 0.2)',
    outline: '1px solid rgba(59, 130, 246, 0.4)',
  },
  '.cm-tooltip-lint': {
    backgroundColor: 'var(--background-color)',
    border: '1px solid var(--border-color)',
    borderRadius: 'var(--radius-sm)',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)',
  },
  '.cm-diagnostic': {
    padding: '4px 8px',
    fontSize: '12px',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.4',
  },
  '.cm-diagnosticText': { color: 'var(--foreground-color)' },
  '.cm-diagnostic-error': { borderLeft: '3px solid oklch(0.577 0.245 27.325)' },
});

const highlightStyle = HighlightStyle.define([
  { tag: tags.string, color: '#22c55e' },
  { tag: tags.number, color: '#f97316' },
  { tag: tags.bool, color: '#8b5cf6' },
  { tag: tags.null, color: '#ef4444' },
  { tag: tags.propertyName, color: '#3b82f6' },
  { tag: tags.keyword, color: '#ec4899' },
  { tag: tags.punctuation, color: 'oklch(var(--muted-foreground))' },
  { tag: tags.brace, color: 'oklch(var(--muted-foreground))' },
  { tag: tags.comment, color: 'oklch(var(--muted-foreground))', fontStyle: 'italic' },
]);

function createExtensions(): Extension[] {
  const exts: Extension[] = [
    baseTheme,
    syntaxHighlighting(highlightStyle),
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    EditorView.lineWrapping,
    lintGutter(),
    linter(() => props.diagnostics, { delay: 0 }),
    ...props.language,
  ];
  if (props.placeholder) exts.push(cmPlaceholder(props.placeholder));
  if (props.readonly) exts.push(EditorState.readOnly.of(true));
  return exts;
}

onMounted(() => {
  if (!editorRef.value) return;
  const editorView = new EditorView({
    state: EditorState.create({ doc: props.modelValue, extensions: createExtensions() }),
    parent: editorRef.value,
    dispatch: tr => {
      editorView.update([tr]);
      if (tr.docChanged) {
        const val = editorView.state.doc.toString();
        emit('update:modelValue', val);
        emit('change', val);
      }
    },
  });
  view.value = editorView;
});

onUnmounted(() => {
  view.value?.destroy();
});

watch(
  () => props.modelValue,
  val => {
    const v = view.value;
    if (!v || v.state.doc.toString() === val) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: val } });
  },
);

defineExpose({ view, focus: () => view.value?.focus() });
</script>

<template>
  <div ref="editorRef" class="base-editor" :style="{ minHeight }" />
</template>

<style scoped>
.base-editor {
  width: 100%;
  overflow: auto;
}
.base-editor :deep(.cm-editor) {
  height: 100%;
  min-height: inherit;
}
.base-editor :deep(.cm-scroller) {
  overflow: auto;
}
</style>
