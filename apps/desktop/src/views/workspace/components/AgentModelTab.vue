<script setup lang="ts">
/**
 * 模型表。
 *
 * 改动先落在草稿里，点保存才写 agent.json：API 密钥这类字段边敲边存会连着写盘。
 */
import { computed, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Badge,
  Button,
  Input,
  Label,
  NumberField,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Switch,
} from '@viz-annotate/ui';
import { clonePlain, useToast } from '@viz-annotate/composables';
import type { AgentModel } from '@viz-annotate/types';
import { useAgentStore } from '@/stores/agent';

const { t } = useI18n();
const agent = useAgentStore();
const toast = useToast();

/** provider 是接口方言，不是厂商 */
const providers = [
  { value: 'anthropic', labelKey: 'agent.provider.anthropic' },
  { value: 'openai', labelKey: 'agent.provider.openai' },
];

const editingId = ref<string | null>(null);
const draft = reactive<AgentModel>(blank());

function blank(): AgentModel {
  return {
    id: '',
    name: '',
    provider: 'anthropic',
    model: '',
    baseUrl: '',
    apiKey: '',
    supportsImages: false,
    thinking: false,
    maxTokens: 8192,
  };
}

/** 复制一份纯数据出来改，不动 store 里的对象 */
function copy(model: AgentModel): AgentModel {
  return clonePlain(model);
}

function pick(id: string) {
  const found = agent.config?.models.find(m => m.id === id);
  if (!found) return;
  editingId.value = id;
  fill(found);
}

function startNew() {
  editingId.value = null;
  fill(blank());
}

/** 表单真的动过没有。用 watch 会被程序性赋值带脏：切到任意条目就变成「没改也能保存」 */
const fields = (m: AgentModel) =>
  JSON.stringify([
    m.name,
    m.provider,
    m.model,
    m.baseUrl,
    m.apiKey,
    m.supportsImages,
    m.thinking,
    m.maxTokens,
  ]);
const baseline = ref(fields(blank()));
const dirty = computed(() => fields(draft) !== baseline.value);

/** 载入一份到草稿里，同时把基线挪过去 */
function fill(model: AgentModel) {
  Object.assign(draft, copy(model));
  baseline.value = fields(model);
}

/** 模型 ID 空的条目每次请求都会被接口拒，存下去只是多一条点得动却必报错的配置 */
const canSave = computed(
  () => draft.name.trim().length > 0 && draft.model.trim().length > 0 && (editingId.value === null || dirty.value),
);

/** 解析不出来的输入 reka 会发 undefined，这种不认，停在原值 */
function setMaxTokens(v: number | undefined) {
  if (v === undefined || !Number.isFinite(v)) return;
  draft.maxTokens = Math.max(1, Math.min(200_000, Math.round(v)));
}

async function save() {
  if (!draft.name.trim()) {
    toast.error(t('agent.model.nameRequired'));
    return;
  }
  if (!draft.model.trim()) {
    toast.error(t('agent.model.modelRequired'));
    return;
  }
  const model: AgentModel = {
    ...copy(draft),
    id: editingId.value ?? crypto.randomUUID(),
    maxTokens: Math.max(1, Math.min(200_000, Math.round(draft.maxTokens) || 8192)),
  };
  try {
    await agent.upsertModel(model);
    editingId.value = model.id;
    fill(model);
    toast.success(t('agent.model.saved'));
  } catch (e) {
    toast.error(String(e));
  }
}

async function remove() {
  if (!editingId.value) return;
  try {
    await agent.removeModel(editingId.value);
    startNew();
    toast.success(t('agent.model.removed'));
  } catch (e) {
    toast.error(String(e));
  }
}

async function activate() {
  if (!editingId.value) return;
  try {
    await agent.setActiveModel(editingId.value);
    toast.success(t('agent.model.activated'));
  } catch (e) {
    toast.error(String(e));
  }
}
</script>

<template>
  <div v-if="agent.config" class="flex h-full min-h-0 flex-col">
    <!-- 模型列表 -->
    <div class="shrink-0 px-2 pt-2">
      <div class="flex items-center justify-between gap-2">
        <Label class="text-xs font-medium">{{ t('agent.model.list') }}</Label>
        <Button size="sm" variant="outline" class="h-6 px-2 text-xs" @click="startNew">
          {{ t('agent.model.add') }}
        </Button>
      </div>
      <div class="mt-1 flex max-h-[120px] flex-col gap-1 overflow-y-auto">
        <button
          v-for="m in agent.config.models"
          :key="m.id"
          type="button"
          class="tap flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-xs"
          :class="
            editingId === m.id
              ? 'border-primary/40 bg-primary/10 text-foreground'
              : 'border-border hover:bg-muted'
          "
          @click="pick(m.id)"
        >
          <span class="truncate">{{ m.name }}</span>
          <span class="shrink-0 text-[10px] text-muted-foreground">{{ m.provider }}</span>
          <Badge
            v-if="agent.config.activeModel === m.id"
            variant="secondary"
            class="ml-auto shrink-0 px-1 text-[10px]"
            >{{ t('agent.model.current') }}</Badge
          >
        </button>
        <p v-if="!agent.config.models.length" class="m-0 text-[11px] text-muted-foreground">
          {{ t('agent.model.empty') }}
        </p>
      </div>
    </div>

    <Separator class="my-2" />

    <!-- 编辑表单 -->
    <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.name') }}</Label>
        <Input v-model="draft.name" class="h-7 text-xs" :placeholder="t('agent.model.namePh')" />
      </div>

      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.provider') }}</Label>
        <Select v-model="draft.provider">
          <SelectTrigger class="h-7 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="p in providers" :key="p.value" :value="p.value">
                {{ t(p.labelKey) }}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <p class="m-0 text-[11px] leading-snug text-muted-foreground">
          {{ t('agent.model.providerHint') }}
        </p>
      </div>

      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.modelId') }}</Label>
        <Input
          v-model="draft.model"
          class="h-7 text-xs"
          :placeholder="t('agent.model.modelIdPh')"
        />
      </div>

      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.baseUrl') }}</Label>
        <Input
          v-model="draft.baseUrl"
          class="h-7 text-xs"
          :placeholder="t('agent.model.baseUrlPh')"
        />
        <p class="m-0 text-[11px] leading-snug text-muted-foreground">
          {{ t('agent.model.baseUrlHint') }}
        </p>
      </div>

      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.apiKey') }}</Label>
        <Input v-model="draft.apiKey" type="password" class="h-7 text-xs" />
      </div>

      <div class="flex items-center justify-between gap-2 py-0.5">
        <div class="flex min-w-0 flex-col">
          <Label class="text-xs">{{ t('agent.model.supportsImages') }}</Label>
          <p class="m-0 text-[11px] leading-snug text-muted-foreground">
            {{ t('agent.model.supportsImagesHint') }}
          </p>
        </div>
        <Switch v-model="draft.supportsImages" />
      </div>

      <div class="flex items-center justify-between gap-2 py-0.5">
        <div class="flex min-w-0 flex-col">
          <Label class="text-xs">{{ t('agent.model.thinking') }}</Label>
          <p class="m-0 text-[11px] leading-snug text-muted-foreground">
            {{ t('agent.model.thinkingHint') }}
          </p>
        </div>
        <Switch v-model="draft.thinking" />
      </div>

      <div class="flex flex-col gap-1">
        <Label class="text-xs">{{ t('agent.model.maxTokens') }}</Label>
        <NumberField
          :model-value="draft.maxTokens"
          :min="1"
          :max="200000"
          size="sm"
          class="w-[130px]"
          @update:model-value="setMaxTokens"
        />
        <p class="m-0 text-[11px] leading-snug text-muted-foreground">
          {{ t('agent.model.maxTokensHint') }}
        </p>
      </div>

      <div class="mt-1 flex items-center gap-1.5">
        <Button size="sm" class="h-7 px-3 text-xs" :disabled="!canSave" @click="save">
          {{ t('agent.model.save') }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          class="h-7 px-3 text-xs"
          :disabled="!editingId"
          @click="activate"
        >
          {{ t('agent.model.activate') }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          class="h-7 px-3 text-xs"
          :disabled="!editingId"
          @click="remove"
        >
          {{ t('common.delete') }}
        </Button>
      </div>
    </div>
  </div>
</template>
