<script setup lang="ts">
/** 模型包管理：登记权重文件与跑它的解释器，检查环境，预热载入。 */
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDownIcon, Loader2Icon, PlusIcon, Trash2Icon } from '@lucide/vue';
import { useConfirm, useToast } from '@viz-annotate/composables';
import type { EnvReport, ModelPack } from '@viz-annotate/types';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ScrollArea,
} from '@viz-annotate/ui';
import { tauri } from '@/api';
import FileButton from '@/components/shared/FileButton.vue';

const props = defineProps<{ visible: boolean }>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  /** 清单变了，父组件要用最新的那份重画选择器 */
  changed: [packs: ModelPack[]];
}>();

const { t } = useI18n();
const toast = useToast();
const { confirm } = useConfirm();

const packs = ref<ModelPack[]>([]);
const showHowTo = ref(false);

// ---- 编辑 ----
const showEditor = ref(false);
const isNew = ref(false);
const draft = ref<ModelPack>(blankPack());
const checking = ref(false);
const report = ref<EnvReport | null>(null);
const reportError = ref('');

// ---- 行内动作 ----
const busyId = ref('');
/** 载入状态只在这次会话里数得准：worker 是应用的子进程，应用一关就没了 */
const loadedIds = ref<Set<string>>(new Set());

function blankPack(): ModelPack {
  return { id: '', name: '', kind: 'sam3', modelPath: '', pythonPath: '' };
}

async function refresh() {
  try {
    packs.value = await tauri.listModelPacks();
    emit('changed', packs.value);
  } catch (e) {
    toast.error(String(e));
  }
}

watch(
  () => props.visible,
  v => {
    if (v) void refresh();
  },
);

function openNew() {
  isNew.value = true;
  draft.value = blankPack();
  report.value = null;
  reportError.value = '';
  showEditor.value = true;
}

function openEdit(pack: ModelPack) {
  isNew.value = false;
  draft.value = { ...pack };
  report.value = null;
  reportError.value = '';
  showEditor.value = true;
}

/** 用界面上还没保存的那几项去查，改到一半也能看结果 */
async function checkEnv() {
  checking.value = true;
  report.value = null;
  reportError.value = '';
  try {
    report.value = await tauri.checkModelPack(draft.value);
  } catch (e) {
    reportError.value = String(e);
  }
  checking.value = false;
}

async function save() {
  const name = draft.value.name.trim();
  if (!name || !draft.value.modelPath || !draft.value.pythonPath) {
    toast.error(t('modelPack.fillAll'));
    return;
  }
  try {
    if (isNew.value) {
      await tauri.addModelPack(name, draft.value.modelPath, draft.value.pythonPath);
    } else {
      await tauri.updateModelPack({ ...draft.value, name });
    }
    showEditor.value = false;
    await refresh();
    toast.success(t('common.done'));
  } catch (e) {
    toast.error(String(e));
  }
}

async function remove(pack: ModelPack) {
  const ok = await confirm({
    message: t('modelPack.removeConfirm', { name: pack.name }),
    danger: true,
    confirmText: t('common.delete'),
  });
  if (!ok) return;
  try {
    await tauri.removeModelPack(pack.id);
    await refresh();
  } catch (e) {
    toast.error(String(e));
  }
}

/** 预热：把 3.5GB 权重读进显存，之后的分割请求不用再等这一下 */
async function toggleLoad(pack: ModelPack) {
  busyId.value = pack.id;
  try {
    if (loadedIds.value.has(pack.id)) {
      await tauri.unloadModelPack(pack.id);
      loadedIds.value.delete(pack.id);
    } else {
      const r = await tauri.loadModelPack(pack.id);
      loadedIds.value.add(pack.id);
      toast.success(
        r.reused
          ? t('modelPack.reused')
          : t('modelPack.loaded', { seconds: r.seconds.toFixed(1), device: r.device }),
      );
    }
  } catch (e) {
    toast.error(String(e));
  }
  busyId.value = '';
}

const envRows = ref<{ key: string; label: string; value: string; ok: boolean }[]>([]);
watch(report, r => {
  if (!r) {
    envRows.value = [];
    return;
  }
  envRows.value = [
    { key: 'torch', label: t('modelPack.envTorch'), value: r.torch ?? t('modelPack.envMissing'), ok: !!r.torch },
    {
      key: 'cuda',
      label: t('modelPack.envCuda'),
      value: r.cuda ? r.devices.join(' / ') : t('modelPack.envMissing'),
      ok: r.cuda,
    },
    { key: 'sam3', label: t('modelPack.envSam3'), value: r.sam3 ?? t('modelPack.envMissing'), ok: !!r.sam3 },
    {
      key: 'model',
      label: t('modelPack.modelPath'),
      value: r.modelExists ? `${(r.modelBytes / 1024 ** 3).toFixed(2)} GB` : t('modelPack.envMissing'),
      ok: r.modelExists,
    },
  ];
});
</script>

<template>
  <Dialog :open="props.visible" @update:open="emit('update:visible', $event)">
    <DialogContent class="sm:max-w-[640px]">
      <DialogHeader>
        <DialogTitle>{{ t('modelPack.title') }}</DialogTitle>
        <DialogDescription>{{ t('modelPack.subtitle') }}</DialogDescription>
      </DialogHeader>

      <ScrollArea class="max-h-[58vh] pr-4">
        <div class="flex flex-col gap-3">
          <Collapsible v-model:open="showHowTo">
            <CollapsibleTrigger as-child>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 w-fit gap-1 px-2 text-xs text-muted-foreground"
              >
                <ChevronDownIcon
                  class="size-3 transition-transform"
                  :class="{ 'rotate-180': showHowTo }"
                />
                {{ t('modelPack.howTo') }}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ol class="mt-1 flex list-decimal flex-col gap-1.5 pl-5 text-xs text-muted-foreground">
                <li>{{ t('modelPack.howToEnv') }}</li>
                <li>{{ t('modelPack.howToWeights') }}</li>
                <li>{{ t('modelPack.howToRegister') }}</li>
              </ol>
            </CollapsibleContent>
          </Collapsible>

          <div
            v-if="!packs.length"
            class="rounded-md border border-dashed px-3 py-8 text-center text-xs text-muted-foreground"
          >
            {{ t('modelPack.empty') }}
          </div>

          <div v-else class="flex flex-col gap-2">
            <div v-for="p in packs" :key="p.id" class="rounded-md border px-3 py-2">
              <div class="flex items-start gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-xs font-medium">{{ p.name }}</span>
                    <Badge variant="outline" class="shrink-0 text-[10px]">{{ p.kind }}</Badge>
                  </div>
                  <div class="mt-1 truncate text-[11px] text-muted-foreground" :title="p.modelPath">
                    {{ p.modelPath }}
                  </div>
                  <div class="truncate text-[11px] text-muted-foreground" :title="p.pythonPath">
                    {{ p.pythonPath }}
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="xs"
                    :disabled="busyId === p.id"
                    @click="toggleLoad(p)"
                  >
                    <Loader2Icon v-if="busyId === p.id" class="size-3 animate-spin" />
                    {{
                      loadedIds.has(p.id) ? t('modelPack.unload') : t('modelPack.load')
                    }}
                  </Button>
                  <Button variant="outline" size="xs" @click="openEdit(p)">
                    {{ t('modelPack.edit') }}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-7 text-muted-foreground hover:text-destructive"
                    @click="remove(p)"
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <Button variant="outline" size="sm" class="w-fit" @click="openNew">
            <PlusIcon data-icon="inline-start" />
            {{ t('modelPack.add') }}
          </Button>
        </div>
      </ScrollArea>

      <DialogFooter>
        <Button variant="outline" @click="emit('update:visible', false)">
          {{ t('common.close') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 编辑子弹窗 -->
  <Dialog v-model:open="showEditor">
    <DialogContent class="z-[100] sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ isNew ? t('modelPack.add') : t('modelPack.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('modelPack.subtitle') }}</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1.5">
          <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
            t('modelPack.name')
          }}</Label>
          <Input
            v-model="draft.name"
            :placeholder="t('modelPack.namePlaceholder')"
            class="h-8 text-xs"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
            t('modelPack.modelPath')
          }}</Label>
          <div class="flex gap-2">
            <Input
              v-model="draft.modelPath"
              readonly
              :placeholder="t('modelPack.modelPathPlaceholder')"
              class="h-8 min-w-0 flex-1 text-xs"
            />
            <FileButton
              :filters="[{ name: t('common.fileTypes.pt'), extensions: ['pt', 'pth', 'safetensors'] }]"
              @change="v => (draft.modelPath = v as string)"
            />
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <Label class="text-xs uppercase tracking-wider text-secondary-foreground">{{
            t('modelPack.pythonPath')
          }}</Label>
          <div class="flex gap-2">
            <Input
              v-model="draft.pythonPath"
              readonly
              :placeholder="t('modelPack.pythonPathPlaceholder')"
              class="h-8 min-w-0 flex-1 text-xs"
            />
            <FileButton :filters="[{ name: t('common.fileTypes.python'), extensions: ['exe'] }]" @change="v => (draft.pythonPath = v as string)" />
          </div>
        </div>

        <div class="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            :disabled="checking || !draft.modelPath || !draft.pythonPath"
            @click="checkEnv"
          >
            <Loader2Icon v-if="checking" class="size-3.5 animate-spin" />
            {{ t('modelPack.checkEnv') }}
          </Button>
          <span v-if="checking" class="text-xs text-muted-foreground">{{
            t('modelPack.checking')
          }}</span>
        </div>

        <div v-if="reportError" class="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive">
          {{ reportError }}
        </div>

        <div v-else-if="report" class="flex flex-col gap-1.5 rounded-md border px-3 py-2">
          <div class="flex items-center gap-1.5 text-xs">
            <span
              class="size-1.5 rounded-full"
              :class="envRows.some(r => !r.ok) ? 'bg-destructive' : 'bg-primary'"
            />
            <span class="font-medium">
              {{ envRows.some(r => !r.ok) ? t('modelPack.envIncomplete') : t('modelPack.envOk') }}
            </span>
          </div>
          <div v-for="row in envRows" :key="row.key" class="flex items-baseline gap-2 text-xs">
            <span class="w-16 shrink-0 text-muted-foreground">{{ row.label }}</span>
            <span class="min-w-0 flex-1 truncate" :class="row.ok ? '' : 'text-destructive'">
              {{ row.value }}
            </span>
          </div>
          <div v-if="report.problems.length" class="flex flex-col gap-0.5 text-[11px] text-destructive">
            <span v-for="(p, i) in report.problems" :key="i">{{ p }}</span>
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="showEditor = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="!draft.name.trim() || !draft.modelPath || !draft.pythonPath" @click="save">
          {{ t('common.save') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
