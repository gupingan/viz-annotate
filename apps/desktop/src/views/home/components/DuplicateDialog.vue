<script setup lang="ts">
/** 逐个同名文件的处理弹窗：跳过、覆盖或全部沿用同一选择。 */
import { useI18n } from 'vue-i18n';
import type { CloudDuplicateDecision } from '@viz-annotate/types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@viz-annotate/ui';

const { t } = useI18n();

const props = defineProps<{
  open: boolean;
  /** 当前这一个同名文件 */
  name: string;
  /** 同名的总数 */
  total: number;
  /** 冲突指向哪一边，如「本地 D:\pics」 */
  target: string;
  /** 覆盖的后果 */
  warning?: string;
}>();

const emit = defineEmits<{ choose: [decision: CloudDuplicateDecision] }>();
</script>

<template>
  <!-- 叠在云管理弹窗（z-[200]）之上，确认框（z-[300]）之下 -->
  <Dialog :open="props.open" @update:open="emit('choose', 'cancel')">
    <DialogContent class="z-[250] sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ t('home.cloud.dupTitle') }}</DialogTitle>
        <DialogDescription class="whitespace-pre-line">
          {{
            t('home.cloud.dupMsg', { name: props.name, total: props.total, target: props.target })
          }}
        </DialogDescription>
      </DialogHeader>

      <p v-if="props.warning" class="whitespace-pre-line text-xs text-destructive">
        {{ props.warning }}
      </p>

      <div class="flex flex-col gap-1.5">
        <Button size="sm" variant="outline" @click="emit('choose', 'overwrite')">
          {{ t('home.cloud.dupOverwrite') }}
        </Button>
        <Button size="sm" variant="outline" @click="emit('choose', 'skip')">
          {{ t('home.cloud.dupSkip') }}
        </Button>
        <Button size="sm" variant="ghost" @click="emit('choose', 'overwriteAll')">
          {{ t('home.cloud.dupOverwriteAll', { count: props.total }) }}
        </Button>
        <Button size="sm" variant="ghost" @click="emit('choose', 'skipAll')">
          {{ t('home.cloud.dupSkipAll', { count: props.total }) }}
        </Button>
      </div>

      <Button
        size="sm"
        variant="ghost"
        class="text-muted-foreground"
        @click="emit('choose', 'cancel')"
      >
        {{ t('common.cancel') }}
      </Button>
    </DialogContent>
  </Dialog>
</template>
