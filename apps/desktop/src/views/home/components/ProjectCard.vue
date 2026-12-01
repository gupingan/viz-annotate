<script setup lang="ts">
/** 首页的一张项目卡片：打开、删除、同步动作与多选勾选。 */
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { CloudIcon, FolderIcon, Loader2Icon, MoreHorizontalIcon } from '@lucide/vue';
import type { ProjectConfig } from '@viz-annotate/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@viz-annotate/ui';

const { t } = useI18n();

const props = defineProps<{
  project: ProjectConfig;
  /** 同步总开关没开时，推送与拉取不出现在菜单里 */
  syncOn?: boolean;
  /** 云端有同名项目，才显示「从云端拉取」 */
  remoteAvailable?: boolean;
  /** 正在同步，此时不允许打开项目 */
  busy?: boolean;
  /** 冲突副本数量，为 0 时不出菜单项 */
  conflictCount?: number;
  /** 多选模式：点卡片改选中，勾选框出现 */
  selectable?: boolean;
  /** 多选模式下这张卡选中了没有 */
  selected?: boolean;
}>();

const emit = defineEmits<{
  open: [name: string];
  delete: [event: MouseEvent, name: string];
  settings: [event: MouseEvent, project: ProjectConfig];
  conflicts: [event: MouseEvent, name: string];
  push: [event: MouseEvent, name: string];
  pull: [event: MouseEvent, name: string];
  cleanupDeleted: [event: MouseEvent, name: string];
  deleteRemote: [event: MouseEvent, name: string];
  toggleSelect: [name: string];
}>();

/** 多选时点卡片是改选中，不是打开项目 */
function onCardClick() {
  if (props.selectable) {
    emit('toggleSelect', props.project.id);
  } else {
    emit('open', props.project.id);
  }
}

/** 菜单开合。右键卡片任意处也会打开它 */
const menuOpen = ref(false);

function formatDate(iso: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
</script>

<template>
  <Card
    class="group cursor-pointer transition-all hover:-translate-y-px hover:border-primary/30 hover:shadow-lg"
    :class="selected ? 'border-primary ring-1 ring-primary/40' : ''"
    @click="onCardClick"
    @contextmenu.prevent.stop="menuOpen = true"
  >
    <CardHeader class="pb-3">
      <div class="flex items-start justify-between gap-2">
        <CardTitle class="flex items-start gap-1.5 text-base font-semibold">
          <Checkbox
            v-if="selectable"
            :model-value="selected"
            class="mt-1 shrink-0"
            @click.stop="emit('toggleSelect', project.id)"
          />
          <TooltipProvider v-if="project.cloudSync">
            <Tooltip>
              <TooltipTrigger>
                <CloudIcon class="mt-1 size-3.5 shrink-0 text-primary/70" />
              </TooltipTrigger>
              <TooltipContent>{{ t('home.card.cloudSync') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <span class="min-w-0 break-words">{{ project.name }}</span>
        </CardTitle>
        <div
          class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
        >
          <DropdownMenu v-model:open="menuOpen">
            <DropdownMenuTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground hover:text-foreground"
                :title="t('home.card.menu')"
                @click.stop
              >
                <Loader2Icon v-if="busy" class="animate-spin" />
                <MoreHorizontalIcon v-else />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-44">
              <DropdownMenuItem
                v-if="syncOn && project.cloudSync"
                :disabled="busy"
                @click="emit('push', $event, project.id)"
              >
                {{ t('home.card.push') }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-if="syncOn && project.cloudSync && remoteAvailable"
                :disabled="busy"
                @click="emit('pull', $event, project.id)"
              >
                {{ t('home.card.pull') }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-if="syncOn && project.cloudSync"
                :disabled="busy"
                @click="emit('cleanupDeleted', $event, project.id)"
              >
                {{ t('home.cleanupDeleted.label') }}
              </DropdownMenuItem>
              <DropdownMenuSeparator v-if="syncOn && project.cloudSync" />
              <DropdownMenuItem @click="emit('settings', $event, project)">
                {{ t('home.card.settings') }}
              </DropdownMenuItem>
              <DropdownMenuItem v-if="conflictCount" @click="emit('conflicts', $event, project.id)">
                {{ t('home.card.conflicts', { count: conflictCount }) }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-if="syncOn && project.cloudSync && remoteAvailable"
                :disabled="busy"
                variant="destructive"
                @click="emit('deleteRemote', $event, project.id)"
              >
                {{ t('home.deleteRemote.action') }}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @click="emit('delete', $event, project.id)">
                {{ t('home.card.delete') }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </CardHeader>

    <CardContent class="flex flex-col gap-3.5">
      <div
        class="flex items-center gap-1.5 overflow-hidden font-mono text-xs text-muted-foreground"
        :title="project.imageDir"
      >
        <FolderIcon class="size-3.5 shrink-0" />
        <span class="truncate">{{ project.imageDir }}</span>
      </div>

      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <TooltipProvider v-for="(label, i) in project.labels.slice(0, 6)" :key="i">
            <Tooltip>
              <TooltipTrigger>
                <span
                  class="inline-block size-3.5 rounded-full border border-border/10"
                  :style="{ background: label.color }"
                />
              </TooltipTrigger>
              <TooltipContent>{{ label.name }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Badge v-if="project.labels.length > 6" variant="secondary" class="px-1.5 text-[11px]">
            +{{ project.labels.length - 6 }}
          </Badge>
        </div>
        <span class="text-xs text-muted-foreground">
          {{ t('home.card.labelCount', { count: project.labels.length }) }}
        </span>
      </div>

      <div class="flex items-center justify-between pt-1">
        <div class="flex items-center gap-2">
          <span
            class="text-xs text-muted-foreground"
            :title="
              project.lastUsedAt
                ? t('home.card.lastUsed', {
                    date: formatDate(project.lastUsedAt),
                  })
                : t('home.card.created', {
                    date: formatDate(project.createdAt),
                  })
            "
          >
            {{ formatDate(project.lastUsedAt || project.createdAt) }}
          </span>
          <Badge
            v-if="project.task && project.task !== 'other'"
            variant="secondary"
            class="text-[10px]"
          >
            {{ t(`home.task.${project.task}`) }}
          </Badge>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="h-7 bg-primary/10 text-xs text-primary hover:bg-primary/20"
          :disabled="busy"
          @click.stop="emit('open', project.id)"
        >
          {{ t('common.open') }}
        </Button>
      </div>
    </CardContent>
  </Card>
</template>
