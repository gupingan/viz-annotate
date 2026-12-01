<script setup lang="ts">
/** 设置页路由组件：分组侧栏加五个设置区，顶部搜索驱动卡片显隐。 */
import { ref, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ArrowLeftIcon, ChevronRightIcon, SearchIcon } from '@lucide/vue';
import { useSettingsSections, visibleSections } from '@viz-annotate/composables';
import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@viz-annotate/ui';
import TitleBar from '@/layouts/TitleBar.vue';
import GeneralSection from './components/GeneralSection.vue';
import WorkspaceSection from './components/WorkspaceSection.vue';
import ShortcutsSection from './components/ShortcutsSection.vue';
import SyncSection from './components/SyncSection.vue';
import AdvancedSection from './components/AdvancedSection.vue';

const { t } = useI18n();
const router = useRouter();

const { activeId, searchQuery, visibleCardIds, isGroupActive, setupObserver, scrollTo, destroy } =
  useSettingsSections();

const scrollEl = ref<HTMLElement>();

onMounted(() => {
  if (scrollEl.value) setupObserver(scrollEl.value);
});
onUnmounted(destroy);

const expandedGroups = ref<Set<string>>(new Set(['general', 'workspace', 'shortcuts']));

function toggleGroup(id: string) {
  if (expandedGroups.value.has(id)) expandedGroups.value.delete(id);
  else expandedGroups.value.add(id);
}

function goBack() {
  router.push({ name: 'home' });
}
</script>

<template>
  <div class="flex h-full flex-col bg-background">
    <TitleBar>
      <template #left>
        <Button variant="ghost" size="icon-sm" class="text-muted-foreground" @click="goBack">
          <ArrowLeftIcon />
        </Button>
        <span class="text-sm font-semibold text-foreground">{{ t('settings.title') }}</span>
      </template>
    </TitleBar>

    <div class="flex min-h-0 flex-1 overflow-hidden">
      <nav class="w-[232px] shrink-0 overflow-y-auto border-r bg-card px-3 py-4">
        <div class="flex flex-col gap-1">
          <template v-for="section in visibleSections" :key="section.id">
            <Collapsible
              :open="expandedGroups.has(section.id)"
              @update:open="toggleGroup(section.id)"
            >
              <CollapsibleTrigger as-child>
                <Button
                  variant="ghost"
                  class="h-auto w-full justify-start gap-1.5 px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  :class="{ 'text-primary': isGroupActive(section.id) }"
                >
                  <ChevronRightIcon
                    class="size-3 shrink-0 transition-transform"
                    :class="{ 'rotate-90': expandedGroups.has(section.id) }"
                  />
                  {{ t(section.titleKey) }}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent class="flex flex-col gap-0.5 pl-5">
                <Button
                  v-for="card in section.cards"
                  :key="card.id"
                  v-show="visibleCardIds.has(card.id)"
                  variant="ghost"
                  class="h-auto w-full justify-start px-2 py-1.5 text-xs"
                  :class="{
                    '!bg-primary/10 !font-medium !text-primary hover:!bg-primary/10 hover:!text-primary':
                      activeId === card.id,
                    'text-muted-foreground': activeId !== card.id,
                  }"
                  @click="scrollTo(card.id)"
                >
                  {{ t(card.titleKey) }}
                </Button>
              </CollapsibleContent>
            </Collapsible>
          </template>

          <div
            v-if="visibleSections.length === 0"
            class="p-3 text-center text-xs text-muted-foreground"
          >
            {{ t('common.noResults') }}
          </div>
        </div>
      </nav>

      <div class="flex flex-1 flex-col">
        <div class="flex items-center border-b bg-background px-6 py-3">
          <InputGroup class="h-9 w-full">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              v-model="searchQuery"
              :placeholder="t('settings.searchPlaceholder')"
              class="text-xs"
            />
          </InputGroup>
        </div>
        <div ref="scrollEl" class="flex-1 overflow-y-auto">
          <GeneralSection />
          <WorkspaceSection />
          <ShortcutsSection />
          <SyncSection />
          <AdvancedSection />
          <div class="h-32"></div>
          <div
            v-if="visibleSections.length === 0"
            class="flex flex-col items-center gap-2 p-12 text-muted-foreground"
          >
            <SearchIcon class="size-8" />
            <p class="text-sm">
              {{ t('settings.noMatch', { query: searchQuery }) }}
            </p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
