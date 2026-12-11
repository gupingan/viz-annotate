import { listen } from '@tauri-apps/api/event';
import { defineStore, acceptHMRUpdate } from 'pinia';
import { computed, ref, watch } from 'vue';
import type {
  AgentConfig,
  AgentModel,
  AgentPermissionKey,
  AgentSession,
  AgentSessionSummary,
  AgentToolInfo,
  AgentTurn,
  AppText,
  ToolOutcome,
} from '@viz-annotate/types';
import { clonePlain } from '@viz-annotate/composables';
import { i18n } from '@viz-annotate/i18n';
import { LIST_SEP, out, PERMISSION_LABEL, revert } from '@/lib/agentCopy';

/** 回滚与发送失败的文案既进 toast 也进工具结果，跟着界面语言走 */
const t = i18n.global.t;
import { tauri } from '@/api';
import { mergeChanges, runToolCall, type ToolChange } from '@/lib/agentTools';
import { useProjectStore } from '@/stores/project';

/** Agent 面板的页签 */
export type AgentTab = 'session' | 'model' | 'permission' | 'tools' | 'log';

/** 日志视图的一行 */
export interface AgentLogRow {
  /**
   * 这一行的稳定身份。列表按时间倒序排，下标每来一条新记录就整体后移，
   * 选中项只能按它记。`at` 不够：同一轮的多条共用一个时间戳。
   */
  uid: string;
  at: string;
  /** 工具调用还是审计记录 */
  source: 'tool' | 'audit';
  /** 工具名，或审计种类 */
  kind: string;
  /** 审计目标。工具调用没有 */
  target: string;
  /** 后端给的是文案码，前端自己记的已经是译好的字符串 */
  detail: string | AppText;
  ok: boolean;
}

/**
 * Agent 面板的状态。
 *
 * 配置一份、一个项目多个会话。面板显隐与页签是纯界面状态，
 * 不落盘；宽度记在 settings 的 `workspace.panel.agentWidth`。
 */
export const useAgentStore = defineStore('agent', () => {
  const panelVisible = ref(false);
  const activeTab = ref<AgentTab>('session');

  // ==================== 配置 ====================

  const config = ref<AgentConfig | null>(null);

  async function loadConfig() {
    config.value = await tauri.loadAgentConfig();
    return config.value;
  }

  /**
   * 保存整个配置。改一个字段也整份写，读改写是一趟，不并发。
   *
   * 先落内存再写盘（连拨两个开关时，等写完再赋值会让后一次基于旧值覆盖前一次），
   * 但写失败必须回滚：否则开关停在拨过去的位置、agent.json 里还是旧值，
   * 界面上「免确认」看着生效了，工具照样弹确认。
   */
  async function saveConfig(next: AgentConfig) {
    config.value = next;
    try {
      await tauri.saveAgentConfig(next);
    } catch (e) {
      config.value = await tauri.loadAgentConfig();
      throw e;
    }
  }

  /** 当前用哪条模型。找不到就是还没选 */
  const activeModel = computed(
    () => config.value?.models.find(m => m.id === config.value!.activeModel) ?? null,
  );

  /** 配置没读进来时什么都改不了，先读再改 */
  function draft(): AgentConfig {
    if (!config.value) throw new Error(t('agent.err.configNotLoaded'));
    // 克隆出来的是纯数据，改它不会动到 store
    return clonePlain(config.value);
  }

  function upsertModel(model: AgentModel) {
    const next = draft();
    const i = next.models.findIndex(m => m.id === model.id);
    if (i >= 0) next.models[i] = model;
    else next.models.push(model);
    return saveConfig(next);
  }

  function removeModel(id: string) {
    const next = draft();
    next.models = next.models.filter(m => m.id !== id);
    // 删掉的正是当前那条就退回「还没选」，不留悬空引用
    if (next.activeModel === id) next.activeModel = '';
    return saveConfig(next);
  }

  /**
   * 就地改一档「想多久」，立即写盘。只动那一个字段，别整条覆盖：
   * 头部下拉里点一下档位，不应把模型页未保存的草稿一起写进去。
   */
  function patchModel(id: string, patch: Partial<AgentModel>) {
    const found = config.value?.models.find(m => m.id === id);
    if (!found) return Promise.resolve();
    return upsertModel({ ...clonePlain(found), ...patch });
  }

  function setActiveModel(id: string) {
    const next = draft();
    next.activeModel = id;
    return saveConfig(next);
  }

  function setPermission(key: AgentPermissionKey, on: boolean) {
    const next = draft();
    next.permissions[key] = on;
    return saveConfig(next);
  }

  function setRevertSteps(steps: number) {
    const next = draft();
    next.revertSteps = steps;
    return saveConfig(next);
  }

  // ==================== 会话 ====================

  /**
   * 后端声明的工具清单。声明只有一份（`llm/tools.rs`），界面读它，
   * 不再抄一遍，加了工具这里自动跟着走。
   */
  const tools = ref<AgentToolInfo[]>([]);

  async function loadTools() {
    tools.value = await tauri.listAgentTools();
    return tools.value;
  }

  // 说明取自后端，界面的 i18n 换不掉它，所以语言一变就重取一份。
  // 没加载过就不取：面板还没打开过，等它挂载时自己读。
  watch(
    () => i18n.global.locale.value,
    () => {
      if (tools.value.length) void loadTools();
    },
  );

  /**
   * 等人拍板的一次权限确认，挂在对话底部。
   *
   * 不走弹窗：弹窗把人从对话里拽走，而这一刻人本来就在看对话。
   * 一次问一批：选中五条改标签是五条工具调用，逐条问就得点五次。
   */
  const pendingConfirm = ref<{ names: string[]; resolve: (ok: boolean) => void } | null>(null);

  function answerConfirm(ok: boolean) {
    const pending = pendingConfirm.value;
    if (!pending) return;
    pendingConfirm.value = null;
    pending.resolve(ok);
  }

  /**
   * Agent 这一轮动手的前后差异，按图一条。
   *
   * 画布据此重画，撤销栈据此登记反操作。工具动的是 store 里的记录，
   * 这两条路都得有人告诉才动得了。
   */
  const lastEdit = ref<ToolChange[] | null>(null);
  /**
   * 工具要求切到第几张图。
   *
   * 走的还是工作区的 selectImage。那条路才带得动画布加载。
   * 工作区接手后置回 null，同一个下标连点两次也认得出来。
   */
  const lastOpenImage = ref<number | null>(null);

  /** 流式到手的文字，收完换成本地会话里的正式那条 */
  const streamingText = ref('');
  /** 流式到手的思考。思考常常比正文长得多，不铺出来就是一个不动的转圈 */
  const streamingThinking = ref('');
  /** 上一轮还跑着时打的字，排在这等 */
  const queue = ref<{ text: string; images: string[] }[]>([]);

  // 文字是后端一段段推来的，注册一次，进程内一直用它
  void listen<string>('agent:delta', e => {
    streamingText.value += e.payload;
  });
  void listen<string>('agent:thinking', e => {
    streamingThinking.value += e.payload;
  });

  const sessions = ref<AgentSessionSummary[]>([]);
  const activeSessionId = ref<string | null>(null);
  const activeSession = ref<AgentSession | null>(null);
  const busy = ref(false);

  async function loadSessions(projectId: string) {
    sessions.value = await tauri.listAgentSessions(projectId);
    // 换了项目，原来的选中项不指向这儿的任何会话
    if (!sessions.value.some(s => s.id === activeSessionId.value)) {
      activeSessionId.value = null;
      activeSession.value = null;
    }
    return sessions.value;
  }

  /**
   * 换一个会话。一轮正在跑时不换：那条链的工具结果还要写回发起它的会话，
   * 中途换人会让对话停在「工具没跑完」的样子。
   */
  async function selectSession(projectId: string, id: string | null) {
    if (busy.value && id !== activeSessionId.value) {
      throw new Error(t('agent.err.turnRunning'));
    }
    activeSessionId.value = id;
    activeSession.value = id ? await tauri.loadAgentSession(projectId, id) : null;
    return activeSession.value;
  }

  async function createSession(projectId: string, title: string) {
    if (busy.value) throw new Error(t('agent.err.turnRunning'));
    // 空会话只留一个：已经有了就复用，别攒一堆空壳
    const empty = sessions.value.find(s => s.messageCount === 0);
    if (empty) {
      await selectSession(projectId, empty.id);
      if (title.trim() && activeSession.value) {
        activeSession.value = { ...activeSession.value, title: title.trim() };
        await tauri.saveAgentSession(activeSession.value);
        await loadSessions(projectId);
      }
      return activeSession.value!;
    }
    const session = await tauri.createAgentSession(projectId, title);
    await loadSessions(projectId);
    await selectSession(projectId, session.id);
    return session;
  }

  async function removeSession(projectId: string, id: string) {
    // 正在跑的那个删不得：这一轮还要往它里写工具结果
    if (busy.value && id === activeSessionId.value) {
      throw new Error(t('agent.err.sessionRunning'));
    }
    await tauri.deleteAgentSession(projectId, id);
    if (activeSessionId.value === id) await selectSession(projectId, null);
    await loadSessions(projectId);
  }

  /**
   * 发一轮消息。返回的会话已经写好回答，直接换掉内存里那份。
   *
   * 上一轮还跑着时打的字先排队，跑完接着发：对话不因为模型在想就停住。
   * 列表刷新不占着「在想」。它挂了也不该把按钮一直锁住。
   */
  async function sendMessage(projectId: string, text: string, images: string[]) {
    if (!activeSessionId.value) throw new Error(t('agent.err.pickSession'));
    if (busy.value) {
      queue.value.push({ text, images });
      return activeSession.value;
    }
    // 整轮认这一个 id。人中途切会话时，工具结果仍要回到发起这轮的那个会话，
    // 跟着 activeSessionId 走会把结果填进别人的对话里
    const sessionId = activeSessionId.value;
    /** 只有还停在发起这轮的会话上，才把结果摆到界面 */
    const stillHere = () => activeSessionId.value === sessionId;
    busy.value = true;
    streamingText.value = '';
    streamingThinking.value = '';
    // 自己那句先挂上去，别让人对着空屏等一轮网络往返
    const at = new Date().toISOString();
    activeSession.value = {
      ...activeSession.value!,
      messages: [
        ...activeSession.value!.messages,
        {
          role: 'user',
          text,
          thinking: '',
          thinkingSeconds: 0,
          images: [...images],
          tool: null,
          at,
        },
      ],
    };
    // 回滚点记的是「发言之前」的样子。整轮跑完再比一次，没动过就不立
    const projectStore = useProjectStore();
    const beforeLabels = clonePlain(projectStore.labels);
    const touched: ToolChange[] = [];

    let session: AgentSession;
    try {
      let turn = await tauri.sendAgentMessage(projectId, sessionId, text, images);
      // 正式消息一落地就丢掉流式草稿，留着就变成两份一样的输出
      streamingText.value = '';
      streamingThinking.value = '';
      if (stillHere()) activeSession.value = turn.session;
      turn = await drive(projectId, sessionId, turn, touched, stillHere);
      session = turn.session;
      // 回滚点要对上落盘那条的 at。它是 Rust 盖的，跟前端那一下不是同一个
      const sent = [...session.messages].reverse().find(m => m.role === 'user' && m.text === text);
      // 标题没起过就让模型起一个。这是单独一次请求，不进会话也不给用户看，
      // 取不到标题就留空，界面显示「未命名会话」
      if (!session.title.trim() && text.trim()) {
        void tauri
          .suggestSessionTitle(text)
          .then(async title => {
            if (!title) return;
            const s = await tauri.loadAgentSession(projectId, sessionId);
            if (s.title.trim()) return;
            await tauri.saveAgentSession({ ...s, title });
            await loadSessions(projectId);
            if (stillHere() && activeSession.value?.id === s.id) {
              activeSession.value = { ...activeSession.value, title };
            }
          })
          .catch(e => console.error('[agent] 起标题没成功:', e));
      }

      const afterLabels = clonePlain(projectStore.labels);
      const imageChanges = mergeChanges(touched);
      const labelMoved = JSON.stringify(beforeLabels) !== JSON.stringify(afterLabels);
      if (imageChanges.length || labelMoved) {
        session.snapshots.push({
          at: sent?.at ?? at,
          summary: text,
          images: imageChanges,
          labels: labelMoved ? { before: beforeLabels, after: afterLabels } : null,
        });
        if (stillHere()) activeSession.value = session;
        await tauri.saveAgentSession(session);
      }
    } finally {
      busy.value = false;
      streamingText.value = '';
      streamingThinking.value = '';
      // Rust 在失败前落盘的那部分流式文字要立刻上屏，
      // 否则用户只看到自己那一句和一条报错，以为整轮什么都没留下
      if (stillHere()) {
        tauri
          .loadAgentSession(projectId, sessionId)
          .then(s => {
            if (stillHere() && activeSession.value?.id === s.id) activeSession.value = s;
          })
          .catch(e => console.error('[agent] 轮后重读会话没成功:', e));
      }
      // 排水放在 finally：这一轮抛错时排着的句子也得接着发出去，
      // 否则它会一直挂在队列里，等用户另外发一句才被顺带带上，顺序也就乱了
      void loadSessions(projectId).catch(e => console.error('[agent] 会话列表刷新失败:', e));
      const next = queue.value.shift();
      if (next) {
        void sendMessage(projectId, next.text, next.images).catch(e => {
          // 这条是自动接着发的，没人 await 它。失败就退回队列：界面上还看得见，
          // 也不会有静默丢一句的情况
          queue.value.unshift(next);
          console.error('[agent] 排队的消息没发出去:', e);
        });
      }
    }
    return session;
  }

  /**
   * 一直跑到这一轮没有待执行的工具为止。
   *
   * 工具跑在前端：改动要走命令层才能进撤销栈、才能刷新画布。免确认关着的先问人，
   * 拒了就照实回给模型，让它知道这一步没做成。回滚点不在这里立。它挂在
   * 用户发言上，整轮跑完由 sendMessage 统一比一次，`touched` 就是给它收集的。
   *
   * 确认按批问：一次带五条改动的回合只问一次。`approved` 记本轮放行过的权限，
   * 同一条用户消息里后面几轮不再重复问；换下一条消息才重新问。
   */
  async function drive(
    projectId: string,
    sessionId: string,
    first: AgentTurn,
    touched?: ToolChange[],
    stillHere: () => boolean = () => activeSessionId.value === sessionId,
    approved = new Set<string>(),
  ): Promise<AgentTurn> {
    const projectStore = useProjectStore();
    let turn = first;
    while (turn.toolCalls.length > 0) {
      const outcomes: ToolOutcome[] = [];
      const changes: ToolChange[] = [];
      const needsAsk = turn.toolCalls.filter(
        c => !c.auto && !(c.permission && approved.has(c.permission)),
      );
      const denied = new Set<string>();
      if (needsAsk.length) {
        const allowed = await new Promise<boolean>(resolve => {
          pendingConfirm.value = { names: needsAsk.map(c => c.name), resolve };
        });
        if (allowed) {
          for (const call of needsAsk) if (call.permission) approved.add(call.permission);
        } else {
          for (const call of needsAsk) denied.add(call.id);
        }
      }
      // 记一笔按权限归并：一次放行就是一类改动放行过，不是每条调用一行
      const askedPermissions = [...new Set(needsAsk.map(c => c.permission).filter(Boolean))] as string[];

      for (const call of turn.toolCalls) {
        if (denied.has(call.id)) {
          outcomes.push({ toolUseId: call.id, ok: false, output: out('denied') });
          continue;
        }
        const result = await runToolCall(projectStore, call.name, call.input, {
          openImage: index => {
            lastOpenImage.value = index;
          },
          revertSnapshot: at => revertSnapshotCore(projectId, at),
        });
        outcomes.push({ toolUseId: call.id, ok: result.ok, output: result.output });
        if (result.changes?.length) changes.push(...result.changes);
      }
      // 结果先落到界面上，别让人盯着「还没跑」等下一轮回来
      if (stillHere()) {
        for (const outcome of outcomes) {
          const hit = activeSession.value?.messages.find(m => m.tool?.id === outcome.toolUseId);
          if (hit?.tool) {
            hit.tool.ok = outcome.ok;
            hit.tool.output = outcome.output;
          }
        }
      }

      // 画布与撤销栈立刻跟上，不等这一轮模型回话
      if (changes.length) {
        lastEdit.value = changes;
        touched?.push(...changes);
      }

      turn = await tauri.applyAgentTools(projectId, sessionId, outcomes);
      streamingText.value = '';
      streamingThinking.value = '';
      if (stillHere()) activeSession.value = turn.session;

      // 问过人的记一笔，谁在什么时候放行过要说得清。
      // 走 appendAudit 而不是 saveAgentSession：后者写的是 meta 与 snapshots，
      // 审计那份带不出去，之前这些记录只活在内存里，重开会话就没了
      if (askedPermissions.length) {
        const at = new Date().toISOString();
        const entries = askedPermissions.map(key => ({
          at,
          kind: 'permission' as const,
          target: key,
          detail: out('askedDetail', { name: PERMISSION_LABEL[key] ?? key }),
          ok: true,
        }));
        turn.session.audit.push(...entries);
        await tauri.appendAgentAudit(projectId, sessionId, entries);
      }
    }
    return turn;
  }

  /**
   * 打断正在跑的那次调用。到手的那部分文字照样留下。
   *
   * 停在权限确认上时没有请求可打断，那一下按「拒绝」算。
   * 否则停止键亮着却什么都不发生，人只能去点允许或拒绝。
   */
  function interrupt() {
    answerConfirm(false);
    return tauri.interruptAgent();
  }

  /** 撤销一个回滚点。`at` 不给就撤最新那个，返回给人看的那句与成败 */
  async function revertSnapshot(projectId: string, at?: string) {
    if (busy.value) throw new Error(t('agent.err.turnRunning'));
    busy.value = true;
    try {
      return await revertSnapshotCore(projectId, at);
    } finally {
      busy.value = false;
    }
  }

  /**
   * 回滚本身。
   *
   * 不碰 busy：工具在 drive 里跑，那一轮 busy 已经开着，在这儿收尾会把整轮
   * 提前显示成空闲。UI 那条路由 [`revertSnapshot`] 走，补上它缺的那两行。
   *
   * 成败要分开：回滚没做成时把 `ok` 一起带出去，工具那侧不能拿一句说明文字冒充成功。
   */
  async function revertSnapshotCore(
    projectId: string,
    at?: string,
  ): Promise<{ ok: boolean; message: string }> {
    const session = activeSession.value;
    if (!activeSessionId.value || !session)
      return { ok: false, message: revert('noSession') };
    const snaps = session.snapshots;
    if (!snaps.length) return { ok: false, message: revert('noSnapshot') };
    const hit = at ? snaps.find(s => s.at === at) : snaps[snaps.length - 1];
    // 有回滚点却没命中，只能是点了名的那条
    if (!hit) return { ok: false, message: revert('noSuchSnapshot', { at: at! }) };
    const next = await tauri.revertAgentSnapshot(projectId, activeSessionId.value, hit.at);
    activeSession.value = next;
    // 回滚写的是磁盘上的记录，store 里那份已经旧了；重读一遍再叫画布重画
    const projectStore = useProjectStore();
    await projectStore.reloadRecords();
    // 标签表也写回去了，不重读就是旧的，得重进项目才看得见
    await projectStore.reloadConfig();
    projectStore.touchAnnotations();
    await loadSessions(projectId);
    const summary = hit.summary.length > 40 ? `${hit.summary.slice(0, 40)}…` : hit.summary;
    const files = hit.images.map(c => c.filename);
    // 剩几个照后端截完的那份数：撤的是链上第 N 个时，N 及它之后的一起没了
    const left = next.snapshots.length;
    return files.length
      ? {
          ok: true,
          message: revert('doneWithFiles', {
            summary,
            count: files.length,
            list: files.join(LIST_SEP),
            left,
          }),
        }
      : { ok: true, message: revert('done', { summary, count: 0, left }) };
  }

  /**
   * 日志视图的行：工具调用与审计记录按时间合在一起。
   *
   * 工具调用在消息里，审计记录是消息里看不到的事（权限判定、回滚、配置改动）。
   * 两条来源各自有序，这里做一次归并。
   */
  const logRows = computed<AgentLogRow[]>(() => {
    const session = activeSession.value;
    if (!session) return [];
    const rows: AgentLogRow[] = [];
    for (const m of session.messages) {
      if (!m.tool) continue;
      rows.push({
        // 模型给的 tool_use id 天生唯一，同轮几条同名工具也分得开
        uid: `tool:${m.tool.id}`,
        at: m.at,
        source: 'tool',
        kind: m.tool.name,
        target: '',
        detail: m.tool.output,
        ok: m.tool.ok,
      });
    }
    // 审计那份只增不减，同一批的多条共用一个 at，按下标编号才稳得住
    const seen = new Map<string, number>();
    for (const a of session.audit) {
      const base = `audit:${a.at}:${a.kind}:${a.target}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      rows.push({
        uid: `${base}#${n}`,
        at: a.at,
        source: 'audit',
        kind: a.kind,
        target: a.target,
        detail: a.detail,
        ok: a.ok,
      });
    }
    return rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  });

  return {
    panelVisible,
    activeTab,
    config,
    loadConfig,
    tools,
    loadTools,
    saveConfig,
    activeModel,
    upsertModel,
    removeModel,
    setActiveModel,
    patchModel,
    setPermission,
    setRevertSteps,
    lastEdit,
    lastOpenImage,
    pendingConfirm,
    answerConfirm,
    streamingText,
    streamingThinking,
    queue,
    sessions,
    activeSessionId,
    activeSession,
    busy,
    loadSessions,
    selectSession,
    createSession,
    removeSession,
    sendMessage,
    drive,
    interrupt,
    revertSnapshot,
    logRows,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAgentStore, import.meta.hot));
}
