import type { Annotation } from './annotation';
import type { AppText } from './error';
import type { LabelDef } from './project';

/**
 * 一条模型配置。
 *
 * `dialect` 是接口方言：`anthropic` 走 Messages，`openai` 走 Chat Completions。
 * Ollama、vLLM 这类本地端点也走 `openai`，靠 `baseUrl` 指过去。
 */
export interface AgentModel {
  /** 稳定标识，`activeModel` 引用的就是它 */
  id: string;
  /** 列表里显示的名字 */
  name: string;
  dialect: string;
  /** 模型 ID，原样存原样发 */
  model: string;
  /** 自部署端点，留空走官方端点 */
  baseUrl: string;
  apiKey: string;
  /** 能不能读图 */
  supportsImages: boolean;
  /**
   * 要不要深度思考。
   *
   * anthropic 方言会把请求参数带上，让模型先想一段；openai 方言没得选，
   * DeepSeek R1 这类自己会想，这里只管要不要把它显示出来。
   */
  thinking: boolean;
  /** 单次回复的输出 token 上限 */
  maxTokens: number;
  /**
   * 要不要把输出上限发出去。
   *
   * 有的端点不收这个参数，有的必须给（Anthropic 官方就是必填）。关掉就一个字不发，
   * 表单里填的值只是留着，随时可以再交上去
   */
  sendMaxTokens: boolean;
  /**
   * 推理力度。空串表示不表态，交给端点自己的默认值。
   *
   * 只有 openai 方言有 `reasoning_effort` 这个请求字段；Anthropic 侧这些模型
   * 只认 thinking，所以那种方言用它下面的 thinking 开关，不给档位。
   */
  effort: string;
}

/** 接口报回来的一条模型清单。厂商给不给输出上限随它，没给就是 null */
export interface ProbedModel {
  /** 模型 ID，与配置里的 model 同一份写法 */
  id: string;
  /** 厂商给的单次输出上限 */
  maxOutputTokens: number | null;
}

/** 接口方言：Anthropic Messages。只有它有 thinking 开关，没有力度档位 */
export const DIALECT_ANTHROPIC = 'anthropic';
/** 接口方言：OpenAI Chat Completions，自部署端点也走它，有 reasoning_effort */
export const DIALECT_OPENAI = 'openai';

/** 可选的推理力度，顺序即界面上的档序 */
export const AGENT_EFFORTS = [
  { value: '', labelKey: 'agent.effort.auto' },
  { value: 'low', labelKey: 'agent.effort.low' },
  { value: 'medium', labelKey: 'agent.effort.medium' },
  { value: 'high', labelKey: 'agent.effort.high' },
] as const;

/**
 * 权限开关。L0 只读类永远放行，不在此列。
 *
 * 开关的含义是「免确认」：关着就每次问，开着才直接做。
 */
export interface AgentPermissions {
  /** L1：增删改标注 */
  editAnnotations: boolean;
  /** L1：增删改标签表 */
  editLabels: boolean;
  /** L1：回滚 Agent 自己改过的标注 */
  revertChanges: boolean;
  /** L2：删除图片与它的标注记录 */
  deleteImages: boolean;
  /** L2：触发云同步推送 */
  pushSync: boolean;
}

/** 权限键。级别表按它取值 */
export type AgentPermissionKey = keyof AgentPermissions;

/**
 * 权限级别。
 *
 * L0 是只读，永远放行，不在开关表里。L1 改标注，L2 动到数据或云端。
 */
export type AgentPermissionLevel = 'L1' | 'L2';

/** 权限矩阵的一行：哪条权限、几级 */
export interface AgentPermissionDef {
  key: AgentPermissionKey;
  level: AgentPermissionLevel;
}

/** 权限矩阵的完整定义，顺序即界面上的行序 */
export const AGENT_PERMISSION_DEFS: readonly AgentPermissionDef[] = [
  { key: 'editAnnotations', level: 'L1' },
  { key: 'editLabels', level: 'L1' },
  { key: 'revertChanges', level: 'L1' },
  { key: 'deleteImages', level: 'L2' },
  { key: 'pushSync', level: 'L2' },
] as const;

/** `config/agent.json`。换台机器仍然成立的那部分 */
export interface AgentConfig {
  version: number;
  models: AgentModel[];
  /** 当前用哪条，空串表示还没选 */
  activeModel: string;
  permissions: AgentPermissions;
  /** 一个会话保留多少个可回滚点，超出的从最老一端丢 */
  revertSteps: number;
  /** agent.json 同步。机器字段，不上云 */
  syncAgent: boolean;
  /** 配置变动后自动推送。机器字段，不上云 */
  autoPushAgent: boolean;
}

/**
 * 一次工具调用的记录。
 *
 * `output` 还是空串表示这条还没跑过，此时 `ok` 不代表结果。
 */
export interface SessionToolCall {
  /** 模型给的 tool_use id，回填 tool_result 时要对上 */
  id: string;
  name: string;
  /** 模型给的入参，形状随工具而变 */
  input: unknown;
  ok: boolean;
  /** 回给模型的那段结果 */
  output: string;
}

/** 会话里的一条消息 */
export interface SessionMessage {
  /** `"user"` | `"assistant"`。工具调用与它的结果都在 assistant 这条上 */
  role: string;
  text: string;
  /** 正文之前想的那段。模型不支持深度思考时留空 */
  thinking: string;
  /** 想了多久，秒。没开深度思考时是 0 */
  thinkingSeconds: number;
  /** 这条消息带了哪几张图，只记文件名 */
  images: string[];
  tool: SessionToolCall | null;
  at: string;
}

/** 一张图在某一步前后的标注，回滚就是把 before 写回去 */
export interface SessionImageChange {
  filename: string;
  before: Annotation[];
  after: Annotation[];
}

/** 标签表在某一步前后的样子。整份存，比算增删改的差量可靠 */
export interface SessionLabelChange {
  before: LabelDef[];
  after: LabelDef[];
}

/**
 * 一个可回滚点，挂在一条用户发言上。
 *
 * 记的是发言之前的状态：点这条发言旁边的回滚，就回到那一刻，
 * 之后所有改动一起退掉。
 */
export interface SessionSnapshot {
  /** 对应的那条用户发言的时间，靠它把回滚按钮挂到气泡上 */
  at: string;
  summary: string;
  images: SessionImageChange[];
  /** 标签表也跟着回滚。没动过就是 null */
  labels: SessionLabelChange | null;
}

/** 一件工具在界面上的说明：名字、干什么、要哪条权限 */
export interface AgentToolInfo {
  name: string;
  description: string;
  /** 需要的权限键。null 表示只读，永远放行 */
  permission: string | null;
}

/** 审计日志里一条记录的种类 */
export type SessionAuditKind = 'permission' | 'revert' | 'config';

/**
 * 审计日志里的一条。
 *
 * 只记消息里看不到的事：权限判定、回滚、配置改动。工具调用本身在
 * `SessionMessage.tool` 里，日志视图按时间把它和这里合并。
 */
export interface SessionAuditEntry {
  at: string;
  kind: SessionAuditKind;
  /** 目标：权限键、回滚点摘要、配置项 */
  target: string;
  /** 后端给的是文案码，前端自己记的已经是译好的字符串 */
  detail: string | AppText;
  ok: boolean;
}

/**
 * 一个 Agent 会话。
 *
 * 单文件放在 `agent-sessions/<projectId>/` 下，一个项目可以有很多个。
 * 这个目录不参与任何同步。
 */
export interface AgentSession {
  version: number;
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: SessionMessage[];
  /** 可回滚点，最新的在最后。长度由 AgentConfig.revertSteps 控住 */
  snapshots: SessionSnapshot[];
  /** 审计记录。工具调用不在这里，看 messages 里的 tool */
  audit: SessionAuditEntry[];
}

/** 会话列表用的摘要。对话本身可以很大，列表不搬它 */
export interface AgentSessionSummary {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  snapshotCount: number;
}

/** 一轮之后前端要接着跑的工具 */
export interface PendingToolCall {
  id: string;
  name: string;
  /** 模型给的入参，形状随工具而变 */
  input: unknown;
  /** 要哪条权限。null 是只读，不用问人 */
  permission: AgentPermissionKey | null;
  /** 这条是不是免确认。只读永远为真 */
  auto: boolean;
}

/** 一轮模型回答的结果：会话，加上还没跑的工具 */
export interface AgentTurn {
  session: AgentSession;
  /** 空数组表示这一轮说完了 */
  toolCalls: PendingToolCall[];
}

/** 前端跑完一件工具报回去的结果 */
export interface ToolOutcome {
  toolUseId: string;
  ok: boolean;
  output: string;
}

/** 一次 Agent 配置同步的结果 */
export interface AgentSyncReport {
  changed: boolean;
  /** 云端被别的设备改过，自动推送没有覆盖 */
  remoteChanged: boolean;
  conflictCopy: string | null;
  message: AppText;
}

/** agent.json 的一个冲突副本 */
export interface AgentConflict {
  name: string;
  provider: string | null;
  createdAtSec: number;
}
