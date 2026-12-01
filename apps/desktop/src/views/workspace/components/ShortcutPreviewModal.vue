<script setup lang="ts">
/** 只读的快捷键总览弹窗，按导航、标签、工具分组展示当前绑定。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ShortcutConfig, DrawTool } from '@viz-annotate/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Kbd,
  KbdGroup,
  Separator,
  ScrollArea,
} from '@viz-annotate/ui';
import type { IconName } from '@/components/icons';

const { t } = useI18n();

const props = defineProps<{
  visible: boolean;
  shortcuts: ShortcutConfig;
  tools: { tool: DrawTool; icon: IconName; labelKey: string; slot: number }[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
}>();

interface ShortcutItem {
  key: string;
  action: string;
}
interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const groups = computed<ShortcutGroup[]>(() => {
  const s = props.shortcuts;
  return [
    {
      title: t('settings.shortcuts.groups.tools'),
      items: props.tools.map(toolDef => ({
        key: String(toolDef.slot),
        action: t(toolDef.labelKey),
      })),
    },
    {
      title: t('settings.shortcuts.groups.navigation'),
      items: [
        { key: s.prevImage, action: t('workspace.hints.prevImage') },
        { key: s.nextImage, action: t('workspace.hints.nextImage') },
        { key: s.prevLabel, action: t('workspace.hints.prevLabel') },
        { key: s.nextLabel, action: t('workspace.hints.nextLabel') },
        { key: s.labelSearch, action: t('workspace.hints.searchLabel') },
      ],
    },
    {
      title: t('settings.shortcuts.groups.canvas'),
      items: [
        { key: s.fitImage, action: t('workspace.hints.fit') },
        { key: s.centerImage, action: t('workspace.hints.center') },
        {
          key: s.toggleAuxiliary,
          action: t('settings.shortcuts.labels.toggleAuxiliary'),
        },
      ],
    },
    {
      title: t('settings.shortcuts.groups.annotations'),
      items: [
        {
          key: s.toggleLock,
          action: t('settings.shortcuts.labels.toggleLock'),
        },
        {
          key: s.toggleVisibility,
          action: t('settings.shortcuts.labels.toggleVisibility'),
        },
        {
          key: s.trustSelected,
          action: t('settings.shortcuts.labels.trustSelected'),
        },
        { key: s.undo, action: t('workspace.hints.undo') },
        { key: s.redo, action: t('workspace.hints.redo') },
        { key: s.delete, action: t('settings.shortcuts.labels.delete') },
        { key: s.selectAll, action: t('settings.shortcuts.labels.selectAll') },
        { key: s.copy, action: t('settings.shortcuts.labels.copy') },
        { key: s.paste, action: t('settings.shortcuts.labels.paste') },
      ],
    },
  ];
});
</script>

<template>
  <Dialog :open="visible" @update:open="emit('update:visible', false)">
    <DialogContent class="sm:max-w-[480px]" close-on-outside-click>
      <DialogHeader>
        <DialogTitle>{{ t('workspace.shortcutPreview') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('workspace.shortcutPreview') }}</DialogDescription>
      </DialogHeader>

      <ScrollArea class="max-h-[60vh]">
        <div class="flex flex-col gap-4 pr-4">
          <div v-for="group in groups" :key="group.title" class="flex flex-col gap-2">
            <div
              class="border-b pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              {{ group.title }}
            </div>
            <div class="grid grid-cols-2 gap-1 gap-x-4">
              <div
                v-for="item in group.items"
                :key="item.key + item.action"
                class="flex items-center gap-2 py-0.5"
              >
                <KbdGroup>
                  <Kbd class="h-5 min-w-7 text-[11px]">{{ item.key }}</Kbd>
                </KbdGroup>
                <span class="text-xs text-foreground">{{ item.action }}</span>
              </div>
            </div>
          </div>
          <Separator />
          <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
            <KbdGroup>
              <Kbd class="h-5 min-w-7 text-[10px]">Alt</Kbd>
            </KbdGroup>
            <span>{{ t('workspace.shortcutPreviewToggle') }}</span>
          </div>
        </div>
      </ScrollArea>
    </DialogContent>
  </Dialog>
</template>
