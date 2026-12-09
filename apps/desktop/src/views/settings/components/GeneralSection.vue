<script setup lang="ts">
/** 「通用」设置区：主题色、明暗档、语言、首页显示。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  COLOR_PRESETS,
  presetSwatch,
  type ColorPreset,
} from '@viz-annotate/composables';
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

/**
 * 色块显示的是当前主题下点下去会得到的颜色。
 * 显示品牌本色的话，亮色档的实际观感会比色块深一截，看着就像「点错了」。
 */
const isDark = computed(() => {
  const theme = appStore.settings.theme;
  return theme === 'system'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : theme === 'dark';
});

function swatchOf(preset: (typeof COLOR_PRESETS)[ColorPreset]) {
  return presetSwatch(preset, isDark.value ? 'dark' : 'light');
}

async function setColor(color: string) {
  await appStore.saveSettings({ ...appStore.settings, color });
}

// 主题
const themeOptions = [
  { value: 'dark' as const, labelKey: 'settings.general.dark' },
  { value: 'light' as const, labelKey: 'settings.general.light' },
  { value: 'system' as const, labelKey: 'settings.general.system' },
];

async function setTheme(theme: 'dark' | 'light' | 'system') {
  await appStore.saveSettings({ ...appStore.settings, theme });
}

// 语言
const localeOptions = [
  { value: 'en', labelKey: 'settings.general.english' },
  { value: 'zh-cn', labelKey: 'settings.general.zhCN' },
];

async function setLocale(value: string) {
  await appStore.saveSettings({ ...appStore.settings, locale: value as Lang });
}

// 最近项目
async function toggleRecentProjects(val: boolean) {
  await appStore.saveSettings({
    ...appStore.settings,
    showRecentProjects: val,
  });
}

// 首页卡片布局
const layoutOptions = [
  { value: 'grid' as const, labelKey: 'home.layout.grid' },
  { value: 'grouped' as const, labelKey: 'home.layout.grouped' },
];

async function setCardLayout(value: string) {
  await appStore.saveSettings({
    ...appStore.settings,
    homeCardLayout: value as 'grid' | 'grouped',
  });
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
      <BaseSettingDivider />
      <BaseSettingRow
        :label="t('settings.general.cardLayout')"
        :hint="t('settings.general.cardLayoutHint')"
        actions
      >
        <template #actions>
          <Select
            :model-value="appStore.settings.homeCardLayout"
            @update:model-value="(v: any) => setCardLayout(v)"
          >
            <SelectTrigger class="h-8 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="opt in layoutOptions" :key="opt.value" :value="opt.value">
                  {{ t(opt.labelKey) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 主题 -->
    <BaseSettingCard card-id="general-theme" :title="t('settings.sidebar.theme')">
      <!-- 主题色 -->
      <BaseSettingRow :label="t('settings.general.accentColor')" actions>
        <template #actions>
          <div class="flex flex-wrap gap-2">
            <!-- ring-offset 要跟色块背后的 Card 底色同色，不然圈和底色之间露出一圈色差 -->
            <button
              v-for="[key, preset] in colorOptions"
              :key="key"
              class="tap flex size-6 cursor-pointer items-center justify-center rounded-md ring-2 ring-offset-2 ring-offset-card outline-none"
              :class="
                appStore.settings.color === key
                  ? 'ring-foreground/45'
                  : 'ring-transparent hover:ring-foreground/25 focus-visible:ring-ring/60'
              "
              :style="{ background: swatchOf(preset) }"
              :title="t(preset.labelKey)"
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
