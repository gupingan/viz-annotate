<script setup lang="ts">
/**
 * 会话与回滚点。
 *
 * 会话是本机的，一个项目可以有很多个。回滚点是一条链，
 * 撤销第 N 步会把 N 及它之后的一并丢掉：越靠后的建立在越靠前的结果上。
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button, Input, Separator } from '@viz-annotate/ui';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { useAgentStore } from '@/stores/agent';
import { useProjectStore } from '@/stores/project';

const { t } = useI18n();
const agent = useAgentStore();
const store = useProjectStore();
const toast = useToast();
const { confirm } = useConfirm();

const projectId = computed(() => store.config?.id ?? '');
const newTitle = ref('');

function formatDate(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString();
}

async function reload() {
  if (!projectId.value) return;
  await agent.loadSessions(projectId.value);
}

async function create() {
  const title = newTitle.value.trim() || t('agent.session.defaultTitle');
  try {
    await agent.createSession(projectId.value, title);
    newTitle.value = '';
  } catch (e) {
    toast.error(String(e));
  }
}

async function remove(id: string) {
  const ok = await confirm({
    title: t('agent.session.deleteTitle'),
    message: t('agent.session.deleteConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    await agent.removeSession(projectId.value, id);
  } catch (e) {
    toast.error(String(e));
  }
}

async function select(id: string) {
  try {
    await agent.selectSession(projectId.value, id);
  } catch (e) {
    toast.error(String(e));
  }
}

async function revert(at: string) {
  const ok = await confirm({
    title: t('agent.session.revertTitle'),
    message: t('agent.session.revertConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    await agent.revertSnapshot(projectId.value, at);
    toast.success(t('agent.session.revertDone'));
  } catch (e) {
    toast.error(String(e));
  }
}

watch(projectId, () => void reload());
onMounted(() => void reload());
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-2 p-2">
    <!-- 新建 -->
    <div class="flex shrink-0 items-center gap-1.5">
      <Input
        v-model="newTitle"
        class="h-7 flex-1 text-xs"
        :placeholder="t('agent.session.titlePh')"
        @keydown.enter="create"
      />
      <Button size="sm" class="h-7 px-2.5 text-xs" @click="create">
        {{ t('agent.session.create') }}
      </Button>
    </div>

    <!-- 会话列表 -->
    <div class="flex min-h-0 shrink-0 flex-col gap-1" style="max-height: 30%">
      <p class="m-0 text-[11px] text-muted-foreground">
        {{ t('agent.session.list') }}（{{ agent.sessions.length }}）
      </p>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div
          v-for="s in agent.sessions"
          :key="s.id"
          class="group flex items-center gap-1.5 rounded-md border px-2 py-1"
          :class="
            agent.activeSessionId === s.id
              ? 'border-primary/40 bg-primary/10'
              : 'border-transparent hover:bg-muted'
          "
        >
          <button type="button" class="min-w-0 flex-1 text-left" @click="select(s.id)">
            <p class="m-0 truncate text-xs">{{ s.title }}</p>
            <p class="m-0 truncate text-[10px] text-muted-foreground">
              {{ formatDate(s.updatedAt) }} ·
              {{ t('agent.session.counts', { m: s.messageCount, s: s.snapshotCount }) }}
            </p>
          </button>
          <Button
            size="sm"
            variant="ghost"
            class="h-6 shrink-0 px-1.5 text-[11px] text-muted-foreground opacity-0 group-hover:opacity-100"
            :title="t('common.delete')"
            @click="remove(s.id)"
            >×</Button
          >
        </div>
        <p v-if="!agent.sessions.length" class="m-0 text-[11px] text-muted-foreground">
          {{ t('agent.session.empty') }}
        </p>
      </div>
    </div>

    <Separator />

    <!-- 回滚点 -->
    <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
      <p class="m-0 shrink-0 text-[11px] text-muted-foreground">
        {{ t('agent.session.snapshots') }}（{{ agent.activeSession?.snapshots.length ?? 0 }}）
      </p>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div
          v-for="(snap, i) in agent.activeSession?.snapshots ?? []"
          :key="snap.at"
          class="flex items-start gap-1.5 rounded-md border border-border px-2 py-1"
        >
          <div class="min-w-0 flex-1">
            <p class="m-0 truncate text-xs">
              {{ snap.summary || t('agent.session.untitledStep') }}
            </p>
            <p class="m-0 truncate text-[10px] text-muted-foreground">
              {{ formatDate(snap.at) }} ·
              {{ t('agent.session.imagesChanged', { count: snap.images.length }) }}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            class="h-6 shrink-0 px-2 text-[11px]"
            :disabled="agent.busy"
            :title="t('agent.session.revertHint')"
            @click="revert(snap.at)"
            >{{ t('agent.session.revert') }} {{ i + 1 }}</Button
          >
        </div>
        <p
          v-if="!(agent.activeSession?.snapshots.length ?? 0)"
          class="m-0 text-[11px] text-muted-foreground"
        >
          {{ t('agent.session.noSnapshots') }}
        </p>
      </div>
    </div>
  </div>
</template>
