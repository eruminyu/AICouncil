import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  FileNode,
  ProjectInfo,
  SSEEvent,
  SessionMode,
  SessionState,
  SessionSummary,
  TaskItem,
} from '../shared/types';
import { api } from './api';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { DebateView } from './components/DebateView';
import { BuildView } from './components/BuildView';
import { SpecEditorModal } from './components/SpecEditorModal';
import { SettingsModal } from './components/SettingsModal';

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [agents, setAgents] = useState<AgentHealth[]>([]);
  const [modelsMap, setModelsMap] = useState<AgentModelsMap>({
    claude: [],
    agy: [],
    codex: [],
  });
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<SessionState | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showSpecEditor, setShowSpecEditor] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const openProjectByPath = useCallback(
    async (targetPath: string) => {
      try {
        const res = await api.openProject(targetPath);
        setProject(res.project);
        setTree(res.tree);
        setSessions(res.sessions);
        setConfig((prev) => (prev ? { ...prev, recentProjects: res.recentProjects } : prev));

        if (res.sessions.length > 0) {
          const loaded = await api.getSession(res.project.rootPath, res.sessions[0].id);
          setActiveSession(loaded.session);
        } else {
          setActiveSession(null);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  // Initial load: health + config + live models catalog + auto-open last recent project
  useEffect(() => {
    void (async () => {
      try {
        const [health, cfg] = await Promise.all([api.getHealth(), api.getConfig()]);
        setAgents(health.agents);
        setConfig(cfg);
        // Preload model catalogs in background so Settings dropdown opens instantly with saved selection
        void api.getAllModels(false).then((m) => setModelsMap(m.models)).catch(() => {});
        if (cfg.recentProjects.length > 0) {
          await openProjectByPath(cfg.recentProjects[0]);
        }
      } catch (err) {
        showToast(`서버 연결 실패: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [openProjectByPath, showToast]);

  // SSE subscription for active session
  useEffect(() => {
    if (!activeSession) return;
    const sessionId = activeSession.id;
    const projectPath = activeSession.projectPath;

    const unsubscribe = api.subscribeSessionEvents(sessionId, (evt: SSEEvent) => {
      if (evt.type === 'session_updated') {
        setActiveSession(evt.session);
        void api.listSessions(projectPath).then((r) => setSessions(r.sessions)).catch(() => {});
      } else if (evt.type === 'turn_started') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          const exists = prev.turns.some((t) => t.id === evt.turn.id);
          return {
            ...prev,
            turns: exists ? prev.turns : [...prev.turns, evt.turn],
          };
        });
      } else if (evt.type === 'turn_delta') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            turns: prev.turns.map((t) =>
              t.id === evt.turnId ? { ...t, content: t.content + evt.chunk } : t
            ),
          };
        });
      } else if (evt.type === 'turn_activity') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            turns: prev.turns.map((t) =>
              t.id === evt.turnId
                ? { ...t, activities: [...(t.activities ?? []).slice(-39), evt.item] }
                : t
            ),
          };
        });
      } else if (evt.type === 'turn_completed') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            turns: prev.turns.map((t) => (t.id === evt.turn.id ? evt.turn : t)),
          };
        });
      } else if (evt.type === 'build_attempt_updated') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          const exists = prev.buildAttempts.some((a) => a.id === evt.attempt.id);
          return {
            ...prev,
            buildAttempts: exists
              ? prev.buildAttempts.map((a) => (a.id === evt.attempt.id ? evt.attempt : a))
              : [...prev.buildAttempts, evt.attempt],
          };
        });
      } else if (evt.type === 'build_worker_delta') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            buildAttempts: prev.buildAttempts.map((a) =>
              a.id === evt.attemptId ? { ...a, workerOutput: a.workerOutput + evt.chunk } : a
            ),
          };
        });
      } else if (evt.type === 'build_activity') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            buildAttempts: prev.buildAttempts.map((a) =>
              a.id === evt.attemptId
                ? { ...a, activities: [...(a.activities ?? []).slice(-49), evt.item] }
                : a
            ),
          };
        });
      } else if (evt.type === 'status') {
        setStatusMessage(evt.message);
      } else if (evt.type === 'error') {
        showToast(evt.message);
      }
    });

    return unsubscribe;
  }, [activeSession?.id, activeSession?.projectPath, showToast]);

  const [pickingFolder, setPickingFolder] = useState(false);

  const handlePickFolder = async () => {
    if (pickingFolder) return;
    setPickingFolder(true);
    showToast('Windows 폴더 선택 창을 여는 중입니다...');
    try {
      const res = await api.pickProjectFolder(project?.rootPath);
      if (res.path) {
        await openProjectByPath(res.path);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setPickingFolder(false);
    }
  };

  const handleCreateSession = async () => {
    if (!project) return;
    const title = prompt('새 세션 제목을 입력하세요 (예: 전투 시스템 기획)', '새 토론 세션');
    if (!title?.trim()) return;
    try {
      const readyIds = agents.filter((a) => a.enabled && a.installed).map((a) => a.id);
      const fallbackIds = agents.filter((a) => a.enabled).map((a) => a.id);
      const pool = readyIds.length > 0 ? readyIds : fallbackIds;
      const agentA: AgentId = pool.includes('claude') ? 'claude' : pool[0] || 'claude';
      const agentB: AgentId = pool.includes('agy')
        ? 'agy'
        : pool.find((id) => id !== agentA) || agentA;

      const res = await api.createSession({
        projectPath: project.rootPath,
        title: title.trim(),
        agentA,
        agentB,
      });
      setSessions(res.sessions);
      setActiveSession(res.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelectSession = async (id: string) => {
    if (!project) return;
    try {
      const res = await api.getSession(project.rootPath, id);
      setActiveSession(res.session);
      setStatusMessage('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSession = async (id: string) => {
    if (!project) return;
    try {
      const res = await api.deleteSession(project.rootPath, id);
      setSessions(res.sessions);
      if (activeSession?.id === id) {
        if (res.sessions.length > 0) {
          const next = await api.getSession(project.rootPath, res.sessions[0].id);
          setActiveSession(next.session);
        } else {
          setActiveSession(null);
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const patchActiveSession = async (patch: Partial<SessionState>) => {
    if (!activeSession) return;
    try {
      const res = await api.patchSession(activeSession.projectPath, activeSession.id, patch);
      setActiveSession(res.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTogglePin = (relPath: string) => {
    if (!activeSession) return;
    const exists = activeSession.pinnedFiles.includes(relPath);
    const next = exists
      ? activeSession.pinnedFiles.filter((p) => p !== relPath)
      : [...activeSession.pinnedFiles, relPath];
    void patchActiveSession({ pinnedFiles: next });
  };

  const handleToggleAutomation = () => {
    if (!activeSession) return;
    const next = activeSession.automationMode === 'semi-auto' ? 'safe' : 'semi-auto';
    void patchActiveSession({ automationMode: next });
    showToast(
      next === 'semi-auto'
        ? '⚡ 반자동 모드 ON (라운드·경미한 수정 자동 진행)'
        : '🛡️ 안전 모드 ON (매 라운드·매 검수마다 정지 후 승인 대기)'
    );
  };

  const handleChangeMode = (mode: SessionMode) => {
    void patchActiveSession({ mode });
  };

  const handleRunTask = (task: TaskItem) => {
    if (!activeSession) return;
    void patchActiveSession({ mode: 'build' }).then(() =>
      api
        .runBuild(activeSession.id, { projectPath: activeSession.projectPath, taskId: task.id })
        .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
    );
  };

  return (
    <div className="app-shell">
      <Header
        project={project}
        recentProjects={config?.recentProjects ?? []}
        mode={activeSession?.mode ?? 'debate'}
        automationMode={activeSession?.automationMode ?? 'semi-auto'}
        agents={agents}
        hasSession={Boolean(activeSession)}
        onPickFolder={handlePickFolder}
        onOpenProject={openProjectByPath}
        onChangeMode={handleChangeMode}
        onToggleAutomation={handleToggleAutomation}
        onOpenSettings={() => setShowSettings(true)}
      />

      {!project ? (
        <div className="workspace-body" style={{ padding: 24 }}>
          <div className="empty-hero">
            <h2 style={{ marginTop: 0 }}>작업할 로컬 프로젝트 폴더를 열어주세요</h2>
            <p style={{ color: '#8b98ab', marginBottom: 18 }}>
              Git 저장소(코드 프로젝트)와 비-Git 로컬 폴더(기획서·문서 모음) 모두 자동으로 감지합니다.
              토론과 검수 기록은 해당 폴더 안의 <code>.ai-council/</code>에 마크다운으로 깔끔하게 보관됩니다.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 14 }}>
              <button className="btn-primary" onClick={handlePickFolder}>
                <FolderOpen size={15} />
                Windows 폴더 선택기 열기
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                placeholder="또는 경로 직접 입력 (예: C:\Project\MyGame)"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && pathInput.trim()) {
                    void openProjectByPath(pathInput.trim());
                  }
                }}
                style={{ flex: 1 }}
              />
              <button
                disabled={!pathInput.trim()}
                onClick={() => void openProjectByPath(pathInput.trim())}
              >
                열기
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="workspace-body">
          <Sidebar
            sessions={sessions}
            activeSession={activeSession}
            tree={tree}
            onCreateSession={handleCreateSession}
            onSelectSession={handleSelectSession}
            onDeleteSession={handleDeleteSession}
            onTogglePin={handleTogglePin}
            onClearPins={() => void patchActiveSession({ pinnedFiles: [] })}
            onRefreshTree={() =>
              void api.refreshTree(project.rootPath).then((r) => setTree(r.tree))
            }
            onSelectTaskToRun={handleRunTask}
          />

          {!activeSession ? (
            <div className="main-pane" style={{ padding: 24 }}>
              <div className="empty-hero">
                <h2 style={{ marginTop: 0 }}>{project.name}</h2>
                <p style={{ color: '#8b98ab' }}>
                  새 토론 세션을 만들어 <strong>Claude Code CLI</strong>와 <strong>AGY CLI</strong>의
                  역할 분리 기획·검토를 바로 시작해 보세요.
                </p>
                <button className="btn-primary" onClick={handleCreateSession}>
                  <Plus size={15} />첫 세션 만들기
                </button>
              </div>
            </div>
          ) : activeSession.mode === 'debate' ? (
            <DebateView
              session={activeSession}
              agents={agents}
              rolePresets={config?.rolePresets ?? []}
              statusMessage={statusMessage}
              onPatchSession={(p) => void patchActiveSession(p)}
              onRunDebate={(steering, ultraBoost) =>
                void api
                  .runDebate(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    userSteering: steering,
                    ultraBoost,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onRunThirdOpinion={(agentId, steering, ultraBoost) =>
                void api
                  .runThirdOpinion(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    agentId,
                    userSteering: steering,
                    ultraBoost,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onFinalize={() =>
                void api
                  .finalizeDebate(activeSession.id, { projectPath: activeSession.projectPath })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onAbort={() => void api.abortSession(activeSession.id)}
              onOpenSpecEditor={() => setShowSpecEditor(true)}
            />
          ) : (
            <BuildView
              session={activeSession}
              agents={agents}
              statusMessage={statusMessage}
              onPatchSession={(p) => void patchActiveSession(p)}
              onRunBuild={(taskId, ultraBoost) =>
                void api
                  .runBuild(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    taskId,
                    ultraBoost,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onApproveGate={(action, customFixHint, ultraBoost) =>
                void api
                  .approveBuildGate(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    action,
                    customFixHint,
                    ultraBoost,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onRollbackAttempt={(attemptId) =>
                void api
                  .rollbackAttempt(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    attemptId,
                  })
                  .then((r) => {
                    setActiveSession(r.session);
                    showToast('작업 전 스냅샷 상태로 복원되었습니다.');
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onAbort={() => void api.abortSession(activeSession.id)}
              onOpenSpecEditor={() => setShowSpecEditor(true)}
              onSwitchToDebate={() => handleChangeMode('debate')}
            />
          )}
        </div>
      )}

      {showSpecEditor && activeSession && (
        <SpecEditorModal
          specMarkdown={activeSession.specMarkdown}
          tasksMarkdown={activeSession.tasksMarkdown}
          onSave={(specMarkdown, tasksMarkdown, switchToBuild) => {
            void patchActiveSession({
              specMarkdown,
              tasksMarkdown,
              ...(switchToBuild ? { mode: 'build' } : {}),
            });
            setShowSpecEditor(false);
          }}
          onClose={() => setShowSpecEditor(false)}
        />
      )}

      {showSettings && config && (
        <SettingsModal
          config={config}
          agents={agents}
          initialModelsMap={modelsMap}
          onSaveConfig={async (next, silent) => {
            const res = await api.saveConfig(next);
            setConfig(res.config);
            setAgents(res.agents);
            if (!silent) showToast('설정이 저장되었습니다.');
          }}
          onRefreshHealth={async () => {
            const res = await api.refreshHealth();
            setAgents(res.agents);
            setModelsMap(res.models);
            showToast('로컬 CLI 및 모델 목록을 새로고침했습니다.');
            return res.models;
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: 18,
            right: 18,
            background: '#1e2837',
            border: '1px solid #388bfd',
            color: '#fff',
            padding: '10px 14px',
            borderRadius: 8,
            boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
            zIndex: 200,
            maxWidth: 420,
            fontSize: 13,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
