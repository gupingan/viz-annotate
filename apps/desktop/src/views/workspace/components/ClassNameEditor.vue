<script setup lang="ts">
/** 类别名编辑器，JSON 文本与 Record<string, string> 双向同步。 */
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Trash2Icon, CheckIcon } from '@lucide/vue';
import { useToast, useConfirm } from '@viz-annotate/composables';
import { Button } from '@viz-annotate/ui';
import JsonEditor from '@/components/shared/JsonEditor.vue';
import type { EntryValidator } from '@/components/shared/JsonEditor.vue';

const { t } = useI18n();
const toast = useToast();
const { confirm } = useConfirm();
const jsonEditorRef = ref<InstanceType<typeof JsonEditor>>();

const props = defineProps<{ modelValue: Record<string, string> }>();
const emit = defineEmits<{
  'update:modelValue': [value: Record<string, string>];
}>();

const jsonText = ref('');
const isJsonValid = ref(true);
const parsedData = ref<unknown>(null);
let suppressInput = false;

watch(
  () => props.modelValue,
  val => {
    jsonText.value = JSON.stringify(val, null, 2);
  },
  { immediate: true, deep: true },
);

const validateEntry: EntryValidator = (key, value) => {
  if (!/^\d+$/.test(key)) return t('predict.classNamesInvalidKey', { key });
  if (typeof value !== 'string') return t('predict.classNamesInvalidValue', { key });
  return null;
};

const hasStructError = ref(false);
const structErrors = ref<string[]>([]);

function handleInput(val: string) {
  if (suppressInput) return;
  jsonText.value = val;
}
function handleValid(valid: boolean) {
  isJsonValid.value = valid;
}

function handleParsed(data: unknown) {
  parsedData.value = data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    hasStructError.value = true;
    structErrors.value = [t('predict.classNamesInvalidRoot')];
  } else {
    const errors: string[] = [];
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (!/^\d+$/.test(k)) errors.push(t('predict.classNamesInvalidKey', { key: k }));
      else if (typeof v !== 'string') errors.push(t('predict.classNamesInvalidValue', { key: k }));
    }
    structErrors.value = errors;
    hasStructError.value = errors.length > 0;
  }
}

const saveDisabled = computed(() => !isJsonValid.value || hasStructError.value);

function handleSave() {
  if (saveDisabled.value || !parsedData.value) return;
  emit('update:modelValue', parsedData.value as Record<string, string>);
  toast.success(t('predict.classNamesSaved'));
}

async function requestClear() {
  const ok = await confirm({
    message: t('predict.clearClassNamesConfirm'),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (ok) handleClear();
}

function handleClear() {
  suppressInput = true;
  const view = jsonEditorRef.value?.view;
  if (view)
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: '{}' },
    });
  jsonText.value = '{}';
  isJsonValid.value = true;
  parsedData.value = {};
  hasStructError.value = false;
  structErrors.value = [];
  emit('update:modelValue', {});
  suppressInput = false;
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <JsonEditor
      ref="jsonEditorRef"
      :model-value="jsonText"
      :validate-entry="validateEntry"
      :placeholder="'{ &quot;0&quot;: &quot;person&quot;, &quot;1&quot;: &quot;bicycle&quot; }'"
      min-height="200px"
      style="max-height: 50vh"
      @change="handleInput"
      @valid="handleValid"
      @parsed="handleParsed"
    />

    <div
      v-if="hasStructError"
      class="bg-destructive/8 max-h-[72px] overflow-y-auto rounded-md border border-destructive/20 px-2 py-1 font-mono text-[11px] leading-relaxed text-destructive"
    >
      <div v-for="(err, i) in structErrors" :key="i">{{ err }}</div>
    </div>

    <div class="flex shrink-0 justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        class="text-destructive hover:border-destructive hover:bg-destructive/10"
        @click="requestClear"
      >
        <Trash2Icon data-icon="inline-start" />
        {{ t('common.clear') }}
      </Button>
      <Button size="sm" :disabled="saveDisabled" @click="handleSave">
        <CheckIcon data-icon="inline-start" />
        {{ t('common.save') }}
      </Button>
    </div>
  </div>
</template>

<style scoped>
.class-name-editor :deep(.json-editor) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.class-name-editor :deep(.base-editor) {
  height: 100%;
}
</style>
