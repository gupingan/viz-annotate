<script setup lang="ts">
/** 「高级」设置区：迁移数据目录，重置绘图或面板设置。 */
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAppStore } from '@/stores/app';
import { Loader2Icon, CheckIcon, XCircleIcon } from '@lucide/vue';
import { Button, Input } from '@viz-annotate/ui';
import { tauri } from '@/api';
import FileButton from '@/components/shared/FileButton.vue';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';
import BaseSettingDivider from './BaseSettingDivider.vue';

const { t } = useI18n();
const appStore = useAppStore();

const newDataDir = ref(appStore.settings.dataDir);
const migrating = ref(false);
const migrateStatusKey = ref('');
const migrateStatusParams = ref<Record<string, string>>({});
const migrateIsError = ref(false);

const canMigrate = computed(
  () =>
    newDataDir.value.trim().length > 0 &&
    newDataDir.value !== appStore.settings.dataDir &&
    !migrating.value,
);

function onBrowseDir(path: string | string[]) {
  newDataDir.value = path as string;
  migrateStatusKey.value = '';
}

async function migrateData() {
  if (!canMigrate.value) return;
  migrating.value = true;
  migrateStatusKey.value = 'settings.advanced.migrating';
  migrateStatusParams.value = {};
  migrateIsError.value = false;
  try {
    await tauri.migrateDataDir(newDataDir.value);
    await appStore.loadSettings();
    migrateStatusKey.value = 'settings.advanced.migrateComplete';
    migrateIsError.value = false;
  } catch (e) {
    migrateStatusKey.value = 'settings.advanced.migrateFailed';
    migrateStatusParams.value = { error: String(e) };
    migrateIsError.value = true;
  }
  migrating.value = false;
}
</script>

<template>
  <BaseSettingSection section-id="advanced" :title="t('settings.advanced.title')">
    <!-- 项目存储路径 -->
    <BaseSettingCard card-id="advanced-storage" :title="t('settings.sidebar.storagePath')">
      <BaseSettingRow :label="t('settings.advanced.currentPath')">
        <div class="rounded-md border bg-background p-2">
          <span
            class="break-all font-mono text-[13px] text-foreground"
            :title="appStore.settings.dataDir"
          >
            {{ appStore.settings.dataDir || t('common.notSet') }}
          </span>
        </div>
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.advanced.newPath')">
        <div class="flex gap-2">
          <Input
            v-model="newDataDir"
            :placeholder="t('settings.advanced.selectDir')"
            readonly
            class="h-8 min-w-0 flex-1 text-xs"
          />
          <FileButton directory @change="onBrowseDir" />
        </div>
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :hint="t('settings.advanced.migrateHint')" actions>
        <template #actions>
          <div class="flex items-center gap-2">
            <div
              v-if="migrateStatusKey"
              class="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px]"
              :class="
                migrateIsError ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
              "
            >
              <Loader2Icon v-if="migrating" class="size-3.5 animate-spin" />
              <CheckIcon v-else-if="!migrateIsError" class="size-3.5" />
              <XCircleIcon v-else class="size-3.5" />
              <span>{{ t(migrateStatusKey, migrateStatusParams) }}</span>
            </div>
            <Button :disabled="!canMigrate" @click="migrateData">
              {{ migrating ? t('common.migrating') : t('common.migrate') }}
            </Button>
          </div>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 重置设置 -->
    <BaseSettingCard card-id="advanced-reset" :title="t('settings.sidebar.resetSettings')">
      <BaseSettingRow
        :label="t('settings.advanced.resetDrawing')"
        :hint="t('settings.advanced.resetDrawingHint')"
      >
        <Button
          variant="destructive"
          size="sm"
          class="w-fit"
          @click="appStore.resetDrawingSettings()"
        >
          {{ t('settings.advanced.resetDrawingBtn') }}
        </Button>
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="t('settings.advanced.resetPanels')"
        :hint="t('settings.advanced.resetPanelsHint')"
      >
        <Button
          variant="destructive"
          size="sm"
          class="w-fit"
          @click="appStore.resetPanelSettings()"
        >
          {{ t('settings.advanced.resetPanelsBtn') }}
        </Button>
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="t('settings.advanced.resetAll')"
        :hint="t('settings.advanced.resetAllHint')"
      >
        <Button variant="destructive" size="sm" class="w-fit" @click="appStore.resetAllSettings()">
          {{ t('settings.advanced.resetAllBtn') }}
        </Button>
      </BaseSettingRow>
    </BaseSettingCard>
  </BaseSettingSection>
</template>
