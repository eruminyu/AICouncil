import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, Terminal } from 'lucide-react';
import type {
  ActivityItem,
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  CouncilPhase,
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
  TaskItem,
  UsageSnapshot,
} from '../shared/types';
import { api } from './api';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { CouncilView } from './components/CouncilView';
import { BuildView } from './components/BuildView';
import { RelayView } from './components/RelayView';
import { SpecEditorModal } from './components/SpecEditorModal';
import { SettingsModal } from './components/SettingsModal';
import { UsageModal } from './components/UsageModal';
import { FolderBrowserModal } from './components/FolderBrowserModal';
import { NewSessionModal } from './components/NewSessionModal';
import { RemoteAccessModal } from './components/RemoteAccessModal';
import { RemoteLoginGate } from './components/RemoteLoginGate';
import {
  HostConsoleDrawer,
  type PendingConsoleRequest,
} from './components/HostConsoleDrawer';

// 화면에는 최근 한두 줄만 보이므로 그 이상 쌓아 두지 않는다.
const COUNCIL_ACTIVITY_LINES = 2;

export function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [remoteInfo, setRemoteInfo] = useState<RemoteAccessInfo | null>(null);

  const [config, setConfig] = useState<AppConfig | null>(null);
  const [agents, setAgents] = useState<AgentHealth[]>([]);
  const [modelsMap, setModelsMap] = useState<AgentModelsMap>({
    claude: [],
    agy: [],
    codex: [],
  });
  const [slashCommands, setSlashCommands] = useState<SlashCommandDef[]>([]);
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshot | null>(null);
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<SessionState | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [councilActivity, setCouncilActivity] = useState<Record<string, ActivityItem[]>>({});
  const councilPhaseRef = useRef<CouncilPhase | undefined>(undefined);
  const [pathInput, setPathInput] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [showSpecEditor, setShowSpecEditor] = useState(false);
  const [showFolderBrowser, setShowFolderBrowser] = useState(false);
  const [showNewSession, setShowNewSession] = useState(false);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [showHostConsole, setShowHostConsole] = useState(false);
  const [pendingConsoleRun, setPendingConsoleRun] = useState<PendingConsoleRequest | null>(null);

  const runCommandInWebConsole = useCallback((command: string, shell?: HostShellKind) => {
    setPendingConsoleRun({ command, shell });
    setShowHostConsole(true);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const refreshSlashCommands = useCallback(async (projectPath?: string) => {
    try {
      const res = await api.listSlashCommands(projectPath);
      setSlashCommands(res.commands);
    } catch {
      // ignore
    }
  }, []);

  const openProjectByPath = useCallback(
    async (targetPath: string) => {
      try {
        const res = await api.openProject(targetPath);
        setProject(res.project);
        setTree(res.tree);
        setSessions(res.sessions);
        setConfig((prev) => (prev ? { ...prev, recentProjects: res.recentProjects } : prev));
        void refreshSlashCommands(res.project.rootPath);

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
    [showToast, refreshSlashCommands]
  );

  // Global keyboard shortcut: Ctrl+` toggles in-page PowerShell/CMD console drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        setShowHostConsole((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Step 1: Check authentication / remote host status
  useEffect(() => {
    void (async () => {
      try {
        const info = await api.getAuthStatus();
        setRemoteInfo(info);
      } catch (err) {
        showToast(`서버 연결 실패: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setAuthLoading(false);
      }
    })();
  }, [showToast]);

  const isAuthenticated = !remoteInfo || !remoteInfo.requiresAuth || remoteInfo.authenticated;

  // Step 2: Load Council config/health + slash commands + open last recent project once authenticated
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    void (async () => {
      try {
        const [health, cfg] = await Promise.all([api.getHealth(), api.getConfig()]);
        setAgents(health.agents);
        setConfig(cfg);
        void api.getAllModels(false).then((m) => setModelsMap(m.models)).catch(() => {});
        void refreshSlashCommands(cfg.recentProjects[0]);
        if (cfg.recentProjects.length > 0) {
          await openProjectByPath(cfg.recentProjects[0]);
        }
      } catch (err) {
        showToast(`초기 로드 실패: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [authLoading, isAuthenticated, openProjectByPath, refreshSlashCommands, showToast]);

  // Live SSE subscription for real-time per-model usage tracking
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    const unsubscribe = api.subscribeUsageEvents((snap) => {
      setUsageSnapshot(snap);
    });
    return unsubscribe;
  }, [authLoading, isAuthenticated]);

  // SSE와 폴링이 같은 경로로 회의 상태를 반영해야 외부에서 시작한 회의도 똑같이 보인다.
  const applyCouncil = useCallback(
    (
      sessionId: string,
      next: { council: CouncilState; runStatus: SessionState['runStatus']; gateMessage?: string }
    ) => {
      const { council, runStatus, gateMessage } = next;
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, council, runStatus, gateMessage } : prev
      );
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, runStatus, councilPhase: council.phase, councilKind: council.kind }
            : s
        )
      );
      // 활동 줄은 단계가 바뀌면 의미가 없어진다. 남겨 두면 끝난 일을 하는 중으로 보인다.
      if (councilPhaseRef.current !== council.phase) {
        councilPhaseRef.current = council.phase;
        setCouncilActivity({});
      }
    },
    []
  );

  // 요청 중에 다른 세션을 골랐을 수 있으므로, 늦게 온 응답이 화면을 되돌리지 않게 한다.
  const replaceSession = useCallback((next: SessionState) => {
    setActiveSession((prev) => (prev && prev.id === next.id ? next : prev));
  }, []);

  // SSE subscription for active Council session
  useEffect(() => {
    if (!activeSession || !isAuthenticated) return;
    const sessionId = activeSession.id;
    const projectPath = activeSession.projectPath;
    setCouncilActivity({});
    councilPhaseRef.current = activeSession.council?.phase;

    const unsubscribe = api.subscribeSessionEvents(sessionId, (evt: SSEEvent) => {
      if (evt.type === 'session_updated') {
        setActiveSession(evt.session);
        void api.listSessions(projectPath).then((r) => setSessions(r.sessions)).catch(() => {});
      } else if (evt.type === 'council_updated') {
        applyCouncil(evt.sessionId, evt);
      } else if (evt.type === 'council_activity') {
        setCouncilActivity((prev) => {
          const list = prev[evt.actorId] ?? [];
          const last = list[list.length - 1];
          const kept = evt.item.kind === 'thinking' && last?.kind === 'thinking' ? list.slice(0, -1) : list;
          return { ...prev, [evt.actorId]: [...kept, evt.item].slice(-COUNCIL_ACTIVITY_LINES) };
        });
      } else if (evt.type === 'relay_turn_started') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          const list = prev.relayTurns ?? [];
          const exists = list.some((t) => t.id === evt.turn.id);
          return {
            ...prev,
            relayTurns: exists
              ? list.map((t) => (t.id === evt.turn.id ? evt.turn : t))
              : [...list, evt.turn],
          };
        });
      } else if (evt.type === 'relay_turn_delta') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            relayTurns: (prev.relayTurns ?? []).map((t) =>
              t.id === evt.turnId ? { ...t, content: t.content + evt.chunk } : t
            ),
          };
        });
      } else if (evt.type === 'relay_turn_activity') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            relayTurns: (prev.relayTurns ?? []).map((t) => {
              if (t.id !== evt.turnId) return t;
              const list = t.activities ?? [];
              const nextList =
                evt.item.kind === 'thinking' &&
                list.length > 0 &&
                list[list.length - 1].kind === 'thinking'
                  ? [...list.slice(0, -1), evt.item]
                  : [...list.slice(-49), evt.item];
              return { ...t, activities: nextList };
            }),
          };
        });
      } else if (evt.type === 'relay_turn_usage') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            relayTurns: (prev.relayTurns ?? []).map((t) =>
              t.id === evt.turnId ? { ...t, model: evt.usage.model, usage: evt.usage } : t
            ),
          };
        });
      } else if (evt.type === 'relay_turn_completed') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            relayTurns: (prev.relayTurns ?? []).map((t) =>
              t.id === evt.turn.id ? evt.turn : t
            ),
          };
        });
        void api.refreshTree(projectPath).then((r) => setTree(r.tree)).catch(() => {});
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
            buildAttempts: prev.buildAttempts.map((a) => {
              if (a.id !== evt.attemptId) return a;
              const list = a.activities ?? [];
              const nextList =
                evt.item.kind === 'thinking' &&
                list.length > 0 &&
                list[list.length - 1].kind === 'thinking'
                  ? [...list.slice(0, -1), evt.item]
                  : [...list.slice(-49), evt.item];
              return { ...a, activities: nextList };
            }),
          };
        });
      } else if (evt.type === 'build_usage') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== evt.sessionId) return prev;
          return {
            ...prev,
            buildAttempts: prev.buildAttempts.map((a) =>
              a.id === evt.attemptId
                ? evt.role === 'worker'
                  ? { ...a, workerUsage: evt.usage }
                  : { ...a, reviewerUsage: evt.usage }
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
  }, [activeSession?.id, activeSession?.projectPath, isAuthenticated, applyCouncil, showToast]);

  const [pickingFolder, setPickingFolder] = useState(false);

  const handleNativeWindowsPicker = async () => {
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

  const handleOpenFolderChooser = () => {
    setShowFolderBrowser(true);
  };

  const handleCreateSession = () => setShowNewSession(true);

  const createSession = async (title: string, mode: SessionMode) => {
    if (!project) return;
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
        title,
        agentA,
        agentB,
        mode,
      });
      setSessions(res.sessions);
      setActiveSession(res.session);
      setShowNewSession(false);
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
        ? '반자동 모드로 바꿨습니다. 제작 · 검수에서 가벼운 지적은 자동으로 고치고 이어서 진행합니다.'
        : '안전 모드로 바꿨습니다. 제작 · 검수에서 검수가 끝날 때마다 멈추고 승인을 기다립니다.'
    );
  };

  const handleSelectCouncilMode = (mode: SessionMode) => {
    if (activeSession && activeSession.mode !== mode) {
      void patchActiveSession({ mode });
    }
  };

  const handleRunTask = (task: TaskItem) => {
    if (!activeSession) return;
    void patchActiveSession({ mode: 'build' }).then(() =>
      api
        .runBuild(activeSession.id, { projectPath: activeSession.projectPath, taskId: task.id })
        .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
    );
  };

  if (authLoading) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
        }}
      >
        AICouncil 서버에 연결하는 중...
      </div>
    );
  }

  if (remoteInfo && remoteInfo.requiresAuth && !remoteInfo.authenticated) {
    return (
      <RemoteLoginGate
        info={remoteInfo}
        onAuthenticated={(nextInfo) => setRemoteInfo(nextInfo)}
      />
    );
  }

  const isLocalWindows =
    remoteInfo?.platform === 'win32' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');

  return (
    <div className="app-shell">
      <Header
        project={project}
        recentProjects={config?.recentProjects ?? []}
        mode={activeSession?.mode ?? 'relay'}
        automationMode={activeSession?.automationMode ?? 'semi-auto'}
        agents={agents}
        hasSession={Boolean(activeSession)}
        remoteInfo={remoteInfo}
        usageSnapshot={usageSnapshot}
        consoleOpen={showHostConsole}
        onSelectCouncilMode={handleSelectCouncilMode}
        onPickFolder={handleOpenFolderChooser}
        onOpenProject={openProjectByPath}
        onToggleAutomation={handleToggleAutomation}
        onToggleConsole={() => setShowHostConsole((v) => !v)}
        onOpenUsage={() => setShowUsage(true)}
        onOpenRemoteAccess={() => setShowRemoteModal(true)}
        onOpenSettings={() => setShowSettings(true)}
      />

      {!project ? (
        <div className="workspace-body" style={{ padding: 24 }}>
          <div className="empty-hero">
            <h2 style={{ marginTop: 0 }}>작업할 프로젝트 폴더를 열어주세요</h2>
            <p style={{ color: '#8b98ab', marginBottom: 18 }}>
              Git 저장소(코드 프로젝트)와 비-Git 로컬 폴더(기획서·문서 모음) 모두 자동으로 감지합니다.
              핸드오프·회의·검수 기록은 해당 폴더 안의 <code>.ai-council/</code>에 마크다운으로 깔끔하게 보관됩니다.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
              <button className="btn-primary" onClick={handleOpenFolderChooser}>
                <FolderOpen size={15} />
                폴더 찾아보기
              </button>
              <button onClick={() => setShowHostConsole(true)}>
                <Terminal size={15} />
                {remoteInfo?.platform === 'win32' ? 'PowerShell / CMD 열기' : '쉘 콘솔 열기'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                placeholder="또는 경로 직접 입력 (예: C:\Project\MyGame 또는 /home/user/app)"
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
                  새 세션을 만들어 <strong>Claude · AGY · Codex</strong>를 원하는 순서와 인원으로
                  조합해 핸드오프나 회의를 바로 시작해 보세요.
                </p>
                <button className="btn-primary" onClick={handleCreateSession}>
                  <Plus size={15} />첫 세션 만들기
                </button>
              </div>
            </div>
          ) : activeSession.mode === 'relay' ? (
            <RelayView
              session={activeSession}
              agents={agents}
              modelsMap={modelsMap}
              tree={tree}
              slashCommands={slashCommands}
              statusMessage={statusMessage}
              onPatchSession={(p) => void patchActiveSession(p)}
              onRunRelay={(opts) =>
                void api
                  .runRelay(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    ...opts,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onAddNote={(message) =>
                void api
                  .addRelayNote(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    message,
                  })
                  .then((r) => setActiveSession(r.session))
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onRetryTurn={(turnId, ultraBoost) =>
                void api
                  .retryRelayTurn(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    turnId,
                    ultraBoost,
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onRollbackTurn={(turnId) =>
                void api
                  .rollbackRelayTurn(activeSession.id, {
                    projectPath: activeSession.projectPath,
                    turnId,
                  })
                  .then((r) => {
                    setActiveSession(r.session);
                    void api.refreshTree(project.rootPath).then((tr) => setTree(tr.tree));
                    showToast('이 턴 실행 전 스냅샷 상태로 복원되었습니다.');
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
              }
              onAbort={() => void api.abortSession(activeSession.id)}
              onRefreshTree={() =>
                void api.refreshTree(project.rootPath).then((r) => setTree(r.tree))
              }
              onRunInShell={runCommandInWebConsole}
              onOpenSettings={() => setShowSettings(true)}
              onOpenUsage={() => setShowUsage(true)}
            />
          ) : activeSession.mode === 'council' || activeSession.mode === 'debate' ? (
            <CouncilView
              key={activeSession.id}
              session={activeSession}
              agents={agents}
              activity={councilActivity}
              onPatchSession={(p) => void patchActiveSession(p)}
              onSessionReplaced={replaceSession}
              onCouncilLoaded={applyCouncil}
              onOpenSpecEditor={() => setShowSpecEditor(true)}
              onSwitchToBuild={() => handleSelectCouncilMode('build')}
              onShowToast={showToast}
            />
          ) : (
            <BuildView
              session={activeSession}
              agents={agents}
              slashCommands={slashCommands}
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
              onSwitchToCouncil={() => handleSelectCouncilMode('council')}
              onRunInShell={runCommandInWebConsole}
              onOpenSettings={() => setShowSettings(true)}
              onOpenUsage={() => setShowUsage(true)}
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

      {showUsage && (
        <UsageModal
          snapshot={usageSnapshot}
          onRefresh={async () => {
            const snap = await api.getUsage();
            setUsageSnapshot(snap);
          }}
          onReset={async () => {
            const res = await api.resetUsage();
            setUsageSnapshot(res.snapshot);
            showToast('AICouncil 사용량 기록이 초기화되었습니다.');
          }}
          onClose={() => setShowUsage(false)}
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
            void refreshSlashCommands(project?.rootPath);
            showToast('로컬 CLI, 모델 및 스킬 목록을 새로고침했습니다.');
            return res.models;
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showFolderBrowser && (
        <FolderBrowserModal
          initialPath={project?.rootPath}
          title="프로젝트 폴더 선택"
          allowNativePicker={isLocalWindows}
          onUseNativePicker={() => void handleNativeWindowsPicker()}
          onSelect={(selected) => {
            setShowFolderBrowser(false);
            void openProjectByPath(selected);
          }}
          onClose={() => setShowFolderBrowser(false)}
        />
      )}

      {showNewSession && project && (
        <NewSessionModal
          initialMode={activeSession?.mode ?? 'relay'}
          onCreate={createSession}
          onClose={() => setShowNewSession(false)}
        />
      )}

      {showRemoteModal && remoteInfo && (
        <RemoteAccessModal
          info={remoteInfo}
          onUpdated={(next) => setRemoteInfo(next)}
          onRunInConsole={(cmd) => runCommandInWebConsole(cmd)}
          onShowToast={showToast}
          onClose={() => setShowRemoteModal(false)}
        />
      )}

      <HostConsoleDrawer
        open={showHostConsole}
        defaultCwd={project?.rootPath || ''}
        remoteInfo={remoteInfo}
        pendingRun={pendingConsoleRun}
        onConsumePendingRun={() => setPendingConsoleRun(null)}
        onShowToast={showToast}
        onClose={() => setShowHostConsole(false)}
      />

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
