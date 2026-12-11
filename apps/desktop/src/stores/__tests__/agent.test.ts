import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession, AgentTurn } from '@viz-annotate/types';
import { out, revert } from '@/lib/agentCopy';

/**
 * 一轮对话认的是发起它的那个会话。人中途切走时，工具结果仍要回到原会话，
 * 界面则不该被那一轮的结果盖掉。
 */
const sendMessage = vi.fn();
const applyAgentTools = vi.fn();
const revertAgentSnapshot = vi.fn();
const interruptAgent = vi.fn(async () => {});
const saveAgentSession = vi.fn(async () => {});
const loadAgentSession = vi.fn();
const listAgentSessions = vi.fn(async () => []);
const suggestTitle = vi.fn(async () => '');
const deleteAgentSession = vi.fn(async () => {});
const appendAgentAudit = vi.fn(async () => {});
const saveAgentConfig = vi.fn(async () => {});
const loadAgentConfig = vi.fn(() => ({
  version: 1,
  models: [],
  activeModel: '',
  permissions: {
    editAnnotations: false,
    editLabels: false,
    revertChanges: false,
    deleteImages: false,
    pushSync: false,
  },
  revertSteps: 20,
  syncAgent: false,
  autoPushAgent: true,
}));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

vi.mock('@/api', () => ({
  tauri: {
    saveAgentConfig: (...a: unknown[]) => saveAgentConfig(...a),
    loadAgentConfig: () => loadAgentConfig(),
    listAgentTools: vi.fn(async () => []),
    sendAgentMessage: (...a: unknown[]) => sendMessage(...a),
    applyAgentTools: (...a: unknown[]) => applyAgentTools(...a),
    revertAgentSnapshot: (...a: unknown[]) => revertAgentSnapshot(...a),
    interruptAgent: () => interruptAgent(),
    saveAgentSession: (...a: unknown[]) => saveAgentSession(...a),
    appendAgentAudit: (...a: unknown[]) => appendAgentAudit(...a),
    loadAgentSession: (...a: unknown[]) => loadAgentSession(...a),
    listAgentSessions: (...a: unknown[]) => listAgentSessions(...a),
    suggestSessionTitle: (...a: unknown[]) => suggestTitle(...a),
    deleteAgentSession: (...a: unknown[]) => deleteAgentSession(...a),
  },
}));

const projectStore = {
  images: ['a.jpg'],
  currentImageIndex: 0,
  records: [
    {
      imageFilename: 'a.jpg',
      imageWidth: 10,
      imageHeight: 10,
      annotations: [
        { id: 'x1', annotationType: 'point', labelId: 'l1', points: [{ x: 1, y: 2 }], locked: false },
      ],
    },
  ],
  labels: [{ id: 'l1', name: 'person', color: '#f00' }],
  selectedAnnotations: [],
  // 工具层真会调这几个方法，缺了就是 TypeError，测不出「跑成功」那条路径
  updateAnnotationAt: vi.fn(),
  addAnnotationAt: vi.fn(),
  deleteAnnotationAt: vi.fn(() => true),
  renameLabel: vi.fn(async () => {}),
  updateLabelPoseDefs: vi.fn(),
  reloadRecords: vi.fn(async () => {}),
  reloadConfig: vi.fn(async () => {}),
  touchAnnotations: vi.fn(),
};
vi.mock('@/stores/project', () => ({ useProjectStore: () => projectStore }));

const { useAgentStore } = await import('../agent');

function session(id: string, over: Partial<AgentSession> = {}): AgentSession {
  return {
    version: 1,
    id,
    projectId: 'p',
    title: '有标题',
    createdAt: '',
    updatedAt: '',
    messages: [],
    snapshots: [],
    audit: [],
    ...over,
  };
}

function turn(s: AgentSession, calls: AgentTurn['toolCalls'] = []): AgentTurn {
  return { session: s, toolCalls: calls };
}

const READ_CALL = {
  id: 't1',
  name: 'annotation_read',
  input: {},
  permission: null,
  auto: true,
};

describe('agent store：一轮对话的归属', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    listAgentSessions.mockResolvedValue([]);
    suggestTitle.mockResolvedValue('');
    // 轮后重读要拿到东西：给回同 id 的空会话，够 store 判「还是这一条」
    loadAgentSession.mockImplementation(async (_p: string, id: string) => session(id));
  });

  it('中途切会话，工具结果仍写回发起那轮，界面不被盖掉', async () => {
    const agent = useAgentStore();
    const a = session('A');
    const b = session('B');
    agent.activeSessionId = 'A';
    agent.activeSession = a;

    sendMessage.mockResolvedValue(turn(a, [READ_CALL]));
    // 列表里两个都在，否则 loadSessions 会按「选中项不在这个项目里」清掉它
    listAgentSessions.mockResolvedValue([
      { id: 'A', projectId: 'p', title: '', createdAt: '', updatedAt: '', messageCount: 1, snapshotCount: 0 },
      { id: 'B', projectId: 'p', title: '', createdAt: '', updatedAt: '', messageCount: 0, snapshotCount: 0 },
    ]);
    applyAgentTools.mockImplementation(async () => {
      // 模拟人在这一轮里切到了另一个会话
      agent.activeSessionId = 'B';
      agent.activeSession = b;
      return turn(a);
    });

    await agent.sendMessage('p', '读一下', []);

    expect(applyAgentTools.mock.calls[0][1]).toBe('A');
    expect(agent.activeSession?.id).toBe('B');
  });

  it('忙时不许换会话、删当前会话、新建、回滚', async () => {
    const agent = useAgentStore();
    agent.activeSessionId = 'A';
    agent.activeSession = session('A');
    agent.busy = true;

    await expect(agent.selectSession('p', 'B')).rejects.toThrow();
    await expect(agent.removeSession('p', 'A')).rejects.toThrow();
    await expect(agent.createSession('p', '')).rejects.toThrow();
    await expect(agent.revertSnapshot('p')).rejects.toThrow();
    expect(deleteAgentSession).not.toHaveBeenCalled();
    // 删别的会话不受影响
    await agent.removeSession('p', 'B');
    expect(deleteAgentSession).toHaveBeenCalledWith('p', 'B');
  });

  it('确认条挂着时点停止＝拒绝这一步，不会卡住', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;

    sendMessage.mockResolvedValue(
      turn(a, [{ ...READ_CALL, name: 'annotation_remove', auto: false, permission: 'editAnnotations' }]),
    );
    applyAgentTools.mockResolvedValue(turn(a));

    const running = agent.sendMessage('p', '删掉它', []);
    await vi.waitFor(() => expect(agent.pendingConfirm).not.toBeNull());

    agent.interrupt();
    await running;

    expect(agent.pendingConfirm).toBeNull();
    expect(interruptAgent).toHaveBeenCalled();
    const outcomes = applyAgentTools.mock.calls[0][2] as { ok: boolean }[];
    expect(outcomes[0].ok).toBe(false);
    // 问过人的那条必须落盘：saveAgentSession 写的是 meta 与 snapshots，带不出审计。
    // 记的是「放行过哪类改动」，不是每条调用一行
    expect(appendAgentAudit).toHaveBeenCalledWith(
      'p',
      'A',
      [expect.objectContaining({ kind: 'permission', target: 'editAnnotations', ok: true })],
    );
    expect(saveAgentSession).not.toHaveBeenCalled();
  });

  it('一轮里三条同权限调用只问一次，放行后三条都跑', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;

    const patch = (id: string) => ({
      id,
      name: 'annotation_patch',
      // 夹具里那条标注是 x1，标签 l1：改动要落在真实存在的字段上才跑得出 ok
      input: { id: 'x1', expect: { label_id: 'l1' }, set: { locked: true } },
      permission: 'editAnnotations',
      auto: false,
    });
    sendMessage.mockResolvedValue(turn(a, [patch('c1'), patch('c2'), patch('c3')]));
    applyAgentTools.mockResolvedValue(turn(a));

    const running = agent.sendMessage('p', '选中的都改成 bus', []);
    await vi.waitFor(() => expect(agent.pendingConfirm).not.toBeNull());

    // 一次问完一批：弹层里是三条。真要弹三次，下面这一下 answerConfirm 之后
    // 第二轮第三轮还在等人，await running 就挂住了
    expect(agent.pendingConfirm?.names).toEqual([
      'annotation_patch',
      'annotation_patch',
      'annotation_patch',
    ]);

    agent.answerConfirm(true);
    await running;

    const outcomes = applyAgentTools.mock.calls[0][2] as { ok: boolean }[];
    expect(outcomes).toHaveLength(3);
    expect(outcomes.every(o => o.ok)).toBe(true);
  });

  it('锁着的标注改不了内容，只改得动锁定本身', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;
    const ann = projectStore.records[0].annotations[0];
    ann.locked = true;

    const patch = (callId: string, set: Record<string, unknown>) => ({
      id: callId,
      name: 'annotation_patch',
      input: { id: 'x1', expect: {}, set },
      permission: 'editAnnotations',
      auto: true,
    });
    sendMessage.mockResolvedValue(
      turn(a, [patch('c1', { label_id: 'l2' }), patch('c2', { locked: false })]),
    );
    applyAgentTools.mockResolvedValue(turn(a));

    try {
      await agent.sendMessage('p', '换成 bus 再解锁', []);
      const outcomes = applyAgentTools.mock.calls[0][2] as { ok: boolean; output: string }[];
      expect(outcomes[0].ok).toBe(false);
      expect(outcomes[0].output).toBe(
        out('lockedFields', {
          id: 'x1',
          image: 'a.jpg',
          allowed: 'locked, hidden',
          refused: 'label_id',
        }),
      );
      // 只动 locked 这一态，不算改内容
      expect(outcomes[1].ok).toBe(true);
    } finally {
      ann.locked = false;
    }
  });

  it('本轮放行过的权限，后面几轮同类改动不再问；没放行过的才问', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;

    const patch = (id: string, permission = 'editAnnotations') => ({
      id,
      name: permission === 'editAnnotations' ? 'annotation_patch' : 'label_rename',
      input:
        permission === 'editAnnotations'
          ? { id: 'x1', expect: {}, set: { locked: true } }
          : { id: 'l1', name: '人' },
      permission,
      auto: false,
    });
    sendMessage.mockResolvedValue(turn(a, [patch('c1')]));
    applyAgentTools
      // 第二轮里同权限那条不该再问，只有 editLabels 要问
      .mockResolvedValueOnce(turn(a, [patch('c2'), patch('c3', 'editLabels')]))
      .mockResolvedValueOnce(turn(a));

    const running = agent.sendMessage('p', '改名再改框', []);
    await vi.waitFor(() => expect(agent.pendingConfirm).not.toBeNull());
    expect(agent.pendingConfirm?.names).toEqual(['annotation_patch']);
    agent.answerConfirm(true);

    await vi.waitFor(() => expect(agent.pendingConfirm).not.toBeNull());
    expect(agent.pendingConfirm?.names).toEqual(['label_rename']);
    agent.answerConfirm(true);

    await running;
    expect(applyAgentTools).toHaveBeenCalledTimes(2);
    // 审计按权限归并：两批各一行
    const targets = appendAgentAudit.mock.calls.map(c => (c[2] as { target: string }[])[0].target);
    expect(targets).toEqual(['editAnnotations', 'editLabels']);
  });

  it('异步工具抛错只算这一条失败，整轮不中断', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;
    listAgentSessions.mockResolvedValue([
      { id: 'A', projectId: 'p', title: '', createdAt: '', updatedAt: '', messageCount: 1, snapshotCount: 0 },
    ]);

    // label_rename 是 async：runToolCall 里少一个 await，报错就穿过那层 catch，
    // 整轮连同已经算好的工具结果一起丢掉
    sendMessage.mockResolvedValue(
      turn(a, [
        {
          id: 'bad',
          name: 'label_rename',
          input: { id: 'nope', name: 'x' },
          permission: 'editLabels',
          auto: true,
        },
      ]),
    );
    applyAgentTools.mockResolvedValue(turn(a));

    await agent.sendMessage('p', '改个不存在的标签', []);

    expect(applyAgentTools).toHaveBeenCalledTimes(1);
    const outcomes = applyAgentTools.mock.calls[0][2] as { toolUseId: string; ok: boolean }[];
    expect(outcomes.map(o => [o.toolUseId, o.ok])).toEqual([['bad', false]]);
  });

  it('这一轮抛错，排队的句子照样接着发；它自己再失败就退回队列', async () => {
    const agent = useAgentStore();
    const a = session('A');
    agent.activeSessionId = 'A';
    agent.activeSession = a;
    listAgentSessions.mockResolvedValue([
      { id: 'A', projectId: 'p', title: '', createdAt: '', updatedAt: '', messageCount: 1, snapshotCount: 0 },
    ]);
    applyAgentTools.mockResolvedValue(turn(a));
    sendMessage
      .mockRejectedValueOnce(new Error('网络断了'))
      .mockRejectedValueOnce(new Error('还是断了'));

    const first = agent.sendMessage('p', '第一句', []);
    // 先把断言挂上，否则 rejection 在挂 handler 之前就到了，会被当成未处理
    const settled = expect(first).rejects.toThrow('网络断了');
    await agent.sendMessage('p', '第二句', []);
    await settled;

    // 抛错那轮之后队列不能烂在那儿等下一句来带：第二句要自己发出去
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(sendMessage.mock.calls[0][2]).toBe('第一句');
    expect(sendMessage.mock.calls[1][2]).toBe('第二句');
    // 自动接着发的那条没人 await，失败要退回队列，别静默吞掉
    await vi.waitFor(() => expect(agent.queue).toEqual([{ text: '第二句', images: [] }]));
  });

  it('回滚剩余数照后端截完的那份算，撤最早那个就剩 0', async () => {
    const agent = useAgentStore();
    const snaps = ['t0', 't1', 't2'].map(at => ({
      at,
      summary: `第 ${at} 步`,
      images: [],
      labels: null,
    }));
    agent.activeSessionId = 'A';
    agent.activeSession = session('A', { snapshots: snaps });
    revertAgentSnapshot.mockResolvedValue(session('A', { snapshots: [] }));

    const done = await agent.revertSnapshot('p', 't0');

    expect(done.ok).toBe(true);
    expect(done.message).toContain(
      revert('done', { summary: '第 t0 步', count: 0, left: 0 }),
    );
  });

  it('没有可回滚点时报失败，不能拿一句说明冒充做成', async () => {
    const agent = useAgentStore();
    agent.activeSessionId = 'A';
    agent.activeSession = session('A');

    const done = await agent.revertSnapshot('p');

    expect(done.ok).toBe(false);
    expect(done.message).toBe(revert('noSnapshot'));
    expect(revertAgentSnapshot).not.toHaveBeenCalled();
  });

  it('日志行身份稳定：同轮多条同名工具不撞车，新记录进来也不改旧行的 uid', () => {
    const agent = useAgentStore();
    const at = '2026-12-01T00:00:00Z';
    const tool = (id: string) => ({
      role: 'assistant',
      text: '',
      thinking: '',
      thinkingSeconds: 0,
      images: [],
      at,
      tool: { id, name: 'annotation_patch', input: {}, ok: true, output: '改好了' },
    });
    agent.activeSession = session('A', {
      messages: [tool('t1'), tool('t2'), tool('t3')],
      audit: [
        { at, kind: 'permission', target: 'editAnnotations', detail: '问过', ok: true },
        { at, kind: 'permission', target: 'editLabels', detail: '问过', ok: true },
        // 同时间、同种类、同目标，也要分得开
        { at, kind: 'permission', target: 'editLabels', detail: '问过', ok: true },
      ],
    });

    const uids = agent.logRows.map(r => r.uid);
    expect(new Set(uids).size).toBe(uids.length);

    agent.activeSession = {
      ...agent.activeSession!,
      messages: [...agent.activeSession!.messages, tool('t4')],
    };
    // 末尾追加新行不改旧行的 uid，详情栏才不会悄悄换内容
    expect(agent.logRows.find(r => r.uid === 'tool:t2')?.uid).toBe('tool:t2');
  });

  it('配置写盘失败要回滚，界面不能停在拨过去却没用上的位置', async () => {
    const agent = useAgentStore();
    agent.config = {
      version: 1,
      models: [],
      activeModel: '',
      permissions: {
        editAnnotations: false,
        editLabels: false,
        revertChanges: false,
        deleteImages: false,
        pushSync: false,
      },
      revertSteps: 20,
      syncAgent: false,
      autoPushAgent: true,
    };
    saveAgentConfig.mockRejectedValueOnce(new Error('磁盘只读'));

    await expect(agent.setPermission('editAnnotations', true)).rejects.toThrow('磁盘只读');
    // 乐观赋值之后失败要读回盘上的真值
    expect(agent.config.permissions.editAnnotations).toBe(false);
    // 回滚那份本身不该再抛
    expect(loadAgentConfig).toHaveBeenCalled();
  });


  it('头部就地改力度只动那一个字段，别的保持原样', async () => {
    const agent = useAgentStore();
    const model = {
      id: 'm1',
      name: '本地千问',
      dialect: 'openai',
      model: 'qwen',
      baseUrl: '',
      apiKey: 'sk-keep',
      supportsImages: true,
      thinking: false,
      maxTokens: 8192,
      effort: '',
    };
    agent.config = {
      version: 1,
      models: [model],
      activeModel: 'm1',
      permissions: {
        editAnnotations: false,
        editLabels: false,
        revertChanges: false,
        deleteImages: false,
        pushSync: false,
      },
      revertSteps: 20,
      syncAgent: false,
      autoPushAgent: true,
    };

    await agent.patchModel('m1', { effort: 'high' });

    const saved = agent.config.models[0];
    expect(saved.effort).toBe('high');
    // 密钥、名字、上限都不该被这一下带走
    expect(saved.apiKey).toBe('sk-keep');
    expect(saved.name).toBe('本地千问');
    expect(saved.maxTokens).toBe(8192);
    expect(saveAgentConfig).toHaveBeenCalled();
  });
});
