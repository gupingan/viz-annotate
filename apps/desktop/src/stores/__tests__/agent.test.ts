import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession, AgentTurn } from '@viz-annotate/types';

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

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

vi.mock('@/api', () => ({
  tauri: {
    sendMessage: (...a: unknown[]) => sendMessage(...a),
    applyAgentTools: (...a: unknown[]) => applyAgentTools(...a),
    revertAgentSnapshot: (...a: unknown[]) => revertAgentSnapshot(...a),
    interruptAgent: () => interruptAgent(),
    saveAgentSession: (...a: unknown[]) => saveAgentSession(...a),
    appendAgentAudit: (...a: unknown[]) => appendAgentAudit(...a),
    loadAgentSession: (...a: unknown[]) => loadAgentSession(...a),
    listAgentSessions: (...a: unknown[]) => listAgentSessions(...a),
    suggestTitle: (...a: unknown[]) => suggestTitle(...a),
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
    // 问过人的那条必须落盘：saveAgentSession 写的是 meta 与 snapshots，带不出审计
    expect(appendAgentAudit).toHaveBeenCalledWith(
      'p',
      'A',
      [expect.objectContaining({ kind: 'permission', target: 'annotation_remove', ok: true })],
    );
    expect(saveAgentSession).not.toHaveBeenCalled();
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
    expect(done.message).toContain('还剩 0 个');
  });

  it('没有可回滚点时报失败，不能拿一句说明冒充做成', async () => {
    const agent = useAgentStore();
    agent.activeSessionId = 'A';
    agent.activeSession = session('A');

    const done = await agent.revertSnapshot('p');

    expect(done.ok).toBe(false);
    expect(done.message).toContain('还没有可回滚点');
    expect(revertAgentSnapshot).not.toHaveBeenCalled();
  });
});
