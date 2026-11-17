<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { COLOR_PRESETS, type ColorPreset } from '@viz-annotate/composables';
import type { Lang } from '@viz-annotate/types';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  Switch,
  ThemePreview,
  ToggleGroup,
  ToggleGroupItem,
} from '@viz-annotate/ui';
import { useAppStore } from '@/stores/app';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingDivider from './BaseSettingDivider.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';

const { t } = useI18n();
const appStore = useAppStore();

const colorOptions = Object.entries(COLOR_PRESETS) as [
  ColorPreset,
  (typeof COLOR_PRESETS)[ColorPreset],
][];

async function setColor(color: string) {
  await appStore.saveSettings({ ...appStore.settings, color });
}

// Theme
const themeOptions = [
  { value: 'dark' as const, labelKey: 'settings.general.dark' },
  { value: 'light' as const, labelKey: 'settings.general.light' },
  { value: 'system' as const, labelKey: 'settings.general.system' },
];

async function setTheme(theme: 'dark' | 'light' | 'system') {
  await appStore.saveSettings({ ...appStore.settings, theme });
}

// Locale
const localeOptions = [
  { value: 'en', labelKey: 'settings.general.english' },
  { value: 'zh-cn', labelKey: 'settings.general.zhCN' },
];

async function setLocale(value: string) {
  await appStore.saveSettings({ ...appStore.settings, locale: value as Lang });
}

// Recent projects
async function toggleRecentProjects(val: boolean) {
  await appStore.saveSettings({
    ...appStore.settings,
    showRecentProjects: val,
  });
}

// toast 提示
async function toggleToastCopy(val: boolean) {
  await appStore.saveSettings({ ...appStore.settings, toastCopy: val });
}
</script>

<template>
  <BaseSettingSection section-id="general" :title="t('settings.general.title')">
    <!-- 首页显示 -->
    <BaseSettingCard card-id="general-home" :title="t('settings.sidebar.homeDisplay')">
      <BaseSettingRow
        :label="t('settings.general.showRecent')"
        :hint="t('settings.general.showRecentHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="appStore.settings.showRecentProjects"
            @update:model-value="toggleRecentProjects"
          />
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 提示 -->
    <BaseSettingCard card-id="general-toast" :title="t('settings.sidebar.toast')">
      <BaseSettingRow
        :label="t('settings.general.toastCopy')"
        :hint="t('settings.general.toastCopyHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="appStore.settings.toastCopy"
            @update:model-value="toggleToastCopy"
          />
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 主题 -->
    <BaseSettingCard card-id="general-theme" :title="t('settings.sidebar.theme')">
      <!-- 主题色 -->
      <BaseSettingRow :label="t('settings.general.accentColor')" actions>
        <template #actions>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="[key, preset] in colorOptions"
              :key="key"
              class="flex size-6 cursor-pointer items-center justify-center rounded-md border-2 transition-all"
              :class="
                appStore.settings.color === key
                  ? 'scale-110 border-foreground/50'
                  : 'border-transparent hover:border-foreground/30'
              "
              :style="{ background: preset.swatch }"
              :title="preset.label"
              @click="setColor(key)"
            >
              <svg
                v-if="appStore.settings.color === key"
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="white"
                stroke-width="3"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </button>
          </div>
        </template>
      </BaseSettingRow>
      <BaseSettingDivider />

      <!-- 亮暗模式 -->
      <BaseSettingRow>
        <ToggleGroup
          type="single"
          variant="outline"
          class="w-full gap-3"
          :model-value="appStore.settings.theme"
          @update:model-value="
            (v: any) => {
              if (v) setTheme(v);
            }
          "
        >
          <ToggleGroupItem
            v-for="opt in themeOptions"
            :key="opt.value"
            :value="opt.value"
            class="h-auto flex-1 flex-col gap-2 py-3 data-[state=on]:border-primary data-[state=on]:bg-primary/10"
          >
            <ThemePreview :theme="opt.value" />
            <span class="text-xs font-medium">{{ t(opt.labelKey) }}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 语言 -->
    <BaseSettingCard card-id="general-language" :title="t('settings.sidebar.language')">
      <BaseSettingRow :label="t('settings.general.language')" actions>
        <template #actions>
          <Select
            :model-value="appStore.settings.locale"
            @update:model-value="(v: any) => setLocale(v)"
          >
            <SelectTrigger class="h-8 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="opt in localeOptions" :key="opt.value" :value="opt.value">
                  {{ t(opt.labelKey) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>
  </BaseSettingSection>
</template>
