<script setup lang="ts">
/**
 * JsonEditor —— JSON 专用编辑器，基于 BaseEditor。
 *
 * 提供 JSON 语法高亮 + 双层校验 + 错误精确定位：
 * 1. **语法校验**：`JSON.parse` 失败时从错误消息提取字符位置，渲染红色波浪线
 * 2. **结构校验**：通过 Lezer 语法树遍历 `Property` 节点，
 * 精确获取每个 key 的文档位置，调用 `validateEntry` 回调逐条校验
 *
 * ```vue
 * <JsonEditor
 * v-model="jsonText"
 * :validate-entry="(key, value) => /^\d+$/.test(key) ? null : 'key must be numeric'"
 * @valid="isValid = $event"
 * @parsed="data = $event"
 * />
 * ```
 */
import { computed, ref, watch } from 'vue';
import { json } from '@codemirror/lang-json';
import type { Diagnostic } from '@codemirror/lint';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import BaseEditor from './BaseEditor.vue';

// ======================== 导出类型 ========================

/**
 * 单条 key-value 校验函数签名。
 *
 * @param key - JSON 对象中的 key（已去除引号）
 * @param value - 对应的 value（已由 JSON.parse 解析）
 * @param keyFrom - key 在文档中的起始偏移（含引号）
 * @param keyTo - key 在文档中的结束偏移（含引号）
 * @returns 错误消息字符串，校验通过返回 `null`
 */
export type EntryValidator = (
  key: string,
  value: unknown,
  keyFrom: number,
  keyTo: number,
) => string | null;

// ======================== Props & Emits ========================

const props = withDefaults(
  defineProps<{
    /** JSON 字符串（v-model） */
    modelValue: string;
    /** 只读模式 */
    readonly?: boolean;
    /** 空内容时的占位文本 */
    placeholder?: string;
    /** 编辑器最小高度（CSS 值） */
    minHeight?: string;
    /**
     * 自定义条目校验函数。
     * 由 Lezer 语法树精确定位 key 后逐条调用，
     * 返回错误消息时对应 key 位置会出现红色波浪线。
     */
    validateEntry?: EntryValidator | null;
  }>(),
  {
    readonly: false,
    placeholder: '{ }',
    minHeight: '200px',
    validateEntry: null,
  },
);

const emit = defineEmits<{
  /** 内容变化时触发（v-model 绑定） */
  'update:modelValue': [value: string];
  /** JSON 语法合法性变化时触发 */
  valid: [isValid: boolean];
  /** JSON 解析成功时触发，携带解析后的数据 */
  parsed: [data: unknown];
}>();

// ======================== 响应式状态 ========================

/** JSON.parse 错误消息（语法合法时为 null） */
const parseError = ref<string | null>(null);

/** 语法是否合法（computed，由 parseError 驱动） */
const isValid = computed(() => parseError.value === null);

/** BaseEditor 组件实例引用（用于访问 CodeMirror view） */
const baseEditorRef = ref<InstanceType<typeof BaseEditor>>();

/**
 * 编辑器实际内容的响应式追踪。
 *
 * `diagnostics` computed 需要在每次编辑时重算，但 `props.modelValue`
 * 由上层控制、用户编辑时不会立即变化，因此用 `rawContent` 作为
 * computed 的响应式依赖来触发重算。
 */
const rawContent = ref(props.modelValue);

/** JSON 语言扩展（CodeMirror @codemirror/lang-json） */
const language = [json()];

// ======================== Lezer 语法树位置提取 ========================

/**
 * 从 JSON.parse 错误消息中提取字符偏移位置。
 *
 * 不同引擎的错误消息格式略有差异，统一匹配 `position N` 模式。
 * 匹配失败时回退到 0。
 *
 * @param msg - JSON.parse 抛出的错误消息
 * @returns 文档字符偏移量
 */
function extractPosition(msg: string): number {
  const m = msg.match(/position\s+(\d+)/i);
  return m ? parseInt(m[1] as string, 10) : 0;
}

/**
 * 通过 Lezer 语法树提取 JSON 对象中每个 key 的精确文档位置。
 *
 * Lezer JSON 语法结构：
 * ```
 * Object → Property ("," Property)*
 * Property → PropertyName ":" value
 * PropertyName → string（含引号）
 * ```
 *
 * @param state - CodeMirror EditorState（用于读取文档和语法树）
 * @returns 每个 key 的 `{ key, from, to }` 数组（key 已去除引号）
 */
function extractKeyPositions(state: EditorState): { key: string; from: number; to: number }[] {
  const results: { key: string; from: number; to: number }[] = [];
  const doc = state.doc.toString();
  const tree = syntaxTree(state);

  tree.iterate({
    enter(ref) {
      if (ref.name === 'Property') {
        const keyNode = ref.node.firstChild;
        if (keyNode && keyNode.name === 'PropertyName') {
          let key = doc.slice(keyNode.from, keyNode.to);
          // 去掉引号
          if (key.startsWith('"') && key.endsWith('"')) {
            key = key.slice(1, -1);
          }
          results.push({ key, from: keyNode.from, to: keyNode.to });
        }
      }
    },
  });

  return results;
}

// ======================== 诊断信息（红色波浪线） ========================

/**
 * 语法 + 结构校验的合并诊断列表。
 *
 * 计算优先级：语法错误 > 结构校验（语法错误时直接返回，不进入结构校验）。
 * 使用 `rawContent.value` 而非 `props.modelValue` 作为文本源，
 * 确保用户每次编辑都能触发 Vue 响应式重算。
 */
const diagnostics = computed<Diagnostic[]>(() => {
  const list: Diagnostic[] = [];
  // 读取 rawContent 确保每次编辑都触发重算（props.modelValue 编辑时不变）
  const text = rawContent.value;

  // 1. 语法错误
  if (parseError.value) {
    const pos = extractPosition(parseError.value);
    list.push({
      from: pos,
      to: Math.min(pos + 1, text.length),
      severity: 'error',
      message: parseError.value,
    });
    return list;
  }

  // 2. 结构校验（Lezer 树精确定位 + validateEntry 回调）
  const view = baseEditorRef.value?.view;
  if (view && props.validateEntry && text.trim()) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = extractKeyPositions(view.state);
        for (const { key, from, to } of keys) {
          const error = props.validateEntry(
            key,
            (parsed as Record<string, unknown>)[key],
            from,
            to,
          );
          if (error) {
            list.push({ from, to, severity: 'error', message: error });
          }
        }
      }
    } catch {
      // JSON.parse 失败已在语法错误中处理
    }
  }

  return list;
});

// ======================== 校验与事件 ========================

/**
 * 执行 JSON 语法校验并向上 emit 结果。
 *
 * - 空白内容视为合法（清除错误）
 * - 解析成功时 emit `valid(true)` + `parsed(data)`
 * - 解析失败时 emit `valid(false)` + 设置 parseError
 *
 * @param val - 待校验的 JSON 字符串
 */
function validate(val: string) {
  if (!val.trim()) {
    parseError.value = null;
    emit('valid', true);
    return;
  }
  try {
    const parsed = JSON.parse(val);
    parseError.value = null;
    emit('valid', true);
    emit('parsed', parsed);
  } catch (e) {
    parseError.value = (e as Error).message;
    emit('valid', false);
  }
}

/** 编辑器内容变化回调：同步 rawContent 并触发校验 */
function handleInput(val: string) {
  rawContent.value = val;
  validate(val);
}

/**
 * 外部 modelValue 变化时同步 rawContent 并重新校验。
 * immediate: true 确保组件初始化时即执行首次校验。
 */
watch(
  () => props.modelValue,
  val => {
    rawContent.value = val;
    validate(val);
  },
  { immediate: true },
);

// ======================== 暴露 API ========================

defineExpose({
  /** 语法是否合法（computed） */
  isValid,
  /** 当前语法错误消息（合法时为 null） */
  parseError,
  /** 获取内部 BaseEditor 的 CodeMirror EditorView 实例 */
  get view() {
    return baseEditorRef.value?.view;
  },
});
</script>

<template>
  <div class="json-editor">
    <BaseEditor
      ref="baseEditorRef"
      :model-value="modelValue"
      :language="language"
      :readonly="readonly"
      :placeholder="placeholder"
      :min-height="minHeight"
      :diagnostics="diagnostics"
      @change="handleInput"
    />
    <div v-if="parseError" class="json-error">
      {{ parseError }}
    </div>
  </div>
</template>

<style scoped>
.json-editor {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.json-error {
  font-size: 11px;
  font-family: var(--font-mono);
  color: #ef4444;
  padding: 4px 8px;
  background: rgba(239, 68, 68, 0.08);
  border: 1px solid rgba(239, 68, 68, 0.2);
  border-radius: var(--radius-sm);
  line-height: 1.4;
}
</style>
