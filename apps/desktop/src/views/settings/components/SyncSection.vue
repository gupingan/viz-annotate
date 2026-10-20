<script setup lang="ts">
/**
 * 「同步」设置区。
 *
 * 只负责选择同步方式，以及 settings.json 是否参与同步。具体连接配置由
 * `sync-providers/` 下的表单负责，通过 `providerForm` 注册表按当前 provider 挂载。
 *
 * 表单不接 props：外壳不认识任何 provider 的配置形状，表单直接从 store 取自己的配置块。
 *
 * 新增一种同步方式：
 * 1. `packages/types` 的 `SyncProvider` 加字面量，Rust `models::SyncProvider` 加变体；
 * 2. 配置块：TS `AppSettings` + Rust `AppSettings` + `defaultSettings` + `Default`；
 * 3. `sync-providers/<XxxForm>.vue` 参照 `WebDavForm.vue`；
 * 4. 下面的 `providerOptions` 与 `providerForm` 各加一项；
 * 5. `zh-cn.json` / `en.json` 加 `settings.sync.*`，两份键对键对齐；
 * 6. Rust `sync` 模块补该 provider 的远端结构映射，凭据字段进 LOCAL_ONLY。
 */
import { computed, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Switch,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@viz-annotate/ui';
import type { SyncProvider } from '@viz-annotate/types';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';
import BaseSettingDivider from './BaseSettingDivider.vue';
import WebDavForm from './sync-providers/WebDavForm.vue';
import { useSyncProviderForm } from './sync-providers/useSyncProviderForm';

const { t } = useI18n();
const { appStore, save } = useSyncProviderForm();

/** 同步方式选项表 */
const providerOptions = [
  { value: 'none', labelKey: 'settings.sync.providerNone' },
  { value: 'webdav', labelKey: 'settings.sync.providerWebdav' },
];

/** provider → 表单组件，缺项表示该 provider 无连接配置 */
const providerForm: Partial<Record<SyncProvider, Component>> = { webdav: WebDavForm };

const provider = computed(() => appStore.settings.syncProvider);
const activeForm = computed(() => providerForm[provider.value]);

function setProvider(v: string) {
  appStore.settings.syncProvider = v as SyncProvider;
  save();
}
</script>

<template>
  <BaseSettingSection section-id="sync" :title="t('settings.sidebar.sync')">
    <!-- 连接配置 -->
    <BaseSettingCard card-id="sync-connection" :title="t('settings.sidebar.syncConnection')">
      <BaseSettingRow
        :label="t('settings.sync.provider')"
        :hint="t('settings.sync.providerHint')"
        actions
      >
        <template #actions>
          <Select :model-value="provider" @update:model-value="(v: any) => setProvider(v)">
            <SelectTrigger class="h-8 w-[160px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="opt in providerOptions" :key="opt.value" :value="opt.value">
                  {{ t(opt.labelKey) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </template>
      </BaseSettingRow>

      <!-- provider 的表单 -->
      <component :is="activeForm" v-if="activeForm" />

      <!-- 无连接配置时 -->
      <template v-else>
        <BaseSettingDivider />
        <BaseSettingRow :hint="t('settings.sync.providerNoneHint')" />
      </template>
    </BaseSettingCard>

    <!-- 同步内容 -->
    <BaseSettingCard card-id="sync-options" :title="t('settings.sidebar.syncOptions')">
      <BaseSettingRow
        :label="t('settings.sync.syncSettings')"
        :hint="t('settings.sync.syncSettingsHint')"
      >
        <Switch
          :model-value="appStore.settings.syncSettings"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.syncSettings = v;
              save();
            }
          "
        />
      </BaseSettingRow>

      <BaseSettingDivider />

      <!-- 提示行 -->
      <BaseSettingRow
        :label="t('settings.sync.neverSynced')"
        :hint="t('settings.sync.neverSyncedHint')"
      />
    </BaseSettingCard>
  </BaseSettingSection>
</template>
