import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  BrowseDirResult,
  CouncilBrief,
  CouncilKind,
  CouncilState,
  FileNode,
  HostShellKind,
  ProjectInfo,
  RemoteAccessInfo,
  SSEEvent,
  SessionMode,
  SessionState,
  SessionSummary,
  SlashCommandDef,
  UsageSnapshot,
} from '../shared/types';

export interface GitWorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isMain: boolean;
  bare?: boolean;
}

export type CouncilBriefEdits = Partial<
  Pick<CouncilBrief, 'goal' | 'inScope' | 'outOfScope' | 'questions' | 'doneWhen'>
>;

export interface CouncilSnapshot {
  council: CouncilState | null;
  runStatus: SessionState['runStatus'];
  gateMessage?: string;
  running: boolean;
}

/** 회의를 시작할 때 사용자가 고른 모델 조합과 추론 강도. 서버가 자리별 모델 · 강도로 푼다. */
export interface CouncilLineupChoice {
  /** 'config' · 'custom' · 설정에 저장한 조합의 id */
  preset: string;
  /** 'config' · 추론 강도 */
  effort: string;
  /** "자리마다 직접"일 때 자리별로 고른 모델. 자리 이름은 서버가 알려 준 seat 값이다. */
  seats?: Record<string, { model?: string; effort?: string }>;
}

/** 고른 것이 자리마다 어떤 모델 · 추론 강도가 되는지. notes는 고른 대로 맞추지 못한 것이다. */
export interface CouncilLineupSummary {
  presetLabel: string;
  effortLabel: string;
  seats: Array<{ name: string; text: string }>;
  text: string;
  notes: string[];
}

export interface CouncilLineupOptions {
  seats: Array<{ seat: string; agentId: AgentId; name: string }>;
  presets: Array<{ id: string; label: string; description: string; text: string }>;
  efforts: Array<{ id: string; label: string; description: string; primary: boolean }>;
  /** 자리마다 직접 고를 때의 모델 목록. 맨 앞의 'default'는 그 도구의 기본 모델이다. */
  models: Partial<Record<AgentId, Array<{ id: string; label: string; efforts: string[] }>>>;
  /** lineup을 함께 보냈을 때만 온다. */
  resolved?: CouncilLineupSummary;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  // ── Auth, Tailscale & Remote Access ──
  getAuthStatus: (refresh = false) =>
    request<RemoteAccessInfo>(`/api/auth/status${refresh ? '?refresh=1' : ''}`),

  loginWithToken: (token: string) =>
    request<{ ok: boolean; info: RemoteAccessInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  logoutAuth: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  regenerateAuthToken: () =>
    request<{ ok: boolean; info: RemoteAccessInfo }>('/api/auth/regenerate', {
      method: 'POST',
    }),

  getTailscaleStatus: (refresh = false) =>
    request<{ tailscale: RemoteAccessInfo['tailscale']; tailscaleBindIp: string | null }>(
      `/api/tailscale/status${refresh ? '?refresh=1' : ''}`
    ),

  probeTailscalePeer: (host: string, port?: number) =>
    request<{
      reachable: boolean;
      url: string;
      hostname?: string;
      platform?: string;
      requiresAuth?: boolean;
      error?: string;
    }>('/api/tailscale/probe', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    }),

  setTailscaleBind: (enabled: boolean) =>
    request<{ ok: boolean; info: RemoteAccessInfo }>('/api/remote/tailscale-bind', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  // ── Direct Web Host Shell Command Runner (PowerShell / CMD / bash / sh) ──
  runHostCommandStream: async (
    payload: { command: string; cwd?: string; shell?: HostShellKind },
    onEvent: (evt: {
      type: 'started' | 'stdout' | 'stderr' | 'cwd' | 'exit' | 'error';
      id?: string;
      cwd?: string;
      shell?: HostShellKind;
      shellLabel?: string;
      chunk?: string;
      code?: number;
      durationMs?: number;
      message?: string;
    }) => void
  ): Promise<void> => {
    const res = await fetch('/api/host/exec', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) {
          try {
            onEvent(JSON.parse(line));
          } catch {
            // ignore partial/malformed line
          }
        }
        nl = buf.indexOf('\n');
      }
    }
    if (buf.trim()) {
      try {
        onEvent(JSON.parse(buf.trim()));
      } catch {
        // ignore
      }
    }
  },

  sendHostCommandStdin: (id: string, data: string) =>
    request<{ ok: boolean }>(`/api/host/exec/${encodeURIComponent(id)}/stdin`, {
      method: 'POST',
      body: JSON.stringify({ data }),
    }),

  killHostCommand: (id: string) =>
    request<{ ok: boolean; killed: boolean }>(`/api/host/exec/${encodeURIComponent(id)}/kill`, {
      method: 'POST',
    }),

  // ── Cross-Platform Directory Browser ──
  browseDir: (targetPath?: string) =>
    request<BrowseDirResult>(
      `/api/fs/browse${targetPath ? `?path=${encodeURIComponent(targetPath)}` : ''}`
    ),

  // ── Slash Commands & Skill Discovery ──
  listSlashCommands: (projectPath?: string) =>
    request<{ commands: SlashCommandDef[] }>(
      `/api/slash-commands${projectPath ? `?projectPath=${encodeURIComponent(projectPath)}` : ''}`
    ),

  // ── Real-Time Per-Model Usage ──
  getUsage: () => request<UsageSnapshot>('/api/usage'),

  resetUsage: () =>
    request<{ ok: boolean; snapshot: UsageSnapshot }>('/api/usage', { method: 'DELETE' }),

  subscribeUsageEvents: (onSnapshot: (snapshot: UsageSnapshot) => void): (() => void) => {
    const es = new EventSource('/api/usage/events', { withCredentials: true });
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as UsageSnapshot;
        onSnapshot(parsed);
      } catch {
        // ignore keepalive
      }
    };
    return () => {
      es.close();
    };
  },

  // ── Git Worktrees ──
  listWorktrees: (projectPath: string) =>
    request<{ worktrees: GitWorktreeInfo[] }>(
      `/api/worktrees?projectPath=${encodeURIComponent(projectPath)}`
    ),

  createWorktree: (payload: {
    projectPath: string;
    branch: string;
    targetDir?: string;
    baseRef?: string;
  }) =>
    request<{ created: GitWorktreeInfo; worktrees: GitWorktreeInfo[] }>('/api/worktrees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeWorktree: (payload: { projectPath: string; worktreePath: string; force?: boolean }) =>
    request<{ ok: boolean; worktrees: GitWorktreeInfo[] }>('/api/worktrees', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }),

  // ── Council API ──
  getHealth: () => request<{ ok: boolean; port: number; agents: AgentHealth[] }>('/api/health'),

  refreshHealth: () =>
    request<{ ok: boolean; agents: AgentHealth[]; models: AgentModelsMap }>('/api/health/refresh', {
      method: 'POST',
    }),

  getAllModels: (refresh = false) =>
    request<{ models: AgentModelsMap }>(`/api/models${refresh ? '?refresh=1' : ''}`),

  getConfig: () => request<AppConfig>('/api/config'),

  saveConfig: (config: AppConfig) =>
    request<{ config: AppConfig; agents: AgentHealth[] }>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  pickProjectFolder: (initialDir?: string) =>
    request<{ path: string | null }>('/api/project/pick', {
      method: 'POST',
      body: JSON.stringify({ initialDir }),
    }),

  openProject: (projectPath: string) =>
    request<{
      project: ProjectInfo;
      tree: FileNode[];
      sessions: SessionSummary[];
      recentProjects: string[];
    }>('/api/project/open', {
      method: 'POST',
      body: JSON.stringify({ projectPath }),
    }),

  refreshTree: (projectPath: string) =>
    request<{ tree: FileNode[] }>(
      `/api/project/tree?projectPath=${encodeURIComponent(projectPath)}`
    ),

  readProjectFile: (projectPath: string, relPath: string) =>
    request<{ path: string; content: string; truncated: boolean; size: number }>(
      `/api/project/file?projectPath=${encodeURIComponent(projectPath)}&relPath=${encodeURIComponent(relPath)}`
    ),

  listSessions: (projectPath: string) =>
    request<{ sessions: SessionSummary[] }>(
      `/api/sessions?projectPath=${encodeURIComponent(projectPath)}`
    ),

  createSession: (payload: {
    projectPath: string;
    title: string;
    agenda?: string;
    rolePresetId?: string;
    agentA?: AgentId;
    agentB?: AgentId;
    mode?: SessionMode;
  }) =>
    request<{ session: SessionState; sessions: SessionSummary[] }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSession: (projectPath: string, sessionId: string) =>
    request<{ session: SessionState }>(
      `/api/sessions/${encodeURIComponent(sessionId)}?projectPath=${encodeURIComponent(projectPath)}`
    ),

  patchSession: (projectPath: string, sessionId: string, patch: Partial<SessionState>) =>
    request<{ session: SessionState }>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ projectPath, patch }),
    }),

  deleteSession: (projectPath: string, sessionId: string) =>
    request<{ ok: boolean; sessions: SessionSummary[] }>(
      `/api/sessions/${encodeURIComponent(sessionId)}?projectPath=${encodeURIComponent(projectPath)}`,
      { method: 'DELETE' }
    ),

  // 서버 프로세스 밖에서 도는 회의는 세션 폴더를 알아야 중단할 수 있어 projectPath를 함께 보낸다.
  abortSession: (sessionId: string, projectPath?: string) =>
    request<{ aborted: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/abort`, {
      method: 'POST',
      body: JSON.stringify({ projectPath }),
    }),

  runRelay: (
    sessionId: string,
    payload: {
      projectPath: string;
      turnsToRun?: number;
      targetSlotId?: string;
      userMessage?: string;
      ultraBoost?: boolean;
    }
  ) =>
    request<{ started: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/relay/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addRelayNote: (sessionId: string, payload: { projectPath: string; message: string }) =>
    request<{ session: SessionState }>(`/api/sessions/${encodeURIComponent(sessionId)}/relay/note`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retryRelayTurn: (
    sessionId: string,
    payload: { projectPath: string; turnId: string; ultraBoost?: boolean }
  ) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/relay/retry-turn`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  rollbackRelayTurn: (sessionId: string, payload: { projectPath: string; turnId: string }) =>
    request<{ session: SessionState }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/relay/rollback`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // ── 사회자 진행형 회의 ──
  // 고를 수 있는 모델 조합 · 추론 강도를 받는다. lineup을 함께 보내면 그 선택이 자리마다 무엇이 되는지도 온다(회의는 열리지 않는다).
  councilLineup: (payload: {
    participantAgentIds: AgentId[];
    moderatorAgentId: AgentId;
    lineup?: CouncilLineupChoice;
  }) =>
    request<CouncilLineupOptions>('/api/council/lineup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startCouncil: (
    sessionId: string,
    payload: {
      projectPath: string;
      kind: CouncilKind;
      participantAgentIds?: AgentId[];
      moderatorAgentId?: AgentId;
      // 없으면 서버가 회의를 열지 않는다. 회의마다 사용자가 직접 고른 값이어야 한다.
      lineup: CouncilLineupChoice;
      autoApproveBrief?: boolean;
    }
  ) =>
    request<{ started: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/council/start`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  continueCouncil: (
    sessionId: string,
    payload: { projectPath: string; brief?: CouncilBriefEdits; userNote?: string }
  ) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/council/continue`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  reviseCouncilBrief: (sessionId: string, payload: { projectPath: string; userNote: string }) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/council/revise-brief`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportCouncilTasks: (sessionId: string, payload: { projectPath: string }) =>
    request<{ session: SessionState }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/council/export-tasks`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getCouncil: (sessionId: string, projectPath: string) =>
    request<CouncilSnapshot>(
      `/api/sessions/${encodeURIComponent(sessionId)}/council?projectPath=${encodeURIComponent(projectPath)}`
    ),

  // fetch가 아니라 새 탭과 iframe의 주소로 쓰이므로 URL만 만든다.
  councilReportUrl: (sessionId: string, projectPath: string, variant = 'standalone') =>
    `/api/sessions/${encodeURIComponent(sessionId)}/council/report?projectPath=${encodeURIComponent(projectPath)}&variant=${encodeURIComponent(variant)}`,

  runBuild: (
    sessionId: string,
    payload: {
      projectPath: string;
      taskId?: string;
      revisionHint?: string;
      ultraBoost?: boolean;
    }
  ) =>
    request<{ started: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/build/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveBuildGate: (
    sessionId: string,
    payload: {
      projectPath: string;
      action: 'approve_next' | 'revise';
      customFixHint?: string;
      ultraBoost?: boolean;
    }
  ) =>
    request<{ started: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/build/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rollbackAttempt: (sessionId: string, payload: { projectPath: string; attemptId: string }) =>
    request<{ session: SessionState }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/build/rollback`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  subscribeSessionEvents: (sessionId: string, onEvent: (event: SSEEvent) => void): (() => void) => {
    const es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/events`, {
      withCredentials: true,
    });
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as SSEEvent;
        onEvent(parsed);
      } catch {
        // ignore keepalive
      }
    };
    return () => {
      es.close();
    };
  },
};
