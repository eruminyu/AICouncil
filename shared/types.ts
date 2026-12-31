export type AgentId = 'claude' | 'agy' | 'codex';

export type AutomationMode = 'semi-auto' | 'safe';

// 'debate'는 회의(council)로 교체된 예전 초안↔반박 방식이다. 예전 세션 파일을 읽기 전용으로
// 열 수 있어야 해서 값만 남겨 두었고, 새로 실행되는 경로는 없다.
export type SessionMode = 'relay' | 'debate' | 'build' | 'council';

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
  council?: CouncilDefaults;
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
  // 사회자 진행형 회의 상태. 회의를 한 번도 열지 않은 세션에는 없다.
  council?: CouncilState;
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
  councilPhase?: CouncilPhase;
  councilKind?: CouncilKind;
}

export type SSEEvent =
  | { type: 'connected'; sessionId: string }
  | { type: 'session_updated'; session: SessionState }
  // 회의 상태는 세션 전체보다 훨씬 작아서 따로 보낸다(릴레이 기록이 큰 세션은 수 MB가 된다).
  | { type: 'council_updated'; sessionId: string; council: CouncilState; runStatus: SessionState['runStatus']; gateMessage?: string }
  | { type: 'council_activity'; sessionId: string; actorId: string; item: ActivityItem }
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
// Council (사회자 진행형 회의) Types
//
// 예전 토론은 발언 전문을 매 턴 다시 넣는 방식이라 회차가 늘수록 주제가 커졌다.
// 회의는 대화 전문 대신 아래 구조화된 상태(목적서 · 쟁점 장부)를 기준으로 진행한다.
// 진행 순서 · 상한 · 종료 조건은 코드가 갖고, AI는 각 단계의 내용만 채운다.
// ─────────────────────────────────────────────────────────────────────────────

// review: 이미 있는 문서 · 계획이 맞는지 점검 / discuss: 아이디어 제출과 선택지 비교
export type CouncilKind = 'review' | 'discuss';

export type CouncilPhase =
  | 'idle'
  | 'briefing' // 사회자가 목적서 작성 중
  | 'awaiting_brief' // 목적서 확인 대기 (사용자 게이트)
  | 'reviewing' // 참석자 각자 검토(또는 아이디어 제출) 중
  | 'triaging' // 사회자가 쟁점 정리 중
  | 'discussing' // 쟁점별 짧은 문답 중
  | 'concluding' // 사회자가 결론 작성 중
  | 'done'
  | 'error'
  | 'aborted';

export type CouncilSeverity = 'blocker' | 'major' | 'minor';

// 사용자가 중간에 확인하는 세 시점의 문서. 그 시점의 내용으로 고정한 사본을 남긴다.
export type CouncilCheckpoint = 'plan' | 'midpoint' | 'final';

export interface GlossaryEntry {
  term: string;
  plain: string;
}

export interface CouncilLimits {
  maxFindingsPerParticipant: number;
  maxDiscussIssues: number;
  maxExchangesPerIssue: number;
  maxReplyChars: number;
  reviewTimeoutSec: number;
  shortTimeoutSec: number;
  moderatorTimeoutSec: number;
}

// ── 회의에 쓸 모델과 추론 강도 ──
// 회의는 "어떤 모델로, 어느 깊이로" 돌릴지를 사용자가 정한 뒤에만 시작한다.
// 정하지 않고 시작하면 도구마다 제 기본 모델로 돌아서, 사용량과 답의 깊이가 사용자가 모르는 사이에 정해진다.

/** 추론 강도. 도구 · 모델마다 받는 범위가 달라서, 고른 값을 받지 않는 모델은 가장 가까운 낮은 값으로 맞춘다. */
export type CouncilEffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** 설정에 저장해 두는 모델 조합. 회의를 시작할 때 이름으로 고른다. */
export interface CouncilLineupPreset {
  id: string; // 명령줄에서 부르는 이름(영문 소문자 · 숫자 · -)
  label: string; // 사용자에게 보이는 이름
  description?: string;
  // 도구별 모델. 빠진 도구는 설정에 정해 둔 모델을 쓴다.
  // AGY는 추론 강도가 모델 이름 끝에 붙어서(gemini-helium-low), 회의를 시작할 때 고른 강도의 이름으로 바꿔 쓴다.
  models: Partial<Record<AgentId, string>>;
  // 사회자 모델. 없으면 사회자를 맡은 도구의 models 값을 쓴다.
  moderatorModel?: string;
}

/** 한 자리에 확정된 모델과 추론 강도. 빈 글자는 "그 도구의 기본값"이고, 설정값으로 돌아가지 않는다. */
export interface CouncilSeat {
  model: string;
  effort: string;
}

/** 회의를 시작할 때 사용자가 고른 것과, 그것을 자리마다 풀어 놓은 결과. */
export interface CouncilLineup {
  preset: string; // 'config'(설정값 그대로) · 'custom'(자리마다 직접) · 조합의 id
  presetLabel: string;
  effort: string; // 'config'(설정값 그대로) · 추론 강도
  effortLabel: string;
  // 참석자 자리. 같은 도구를 여러 번 앉혀도 값은 하나다.
  agents: Partial<Record<AgentId, CouncilSeat>>;
  moderator: CouncilSeat;
  // 고른 대로 맞추지 못해 바꾼 것. 사용자에게 그대로 알린다.
  notes: string[];
}

export interface CouncilDefaults {
  moderatorAgent: AgentId;
  moderatorModel?: string;
  moderatorEffort?: string;
  autoApproveBrief: boolean;
  limits: CouncilLimits;
  lineups: CouncilLineupPreset[];
}

export interface CouncilParticipant {
  id: string; // 'p1', 'p2' …
  agentId: AgentId;
  label: string;
  lens: string; // 이 참석자가 맡은 관점
  modelOverride?: string;
  effortOverride?: string;
  status: 'pending' | 'working' | 'done' | 'failed';
  error?: string;
}

export interface CouncilModerator {
  agentId: AgentId;
  modelOverride?: string;
  effortOverride?: string;
}

export interface CouncilBrief {
  plainSummary: string;
  goal: string;
  inScope: string[];
  outOfScope: string[];
  questions: string[];
  doneWhen: string;
  // 추측으로 채우지 않고 사용자에게 확인을 요청할 정보
  missingInfo: string[];
  glossary: GlossaryEntry[];
  approved: boolean;
  approvedAt?: string;
  userNote?: string;
}

// 검토(review)와 회의(discuss)가 같은 모양을 쓴다. 칸의 뜻만 다르다.
export interface CouncilFinding {
  id: string; // 'p1-F1'
  participantId: string;
  title: string;
  detail: string; // 검토: 무엇이 문제인가 / 회의: 제안 내용
  evidence: string; // 검토: 근거 위치 / 회의: 장점 · 근거
  suggestion: string; // 검토: 수정 제안 / 회의: 우려 · 위험
  severity: CouncilSeverity; // 회의에서는 항상 'major'
  // 자유 회의에서만 쓴다. 참석자는 고르지 않은 선택지도 함께 적으므로, "적었다"와 "지지한다"를 갈라 두어야
  // 반대한 선택지가 지지를 받은 것처럼 집계되지 않는다.
  position?: CouncilPosition;
  // 자유 회의에서만 쓴다. 이 제안이 답하는 목적서 질문의 번호(1부터). 참석자가 적지 않았으면 없다.
  questionIndex?: number;
}

/** 자유 회의에서 참석자가 선택지 하나에 대해 밝힌 입장. recommend는 질문마다 많아야 하나(그 사람의 선택)다. */
export type CouncilPosition = 'recommend' | 'acceptable' | 'against';

export type CouncilIssueStatus =
  | 'confirmed' // 서로 다른 참석자 2명 이상이 같은 결론
  | 'checking' // 다른 참석자의 확인을 기다리는 중
  | 'needs_user' // 의견이 갈려 사용자가 정해야 함
  | 'dropped' // 확인 과정에서 근거 부족으로 철회 · 기각
  | 'parked' // 회의 범위 밖이라 보류
  | 'minor' // 검토: 사소해서 확인 없이 수용 / 회의: 고른 사람은 없지만 받아들일 수 있다는 의견이 있는 차선
  | 'unchecked'; // 확인 예산(쟁점 수 · 참석자 수)이 모자라 확인하지 못함

export interface CouncilStance {
  participantId: string;
  round: number;
  // 1회차(확인자): agree · disagree · amend / 2회차(지적자): withdraw · maintain · amend
  stance: 'agree' | 'disagree' | 'amend' | 'withdraw' | 'maintain';
  reason: string;
  amendment?: string;
  createdAt: string;
}

export interface CouncilIssue {
  id: string; // 'I1'
  title: string;
  summary: string;
  severity: CouncilSeverity;
  status: CouncilIssueStatus;
  raisedBy: string[]; // 참석자 id. 검토: 지적한 사람 / 회의: 지지한 사람(고른 사람 + 받아들일 수 있다고 한 사람)
  pickedBy?: string[]; // 회의: 이 제안을 자기 선택으로 고른 사람 (raisedBy의 일부)
  opposedBy?: string[]; // 회의: 처음 의견을 낼 때부터 권하지 않는다고 한 사람
  // 회의: 이 제안이 답하는 목적서 질문의 번호(1부터). 같은 질문의 제안끼리 선택이 갈렸는지 볼 때 쓴다.
  questionIndex?: number;
  findingIds: string[];
  question?: string;
  askWhom: string[];
  stances: CouncilStance[];
  suggestion?: string;
  resolution?: string;
  reason?: string; // 분류 이유(보류 · 경미 등)
}

export interface CouncilUserDecision {
  issueId?: string;
  question: string;
  // supporters에는 참석자 id('p1' …)만 담는다. 이름으로 바꿔 보여 주는 일은 화면 쪽이 한다.
  options: Array<{ label: string; supporters: string[]; reason: string }>;
  recommendation?: string;
}

export interface CouncilFinal {
  plainSummary: string;
  answers: Array<{ question: string; answer: string; confidence: 'high' | 'medium' | 'low' }>;
  decisions: string[];
  actionItems: Array<{ text: string; issueId?: string; doneWhen?: string }>;
  userDecisions: CouncilUserDecision[];
  parked: string[];
  glossary: GlossaryEntry[];
}

export interface CouncilLogEntry {
  time: string; // ISO
  phase: CouncilPhase;
  kind: 'info' | 'warn' | 'error';
  text: string;
}

export interface CouncilStats {
  calls: number;
  totalTokens: number;
  costUsd: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs: number;
}

export interface CouncilState {
  version: 1;
  kind: CouncilKind;
  phase: CouncilPhase;
  moderator: CouncilModerator;
  participants: CouncilParticipant[];
  limits: CouncilLimits;
  autoApproveBrief: boolean;
  // 시작할 때 사용자가 고른 모델 조합과 추론 강도. 이 칸이 생기기 전의 회의 기록에는 없다.
  // 있으면 참석자 · 사회자의 modelOverride / effortOverride 는 빈 글자까지 그대로 쓰는 확정값이다.
  lineup?: CouncilLineup;
  brief?: CouncilBrief;
  findings: CouncilFinding[];
  participantSummaries: Record<string, string>; // 참석자 id → 한 줄 총평
  midSummary?: { plainSummary: string; glossary: GlossaryEntry[] };
  issues: CouncilIssue[];
  final?: CouncilFinal;
  log: CouncilLogEntry[];
  stats: CouncilStats;
  // 항상 최신 내용으로 덮어쓰는 보고서와, 그 시점에 고정해 두는 사본의 절대 경로
  reportPath?: string;
  checkpoints: { plan?: string; midpoint?: string; final?: string };
  error?: string;
}

// 세션 폴더의 council.json 모양. 명령줄 · Orca 패널처럼 앱 밖에서 회의를 읽는 쪽과의 약속이다.
// 바꿀 때는 version을 올리고 읽는 쪽(integrations/orca)을 함께 고친다.
export interface CouncilFile {
  version: 1;
  sessionId: string;
  title: string;
  agenda: string;
  projectPath: string;
  pinnedFiles: string[];
  runStatus: SessionState['runStatus'];
  gateMessage?: string;
  updatedAt: string;
  council: CouncilState;
}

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
