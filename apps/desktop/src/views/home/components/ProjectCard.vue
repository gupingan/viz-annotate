<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { CloudDownloadIcon, Loader2Icon, SettingsIcon, Trash2Icon, FolderIcon } from '@lucide/vue';
import type { ProjectConfig } from '@viz-annotate/types';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Badge,
} from '@viz-annotate/ui';

const { t } = useI18n();

defineProps<{
  project: ProjectConfig;
  /** 云端有同名项目时显示拉取按钮 */
  remoteAvailable?: boolean;
  /** 正在拉取，此时不允许打开项目 */
  pulling?: boolean;
}>();

const emit = defineEmits<{
  open: [name: string];
  delete: [event: MouseEvent, name: string];
  settings: [event: MouseEvent, project: ProjectConfig];
  pull: [event: MouseEvent, name: string];
}>();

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
    @click="emit('open', project.name)"
  >
    <CardHeader class="pb-3">
      <div class="flex items-start justify-between gap-2">
        <CardTitle class="break-words text-base font-semibold">
          {{ project.name }}
        </CardTitle>
        <div
          class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
        >
          <TooltipProvider v-if="remoteAvailable">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground hover:text-primary"
                  :disabled="pulling"
                  @click="emit('pull', $event, project.name)"
                >
                  <Loader2Icon v-if="pulling" class="animate-spin" />
                  <CloudDownloadIcon v-else />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{ t('home.card.pull') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground hover:text-foreground"
                  @click="emit('settings', $event, project)"
                >
                  <SettingsIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{ t('home.card.settings') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  @click="emit('delete', $event, project.name)"
                >
                  <Trash2Icon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{ t('home.card.delete') }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
    </CardHeader>

    <CardContent class="flex flex-col gap-3.5">
      <div
        class="flex items-center gap-1.5 overflow-hidden font-mono text-xs text-muted-foreground"
        :title="project.image_dir"
      >
        <FolderIcon class="size-3.5 shrink-0" />
        <span class="truncate">{{ project.image_dir }}</span>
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
              project.last_used_at
                ? t('home.card.lastUsed', {
                    date: formatDate(project.last_used_at),
                  })
                : t('home.card.created', {
                    date: formatDate(project.created_at),
                  })
            "
          >
            {{ formatDate(project.last_used_at || project.created_at) }}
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
          :disabled="pulling"
          @click.stop="emit('open', project.name)"
        >
          {{ t('common.open') }}
        </Button>
      </div>
    </CardContent>
  </Card>
</template>
