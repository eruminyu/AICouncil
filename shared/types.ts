export type AgentId = 'claude' | 'agy' | 'codex';

export type AutomationMode = 'semi-auto' | 'safe';

export type SessionMode = 'relay' | 'debate' | 'build';

export type RelayPermissionMode = 'write' | 'read-only';

export interface RelaySlot {
  id: string;
  agentId: AgentId;
  name: string;
  rolePrompt: string;
  permissionMode: RelayPermissionMode;
  enabled: boolean;
  modelOverride?: string;
  effortOverride?: string;
}

export interface TurnUsage {
  agentId: AgentId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd?: number;
  isLive?: boolean;
  rateLimited?: boolean;
  rateLimitMessage?: string;
}

export interface RelayTurn {
  id: string;
  turnNumber: number;
  kind: 'agent' | 'user';
  slotId?: string;
  slotName: string;
  agentId?: AgentId;
  model?: string;
  permissionMode?: RelayPermissionMode;
  content: string;
  handoffSummary?: string;
  nextSlotName?: string;
  status: 'streaming' | 'done' | 'error' | 'aborted';
  ultraBoost?: boolean;
  activities?: ActivityItem[];
  usage?: TurnUsage;
  diffFiles?: DiffFileSummary[];
  diffText?: string;
  snapshotId?: string;
  durationMs?: number;
  error?: string;
  createdAt: string;
}

export interface AgentConfig {
  id: AgentId;
  name: string;
  enabled: boolean;
  optional?: boolean;
  model: string;
  effort: string;
  extraArgs?: string[];
}

export interface AgentHealth {
  id: AgentId;
  name: string;
  installed: boolean;
  binaryPath: string | null;
  enabled: boolean;
  model: string;
  effort: string;
}

export interface ModelOption {
  id: string;
  label: string;
  group?: string;
  efforts?: string[];
}

export type AgentModelsMap = Record<AgentId, ModelOption[]>;

export interface RolePreset {
  id: string;
  name: string;
  description: string;
  proposerLabel: string;
  proposerPrompt: string;
  criticLabel: string;
  criticPrompt: string;
  workerPrompt: string;
  reviewerPrompt: string;
}

export interface RemoteAccessConfig {
  enabled: boolean;
  host: string;
  token: string;
}

export interface AppConfig {
  agents: Record<AgentId, AgentConfig>;
  rolePresets: RolePreset[];
  recentProjects: string[];
  defaultDebateRounds: number;
  maxAutoRetries: number;
  remoteAccess?: RemoteAccessConfig;
}

export interface FileNode {
  name: string;
  path: string; // relative posix path
  type: 'file' | 'dir';
  size?: number;
  children?: FileNode[];
}

export interface ProjectInfo {
  rootPath: string;
  name: string;
  isGitRepo: boolean;
  gitBranch?: string;
}

export interface ActivityItem {
  time: string;
  kind: 'info' | 'thinking' | 'tool' | 'text' | 'warn';
  text: string;
}

export interface DebateTurn {
  id: string;
  round: number;
  slot: 'A' | 'B' | 'C' | 'user' | 'summary';
  agentId?: AgentId;
  model?: string;
  roleLabel: string;
  content: string;
  status: 'streaming' | 'done' | 'error' | 'aborted';
  ultraBoost?: boolean;
  activities?: ActivityItem[];
  usage?: TurnUsage;
  durationMs?: number;
  error?: string;
  createdAt: string;
}

export interface TaskItem {
  id: string;
  title: string;
  doneCriteria: string;
  completed: boolean;
  status: 'pending' | 'working' | 'reviewing' | 'revising' | 'passed' | 'blocked';
}

export interface ReviewIssue {
  severity: 'critical' | 'major' | 'minor';
  file: string;
  problem: string;
  fixHint: string;
}

export interface ReviewVerdict {
  verdict: 'PASS' | 'MINOR_FIX' | 'BLOCKER';
  summary: string;
  specAlignment: 'ALIGNED' | 'PARTIAL' | 'DRIFT';
  issues: ReviewIssue[];
  rawText?: string;
}

export interface DiffFileSummary {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
}

export interface BuildAttempt {
  id: string;
  taskId: string;
  taskTitle: string;
  attempt: number;
  workerAgentId: AgentId;
  reviewerAgentId: AgentId;
  workerOutput: string;
  verifyCommand?: string;
  verifyExitCode?: number;
  verifyOutput?: string;
  diffFiles: DiffFileSummary[];
  diffText: string;
  verdict?: ReviewVerdict;
  status: 'working' | 'verifying' | 'reviewing' | 'waiting_gate' | 'passed' | 'revising' | 'blocked' | 'error' | 'aborted';
  ultraBoost?: boolean;
  activities?: ActivityItem[];
  workerUsage?: TurnUsage;
  reviewerUsage?: TurnUsage;
  gateReason?: string;
  error?: string;
  snapshotId?: string;
  createdAt: string;
  durationMs?: number;
}

export interface SessionState {
  id: string;
  title: string;
  projectPath: string;
  isGitRepo: boolean;
  mode: SessionMode;
  automationMode: AutomationMode;
  rolePresetId: string;
  agentA: AgentId;
  agentB: AgentId;
  workerAgent: AgentId;
  reviewerAgent: AgentId;
  agenda: string;
  pinnedFiles: string[];
  verifyCommand: string;
  semiAutoRounds: number;
  maxRetries: number;
  currentRound: number;
  runStatus: 'idle' | 'running' | 'paused_gate' | 'completed' | 'error';
  gateMessage?: string;
  turns: DebateTurn[];
  specMarkdown: string;
  tasksMarkdown: string;
  tasks: TaskItem[];
  buildAttempts: BuildAttempt[];
  activeTaskId?: string;
  // Flexible Multi-Agent Handoff Relay state
  relaySlots?: RelaySlot[];
  relayNextIndex?: number;
  relayTurns?: RelayTurn[];
  handoffMarkdown?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  mode: SessionMode;
  runStatus: SessionState['runStatus'];
  updatedAt: string;
  turnCount: number;
  relayTurnCount?: number;
  tasksDone: number;
  tasksTotal: number;
}

export type SSEEvent =
  | { type: 'connected'; sessionId: string }
  | { type: 'session_updated'; session: SessionState }
  | { type: 'turn_started'; sessionId: string; turn: DebateTurn }
  | { type: 'turn_delta'; sessionId: string; turnId: string; chunk: string }
  | { type: 'turn_activity'; sessionId: string; turnId: string; item: ActivityItem }
  | { type: 'turn_usage'; sessionId: string; turnId: string; usage: TurnUsage }
  | { type: 'turn_completed'; sessionId: string; turn: DebateTurn }
  | { type: 'relay_turn_started'; sessionId: string; turn: RelayTurn }
  | { type: 'relay_turn_delta'; sessionId: string; turnId: string; chunk: string }
  | { type: 'relay_turn_activity'; sessionId: string; turnId: string; item: ActivityItem }
  | { type: 'relay_turn_usage'; sessionId: string; turnId: string; usage: TurnUsage }
  | { type: 'relay_turn_completed'; sessionId: string; turn: RelayTurn }
  | { type: 'build_attempt_updated'; sessionId: string; attempt: BuildAttempt }
  | { type: 'build_worker_delta'; sessionId: string; attemptId: string; chunk: string }
  | { type: 'build_reviewer_delta'; sessionId: string; attemptId: string; chunk: string }
  | { type: 'build_activity'; sessionId: string; attemptId: string; item: ActivityItem }
  | { type: 'build_usage'; sessionId: string; attemptId: string; role: 'worker' | 'reviewer'; usage: TurnUsage }
  | { type: 'status'; sessionId: string; message: string }
  | { type: 'error'; sessionId: string; message: string };

// ─────────────────────────────────────────────────────────────────────────────
// Remote Access, Host Shell Console & Slash Command Types
// ─────────────────────────────────────────────────────────────────────────────

export type HostShellKind = 'powershell' | 'cmd' | 'bash' | 'sh';

export interface SlashCommandDef {
  command: string; // e.g. '/plan', '/boost', '/ps', '/my-skill'
  label: string;
  description: string;
  category: 'workflow' | 'action' | 'shell' | 'skill';
  source?: string; // e.g. 'builtin', 'project:.claude', 'global:agy'
  argHint?: string; // e.g. '[추가 지시]', '<명령어>'
  modes?: SessionMode[]; // omit = all modes
  ultraBoost?: boolean;
  promptTemplate?: string; // prepended / injected directive when sent to agent
}

export interface TailscalePeer {
  id: string;
  hostName: string;
  shortName: string;
  dnsName: string;
  ip: string;
  os: string;
  online: boolean;
}

export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  backendState: string;
  binaryPath: string | null;
  selfHostName: string;
  selfDnsName: string;
  selfIp: string | null;
  selfIps: string[];
  selfOs: string;
  peers: TailscalePeer[];
  error?: string;
}

export interface RemoteAccessInfo {
  host: string;
  port: number;
  platform: string;
  hostname: string;
  username: string;
  remoteMode: 'local-only' | 'tailscale' | 'all-interfaces';
  remoteEnabled: boolean;
  tailscaleBound: boolean;
  tailscaleBindIp: string | null;
  requiresAuth: boolean;
  authenticated: boolean;
  token?: string;
  tailscaleUrls: string[];
  lanUrls: string[];
  sshTunnelCommand: string;
  tailscaleServeCommand: string;
  tailscale: TailscaleStatus;
}

export interface DirEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

export interface BrowseDirResult {
  platform: string;
  currentPath: string;
  parentPath: string | null;
  homePath: string;
  entries: DirEntry[];
  isRoot?: boolean;
}


// ─────────────────────────────────────────────────────────────────────────────
// Real-Time Per-Model Usage Tracking & Dashboard Types
// ─────────────────────────────────────────────────────────────────────────────

export interface UsageRecord {
  id: string;
  timestamp: string;
  agentId: AgentId;
  model: string;
  mode: SessionMode;
  sessionId?: string;
  projectName?: string;
  slotLabel?: string;
  ultraBoost?: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd?: number;
  durationMs: number;
  status: 'done' | 'error' | 'aborted';
  rateLimited?: boolean;
  rateLimitMessage?: string;
}

export interface ActiveUsageRun {
  runId: string;
  startedAt: string;
  agentId: AgentId;
  model: string;
  mode: SessionMode;
  projectName?: string;
  slotLabel?: string;
  ultraBoost?: boolean;
  usage: TurnUsage;
}

export interface ModelUsageBucket {
  agentId: AgentId;
  model: string;
  turns: number;
  errorTurns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd: number;
  totalDurationMs: number;
  avgDurationMs: number;
  lastUsedAt: string;
  rateLimitedAt?: string;
  rateLimitMessage?: string;
}

export interface AgentUsageBucket {
  agentId: AgentId;
  turns: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  costUsd: number;
}

export interface UsageTimeframeSummary {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd: number;
  totalDurationMs: number;
  byModel: ModelUsageBucket[];
  byAgent: AgentUsageBucket[];
}

export interface RateLimitAlert {
  agentId: AgentId;
  model: string;
  timestamp: string;
  message: string;
}

export interface ClaudeLocalModelStat {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface ClaudeLocalStatsSummary {
  lastComputedDate?: string;
  totalSessions?: number;
  totalMessages?: number;
  models: ClaudeLocalModelStat[];
}

export interface UsageSnapshot {
  updatedAt: string;
  activeRuns: ActiveUsageRun[];
  today: UsageTimeframeSummary;
  week: UsageTimeframeSummary;
  all: UsageTimeframeSummary;
  recentRuns: UsageRecord[];
  rateLimitAlerts: RateLimitAlert[];
  claudeLocalCache?: ClaudeLocalStatsSummary;
}
