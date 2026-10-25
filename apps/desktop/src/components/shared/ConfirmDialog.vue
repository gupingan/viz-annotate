<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useConfirm } from '@viz-annotate/composables';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
} from '@viz-annotate/ui';

const { t } = useI18n();
const { visible, options, handleConfirm, handleCancel } = useConfirm();
</script>

<template>
  <Dialog :open="visible" @update:open="handleCancel">
    <!--
      确认框会被各种弹窗二次调起，层级必须压过它们。
      弹窗默认 z-50，叠在弹窗上的用 z-[100]，云管理 z-[200]，它自己带的
      选择框 z-[250]，这里 z-[300] 留给最上层。
    -->
    <DialogContent class="z-[300] sm:max-w-xs">
      <DialogHeader>
        <DialogTitle>{{ options.title || t('common.confirm') }}</DialogTitle>
        <DialogDescription class="whitespace-pre-line">{{ options.message }}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" @click="handleCancel">
          {{ options.cancelText || t('common.cancel') }}
        </Button>
        <Button :variant="options.danger ? 'destructive' : 'default'" @click="handleConfirm">
          {{ options.confirmText || t('common.confirm') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
