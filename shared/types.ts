export type AgentId = 'claude' | 'agy' | 'codex';

export type AutomationMode = 'semi-auto' | 'safe';

export type SessionMode = 'debate' | 'build';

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

export interface AppConfig {
  agents: Record<AgentId, AgentConfig>;
  rolePresets: RolePreset[];
  recentProjects: string[];
  defaultDebateRounds: number;
  maxAutoRetries: number;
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
  roleLabel: string;
  content: string;
  status: 'streaming' | 'done' | 'error' | 'aborted';
  ultraBoost?: boolean;
  activities?: ActivityItem[];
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
  tasksDone: number;
  tasksTotal: number;
}

export type SSEEvent =
  | { type: 'connected'; sessionId: string }
  | { type: 'session_updated'; session: SessionState }
  | { type: 'turn_started'; sessionId: string; turn: DebateTurn }
  | { type: 'turn_delta'; sessionId: string; turnId: string; chunk: string }
  | { type: 'turn_activity'; sessionId: string; turnId: string; item: ActivityItem }
  | { type: 'turn_completed'; sessionId: string; turn: DebateTurn }
  | { type: 'build_attempt_updated'; sessionId: string; attempt: BuildAttempt }
  | { type: 'build_worker_delta'; sessionId: string; attemptId: string; chunk: string }
  | { type: 'build_reviewer_delta'; sessionId: string; attemptId: string; chunk: string }
  | { type: 'build_activity'; sessionId: string; attemptId: string; item: ActivityItem }
  | { type: 'status'; sessionId: string; message: string }
  | { type: 'error'; sessionId: string; message: string };
