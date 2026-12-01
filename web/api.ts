import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  BrowseDirResult,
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

  abortSession: (sessionId: string) =>
    request<{ aborted: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/abort`, {
      method: 'POST',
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

  runDebate: (
    sessionId: string,
    payload: {
      projectPath: string;
      userSteering?: string;
      roundsToRun?: number;
      ultraBoost?: boolean;
    }
  ) =>
    request<{ started: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/debate/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runThirdOpinion: (
    sessionId: string,
    payload: {
      projectPath: string;
      agentId?: AgentId;
      userSteering?: string;
      ultraBoost?: boolean;
    }
  ) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/debate/third-opinion`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  retryDebateTurn: (
    sessionId: string,
    payload: { projectPath: string; turnId: string; ultraBoost?: boolean }
  ) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/debate/retry-turn`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  finalizeDebate: (
    sessionId: string,
    payload: { projectPath: string; synthesizerAgentId?: AgentId }
  ) =>
    request<{ started: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/debate/finalize`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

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
