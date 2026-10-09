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
    <DialogContent class="z-[100] sm:max-w-xs">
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
