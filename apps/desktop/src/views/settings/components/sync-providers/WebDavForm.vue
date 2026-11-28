<script setup lang="ts">
/**
 * WebDAV 连接配置表单，也是新增同步方式的参考实现。
 *
 * 约定：
 * 1. 根元素是多根片段，只输出 `BaseSettingRow` / `BaseSettingDivider`，
 *    不额外包 div——卡片的行内边距与分割线由这两个基元负责。
 * 2. 用 `block` 指明读写 `settings.providers` 里的哪一份，字段形状由表单自己管。
 * 3. 落盘走 `useSyncProviderForm()` 的 `save` / `saveDebounced`。
 * 4. 文案走 `settings.sync.*`，`zh-cn.json` 与 `en.json` 键对键对齐。
 *
 * endpoint / username / password / basePath 只存本机 settings.json，
 * 任何同步路径都不得序列化它们。
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckIcon, Loader2Icon, XCircleIcon } from '@lucide/vue';

import { Alert, AlertDescription, AlertTitle, Button, Input, NumberField } from '@viz-annotate/ui';
import type { ProviderBlock, WebDavSettings } from '@viz-annotate/types';
import { tauri } from '@/api';

import BaseSettingRow from '../BaseSettingRow.vue';
import BaseSettingDivider from '../BaseSettingDivider.vue';
import { useSyncProviderForm } from './useSyncProviderForm';

const props = defineProps<{
  /** 读写 `settings.providers` 里的哪一份 */
  block: ProviderBlock;
  /** 地址由预设给出，不给改 */
  endpointLocked?: boolean;
}>();

const { t } = useI18n();
const { appStore, saveDebounced } = useSyncProviderForm();

/** 本表单拥有的配置块 */
const webdav = computed<WebDavSettings>(() => appStore.settings.providers[props.block]);

/** 文本字段 */
type TextField = 'endpoint' | 'username' | 'password' | 'basePath';

/** 改一个字段后防抖落盘 */
function setWebdav(key: TextField, v: string | number) {
  webdav.value[key] = String(v);
  saveDebounced();
}

/** 数字字段。解析失败会 emit undefined，那种情况不动原值 */
function setNumber(key: 'concurrency' | 'pauseMinutes', v: number | undefined) {
  if (v === undefined || !Number.isFinite(v)) return;
  const [min, max] = key === 'concurrency' ? [1, 32] : [1, 1440];
  webdav.value[key] = Math.round(Math.min(max, Math.max(min, v)));
  saveDebounced();
}

// ===================== 连接测试 =====================

/** 测试进度，idle 时结果区不渲染 */
type TestState = 'idle' | 'testing' | 'ok' | 'error';

const testState = ref<TestState>('idle');
/** 远端条目数，只在 ok 时有意义 */
const testCount = ref(0);
/** 远端根目录还没建，只在 ok 时有意义 */
const testRootMissing = ref(false);
/** 后端错误原文，可能多行 */
const testError = ref('');

async function testConnection() {
  testState.value = 'testing';
  testError.value = '';
  try {
    const result = await tauri.syncTestConnection();
    testCount.value = result.entries.length;
    testRootMissing.value = result.rootMissing;
    testState.value = 'ok';
  } catch (e) {
    testError.value = String(e);
    testState.value = 'error';
  }
}

/** 结论标题（AlertTitle） */
const testTitle = computed(() => {
  if (testState.value === 'testing') return t('settings.sync.testing');
  return testState.value === 'ok'
    ? t('settings.sync.testOkTitle')
    : t('settings.sync.testFailTitle');
});

/** 明细（AlertDescription），多行文案靠 whitespace-pre-line 换行 */
const testDetail = computed(() => {
  if (testState.value === 'ok') {
    if (testRootMissing.value) {
      return t('settings.sync.testRootMissingDesc', { path: webdav.value.basePath });
    }
    return testCount.value > 0
      ? t('settings.sync.testOkDesc', { count: testCount.value })
      : t('settings.sync.testEmptyDesc');
  }
  return testState.value === 'error' ? testError.value : '';
});
</script>

<template>
  <BaseSettingDivider />

  <BaseSettingRow
    :label="t('settings.sync.endpoint')"
    :hint="endpointLocked ? t('settings.sync.endpointPreset') : undefined"
  >
    <Input
      :model-value="webdav.endpoint"
      :placeholder="t('settings.sync.endpointPlaceholder')"
      class="h-8 w-full text-xs"
      :disabled="endpointLocked"
      @update:model-value="setWebdav('endpoint', $event)"
    />
  </BaseSettingRow>

  <BaseSettingDivider />

  <BaseSettingRow :label="t('settings.sync.username')" :hint="t('settings.sync.usernameHint')">
    <Input
      :model-value="webdav.username"
      :placeholder="t('settings.sync.usernamePlaceholder')"
      class="h-8 w-full text-xs"
      @update:model-value="setWebdav('username', $event)"
    />
  </BaseSettingRow>

  <BaseSettingDivider />

  <BaseSettingRow :label="t('settings.sync.password')">
    <Input
      type="password"
      :model-value="webdav.password"
      class="h-8 w-full text-xs"
      @update:model-value="setWebdav('password', $event)"
    />
  </BaseSettingRow>

  <BaseSettingDivider />

  <BaseSettingRow :label="t('settings.sync.basePath')" :hint="t('settings.sync.basePathHint')">
    <Input
      :model-value="webdav.basePath"
      :placeholder="t('settings.sync.basePathPlaceholder')"
      class="h-8 w-full text-xs"
      @update:model-value="setWebdav('basePath', $event)"
    />
  </BaseSettingRow>

  <BaseSettingDivider />

  <BaseSettingRow
    :label="t('settings.sync.concurrency')"
    :hint="t('settings.sync.concurrencyHint')"
    actions
  >
    <template #actions>
      <NumberField
        :model-value="webdav.concurrency"
        :min="1"
        :max="32"
        class="w-[120px]"
        @update:model-value="setNumber('concurrency', $event)"
      />
    </template>
  </BaseSettingRow>

  <BaseSettingDivider />

  <BaseSettingRow
    :label="t('settings.sync.pauseMinutes')"
    :hint="t('settings.sync.pauseMinutesHint')"
    actions
  >
    <template #actions>
      <NumberField
        :model-value="webdav.pauseMinutes"
        :min="1"
        :max="1440"
        :unit="t('common.unit.minutes')"
        class="w-[120px]"
        @update:model-value="setNumber('pauseMinutes', $event)"
      />
    </template>
  </BaseSettingRow>

  <BaseSettingDivider />

  <!-- 按钮与结果属同一操作，结果另起一行才占得到整宽 -->
  <BaseSettingRow :label="t('settings.sync.test')" :hint="t('settings.sync.testHint')" actions>
    <template #actions>
      <Button
        variant="outline"
        size="sm"
        class="shrink-0 gap-1.5"
        :disabled="testState === 'testing'"
        @click="testConnection"
      >
        <Loader2Icon v-if="testState === 'testing'" class="size-3.5 animate-spin" />
        {{ t('settings.sync.testBtn') }}
      </Button>
    </template>
  </BaseSettingRow>
  <BaseSettingRow v-if="testState !== 'idle'">
    <Alert
      :variant="testState === 'error' ? 'destructive' : 'default'"
      :class="testState === 'ok' ? 'border-primary/30 bg-primary/10 text-primary' : ''"
    >
      <Loader2Icon v-if="testState === 'testing'" class="animate-spin" />
      <CheckIcon v-else-if="testState === 'ok'" />
      <XCircleIcon v-else />
      <AlertTitle>{{ testTitle }}</AlertTitle>
      <AlertDescription v-if="testDetail" class="whitespace-pre-line">
        {{ testDetail }}
      </AlertDescription>
    </Alert>
  </BaseSettingRow>
</template>
