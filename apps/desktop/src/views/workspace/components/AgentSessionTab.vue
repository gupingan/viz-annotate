<script setup lang="ts">
/**
 * 会话、对话与回滚点。
 *
 * 会话是本机的，一个项目可以有很多个。回滚点是一条链，
 * 撤销第 N 步会把 N 及它之后的一并丢掉：越靠后的建立在越靠前的结果上。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Badge, Button, Input, Separator, Textarea } from '@viz-annotate/ui';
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
const draft = ref('');
/** 带不带当前图。模型不能读图时这个开关不出现 */
const withImage = ref(true);
const threadRef = ref<HTMLElement | null>(null);

const currentImage = computed(() => store.images[store.currentImageIndex] ?? '');
const canReadImages = computed(() => agent.activeModel?.supportsImages ?? false);
const messages = computed(() => agent.activeSession?.messages ?? []);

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

async function send() {
  const text = draft.value.trim();
  if (!text) return;
  const images =
    canReadImages.value && withImage.value && currentImage.value ? [currentImage.value] : [];
  draft.value = '';
  try {
    await agent.sendMessage(projectId.value, text, images);
  } catch (e) {
    // 报错时把话放回去，让用户不用重打
    draft.value = text;
    toast.error(String(e));
  }
}

/** 打断正在跑的那次。到手的那部分文字照样留在对话里 */
function stop() {
  void agent.interrupt();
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

/** 新消息进来看得见 */
watch(
  () => messages.value.length,
  () => nextTick(() => threadRef.value?.scrollTo({ top: threadRef.value.scrollHeight })),
);

watch(projectId, () => void reload());
onMounted(() => void reload());
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1.5 p-2">
    <!-- 新建与会话列表 -->
    <div class="shrink-0">
      <div class="flex items-center gap-1.5">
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
      <div
        v-if="agent.sessions.length"
        class="mt-1 flex max-h-[72px] flex-col gap-1 overflow-y-auto"
      >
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
      </div>
      <p v-else class="m-0 text-[11px] text-muted-foreground">{{ t('agent.session.empty') }}</p>
    </div>

    <Separator />

    <!-- 对话 -->
    <div ref="threadRef" class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
      <template v-for="(m, i) in messages" :key="i">
        <!-- 工具调用单列一行，不占对话气泡 -->
        <div
          v-if="m.tool"
          class="flex items-start gap-1.5 rounded-md border border-border px-2 py-1"
        >
          <Badge variant="secondary" class="shrink-0 px-1 text-[10px]">{{ m.tool.name }}</Badge>
          <p class="m-0 min-w-0 flex-1 break-words text-[11px] leading-snug text-muted-foreground">
            {{ m.tool.output || t('agent.session.toolPending') }}
          </p>
          <Badge
            v-if="m.tool.output"
            :variant="m.tool.ok ? 'secondary' : 'destructive'"
            class="shrink-0 px-1 text-[10px]"
            >{{ m.tool.ok ? t('agent.log.ok') : t('agent.log.failed') }}</Badge
          >
        </div>

        <div
          v-else
          class="flex flex-col gap-0.5"
          :class="m.role === 'user' ? 'items-end' : 'items-start'"
        >
          <p class="m-0 text-[10px] text-muted-foreground">
            {{ m.role === 'user' ? t('agent.session.you') : t('agent.title') }}
          </p>
          <div
            class="max-w-[92%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-xs leading-snug"
            :class="m.role === 'user' ? 'bg-primary/15' : 'bg-muted'"
          >
            {{ m.text }}
          </div>
          <p v-if="m.images.length" class="m-0 text-[10px] text-muted-foreground">
            {{ t('agent.session.attached', { files: m.images.join('、') }) }}
          </p>
        </div>
      </template>
      <!-- 流式到手的一段，收完换成本地会话里的正式那条 -->
      <div v-if="agent.streamingText" class="flex flex-col items-start gap-0.5">
        <p class="m-0 text-[10px] text-muted-foreground">{{ t('agent.title') }}</p>
        <div
          class="max-w-[92%] whitespace-pre-wrap break-words rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-snug"
        >
          {{ agent.streamingText }}<span class="animate-pulse">▍</span>
        </div>
      </div>
      <p v-if="!messages.length" class="m-0 text-[11px] text-muted-foreground">
        {{ agent.activeSession ? t('agent.session.noMessages') : t('agent.session.pickSession') }}
      </p>
    </div>

    <!-- 跑着的时候在这里说话，不占按钮 -->
    <div
      v-if="agent.busy"
      class="flex shrink-0 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2 py-1"
    >
      <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary"></span>
      <span class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
        {{ t('agent.session.thinking') }}
      </span>
      <Button size="sm" variant="outline" class="h-6 px-2 text-[11px]" @click="stop">
        {{ t('agent.session.stop') }}
      </Button>
    </div>

    <!-- 等着发的 -->
    <div v-if="agent.queue.length" class="flex shrink-0 flex-col gap-1">
      <div
        v-for="(q, i) in agent.queue"
        :key="i"
        class="flex items-center gap-1.5 rounded-md border border-dashed px-2 py-1"
      >
        <Badge variant="secondary" class="shrink-0 px-1 text-[10px]">
          {{ t('agent.session.queued') }}
        </Badge>
        <p class="m-0 min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{{ q.text }}</p>
      </div>
    </div>

    <!-- 输入 -->
    <div class="flex shrink-0 flex-col gap-1">
      <Textarea
        v-model="draft"
        class="max-h-[96px] min-h-[52px] text-xs"
        :placeholder="t('agent.session.sayPh')"
        @keydown.enter.exact.prevent="send"
      />
      <div class="flex items-center gap-2">
        <label
          v-if="canReadImages"
          class="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
        >
          <input v-model="withImage" type="checkbox" class="accent-primary" />
          <span class="truncate">{{ t('agent.session.withImage', { file: currentImage }) }}</span>
        </label>
        <div class="flex-1"></div>
        <Button
          size="sm"
          class="h-7 px-3 text-xs"
          :disabled="!draft.trim() || !agent.activeSessionId"
          @click="send"
        >
          {{ agent.busy ? t('agent.session.sendQueued') : t('agent.session.send') }}
        </Button>
      </div>
      <p v-if="!agent.activeSessionId" class="m-0 text-[11px] text-muted-foreground">
        {{ t('agent.session.pickSession') }}
      </p>
    </div>

    <Separator />

    <!-- 回滚点 -->
    <div class="flex max-h-[28%] shrink-0 flex-col gap-1 overflow-hidden">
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
