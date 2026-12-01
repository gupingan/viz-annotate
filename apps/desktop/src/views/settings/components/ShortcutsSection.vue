<script setup lang="ts">
/** 「快捷键」设置区：入口按钮加 ShortcutsModal，改键与重置都写 appStore.settings。 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast, useConfirm } from '@viz-annotate/composables';
import { Button } from '@viz-annotate/ui';
import { useAppStore } from '@/stores/app';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';
import ShortcutsModal from './ShortcutsModal.vue';

const { t } = useI18n();
const appStore = useAppStore();
const toast = useToast();
const { confirm } = useConfirm();

const showShortcutsModal = ref(false);

const defaultShortcuts = computed(() => appStore.getDefaultShortcuts());

function handleShortcutUpdate(key: string, value: string) {
  const newSettings = { ...appStore.settings };
  (newSettings.shortcuts as any)[key] = value;
  appStore.saveSettings(newSettings);
}

function handleShortcutReset(key: string) {
  const newSettings = { ...appStore.settings };
  (newSettings.shortcuts as any)[key] = (defaultShortcuts.value as any)[key];
  appStore.saveSettings(newSettings);
}

async function handleShortcutResetAll() {
  const ok = await confirm({
    message: t('settings.shortcuts.resetAllConfirm'),
    danger: true,
    confirmText: t('settings.advanced.resetAllBtn'),
  });
  if (!ok) return;
  const newSettings = {
    ...appStore.settings,
    shortcuts: { ...defaultShortcuts.value },
  };
  appStore.saveSettings(newSettings);
}

function handleShortcutConflict(actionName: string) {
  toast.warning(t('settings.shortcuts.conflict', { name: actionName }));
}
</script>

<template>
  <BaseSettingSection section-id="shortcuts" :title="t('settings.shortcuts.title')">
    <BaseSettingCard
      card-id="shortcuts-configure"
      :title="t('settings.sidebar.configureShortcuts')"
    >
      <BaseSettingRow
        :label="t('settings.shortcuts.configure')"
        :hint="t('settings.shortcuts.configureHint')"
        actions
      >
        <template #actions>
          <Button @click="showShortcutsModal = true">{{ t('common.customize') }}</Button>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <ShortcutsModal
      :visible="showShortcutsModal"
      :shortcuts="appStore.settings.shortcuts"
      @close="showShortcutsModal = false"
      @update="handleShortcutUpdate"
      @reset="handleShortcutReset"
      @reset-all="handleShortcutResetAll"
      @conflict="handleShortcutConflict"
    />
  </BaseSettingSection>
</template>
