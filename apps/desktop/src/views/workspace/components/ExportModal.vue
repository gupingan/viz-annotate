<script setup lang="ts">
/** 导出弹窗：选格式、调 train/val 比例，并预览目录结构。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { TriangleAlertIcon } from '@lucide/vue';
import type { ExportFormat } from '@viz-annotate/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
  Button,
  ToggleGroup,
  ToggleGroupItem,
  Slider,
  Alert,
  AlertDescription,
} from '@viz-annotate/ui';

const { t } = useI18n();

const props = defineProps<{
  visible: boolean;
  format: ExportFormat;
  trainRatio: number;
  projectName: string;
  imageCount: number;
  exporting: boolean;
  /** 任务类型不匹配的警告信息（为空则不显示） */
  taskMismatchWarning?: string;
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  'update:format': [value: ExportFormat];
  'update:trainRatio': [value: number];
  export: [];
}>();

const formatOptions = computed(() => [
  {
    value: 'yolo' as ExportFormat,
    label: 'YOLO',
    desc: t('workspace.export.formats.yolo.desc'),
  },
  {
    value: 'coco' as ExportFormat,
    label: 'COCO JSON',
    desc: t('workspace.export.formats.coco.desc'),
  },
  {
    value: 'voc' as ExportFormat,
    label: 'Pascal VOC',
    desc: t('workspace.export.formats.voc.desc'),
  },
  {
    value: 'csv' as ExportFormat,
    label: 'CSV',
    desc: t('workspace.export.formats.csv.desc'),
  },
  {
    value: 'json' as ExportFormat,
    label: 'JSON',
    desc: t('workspace.export.formats.json.desc'),
  },
]);

const previewText = computed(() => {
  const name = props.projectName || 'project';
  switch (props.format) {
    case 'yolo': {
      const train = Math.round(props.imageCount * props.trainRatio);
      const val = props.imageCount - train;
      return `${name}/\n images/\n train/ (${train} images)\n val/ (${val} images)\n test/ (empty)\n labels/\n train/\n val/\n test/\n classes.txt`;
    }
    case 'coco':
      return `${name}_coco/\n annotations.json\n images/\n ${props.imageCount} image files`;
    case 'voc':
      return `${name}_voc/\n Annotations/\n ${props.imageCount} XML files\n JPEGImages/\n ${props.imageCount} image files`;
    case 'csv':
      return `${name}_csv/\n annotations.csv\n images/\n ${props.imageCount} image files`;
    case 'json':
      return `${name}_json/\n annotations.json\n images/\n ${props.imageCount} image files`;
    default:
      return '';
  }
});
</script>

<template>
  <Dialog :open="visible" @update:open="emit('update:visible', false)">
    <DialogContent class="z-[100] sm:max-w-[480px]">
      <DialogHeader>
        <DialogTitle>{{ t('workspace.export.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('workspace.export.title') }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-4">
        <!-- 任务类型不一致告警 -->
        <Alert v-if="taskMismatchWarning" variant="destructive">
          <TriangleAlertIcon class="size-4" />
          <AlertDescription class="text-xs">{{ taskMismatchWarning }}</AlertDescription>
        </Alert>

        <!-- 导出格式选择 -->
        <div class="flex flex-col gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            :model-value="format"
            @update:model-value="
              (v: any) => {
                if (v) emit('update:format', v);
              }
            "
            class="w-full gap-0.5 rounded-lg bg-muted/50 p-1"
          >
            <ToggleGroupItem
              v-for="opt in formatOptions"
              :key="opt.value"
              :value="opt.value"
              class="flex-1 text-xs"
            >
              {{ opt.label }}
            </ToggleGroupItem>
          </ToggleGroup>
          <span class="px-0.5 text-[11px] text-muted-foreground">
            {{ formatOptions.find(o => o.value === format)?.desc }}
          </span>
        </div>

        <!-- Train/Val 划分（仅 YOLO） -->
        <div v-if="format === 'yolo'" class="flex flex-col gap-2">
          <label class="text-xs font-medium uppercase tracking-wider text-secondary-foreground">
            {{ t('workspace.export.trainValRatio') }}
          </label>
          <Slider
            :model-value="[trainRatio]"
            :min="0.5"
            :max="0.95"
            :step="0.05"
            @update:model-value="(v: any) => emit('update:trainRatio', v[0])"
          />
          <span class="text-center text-[13px] text-secondary-foreground">
            {{
              t('workspace.export.trainValSplit', {
                train: Math.round(trainRatio * 100),
                val: Math.round((1 - trainRatio) * 100),
              })
            }}
          </span>
        </div>

        <!-- 目录结构预览 -->
        <div class="rounded-lg border bg-muted/50 p-3">
          <p class="mb-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
            {{ t('workspace.export.structure') }}
          </p>
          <pre
            class="m-0 whitespace-pre font-mono text-[11px] leading-relaxed text-secondary-foreground"
            >{{ previewText }}</pre>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="emit('update:visible', false)">{{
          t('common.cancel')
        }}</Button>
        <Button @click="emit('export')" :disabled="exporting">
          {{ exporting ? t('workspace.exporting') : t('common.save') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
