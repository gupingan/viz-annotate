<script setup lang="ts">
/**
 * PythonEditor：Python 代码编辑器，基于 BaseEditor。
 *
 * 提供 Python 语法高亮 + 基础语法检查（括号匹配）。
 * 行号、自动缩进由 BaseEditor 提供。
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { python } from '@codemirror/lang-python';
import type { Diagnostic } from '@codemirror/lint';
import BaseEditor from './BaseEditor.vue';

const { t } = useI18n();

// ======================== Props & Emits ========================

const props = withDefaults(
  defineProps<{
    /** Python 代码内容（v-model） */
    modelValue: string;
    /** 只读模式 */
    readonly?: boolean;
    /** 最小高度（CSS 值） */
    minHeight?: string;
  }>(),
  {
    readonly: false,
    minHeight: '300px',
  },
);

const emit = defineEmits<{
  /** 内容变化时触发（v-model 绑定） */
  'update:modelValue': [value: string];
}>();

// ======================== 状态 ========================

const baseEditorRef = ref<InstanceType<typeof BaseEditor>>();
const rawContent = ref(props.modelValue);

/** Python 语言扩展 */
const language = [python()];

// ======================== 诊断（括号匹配） ========================

/**
 * 基础语法检查：括号/方括号/花括号是否匹配。
 * 不做完整语法分析（太重），只做结构性检查。
 */
const diagnostics = computed<Diagnostic[]>(() => {
  const text = rawContent.value;
  const list: Diagnostic[] = [];
  const stack: { char: string; pos: number }[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const openers = new Set(['(', '[', '{']);
  const closers = new Set([')', ']', '}']);

  for (let i = 0; i < text.length; i++) {
    // charAt 而不是 text[i]：后者在 noUncheckedIndexedAccess 下是 string | undefined，
    // 而这里的 i 恒在范围内，每次都为后面的空值检查付代价
    const ch = text.charAt(i);
    // 跳过字符串内容（简化处理：单引号、双引号、三引号）
    if (ch === '"' || ch === "'") {
      const triple = text.slice(i, i + 3) === ch + ch + ch;
      const end = triple ? text.indexOf(ch + ch + ch, i + 3) : text.indexOf(ch, i + 1);
      i = end === -1 ? text.length : triple ? end + 2 : end;
      continue;
    }
    if (ch === '#') {
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (openers.has(ch)) {
      stack.push({ char: ch, pos: i });
    } else if (closers.has(ch)) {
      const expected = pairs[ch];
      // 栈顶取出来再判空：`stack[stack.length - 1]` 直接点属性会被 noUncheckedIndexedAccess 拦
      const top = stack[stack.length - 1];
      if (!top || top.char !== expected) {
        list.push({
          from: i,
          to: i + 1,
          severity: 'error',
          message: `Unexpected '${ch}'`,
        });
      } else {
        stack.pop();
      }
    }
  }

  for (const unclosed of stack) {
    list.push({
      from: unclosed.pos,
      to: unclosed.pos + 1,
      severity: 'error',
      message: `Unclosed '${unclosed.char}'`,
    });
  }

  return list;
});

// ======================== 同步 ========================

function handleInput(val: string) {
  rawContent.value = val;
  emit('update:modelValue', val);
}

watch(
  () => props.modelValue,
  val => {
    rawContent.value = val;
  },
  { immediate: true },
);

// ======================== 暴露 API ========================

defineExpose({
  /** 获取内部 BaseEditor 的 CodeMirror EditorView 实例 */
  get view() {
    return baseEditorRef.value?.view;
  },
});
</script>

<template>
  <div class="python-editor">
    <BaseEditor
      ref="baseEditorRef"
      :model-value="modelValue"
      :language="language"
      :readonly="readonly"
      :placeholder="t('predict.pythonScriptPlaceholder')"
      :min-height="minHeight"
      :diagnostics="diagnostics"
      @change="handleInput"
    />
  </div>
</template>

<style scoped>
.python-editor {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.python-editor :deep(.base-editor) {
  height: 100%;
}
</style>
