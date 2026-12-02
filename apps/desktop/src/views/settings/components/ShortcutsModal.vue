<script setup lang="ts">
/** 快捷键编辑弹窗：逐条录制按键、检测冲突、单条或全量重置。 */
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ShortcutConfig } from '@viz-annotate/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  ScrollArea,
  Kbd,
  KbdGroup,
} from '@viz-annotate/ui';
import { formatShortcut } from '@/lib/shortcuts';
import { SearchIcon } from '@lucide/vue';

type ShortcutKey = keyof ShortcutConfig;
type ShortcutGroup = { titleKey: string; keys: ShortcutKey[] };

/** 工具槽位定义（只读，不可编辑） */
interface ToolSlot {
  slot: number;
  labelKey: string;
}

const props = defineProps<{
  visible: boolean;
  shortcuts: ShortcutConfig;
}>();

const emit = defineEmits<{
  close: [];
  update: [key: keyof ShortcutConfig, value: string];
  reset: [key: keyof ShortcutConfig];
  resetAll: [];
  conflict: [actionName: string];
}>();

const { t } = useI18n();
const searchQuery = ref('');
const recordingKey = ref<keyof ShortcutConfig | null>(null);

const shortcutLabelKeys: Record<keyof ShortcutConfig, string> = {
  prevImage: 'settings.shortcuts.labels.prevImage',
  nextImage: 'settings.shortcuts.labels.nextImage',
  prevLabel: 'settings.shortcuts.labels.prevLabel',
  nextLabel: 'settings.shortcuts.labels.nextLabel',
  labelSearch: 'settings.shortcuts.labels.labelSearch',
  fitImage: 'settings.shortcuts.labels.fitImage',
  centerImage: 'settings.shortcuts.labels.centerImage',
  toggleAuxiliary: 'settings.shortcuts.labels.toggleAuxiliary',
  toggleLock: 'settings.shortcuts.labels.toggleLock',
  toggleVisibility: 'settings.shortcuts.labels.toggleVisibility',
  toggleSearch: 'settings.shortcuts.labels.toggleSearch',
  undo: 'settings.shortcuts.labels.undo',
  redo: 'settings.shortcuts.labels.redo',
  delete: 'settings.shortcuts.labels.delete',
  selectAll: 'settings.shortcuts.labels.selectAll',
  copy: 'settings.shortcuts.labels.copy',
  paste: 'settings.shortcuts.labels.paste',
  escape: 'settings.shortcuts.labels.escape',
  trustSelected: 'settings.shortcuts.labels.trustSelected',
};

const shortcutGroups: ShortcutGroup[] = [
  {
    titleKey: 'settings.shortcuts.groups.navigation',
    keys: ['prevImage', 'nextImage', 'prevLabel', 'nextLabel', 'labelSearch'],
  },
  {
    titleKey: 'settings.shortcuts.groups.canvas',
    keys: ['fitImage', 'centerImage', 'toggleAuxiliary'],
  },
  {
    titleKey: 'settings.shortcuts.groups.annotations',
    keys: [
      'toggleLock',
      'toggleVisibility',
      'trustSelected',
      'toggleSearch',
      'undo',
      'redo',
      'delete',
      'selectAll',
      'copy',
      'paste',
      'escape',
    ],
  },
];

/** 工具槽位（只读，按项目 task 动态显示） */
const toolSlots: ToolSlot[] = [
  { slot: 1, labelKey: 'settings.shortcuts.toolSlot' },
  { slot: 2, labelKey: 'settings.shortcuts.toolSlot' },
  { slot: 3, labelKey: 'settings.shortcuts.toolSlot' },
  { slot: 4, labelKey: 'settings.shortcuts.toolSlot' },
  { slot: 5, labelKey: 'settings.shortcuts.toolSlot' },
  { slot: 6, labelKey: 'settings.shortcuts.toolSlot' },
];

const filteredGroups = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();
  if (!q) return shortcutGroups;
  return shortcutGroups
    .map(g => ({
      titleKey: g.titleKey,
      keys: g.keys.filter(
        k =>
          t(shortcutLabelKeys[k]).toLowerCase().includes(q) ||
          (props.shortcuts[k]?.toLowerCase() ?? '').includes(q),
      ),
    }))
    .filter(g => g.keys.length > 0);
});

const filteredToolSlots = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();
  if (!q) return toolSlots;
  return toolSlots.filter(
    s => t(s.labelKey).toLowerCase().includes(q) || String(s.slot).includes(q),
  );
});

function startRecord(key: ShortcutKey) {
  recordingKey.value = key;
}

/** 重置即结束录制：留在录制态时下一次按键会把刚恢复的默认值再改掉 */
function resetKey(key: ShortcutKey) {
  recordingKey.value = null;
  emit('reset', key);
}

function resetAll() {
  recordingKey.value = null;
  emit('resetAll');
}

// 录制态是弹窗内的临时状态：不按键就关掉，重开还停在「按任意键」会让人以为没绑上
watch(
  () => props.visible,
  () => {
    recordingKey.value = null;
  },
);

function handleKeyDown(e: KeyboardEvent) {
  if (!recordingKey.value) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Enter') {
    recordingKey.value = null;
    return;
  }
  if (e.key === 'Backspace') {
    emit('update', recordingKey.value, '');
    recordingKey.value = null;
    return;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.shiftKey) parts.push('shift');
  if (e.altKey) parts.push('alt');
  parts.push(e.key.toLowerCase());
  const newShortcut = parts.join('+');
  const conflictKey = (Object.keys(props.shortcuts) as (keyof ShortcutConfig)[]).find(
    k => k !== recordingKey.value && props.shortcuts[k] === newShortcut,
  );
  if (conflictKey) {
    emit('conflict', t(shortcutLabelKeys[conflictKey]));
    recordingKey.value = null;
    return;
  }
  emit('update', recordingKey.value, newShortcut);
  recordingKey.value = null;
}
</script>

<template>
  <Dialog :open="visible" @update:open="emit('close')">
    <DialogContent class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ t('settings.shortcuts.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('settings.shortcuts.title') }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-3">
        <InputGroup class="h-8">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            v-model="searchQuery"
            :placeholder="t('settings.shortcuts.searchPlaceholder')"
            class="text-xs"
          />
        </InputGroup>

        <ScrollArea class="h-[50vh]" @keydown="handleKeyDown" tabindex="-1">
          <div class="flex flex-col gap-0.5 pr-4">
            <!-- 工具槽位（只读） -->
            <template v-if="filteredToolSlots.length > 0">
              <div
                class="pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground first:pt-0"
              >
                {{ t('settings.shortcuts.groups.tools') }}
              </div>
              <div
                v-for="toolDef in filteredToolSlots"
                :key="toolDef.slot"
                class="flex items-center gap-3 py-1.5"
              >
                <span class="flex-1 truncate text-[13px] text-secondary-foreground"
                  >{{ t(toolDef.labelKey) }} {{ toolDef.slot }}</span
                >
                <KbdGroup>
                  <Kbd class="h-7 min-w-7 text-[11px]">{{ toolDef.slot }}</Kbd>
                </KbdGroup>
                <span class="w-[52px] shrink-0 text-center text-[11px] text-muted-foreground">{{
                  t('settings.shortcuts.slot')
                }}</span>
              </div>
            </template>

            <!-- 其他快捷键（可编辑） -->
            <template v-for="group in filteredGroups" :key="group.titleKey">
              <div
                class="pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
              >
                {{ t(group.titleKey) }}
              </div>
              <div v-for="key in group.keys" :key="key" class="flex items-center gap-3 py-1.5">
                <span class="flex-1 truncate text-[13px] text-secondary-foreground">{{
                  t(shortcutLabelKeys[key])
                }}</span>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7 w-[120px] shrink-0 font-mono text-[11px]"
                  :class="
                    recordingKey === key
                      ? 'animate-pulse border-primary bg-primary/10 text-primary'
                      : ''
                  "
                  @click="startRecord(key)"
                >
                  {{
                    recordingKey === key
                      ? t('common.pressAnyKey')
                      : shortcuts[key]
                        ? formatShortcut(shortcuts[key])
                        : '—'
                  }}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7 text-xs"
                  @click="resetKey(key)"
                  >{{ t('common.reset') }}</Button
                >
              </div>
            </template>
            <div
              v-if="filteredGroups.length === 0 && filteredToolSlots.length === 0"
              class="py-4 text-center text-xs text-muted-foreground"
            >
              {{ t('settings.shortcuts.noMatch', { query: searchQuery }) }}
            </div>
          </div>
        </ScrollArea>
      </div>

      <DialogFooter class="flex-row justify-between">
        <span class="text-xs text-muted-foreground leading-8" :class="{ 'animate-pulse': recordingKey }">{{
          t('settings.shortcuts.recordHint')
        }}</span>
        <div class="flex gap-2">
          <Button variant="outline" @click="resetAll">{{
            t('settings.shortcuts.resetAll')
          }}</Button>
          <Button @click="emit('close')">{{ t('common.done') }}</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
