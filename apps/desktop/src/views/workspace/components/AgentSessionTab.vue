<script setup lang="ts">
/**
 * 会话、对话与回滚点。
 *
 * 会话是本机的，一个项目可以有很多个。回滚点是一条链，
 * 撤销第 N 步会丢掉 N 及它之后的全部回滚点：越靠后的建立在越靠前的结果上。
 */
import { computed, nextTick, onMounted, ref, watch, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Badge,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Separator,
  Textarea,
} from '@viz-annotate/ui';
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { useConfirm, useToast, useVirtualRange } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import { tauri } from '@/api';
import { Icon } from '@/components/icons';
import { useAgentStore } from '@/stores/agent';
import { useProjectStore } from '@/stores/project';
import Markdown from '@/components/shared/Markdown.vue';
import AgentThinkingBlock from './AgentThinkingBlock.vue';
import MessageImageChips from './MessageImageChips.vue';
import { currentTurnIndex } from '@/lib/threadTop';

const emit = defineEmits<{
  /** 打开一张图。下标由调用方拿去走 selectImage，不在这儿自己挑图 */
  (e: 'openImage', index: number): void;
}>();

const { t } = useI18n();
const agent = useAgentStore();
const store = useProjectStore();
const toast = useToast();
const { confirm } = useConfirm();

const projectId = computed(() => store.config?.id ?? '');
const draft = ref('');
/** 带不带当前图。模型不能读图时这个开关不出现 */
const withImage = ref(true);
const threadRef = ref<HTMLElement | null>(null);
const draftRef = ref<{ inputEl: HTMLTextAreaElement } | null>(null);

const currentImage = computed(() => store.images[store.currentImageIndex] ?? '');
const canReadImages = computed(() => agent.activeModel?.supportsImages ?? false);
/** 深度思考关着就别显示。有的服务端自己会想，这个开关拦不住它想，只管看不看得到 */
const showThinking = computed(() => agent.activeModel?.thinking ?? false);
const messages = computed(() => agent.activeSession?.messages ?? []);

/** 展开的思考段、展开的长消息，按消息下标记 */
const openThinking = ref(new Set<string>());
const openLong = ref(new Set<string>());
const openTool = ref(new Set<string>());

function toggleSet(set: Ref<Set<string>>, key: string) {
  const next = new Set(set.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  set.value = next;
}

/**
 * 一条消息的身份。按下标记会串：回滚把第 N 点及其之后的发言整段裁掉，
 * 下标全部前移，展开态就悄悄挂到别的发言上；换会话同理。
 * 工具行的 at 与同轮文本行相同，所以带 tool.id。
 */
function msgKey(m: { at: string; tool?: { id: string } | null }): string {
  return m.tool?.id ?? m.at;
}

function toggleThinking(key: string) {
  toggleSet(openThinking, key);
}

function toggleLongText(key: string) {
  toggleSet(openLong, key);
}

function toggleTool(key: string) {
  toggleSet(openTool, key);
}

/** 自己发的超过这就折叠，三行上下。模型输出不折 */
const LONG_TEXT = 88;

function formatDate(iso: string): string {
  if (!iso) return '';
  return formatDateTime(iso, 'full');
}

/** 同一个人接着说就贴紧，换人才留一段 */
function continuesSameSpeaker(index: number, role: string) {
  return index > 0 && (messages.value[index - 1]?.role ?? '') === role;
}

function itemGap(index: number, role: string) {
  return index === 0 ? '' : continuesSameSpeaker(index, role) ? 'mt-0.5' : 'mt-2';
}

/** 这条发言还有没有回滚点。被裁掉的那些点不动，也不给按钮 */
function snapshotAt(at: string) {
  return agent.activeSession?.snapshots.find(s => s.at === at) ?? null;
}

function formatSeconds(seconds: number): string {
  return seconds >= 10 ? String(Math.round(seconds)) : seconds.toFixed(1);
}

// ==================== 流式 ====================

/** 一行开头是块级标记时整块交给 markdown，按行切会把列表与代码块拆散 */
const BLOCK_START = /^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~|\||<)/;

type StreamPiece = { block: boolean; text: string };

/**
 * 流式输出切成小块，每块在生成那一刻只淡入一次。
 *
 * 整段重绘是「生硬」的来源：推来一段就把整段 innerHTML 换掉，先前的字跟着重排。
 * 切块之后旧字一个都不动，只有新长出来的那块落下来，视觉上才连成一片。
 */
function splitStream(text: string): StreamPiece[] {
  const out: StreamPiece[] = [];
  for (const section of text.split(/\n{2,}/)) {
    const lines = section.split('\n');
    if (lines.some(line => BLOCK_START.test(line))) out.push({ block: true, text: section });
    else for (const line of lines) out.push({ block: false, text: line });
  }
  return out;
}

const streamPieces = computed(() => splitStream(agent.streamingText));

/** 生成中的思考按 UTF-8 字节数折算 token。只是个数量级，界面写着「约」 */
const thinkingTokens = computed(() => {
  const bytes = new TextEncoder().encode(agent.streamingThinking).length;
  return bytes ? Math.ceil(bytes / 3) : 0;
});

/** 生效中的思考默认收着，想看再展开。结束后换回「思考了 N 秒」那条 */
const openLiveThinking = ref(false);

// ==================== 带图 ====================

/** 除了「带当前图」之外另外挑的图 */
const extraImages = ref<string[]>([]);
const pickQuery = ref('');
const pickScroller = ref<HTMLElement | null>(null);

/**
 * 发出去的图：当前图那张加另外挑的。
 *
 * 当前图单列一个开关是因为它跟着浏览走，每问一句都要带时不用反复挑。
 */
const sendImages = computed(() => {
  if (!canReadImages.value) return [];
  const out: string[] = [];
  if (withImage.value && currentImage.value) out.push(currentImage.value);
  for (const name of extraImages.value) if (!out.includes(name)) out.push(name);
  return out;
});

const pickRows = computed(() => {
  const q = pickQuery.value.trim().toLowerCase();
  return q ? store.images.filter(n => n.toLowerCase().includes(q)) : store.images;
});

/** 挑图列表走虚拟滚动，上千张图全量渲染会卡 */
const {
  rows: pickVirtualRows,
  padTop: pickPadTop,
  padBottom: pickPadBottom,
  onScroll: onPickScroll,
  rowAttrs: pickRowAttrs,
} = useVirtualRange(pickScroller, pickRows);

function isPicked(name: string) {
  return sendImages.value.includes(name);
}

function togglePick(name: string) {
  if (name === currentImage.value) {
    // 当前图只由 withImage 表达，两份身份并存就会「看着没选却发出去了」
    extraImages.value = extraImages.value.filter(n => n !== name);
    withImage.value = !withImage.value;
    return;
  }
  const i = extraImages.value.indexOf(name);
  if (i >= 0) extraImages.value.splice(i, 1);
  else extraImages.value.push(name);
}

function removeAttached(name: string) {
  extraImages.value = extraImages.value.filter(n => n !== name);
  if (name === currentImage.value) withImage.value = false;
}

/** 一次性摘掉全部挑好的图 */
function clearAttached() {
  extraImages.value = [];
  withImage.value = false;
}

// 换项目时另外挑的图不跟着走：文件名是各项目自己的
watch(projectId, () => {
  extraImages.value = [];
  pickQuery.value = '';
});

// ==================== 滚动 ====================

/** 人往上翻了就别硬拽回底部 */
const atBottom = ref(true);

/** 视口顶部那条消息，顶栏照着它显示 */
const topIndex = ref(0);

function onThreadScroll() {
  const el = threadRef.value;
  if (!el) return;
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  // 只看自己的发言，工具行和对方的话不算。顶栏显示正在读的那一轮：
  // 一轮从自己的一条发言起，到下一条之前，所以读它的回复时仍算这一轮。
  // 容器自带 relative，offsetTop 才是容器内坐标；少了它，减 scrollTop 会留下
  // 一个头部高度的常数偏差，长发言恰好和下一条来回跳。
  const rows = [...el.querySelectorAll<HTMLElement>('[data-mine]')].map(node => ({
    index: Number(node.dataset.msgIndex ?? 0),
    top: node.offsetTop,
  }));
  topIndex.value = currentTurnIndex(rows, el.scrollTop);
}

/** 点顶栏跳到那条发言 */
function jumpToTop() {
  const el = threadRef.value;
  if (!el) return;
  for (const node of el.querySelectorAll<HTMLElement>('[data-msg-index]')) {
    if (Number(node.dataset.msgIndex) === topIndex.value) {
      node.scrollIntoView({ block: 'start' });
      return;
    }
  }
}

/** 顶栏那一行：自己最近说的那句，带它随行的图 */
const topLine = computed(() => {
  const m = messages.value[topIndex.value];
  if (!m || m.role !== 'user') return null;
  return { who: t('agent.session.you'), text: m.text, images: m.images };
});

/** 打开一张图。换算成下标交给工作区，跟在图片列表面板里点它同一条路 */
function openImage(name: string) {
  const index = store.images.indexOf(name);
  if (index >= 0) emit('openImage', index);
}

function scrollToBottom() {
  threadRef.value?.scrollTo({ top: threadRef.value.scrollHeight });
}

/**
 * 会话区高度变化的指纹。
 *
 * 工具结果是就地填进已有消息的，消息数不变，看长度才追得上。
 * 确认条与「思考中」一行也会撑出高度，同时算进来。
 */
const threadFootprint = computed(() =>
  messages.value.map(m => `${m.text.length}/${m.tool?.output.length ?? 0}`).join(),
);

watch(
  [
    threadFootprint,
    () => agent.streamingText,
    () => agent.busy,
    () => agent.pendingConfirm,
    () => openThinking.value,
    () => openLong.value,
    () => openTool.value,
  ],
  () => {
    if (atBottom.value) scrollToBottom();
  },
  { flush: 'post' },
);

// ==================== 复制与剪贴板 ====================

/** 刚复制过的那条：图标换成对勾回一下，不弹 toast */
const copiedKey = ref<string | null>(null);

function flashCopied(key: string) {
  copiedKey.value = key;
  setTimeout(() => {
    if (copiedKey.value === key) copiedKey.value = null;
  }, 1500);
}

async function copyText(text: string, key: string) {
  if (!text) return;
  try {
    await writeText(text);
    flashCopied(key);
  } catch (e) {
    toast.error(String(e));
  }
}

/** 把草稿换掉并把光标放回原位 */
function replaceDraft(next: string, caret: number) {
  draft.value = next;
  void nextTick(() => {
    const el = draftRef.value?.inputEl;
    el?.focus();
    el?.setSelectionRange(caret, caret);
  });
}

function selection(): [number, number] {
  const el = draftRef.value?.inputEl;
  return [el?.selectionStart ?? 0, el?.selectionEnd ?? 0];
}

async function cutSelection() {
  const el = draftRef.value?.inputEl;
  if (!el) return;
  const [a, b] = selection();
  if (b <= a) return;
  await writeText(el.value.slice(a, b));
  replaceDraft(el.value.slice(0, a) + el.value.slice(b), a);
}

async function copySelection() {
  const el = draftRef.value?.inputEl;
  if (!el) return;
  const [a, b] = selection();
  if (b > a) await writeText(el.value.slice(a, b));
}

async function pasteClipboard() {
  const el = draftRef.value?.inputEl;
  if (!el) return;
  const text = await readText().catch((e: unknown) => {
    // 剪贴板读不出来要说一声，静默没反应只会让人以为是菜单坏了
    toast.error(String(e));
    return '';
  });
  if (!text) return;
  const [a, b] = selection();
  replaceDraft(el.value.slice(0, a) + text + el.value.slice(b), a + text.length);
}

// ==================== 会话 ====================

/**
 * 一次确认覆盖一整批工具调用：选中五条改标签就是五条 annotation_patch，
 * 逐条问要点五次。文案按「几件事 + 哪几件」说。
 */
const confirmText = computed(() => {
  const pending = agent.pendingConfirm;
  if (!pending) return '';
  const uniq = [...new Set(pending.names)];
  if (pending.names.length === 1) return t('agent.tool.confirmMessage', { name: uniq[0] ?? '' });
  const shown = uniq.slice(0, 3).join('、') + (uniq.length > 3 ? '…' : '');
  return t('agent.tool.confirmMany', { count: pending.names.length, names: shown });
});

async function reload() {
  if (!projectId.value) return;
  await agent.loadSessions(projectId.value);
}

const historyOpen = ref(false);
const renamingId = ref<string | null>(null);
const renameDraft = ref('');

/**
 * 会话行底色。当前会话那一行要压过 DropdownMenuItem 自带的 focus:bg-hover，
 * 两个 focus 变体权重相同、靠样式表顺序决胜不稳，所以提权。
 */
function sessionRowClass(id: string): string {
  return id === agent.activeSessionId ? 'bg-primary/10 focus:!bg-primary/15' : '';
}

/** 每次都建一个空会话，标题等第一句话由模型起 */
async function create() {
  try {
    await agent.createSession(projectId.value, '');
    historyOpen.value = false;
  } catch (e) {
    toast.error(String(e));
  }
}

function cancelRename() {
  renamingId.value = null;
  renameDraft.value = '';
}

/** 改名时 Esc 只退改名。阻止默认行为，弹层才不会跟着关 */
function onEscapeKeyDown(event: Event) {
  if (!renamingId.value) return;
  event.preventDefault();
  cancelRename();
}

function choose(id: string) {
  historyOpen.value = false;
  void select(id);
}

/** 行选中即切会话。改名态和忙碌态拦下默认行为，弹层留着 */
function onRowSelect(e: Event, id: string) {
  if (renamingId.value === id || agent.busy) {
    e.preventDefault();
    return;
  }
  choose(id);
}

function startRename(id: string, title: string) {
  renamingId.value = id;
  renameDraft.value = title;
}

/** 输入法候选窗开着时 Enter 是选词，别拿半截拼音去提交改名 */
function commitRenameOnEnter(e: KeyboardEvent, id: string) {
  if (e.isComposing) return;
  e.preventDefault();
  void commitRename(id);
}

async function commitRename(id: string) {
  const title = renameDraft.value.trim();
  renamingId.value = null;
  if (!title) return;
  try {
    const session = await tauri.loadAgentSession(projectId.value, id);
    await tauri.saveAgentSession({ ...session, title });
    await agent.loadSessions(projectId.value);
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

/**
 * Enter 在输入法里是确认候选词，不是发送。合成态直接放行给输入法，
 * 否则 .prevent 会取消上屏那一下，框里空着就什么也不发、留着上一句就整句误发。
 */
function onEnter(e: KeyboardEvent) {
  if (e.isComposing) return;
  e.preventDefault();
  void send();
}

async function send() {
  const text = draft.value.trim();
  if (!text) return;
  const images = [...sendImages.value];
  draft.value = '';
  // 发完就让出焦点。光标还留在说话框里的话，Ctrl+Z 落进它而不是画布。
  // 而它这时候是空的，按了什么都不会发生
  draftRef.value?.inputEl?.blur();
  // 发了话就是想看它，先回到底部，别因为正在往上翻就不跟
  atBottom.value = true;
  scrollToBottom();
  try {
    await agent.sendMessage(projectId.value, text, images);
  } catch (e) {
    // 报错时把话放回去，让用户不用重打。不把焦点夺回输入框，
    // 那一下可能发生在用户已经在画布上干活的时候
    draft.value = text;
    toast.error(String(e));
  }
}

/** 打断正在跑的那次。到手的那部分文字照样留在对话里 */
function stop() {
  void agent.interrupt();
}

/**
 * 回滚到这条发言之前。
 *
 * `revertChanges` 开着就免确认，关着先问一次，与其余权限开关同一个含义。
 */
async function revert(at: string) {
  if (!agent.config?.permissions.revertChanges) {
    const ok = await confirm({
      title: t('agent.session.revertTitle'),
      message: t('agent.session.revertConfirm'),
      danger: true,
    });
    if (!ok) return;
  }
  try {
    // 用回滚自己报的那句：带着动了哪几张图、还剩几个点，比一句「已撤销」有用
    const done = await agent.revertSnapshot(projectId.value, at);
    if (done.ok) toast.success(done.message);
    else toast.warning(done.message);
  } catch (e) {
    toast.error(String(e));
  }
}

// 切会话时内容整个换掉，浏览器把 scrollTop 归零会派发一个 scroll 事件，
// 那一下把 atBottom 变成 false，于是不再跟着走。换会话就是要回到底部。
// 面板关掉重开时 store 里的会话还在，DOM 是新的。按会话 id 认，
// immediate 让挂载那一下也走一遍，不然落在顶部。
watch(
  () => agent.activeSession?.id,
  () => {
    atBottom.value = true;
    void nextTick(scrollToBottom);
  },
  { immediate: true },
);

watch(projectId, () => void reload());
onMounted(() => void reload());

// 面板是 v-show，隐藏时不再挂载一次，会话列表要在重新露出时补读
watch(
  () => agent.panelVisible,
  visible => {
    if (visible) void reload();
  },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1.5 p-2">
    <!-- 新建 + 历史。会话列表在弹层里，不占对话的地方 -->
    <div class="flex shrink-0 items-center gap-1.5">
      <p class="min-w-0 flex-1 truncate text-xs font-medium">
        {{ agent.activeSession?.title || t('agent.session.untitled') }}
      </p>

      <DropdownMenu v-model:open="historyOpen">
        <DropdownMenuTrigger as-child>
          <Button
            size="sm"
            variant="outline"
            class="h-7 w-7 border p-0"
            :title="t('agent.session.history')"
          >
            <Icon name="clock" :size="13" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-[260px]" @escape-key-down="onEscapeKeyDown">
          <DropdownMenuLabel>{{ t('agent.session.list') }}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <p
            v-if="!agent.sessions.length"
            class="m-0 px-2 py-1.5 text-[11px] text-muted-foreground"
          >
            {{ t('agent.session.empty') }}
          </p>
          <DropdownMenuItem
            v-for="s in agent.sessions"
            :key="s.id"
            class="group/item gap-1"
            :class="sessionRowClass(s.id)"
            @select="onRowSelect($event, s.id)"
          >
            <!-- 就地改名。按键停在输入框里，菜单的 typeahead 不参与 -->
            <template v-if="renamingId === s.id">
              <Input
                v-model="renameDraft"
                class="h-6 flex-1 text-xs"
                @pointerdown.stop
                @keydown.stop
                @keydown.enter="commitRenameOnEnter($event, s.id)"
                @keydown.esc.stop="cancelRename"
              />
              <Button
                size="sm"
                variant="ghost"
                class="h-6 px-1.5 text-[11px]"
                @pointerdown.stop
                @pointerup.stop
                @click.stop="commitRename(s.id)"
              >
                {{ t('common.ok') }}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 px-1.5 text-[11px]"
                @pointerdown.stop
                @pointerup.stop
                @click.stop="cancelRename"
              >
                {{ t('common.cancel') }}
              </Button>
            </template>
            <template v-else>
              <div
                class="min-w-0 flex-1"
                :class="agent.busy ? 'opacity-50' : ''"
                :title="agent.busy ? t('agent.session.busySwitch') : undefined"
              >
                <p class="m-0 truncate text-xs" :title="s.title || t('agent.session.untitled')">
                  {{ s.title || t('agent.session.untitled') }}
                </p>
                <p class="m-0 truncate text-[10px] text-muted-foreground tabular-nums">
                  {{ formatDate(s.updatedAt) }} ·
                  {{ t('agent.session.counts', { m: s.messageCount, s: s.snapshotCount }) }}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 w-6 shrink-0 p-0 text-muted-foreground opacity-0 group-hover/item:enabled:opacity-100 group-focus-within/item:enabled:opacity-100 disabled:pointer-events-auto disabled:cursor-not-allowed"
                :disabled="agent.busy"
                :title="agent.busy ? t('agent.session.busySwitch') : t('agent.session.rename')"
                @pointerdown.stop
                @pointerup.stop
                @click.stop="startRename(s.id, s.title)"
              >
                <Icon name="pencil" :size="11" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 w-6 shrink-0 p-0 text-muted-foreground opacity-0 group-hover/item:enabled:opacity-100 group-focus-within/item:enabled:opacity-100 disabled:pointer-events-auto disabled:cursor-not-allowed"
                :disabled="agent.busy && s.id === agent.activeSessionId"
                :title="
                  agent.busy && s.id === agent.activeSessionId
                    ? t('agent.session.busySwitch')
                    : t('common.delete')
                "
                @pointerdown.stop
                @pointerup.stop
                @click.stop="remove(s.id)"
              >
                <Icon name="trash" :size="11" />
              </Button>
            </template>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        size="sm"
        variant="outline"
        class="h-7 w-7 border p-0"
        :disabled="agent.busy"
        :title="agent.busy ? t('agent.session.busySwitch') : t('agent.session.create')"
        @click="create"
      >
        <Icon name="plus" :size="13" />
      </Button>
    </div>

    <!-- 顶栏：跟着滚动位置走的那条。空会话不占地方 -->
    <div
      v-if="topLine"
      class="flex shrink-0 cursor-pointer flex-col gap-1 overflow-hidden rounded-md border border-border/70 bg-muted/40 px-2 py-1 transition-colors hover:border-border hover:bg-muted"
      :title="t('agent.session.jumpTo')"
      @click="jumpToTop"
    >
      <div class="flex items-baseline gap-1.5">
        <span class="shrink-0 text-[10px] text-muted-foreground">{{ topLine.who }}</span>
        <!-- 过长走三行渐隐，与气泡里同一套；省略号读不出「还有内容」 -->
        <span class="clamp-lines min-w-0 flex-1 text-[11px]">{{ topLine.text }}</span>
      </div>
      <!-- 随行的图摆右下角，多的收进浮动清单。点名字直接打开那张图 -->
      <div v-if="topLine.images.length" class="flex min-w-0 justify-end" @click.stop>
        <MessageImageChips :images="topLine.images" @open="openImage" />
      </div>
    </div>

    <!-- 对话 -->
    <div
      ref="threadRef"
      class="selectable relative flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5 text-pretty"
      @scroll="onThreadScroll"
    >
      <template v-for="(m, i) in messages" :key="i">
        <!-- 工具调用单列一行，不占对话气泡 -->
        <div v-if="m.tool" :class="itemGap(i, 'assistant')">
          <p class="m-0 mb-0.5 text-[10px] text-muted-foreground">
            {{ t('agent.title') }}
          </p>
          <div class="group/tool flex flex-col gap-1 rounded-md border border-border px-2 py-1.5">
            <!-- 名字看成败：没跑是空心，成了是实心，没成是红 -->
            <Badge
              :variant="!m.tool.output ? 'outline' : m.tool.ok ? 'secondary' : 'destructive'"
              class="w-fit px-1.5 text-[10px]"
            >
              {{ m.tool.name }}
            </Badge>

            <!-- 输出装在自己的框里，三行截断，底下一抹渐隐 -->
            <div
              v-if="m.tool.output"
              class="relative rounded-md border border-border/60 bg-muted/40 px-2 py-1"
            >
              <p
                class="m-0 whitespace-pre-wrap font-mono text-[10px] leading-snug text-muted-foreground"
                :class="
                  m.tool.output.length > 120 && !openTool.has(msgKey(m)) && 'clamp-lines'
                "
              >
                {{ m.tool.output }}
              </p>
              <button
                v-if="m.tool.output.length > 120"
                type="button"
                class="tap absolute bottom-0.5 right-0.5 rounded bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 hover:text-foreground group-hover/tool:opacity-100"
                @click="toggleTool(msgKey(m))"
              >
                {{ openTool.has(msgKey(m)) ? t('agent.fold') : t('agent.unfold') }}
              </button>
            </div>
            <p v-else class="m-0 text-[10px] text-muted-foreground">
              {{ t('agent.session.toolPending') }}
            </p>
          </div>
        </div>

        <div
          v-else
          :data-msg-at="m.at"
          :data-msg-index="i"
          :data-mine="m.role === 'user' ? '' : undefined"
          class="group/msg flex flex-col gap-0.5"
          :class="[
            // 贴顶不要给整块铺底色，只给身份那一小片留底，否则糊住后面的字
            m.role === 'user' ? 'items-end' : 'items-start',
            itemGap(i, m.role),
          ]"
        >
          <p class="m-0 rounded px-1 text-[10px] text-muted-foreground backdrop-blur">
            {{ m.role === 'user' ? t('agent.session.you') : t('agent.title') }}
          </p>

          <!-- 深度思考：折叠着，点开才看 -->
          <template v-if="showThinking && m.thinking">
            <button
              type="button"
              class="tap flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums hover:text-foreground"
              @click="toggleThinking(msgKey(m))"
            >
              <Icon
                name="chevron-down"
                :size="10"
                class="transition-transform"
                :class="openThinking.has(msgKey(m)) ? 'rotate-180' : ''"
              />
              <span>
                {{ t('agent.session.thoughtFor', { seconds: formatSeconds(m.thinkingSeconds) }) }}
              </span>
            </button>
            <AgentThinkingBlock
              v-if="openThinking.has(msgKey(m))"
              :text="m.thinking"
              @collapse="toggleThinking(msgKey(m))"
            />
          </template>

          <!-- 只有思考没有正文时不留空泡，思考块自己就够了 -->
          <div
            v-if="m.text || m.images.length || m.role === 'user'"
            class="relative max-w-[92%] rounded-lg px-2.5 py-1.5 text-xs leading-snug"
            :class="m.role === 'user' ? 'bg-primary/15' : 'w-full max-w-full bg-muted'"
          >
            <!-- 模型输出按 markdown 渲染，不折叠 -->
            <Markdown v-if="m.role !== 'user'" :text="m.text" />
            <!-- 自己发的太长就折到三行，底下渐隐 -->
            <template v-else>
              <div class="relative">
                <p
                  class="m-0 whitespace-pre-wrap break-words"
                  :class="m.text.length > LONG_TEXT && !openLong.has(msgKey(m)) && 'clamp-lines'"
                >
                  {{ m.text }}
                </p>
                <button
                  v-if="m.text.length > LONG_TEXT"
                  type="button"
                  class="tap absolute bottom-0.5 right-0.5 rounded bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
                  @click="toggleLongText(msgKey(m))"
                >
                  {{ openLong.has(msgKey(m)) ? t('agent.fold') : t('agent.unfold') }}
                </button>
              </div>
              <!-- 带图清单贴气泡右下角，用框和正文分开。点名字直接打开那张图 -->
              <div v-if="m.images.length" class="mt-1.5 flex min-w-0 justify-end">
                <MessageImageChips :images="m.images" @open="openImage" />
              </div>
            </template>
          </div>

          <!-- 复制与回滚并排一行，悬停才出现 -->
          <div class="flex items-center gap-2">
            <!-- 复制：点完图标换成对勾回一下 -->
            <button
              v-if="m.text"
              type="button"
              class="tap flex items-center gap-1 text-[10px] text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
              :title="t('agent.session.copy')"
              @click="copyText(m.text, msgKey(m))"
            >
              <Icon :name="copiedKey === msgKey(m) ? 'check' : 'clipboard-copy'" :size="11" />
              <span>{{
                copiedKey === msgKey(m) ? t('agent.session.copied') : t('agent.session.copy')
              }}</span>
            </button>

            <!-- 回滚挂在自己这句下面。被裁掉的回滚点不留按钮 -->
            <button
              v-if="m.role === 'user' && snapshotAt(m.at)"
              type="button"
              class="tap flex items-center gap-1 text-[10px] text-muted-foreground opacity-0 hover:text-destructive group-hover/msg:opacity-100 disabled:cursor-not-allowed disabled:hover:text-muted-foreground"
              :disabled="agent.busy"
              :title="agent.busy ? t('agent.session.busySwitch') : t('agent.session.revertHint')"
              @click="revert(m.at)"
            >
              <Icon name="undo" :size="11" />
              <span>{{ t('agent.session.revert') }}</span>
            </button>
          </div>
        </div>
      </template>

      <!-- 想的过程就在对话里说，不另占一条状态栏。开始出字就换流式那一块，
           两块都留着的话这行会浮到正文上面去 -->
      <!-- 思考时只给一个在跳的数字，默认收着，想看内容再点开。结束后换「思考了 N 秒」 -->
      <template v-if="agent.busy && !agent.streamingText">
        <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary"></span>
          <button
            v-if="thinkingTokens"
            type="button"
            class="tap flex items-center gap-1 tabular-nums hover:text-foreground"
            @click="openLiveThinking = !openLiveThinking"
          >
            <Icon
              name="chevron-down"
              :size="10"
              class="transition-transform"
              :class="openLiveThinking ? 'rotate-180' : ''"
            />
            <span>{{ t('agent.session.thinkingTokens', { tokens: thinkingTokens }) }}</span>
          </button>
          <span v-else>{{ t('agent.session.thinking') }}</span>
        </div>
        <AgentThinkingBlock
          v-if="openLiveThinking && agent.streamingThinking"
          :text="agent.streamingThinking"
          @collapse="openLiveThinking = false"
        />
      </template>

      <!-- 流式到手的一段，收完换成本地会话里的正式那条 -->
      <div v-if="agent.streamingText" class="flex flex-col items-start gap-0.5">
        <p class="m-0 text-[10px] text-muted-foreground">{{ t('agent.title') }}</p>
        <div class="w-full rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-snug">
          <!-- 每块只在生成那一刻淡入一次，先前的字不再跟着重排 -->
          <div v-for="(p, i) in streamPieces" :key="i" class="stream-ink">
            <Markdown v-if="p.block" :text="p.text" />
            <Markdown v-else inline :text="p.text" />
            <span v-if="i === streamPieces.length - 1" class="animate-pulse">▍</span>
          </div>
        </div>
      </div>

      <p v-if="!messages.length" class="m-0 text-[11px] text-muted-foreground">
        {{ agent.activeSession ? t('agent.session.noMessages') : t('agent.session.pickSession') }}
      </p>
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

    <!-- 权限确认就地摆着，不弹窗把人从对话里拽走 -->
    <div
      v-if="agent.pendingConfirm"
      class="flex shrink-0 flex-col gap-1.5 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-2"
    >
      <p class="m-0 text-[11px] leading-snug">{{ confirmText }}</p>
      <p class="m-0 text-[10px] leading-snug text-muted-foreground">
        {{ t('agent.tool.confirmOnce') }}
      </p>
      <div class="flex items-center justify-end gap-1.5">
        <Button
          size="sm"
          variant="outline"
          class="h-6 px-2.5 text-[11px]"
          @click="agent.answerConfirm(false)"
        >
          {{ t('agent.tool.deny') }}
        </Button>
        <Button size="sm" class="h-6 px-2.5 text-[11px]" @click="agent.answerConfirm(true)">
          {{ t('agent.tool.allow') }}
        </Button>
      </div>
    </div>

    <!-- 输入 -->
    <div class="flex shrink-0 flex-col gap-1">
      <ContextMenu>
        <ContextMenuTrigger>
          <Textarea
            ref="draftRef"
            v-model="draft"
            class="max-h-[96px] min-h-[52px] text-xs"
            :placeholder="t('agent.session.sayPh')"
            @keydown.enter.exact="onEnter"
          />
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem @click="cutSelection">{{ t('agent.session.cut') }}</ContextMenuItem>
          <ContextMenuItem @click="copySelection">{{ t('agent.session.copy') }}</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem @click="pasteClipboard">
            {{ t('agent.session.paste') }}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <!-- 挑好的图。最多摆两张，多的收进省略号里 -->
      <div v-if="canReadImages && sendImages.length" class="flex items-center gap-1">
        <span
          v-for="name in sendImages.slice(0, 2)"
          :key="name"
          class="flex min-w-0 items-center gap-1 rounded-full border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground"
        >
          <Icon name="image" :size="10" class="shrink-0" />
          <span class="max-w-[120px] truncate">{{ name }}</span>
          <button
            type="button"
            class="tap shrink-0 rounded-full p-0.5 hover:bg-background hover:text-foreground"
            :title="t('agent.session.dropImage')"
            @click="removeAttached(name)"
          >
            <Icon name="close" :size="9" />
          </button>
        </span>
        <DropdownMenu v-if="sendImages.length > 2">
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              class="tap rounded-full border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
              :title="t('agent.session.attachedList')"
            >
              +{{ sendImages.length - 2 }}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-[220px]">
            <div class="flex items-center gap-1 px-2 py-1.5">
              <DropdownMenuLabel class="min-w-0 flex-1 p-0">
                {{ t('agent.session.attachedList') }}
              </DropdownMenuLabel>
              <button
                type="button"
                class="tap shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                :title="t('agent.session.clearImages')"
                @click="clearAttached"
              >
                <Icon name="trash" :size="11" />
              </button>
            </div>
            <div class="max-h-[200px] overflow-y-auto">
              <div
                v-for="name in sendImages"
                :key="name"
                class="flex items-center gap-1 px-2 py-1 text-[11px]"
              >
                <Icon name="image" :size="10" class="shrink-0 text-muted-foreground" />
                <span class="min-w-0 flex-1 truncate">{{ name }}</span>
                <button
                  type="button"
                  class="tap shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  :title="t('agent.session.dropImage')"
                  @click="removeAttached(name)"
                >
                  <Icon name="close" :size="10" />
                </button>
              </div>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div class="flex items-center gap-2">
        <label
          v-if="canReadImages"
          class="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
        >
          <input v-model="withImage" type="checkbox" class="accent-primary" />
          <span class="truncate">{{ t('agent.session.withImage', { file: currentImage }) }}</span>
        </label>
        <DropdownMenu v-if="canReadImages">
          <DropdownMenuTrigger as-child>
            <Button size="sm" variant="outline" class="h-6 shrink-0 gap-1 px-2 text-[11px]">
              <Icon name="plus" :size="11" />
              <span>{{ t('agent.session.pickImages') }}</span>
              <Badge v-if="sendImages.length" variant="secondary" class="px-1 text-[10px]">
                {{ sendImages.length }}
              </Badge>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-[260px]">
            <div class="p-1.5">
              <Input
                v-model="pickQuery"
                :placeholder="t('agent.session.pickSearch')"
                class="h-7 text-[11px]"
              />
            </div>
            <!-- 虚拟滚动：全量渲染上千行会卡 -->
            <div ref="pickScroller" class="max-h-[220px] overflow-y-auto" @scroll="onPickScroll">
              <div :style="{ height: `${pickPadTop}px` }" aria-hidden="true" />
              <button
                v-for="row in pickVirtualRows"
                :key="row.item"
                v-bind="pickRowAttrs"
                type="button"
                class="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] hover:bg-muted"
                :class="isPicked(row.item) ? 'text-foreground' : 'text-muted-foreground'"
                @click="togglePick(row.item)"
              >
                <Icon :name="isPicked(row.item) ? 'check' : 'plus'" :size="11" class="shrink-0" />
                <span class="truncate">{{ row.item }}</span>
              </button>
              <div :style="{ height: `${pickPadBottom}px` }" aria-hidden="true" />
            </div>
            <p
              v-if="!pickVirtualRows.length"
              class="m-0 px-2 py-3 text-[11px] text-muted-foreground"
            >
              {{ t('agent.session.pickEmpty') }}
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
        <div class="flex-1"></div>
        <Button
          v-if="agent.busy"
          size="sm"
          variant="ghost"
          class="h-7 w-7 rounded-full border border-primary/40 p-0 text-primary hover:border-primary hover:bg-primary/15"
          :title="t('agent.session.stop')"
          @click="stop"
        >
          <span class="agent-stop relative flex items-center justify-center">
            <Icon name="close" :size="12" />
          </span>
        </Button>
        <Button
          size="sm"
          class="h-7 px-3 text-xs"
          :disabled="!draft.trim() || !agent.activeSessionId"
          @click="send"
        >
          {{ agent.busy ? t('agent.session.sendQueued') : t('agent.session.send') }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 折叠的长消息：三行截断，底下渐隐 */
/* 工具结果默认单行截断，点开才看全 */
/* 工具输出：三行截断，底下渐隐 */
/* 停止按钮：一圈脉冲光环，提示它随时能打断 */
/* 流式新长出来的一块从淡到实落下来。同一块继续长大时元素没换，动画不重放。
   只动 opacity 与 transform：给文字加 blur 会让它按动画中间态光栅化，
   字形出现横向波纹，要滚动强制重绘才恢复 */
.stream-ink {
  animation: stream-ink 320ms ease-out both;
}

@keyframes stream-ink {
  from {
    opacity: 0;
    transform: translateY(2px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .stream-ink {
    animation: none;
  }
}

.agent-stop::before {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 9999px;
  border: 1px solid oklch(var(--primary));
  opacity: 0;
  animation: agent-stop-pulse 1.6s ease-out infinite;
}

@keyframes agent-stop-pulse {
  0% {
    transform: scale(0.7);
    opacity: 0.7;
  }

  100% {
    transform: scale(1.35);
    opacity: 0;
  }
}


</style>
