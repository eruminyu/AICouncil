import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  FileNode,
  ProjectInfo,
  SSEEvent,
  SessionState,
  SessionSummary,
} from '../shared/types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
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
    const es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/events`);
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
