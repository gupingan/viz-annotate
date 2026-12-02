import { invoke } from './invoke';
import type {
  AgentConfig,
  AgentSession,
  AgentSessionSummary,
  AgentToolInfo,
  AgentTurn,
  SessionAuditEntry,
  ToolOutcome,
} from '@viz-annotate/types';

/**
 * agent.json 改动后的自动推送。
 *
 * 写盘就排一次，五秒内连着改只推最后一次。没开那两个开关时命令自己返回，
 * 这里不用替它判断。写在这个模块里，调用方没有机会漏掉。
 */
let autoPushTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleAutoPush() {
  clearTimeout(autoPushTimer);
  autoPushTimer = setTimeout(() => {
    void invoke('sync_auto_push_agent').catch(e => console.error('[agent] 自动推送失败:', e));
  }, 5000);
}

/** agent.json 与本机会话。会话一个字节都不上云 */
const api = {
  loadAgentConfig: () => invoke<AgentConfig>('load_agent_config'),
  /** 全部工具的声明与所需权限，给「工具」页签。声明在后端，界面只读 */
  listAgentTools: () => invoke<AgentToolInfo[]>('agent_list_tools'),
  saveAgentConfig: async (config: AgentConfig) => {
    await invoke('save_agent_config', { config });
    scheduleAutoPush();
  },

  listAgentSessions: (projectId: string) =>
    invoke<AgentSessionSummary[]>('list_agent_sessions', { projectId }),
  createAgentSession: (projectId: string, title: string) =>
    invoke<AgentSession>('create_agent_session', { projectId, title }),
  loadAgentSession: (projectId: string, sessionId: string) =>
    invoke<AgentSession>('load_agent_session', { projectId, sessionId }),
  saveAgentSession: (session: AgentSession) => invoke('save_agent_session', { session }),
  /**
   * 追加审计记录。
   *
   * `save_agent_session` 带不出审计：那份是只增不减的流水，单独一份文件。
   * 前端自己记的权限判定必须走这儿，否则重开会话就看不见。
   */
  appendAgentAudit: (projectId: string, sessionId: string, entries: SessionAuditEntry[]) =>
    invoke('agent_append_audit', { projectId, sessionId, entries }),
  deleteAgentSession: (projectId: string, sessionId: string) =>
    invoke('delete_agent_session', { projectId, sessionId }),
  /** 撤销一个回滚点，返回撤销后的会话 */
  revertAgentSnapshot: (projectId: string, sessionId: string, at: string) =>
    invoke<AgentSession>('revert_agent_snapshot', { projectId, sessionId, at }),

  /**
   * 发一轮消息给模型，返回写好回答的会话。
   *
   * 用户那条由后端先落盘，网络挂了也不会丢。
   */
  sendAgentMessage: (projectId: string, sessionId: string, text: string, images: string[]) =>
    invoke<AgentTurn>('agent_send_message', { projectId, sessionId, text, images }),

  /** 把一轮里全部工具结果回填进会话，再跑下一轮 */
  applyAgentTools: (projectId: string, sessionId: string, outcomes: ToolOutcome[]) =>
    invoke<AgentTurn>('agent_apply_tools', { projectId, sessionId, outcomes }),

  /** 打断正在跑的那次调用 */
  interruptAgent: () => invoke('agent_interrupt'),

  /** 让模型给一句话起个短标题，只作显示名。失败返回空串 */
  suggestSessionTitle: (text: string) => invoke<string>('agent_suggest_title', { text }),
};

export default api;
