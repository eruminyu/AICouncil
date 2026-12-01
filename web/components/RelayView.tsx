import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  FileDiff,
  FileText,
  Loader2,
  MessageSquarePlus,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Rocket,
  RotateCcw,
  RotateCw,
  Save,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  User,
} from 'lucide-react';
import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  FileNode,
  HostShellKind,
  RelayPermissionMode,
  RelaySlot,
  RelayTurn,
  SessionState,
  SlashCommandDef,
} from '../../shared/types';
import { api } from '../api';
import { resolveSlashInput } from '../utils/slashCommands';
import { formatTokens, formatUsageTooltip } from '../utils/usageFormat';
import { ActivityFeed, ElapsedTimer } from './ActivityFeed';
import { DiffViewer } from './DiffViewer';
import { MarkdownView } from './MarkdownView';
import { SlashCommandInput } from './SlashCommandInput';

interface RelayViewProps {
  session: SessionState;
  agents: AgentHealth[];
  modelsMap: AgentModelsMap;
  tree: FileNode[];
  slashCommands: SlashCommandDef[];
  statusMessage: string;
  onPatchSession: (patch: Partial<SessionState>) => void;
  onRunRelay: (opts: {
    turnsToRun?: number;
    targetSlotId?: string;
    userMessage?: string;
    ultraBoost?: boolean;
  }) => void;
  onAddNote: (message: string) => void;
  onRetryTurn: (turnId: string, ultraBoost?: boolean) => void;
  onRollbackTurn: (turnId: string) => void;
  onAbort: () => void;
  onRefreshTree: () => void;
  onRunInShell: (command: string, shell?: HostShellKind) => void;
  onOpenSettings: () => void;
  onOpenUsage: () => void;
}

const ENGINE_STYLE: Record<
  AgentId,
  { label: string; dot: string; badgeClass: string; borderColor: string }
> = {
  claude: {
    label: 'Claude',
    dot: '#a371f7',
    badgeClass: 'relay-eng-claude',
    borderColor: 'rgba(163, 113, 247, 0.45)',
  },
  agy: {
    label: 'AGY',
    dot: '#58a6ff',
    badgeClass: 'relay-eng-agy',
    borderColor: 'rgba(88, 166, 255, 0.45)',
  },
  codex: {
    label: 'Codex',
    dot: '#3fb950',
    badgeClass: 'relay-eng-codex',
    borderColor: 'rgba(63, 185, 80, 0.45)',
  },
};

function makeSlotId(): string {
  return `slot-${Math.random().toString(36).slice(2, 10)}`;
}

function flattenFilePaths(nodes: FileNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'file') {
      acc.push(n.path);
    } else if (n.children) {
      flattenFilePaths(n.children, acc);
    }
  }
  return acc;
}

export function RelayView({
  session,
  agents,
  modelsMap,
  tree,
  slashCommands,
  statusMessage,
  onPatchSession,
  onRunRelay,
  onAddNote,
  onRetryTurn,
  onRollbackTurn,
  onAbort,
  onRefreshTree,
  onRunInShell,
  onOpenSettings,
  onOpenUsage,
}: RelayViewProps) {
  const slots = session.relaySlots ?? [];
  const activeSlots = useMemo(() => slots.filter((s) => s.enabled), [slots]);
  const relayTurns = session.relayTurns ?? [];
  const nextIndex =
    activeSlots.length > 0 ? (session.relayNextIndex ?? 0) % activeSlots.length : 0;
  const nextSlot = activeSlots[nextIndex] ?? null;
  const isRunning = session.runStatus === 'running';

  const [agendaDraft, setAgendaDraft] = useState(session.agenda);
  const [pmMessage, setPmMessage] = useState('');
  const [ultraBoost, setUltraBoost] = useState(false);
  const [showPipelineEditor, setShowPipelineEditor] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'handoff' | 'files'>('handoff');
  const [handoffDraft, setHandoffDraft] = useState(session.handoffMarkdown ?? '');
  const [handoffDirty, setHandoffDirty] = useState(false);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});

  // Project file viewer state
  const [selectedFile, setSelectedFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState('');

  // Draft slots for smooth editing inside Pipeline Editor
  const [draftSlots, setDraftSlots] = useState<RelaySlot[]>(slots);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 96;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near && el.scrollHeight > el.clientHeight + 120);
  };

  const scrollFeedToBottom = () => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  };

  useEffect(() => {
    setAgendaDraft(session.agenda);
  }, [session.id, session.agenda]);

  useEffect(() => {
    setDraftSlots(session.relaySlots ?? []);
  }, [session.id, session.relaySlots]);

  useEffect(() => {
    if (!handoffDirty) {
      setHandoffDraft(session.handoffMarkdown ?? '');
    }
  }, [session.id, session.handoffMarkdown, handoffDirty]);

  useEffect(() => {
    setHandoffDirty(false);
    setHandoffDraft(session.handoffMarkdown ?? '');
    setUltraBoost(false);
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  }, [session.id]);

  // Auto-scroll ONLY when the user is already near the bottom; never hijack reading older turns!
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      setShowScrollBottom(el.scrollHeight > el.clientHeight + 120);
    }
  }, [relayTurns]);

  // Collect all changed files from relay turns + pinned files + project tree files
  const changedFilePaths = useMemo(() => {
    const set = new Set<string>();
    for (const t of relayTurns) {
      for (const f of t.diffFiles ?? []) {
        set.add(f.path);
      }
    }
    return Array.from(set);
  }, [relayTurns]);

  const allTreeFiles = useMemo(() => flattenFilePaths(tree).slice(0, 250), [tree]);

  const loadFilePreview = async (relPath: string) => {
    if (!relPath) return;
    setSelectedFile(relPath);
    setFileLoading(true);
    setFileError('');
    try {
      const res = await api.readProjectFile(session.projectPath, relPath);
      setFileContent(
        res.truncated ? `${res.content}\n\n... (파일이 커서 앞부분 256KB만 표시됨)` : res.content
      );
    } catch (err) {
      setFileContent('');
      setFileError(err instanceof Error ? err.message : String(err));
    } finally {
      setFileLoading(false);
    }
  };

  useEffect(() => {
    if (inspectorTab === 'files' && !selectedFile) {
      const candidate = changedFilePaths[0] || session.pinnedFiles[0] || allTreeFiles[0] || '';
      if (candidate) {
        void loadFilePreview(candidate);
      }
    }
  }, [inspectorTab, changedFilePaths, session.pinnedFiles, allTreeFiles, selectedFile]);

  const commitAgenda = () => {
    if (agendaDraft !== session.agenda) {
      onPatchSession({ agenda: agendaDraft });
    }
  };

  const commitSlots = (next: RelaySlot[], resetNextIdx = false) => {
    setDraftSlots(next);
    const activeCount = next.filter((s) => s.enabled).length;
    onPatchSession({
      relaySlots: next,
      ...(resetNextIdx
        ? { relayNextIndex: 0 }
        : activeCount > 0 && nextIndex >= activeCount
          ? { relayNextIndex: 0 }
          : {}),
    });
  };

  const applyPreset = (
    items: Array<{
      agentId: AgentId;
      name: string;
      rolePrompt: string;
      permissionMode: RelayPermissionMode;
    }>
  ) => {
    const built: RelaySlot[] = items.map((it) => ({
      id: makeSlotId(),
      agentId: it.agentId,
      name: it.name,
      rolePrompt: it.rolePrompt,
      permissionMode: it.permissionMode,
      enabled: true,
    }));
    commitSlots(built, true);
  };

  const handleMoveSlot = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draftSlots.length) return;
    const next = [...draftSlots];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    commitSlots(next);
  };

  const handleToggleSlot = (index: number) => {
    const next = draftSlots.map((s, i) => (i === index ? { ...s, enabled: !s.enabled } : s));
    commitSlots(next);
  };

  const handleRemoveSlot = (index: number) => {
    if (draftSlots.length <= 1) return;
    const next = draftSlots.filter((_, i) => i !== index);
    commitSlots(next);
  };

  const handleAddSlot = () => {
    const enabledAgents = agents.filter((a) => a.enabled);
    const defaultEng: AgentId =
      enabledAgents.find((a) => a.id === 'agy')?.id ??
      enabledAgents[0]?.id ??
      'claude';
    const nextNum = draftSlots.length + 1;
    const next: RelaySlot[] = [
      ...draftSlots,
      {
        id: makeSlotId(),
        agentId: defaultEng,
        name: `${ENGINE_STYLE[defaultEng].label} 에이전트 #${nextNum}`,
        rolePrompt: '앞선 담당자의 인수인계 내용과 수정 파일을 이어받아 다음 단계 작업을 수행합니다.',
        permissionMode: 'write',
        enabled: true,
      },
    ];
    commitSlots(next);
  };

  const handleUpdateSlotField = (
    index: number,
    patch: Partial<RelaySlot>,
    immediateCommit = false
  ) => {
    const next = draftSlots.map((s, i) => (i === index ? { ...s, ...patch } : s));
    setDraftSlots(next);
    if (immediateCommit) {
      commitSlots(next);
    }
  };

  const handleRunNext = (turnsToRun = 1, targetSlotId?: string) => {
    const rawMsg = pmMessage.trim();
    if (rawMsg.startsWith('/')) {
      const resolved = resolveSlashInput(rawMsg, slashCommands, 'relay');
      if (resolved.kind === 'shell') {
        setPmMessage('');
        onRunInShell(resolved.command, resolved.shell);
        return;
      }
      if (resolved.kind === 'action') {
        setPmMessage('');
        if (resolved.action === 'settings') {
          onOpenSettings();
          return;
        }
        if (resolved.action === 'usage') {
          onOpenUsage();
          return;
        }
        if (resolved.action === 'note') {
          if (resolved.arg) onAddNote(resolved.arg);
          return;
        }
        commitAgenda();
        if (handoffDirty) {
          onPatchSession({ handoffMarkdown: handoffDraft });
          setHandoffDirty(false);
        }
        const useUltra = ultraBoost;
        setUltraBoost(false);
        onRunRelay({
          turnsToRun: resolved.action === 'cycle' ? Math.max(1, activeSlots.length) : 1,
          targetSlotId,
          userMessage: resolved.arg || undefined,
          ultraBoost: useUltra,
        });
        return;
      }
      if (resolved.kind === 'prompt') {
        commitAgenda();
        if (handoffDirty) {
          onPatchSession({ handoffMarkdown: handoffDraft });
          setHandoffDirty(false);
        }
        const useUltra = ultraBoost || Boolean(resolved.ultraBoost);
        setPmMessage('');
        setUltraBoost(false);
        onRunRelay({
          turnsToRun,
          targetSlotId,
          userMessage: resolved.expandedText,
          ultraBoost: useUltra,
        });
        return;
      }
    }

    commitAgenda();
    if (handoffDirty) {
      onPatchSession({ handoffMarkdown: handoffDraft });
      setHandoffDirty(false);
    }
    const useUltra = ultraBoost;
    setPmMessage('');
    setUltraBoost(false);
    onRunRelay({
      turnsToRun,
      targetSlotId,
      userMessage: rawMsg || undefined,
      ultraBoost: useUltra,
    });
  };

  const handleAddPmNoteOnly = () => {
    const rawMsg = pmMessage.trim();
    if (!rawMsg) return;
    if (rawMsg.startsWith('/')) {
      const resolved = resolveSlashInput(rawMsg, slashCommands, 'relay');
      if (resolved.kind === 'shell') {
        setPmMessage('');
        onRunInShell(resolved.command, resolved.shell);
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'settings') {
        setPmMessage('');
        onOpenSettings();
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'usage') {
        setPmMessage('');
        onOpenUsage();
        return;
      }
      if (resolved.kind === 'prompt') {
        setPmMessage('');
        onAddNote(resolved.expandedText);
        return;
      }
    }
    setPmMessage('');
    onAddNote(rawMsg);
  };

  const handleSaveHandoff = () => {
    onPatchSession({ handoffMarkdown: handoffDraft });
    setHandoffDirty(false);
  };

  const renderTurnCard = (turn: RelayTurn) => {
    if (turn.kind === 'user') {
      return (
        <div key={turn.id} className="relay-card relay-card-user">
          <div className="turn-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <User size={14} color="#f472b6" />
              <span>Turn #{turn.turnNumber} · 사용자 (PM 끼어들기)</span>
              {turn.nextSlotName && (
                <span className="badge badge-purple">→ @{turn.nextSlotName}</span>
              )}
            </div>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {new Date(turn.createdAt).toLocaleTimeString('ko-KR', { hour12: false })}
            </span>
          </div>
          <div className="turn-body">
            <MarkdownView content={turn.content} />
          </div>
        </div>
      );
    }

    const eng = turn.agentId ?? 'claude';
    const meta = ENGINE_STYLE[eng];
    const diffFiles = turn.diffFiles ?? [];
    const hasDiff = diffFiles.length > 0 || Boolean(turn.diffText?.trim());
    const diffOpen = expandedDiffs[turn.id] ?? false;

    return (
      <div
        key={turn.id}
        className="relay-card"
        style={{ borderLeft: `3px solid ${meta.dot}` }}
      >
        <div className="turn-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontWeight: 600 }}>
            <span className="relay-dot" style={{ background: meta.dot }} />
            <span>
              Turn #{turn.turnNumber} · {turn.slotName}
            </span>
            <span className={`badge ${meta.badgeClass}`}>{eng.toUpperCase()}</span>
            <span
              className={`badge ${turn.permissionMode === 'read-only' ? 'badge-ro' : 'badge-rw'}`}
              title={turn.permissionMode === 'read-only' ? '읽기 전용 턴' : '파일 수정 허용 턴'}
            >
              {turn.permissionMode === 'read-only' ? 'Read-Only' : 'Write'}
            </span>
            {turn.ultraBoost && (
              <span className="badge badge-ultra">
                <Rocket size={10} />
                ULTRA
              </span>
            )}
            {turn.status === 'streaming' && (
              <Loader2 size={13} className="spin" color="#58a6ff" />
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
            {turn.usage && turn.usage.totalTokens > 0 && (
              <span
                className={`usage-token-pill ${turn.usage.isLive ? 'is-live' : ''}`}
                title={formatUsageTooltip(turn.usage)}
              >
                {turn.usage.model && turn.usage.model !== `${eng}-default`
                  ? `${turn.usage.model} · `
                  : ''}
                {formatTokens(turn.usage.totalTokens)} tok
              </span>
            )}
            <ElapsedTimer startedAt={turn.createdAt} active={turn.status === 'streaming'} />
            {turn.durationMs ? `${(turn.durationMs / 1000).toFixed(1)}s` : ''}

            {!isRunning && turn.snapshotId && hasDiff && (
              <button
                className="btn-sm btn-danger"
                onClick={() => {
                  if (confirm(`Turn #${turn.turnNumber} (${turn.slotName}) 실행 직전 상태로 프로젝트 파일을 롤백할까요?`)) {
                    onRollbackTurn(turn.id);
                  }
                }}
                title="이 턴의 파일 수정 사항을 작업 전 스냅샷으로 1클릭 복원"
              >
                <Undo2 size={12} />
                롤백
              </button>
            )}

            {!isRunning && (
              <button
                className={`btn-sm ${
                  turn.status === 'error' || turn.status === 'aborted' || !turn.content.trim()
                    ? 'btn-danger'
                    : 'btn-ghost'
                }`}
                onClick={() => {
                  const useUltra = ultraBoost ? true : undefined;
                  if (ultraBoost) setUltraBoost(false);
                  onRetryTurn(turn.id, useUltra);
                }}
                title="이 AI 턴만 다시 실행"
              >
                <RotateCw size={12} />
                재시도
              </button>
            )}
          </div>
        </div>

        <div className="turn-body">
          <ActivityFeed items={turn.activities} running={turn.status === 'streaming'} />
          <MarkdownView content={turn.content} streaming={turn.status === 'streaming'} />

          {/* Changed files & collapsible Unified Diff */}
          {hasDiff && (
            <div className="relay-diff-box">
              <div
                className="relay-diff-toggle"
                onClick={() =>
                  setExpandedDiffs((prev) => ({ ...prev, [turn.id]: !diffOpen }))
                }
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {diffOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <FileDiff size={14} color="#3fb950" />
                  <strong>변경된 파일 ({diffFiles.length}개)</strong>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {diffFiles
                      .slice(0, 4)
                      .map((f) => f.path)
                      .join(', ')}
                    {diffFiles.length > 4 ? ` 외 ${diffFiles.length - 4}개` : ''}
                  </span>
                </div>
                <span style={{ fontSize: 11.5, color: 'var(--accent)' }}>
                  {diffOpen ? 'Diff 접기' : 'Diff 펼치기'}
                </span>
              </div>
              {diffOpen && (
                <div style={{ marginTop: 8 }}>
                  <DiffViewer files={diffFiles} diffText={turn.diffText ?? ''} />
                </div>
              )}
            </div>
          )}

          {/* Handoff baton strip */}
          {turn.status === 'done' && (turn.handoffSummary || turn.nextSlotName) && (
            <div className="relay-handoff-strip">
              <div style={{ fontWeight: 600, color: '#e3b341', display: 'flex', alignItems: 'center', gap: 6 }}>
                <ArrowRight size={13} />
                <span>
                  인수인계 완료 {turn.nextSlotName ? `→ 다음 바통: @${turn.nextSlotName}` : ''}
                </span>
              </div>
              {turn.handoffSummary && (
                <div className="relay-handoff-summary">{turn.handoffSummary}</div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="main-pane">
      {/* 1. Dynamic Visual Pipeline Bar */}
      <div className="relay-pipeline-bar">
        <div className="relay-pipeline-chain">
          {activeSlots.length === 0 ? (
            <span style={{ color: '#f85149', fontSize: 12.5, fontWeight: 600 }}>
              활성화된 에이전트가 없습니다. 우측 [파이프라인 편집]에서 추가/활성화해 주세요.
            </span>
          ) : (
            activeSlots.map((slot, idx) => {
              const meta = ENGINE_STYLE[slot.agentId];
              const isNext = idx === nextIndex;
              const agentHealth = agents.find((a) => a.id === slot.agentId);
              const warnUnready = agentHealth && (!agentHealth.enabled || !agentHealth.installed);
              return (
                <div key={slot.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <div
                    className={`relay-pipe-chip ${isNext ? 'is-next' : ''} ${warnUnready ? 'is-warn' : ''}`}
                    style={{ borderColor: isNext ? meta.dot : undefined }}
                    onClick={() => {
                      if (!isRunning) onPatchSession({ relayNextIndex: idx });
                    }}
                    title={
                      warnUnready
                        ? `${slot.agentId} CLI가 비활성화 또는 미설치 상태입니다 (설정 확인)`
                        : `클릭하면 다음 차례를 [${slot.name}]으로 지정합니다`
                    }
                  >
                    <span className="relay-dot" style={{ background: meta.dot }} />
                    <span className="relay-pipe-idx">{idx + 1}.</span>
                    <span className="relay-pipe-name">{slot.name}</span>
                    <span className="relay-pipe-perm">
                      {slot.permissionMode === 'read-only' ? 'RO' : 'RW'}
                    </span>
                    {isNext && <span className="relay-next-tag">다음</span>}
                    {!isRunning && (
                      <button
                        className="relay-chip-play"
                        title={`지금 바로 [${slot.name}] 1턴 실행`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRunNext(1, slot.id);
                        }}
                      >
                        <Play size={10} />
                      </button>
                    )}
                  </div>
                  {idx < activeSlots.length - 1 && (
                    <ArrowRight size={13} color="#627084" />
                  )}
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            className={`btn-sm ${showPipelineEditor ? 'btn-primary' : ''}`}
            onClick={() => setShowPipelineEditor((v) => !v)}
            title="에이전트 종류 · 숫자 · 순서 · 역할 프롬프트 자유 편집"
          >
            <SlidersHorizontal size={13} />
            파이프라인 편집 ({activeSlots.length})
          </button>
          <button
            className="btn-sm"
            onClick={() => setShowInspector((v) => !v)}
            title="우측 HANDOFF.md & 파일 뷰어 패널 열기/닫기"
          >
            {showInspector ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            {showInspector ? '인수인계서 숨기기' : 'HANDOFF · 파일'}
          </button>
        </div>
      </div>

      {/* 2. Collapsible Custom Pipeline Editor */}
      {showPipelineEditor && (
        <div className="relay-editor-drawer">
          <div className="relay-editor-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', marginRight: 4 }}>
                빠른 프리셋:
              </span>
              <button
                className="btn-sm"
                disabled={isRunning}
                onClick={() =>
                  applyPreset([
                    {
                      agentId: 'claude',
                      name: 'Claude 설계·구현',
                      rolePrompt: '요구사항 분석, 구조 설계 및 핵심 코드 구현을 수행합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'agy',
                      name: 'AGY 보완·검증',
                      rolePrompt: '구현된 코드를 이어받아 완성도를 높이고 테스트·예외 처리를 검증합니다.',
                      permissionMode: 'write',
                    },
                  ])
                }
              >
                Claude ➔ AGY (2인)
              </button>
              <button
                className="btn-sm"
                disabled={isRunning}
                onClick={() =>
                  applyPreset([
                    {
                      agentId: 'claude',
                      name: 'Claude 설계',
                      rolePrompt: '요구사항 분석, 아키텍처·파일 구조 설계 및 스켈레톤 코드를 작성합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'agy',
                      name: 'AGY 핵심구현',
                      rolePrompt: '설계를 바탕으로 핵심 로직과 테스트를 구현하고 실행 검증합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'codex',
                      name: 'Codex 코드리뷰',
                      rolePrompt: '변경된 코드와 Diff를 비판적으로 검수하고 버그·개선 사항을 정리합니다.',
                      permissionMode: 'read-only',
                    },
                  ])
                }
              >
                Claude ➔ AGY ➔ Codex (3인)
              </button>
              <button
                className="btn-sm"
                disabled={isRunning}
                onClick={() =>
                  applyPreset([
                    {
                      agentId: 'claude',
                      name: 'Claude 설계',
                      rolePrompt: '요구사항 분석 및 모듈 아키텍처와 인터페이스 초안을 작성합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'codex',
                      name: 'Codex 구현',
                      rolePrompt: '설계와 인수인계서를 바탕으로 핵심 비즈니스 로직을 구현합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'agy',
                      name: 'AGY 검증·리팩토링',
                      rolePrompt: '예외 처리·테스트 보강 및 코드 품질 리팩토링을 수행합니다.',
                      permissionMode: 'write',
                    },
                  ])
                }
              >
                Claude ➔ Codex ➔ AGY (3인)
              </button>
              <button
                className="btn-sm"
                disabled={isRunning}
                onClick={() =>
                  applyPreset([
                    {
                      agentId: 'claude',
                      name: 'Claude 구현',
                      rolePrompt: '기능 설계 및 실제 소스 코드 구현을 담당합니다.',
                      permissionMode: 'write',
                    },
                    {
                      agentId: 'codex',
                      name: 'Codex 교차검수',
                      rolePrompt: '구현된 코드를 읽기 전용으로 리뷰하고 결함·개선안을 피드백합니다.',
                      permissionMode: 'read-only',
                    },
                  ])
                }
              >
                Claude ➔ Codex (2인)
              </button>
            </div>

            <button
              className="btn-sm btn-success"
              disabled={isRunning}
              onClick={handleAddSlot}
            >
              <Plus size={13} />
              에이전트 추가
            </button>
          </div>

          <div className="relay-slot-list">
            {draftSlots.map((slot, idx) => {
              const meta = ENGINE_STYLE[slot.agentId];
              const slotModels = modelsMap[slot.agentId] ?? [];
              return (
                <div
                  key={slot.id}
                  className={`relay-slot-row ${slot.enabled ? '' : 'is-disabled'}`}
                >
                  <div className="relay-slot-row-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={slot.enabled}
                          disabled={isRunning}
                          onChange={() => handleToggleSlot(idx)}
                        />
                        <strong style={{ color: meta.dot, minWidth: 22 }}>#{idx + 1}</strong>
                      </label>

                      <select
                        value={slot.agentId}
                        disabled={isRunning}
                        onChange={(e) => {
                          const nextEng = e.target.value as AgentId;
                          handleUpdateSlotField(
                            idx,
                            { agentId: nextEng, modelOverride: '' },
                            true
                          );
                        }}
                        style={{ padding: '4px 8px', fontSize: 12 }}
                      >
                        {(['claude', 'agy', 'codex'] as AgentId[]).map((id) => {
                          const h = agents.find((a) => a.id === id);
                          const tag = h ? (h.installed ? '' : ' (미설치)') : '';
                          return (
                            <option key={id} value={id}>
                              {ENGINE_STYLE[id].label} ({id}){tag}
                            </option>
                          );
                        })}
                      </select>

                      <input
                        type="text"
                        value={slot.name}
                        disabled={isRunning}
                        onChange={(e) => handleUpdateSlotField(idx, { name: e.target.value })}
                        onBlur={() => commitSlots(draftSlots)}
                        placeholder="표시 이름 (예: Claude 설계)"
                        style={{ width: 150, padding: '4px 8px', fontSize: 12 }}
                      />

                      <select
                        value={slot.permissionMode}
                        disabled={isRunning}
                        onChange={(e) =>
                          handleUpdateSlotField(
                            idx,
                            { permissionMode: e.target.value as RelayPermissionMode },
                            true
                          )
                        }
                        style={{ padding: '4px 8px', fontSize: 12 }}
                      >
                        <option value="write">Write (파일 수정 허용)</option>
                        <option value="read-only">Read-Only (읽기/리뷰 전용)</option>
                      </select>

                      {slotModels.length > 0 && (
                        <select
                          value={slot.modelOverride ?? ''}
                          disabled={isRunning}
                          onChange={(e) =>
                            handleUpdateSlotField(
                              idx,
                              { modelOverride: e.target.value || undefined },
                              true
                            )
                          }
                          style={{ maxWidth: 185, padding: '4px 8px', fontSize: 12 }}
                          title="이 슬롯에서만 다른 모델 사용 (비워두면 설정 기본 모델 사용)"
                        >
                          <option value="">모델: 설정 기본값</option>
                          {slotModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className="btn-sm btn-ghost"
                        disabled={isRunning || idx === 0}
                        onClick={() => handleMoveSlot(idx, -1)}
                        title="순서 위로 이동"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        className="btn-sm btn-ghost"
                        disabled={isRunning || idx === draftSlots.length - 1}
                        onClick={() => handleMoveSlot(idx, 1)}
                        title="순서 아래로 이동"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        className="btn-sm btn-danger"
                        disabled={isRunning || draftSlots.length <= 1}
                        onClick={() => handleRemoveSlot(idx)}
                        title="이 에이전트 슬롯 삭제"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={slot.rolePrompt}
                    disabled={isRunning}
                    onChange={(e) => handleUpdateSlotField(idx, { rolePrompt: e.target.value })}
                    onBlur={() => commitSlots(draftSlots)}
                    placeholder="이 에이전트가 맡을 구체적 역할 프롬프트를 입력하세요..."
                    style={{ width: '100%', padding: '5px 8px', fontSize: 12, color: 'var(--text-muted)' }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Goal & Execution Control Strip */}
      <div className="control-strip">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 260 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
            개발 과제
          </span>
          <input
            type="text"
            value={agendaDraft}
            disabled={isRunning}
            onChange={(e) => setAgendaDraft(e.target.value)}
            onBlur={commitAgenda}
            placeholder="AI 팀이 함께 인수인계하며 진행할 개발 목표나 작업 지시를 입력하세요..."
            style={{ flex: 1, padding: '6px 10px', fontSize: 13 }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            className={`btn-sm ${ultraBoost ? 'btn-ultra-on' : ''}`}
            disabled={isRunning}
            onClick={() => setUltraBoost((v) => !v)}
            title="다음 1턴에만 최고 추론 강도(Ultra Boost) 적용 (전송 후 자동 해제)"
          >
            <Rocket size={13} />
            ULTRA {ultraBoost ? 'ON' : ''}
          </button>

          {!isRunning ? (
            <>
              <button
                className="btn-primary"
                disabled={activeSlots.length === 0}
                onClick={() => handleRunNext(1)}
                title="현재 차례 에이전트 1턴만 실행하고 HANDOFF.md를 갱신합니다"
              >
                <Play size={14} />
                1턴 진행{nextSlot ? ` (${nextSlot.name})` : ''}
              </button>
              <button
                className="btn-success"
                disabled={activeSlots.length === 0}
                onClick={() => handleRunNext(activeSlots.length)}
                title={`현재 활성화된 ${activeSlots.length}명의 에이전트를 순서대로 1바퀴 자동 릴레이합니다`}
              >
                <Repeat size={14} />
                1사이클 릴레이 ({activeSlots.length}턴)
              </button>
            </>
          ) : (
            <button className="btn-danger" onClick={onAbort}>
              <Square size={13} />
              실행 중단
            </button>
          )}
        </div>
      </div>

      {/* Live status ticker */}
      {(isRunning || statusMessage) && (
        <div className="status-banner">
          {isRunning && <Loader2 size={13} className="spin" color="#58a6ff" />}
          <span>{statusMessage || '에이전트 작업 중...'}</span>
        </div>
      )}

      {/* 4. Main Split Body: Chat Feed + Right Inspector (HANDOFF.md & File Viewer) */}
      <div className="relay-body">
        {/* Left: Chat Feed + Bottom PM Bar */}
        <div className="relay-chat-column">
          <div className="relay-feed-wrap">
            <div className="relay-feed" ref={feedRef} onScroll={handleFeedScroll}>
              {relayTurns.length === 0 ? (
                <div className="empty-hero" style={{ marginTop: 32 }}>
                  <h3 style={{ marginTop: 0 }}>자유 커스텀 멀티 AI 핸드오프 스튜디오</h3>
                  <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                    상단 <strong>파이프라인 편집</strong>에서 에이전트 종류(Claude · AGY · Codex),
                    숫자, 순서, 권한(Write / Read-Only)을 원하는 대로 배치한 뒤{' '}
                    <strong>1턴 진행</strong> 또는 <strong>1사이클 릴레이</strong>를 시작하세요.
                  </p>
                  <p style={{ color: 'var(--text-dim)', fontSize: 12 }}>
                    하단 입력창에 <code>/</code>를 입력하면 <code>/plan</code> · <code>/boost</code> ·{' '}
                    <code>/review</code> · <code>/ps</code> · <code>/cmd</code> 및 로컬 스킬을 바로 쓸 수 있습니다.
                  </p>
                </div>
              ) : (
                relayTurns.map((t) => renderTurnCard(t))
              )}
            </div>

            {showScrollBottom && (
              <button
                type="button"
                className="scroll-bottom-pill"
                onClick={scrollFeedToBottom}
                title="맨 아래 최신 응답으로 이동"
              >
                <ArrowDown size={13} />
                {isRunning ? '실시간 진행 보기' : '최신 답변으로'}
              </button>
            )}
          </div>

          {/* Bottom PM Intervention Bar */}
          <div className="relay-pm-bar">
            <SlashCommandInput
              value={pmMessage}
              disabled={isRunning}
              mode="relay"
              commands={slashCommands}
              onChange={setPmMessage}
              onSubmit={() => handleRunNext(1)}
              placeholder={
                nextSlot
                  ? `👤 PM 지시 또는 /명령어 입력 (/plan, /boost, /ps, /cmd ... · Enter = @${nextSlot.name} 실행)`
                  : '👤 PM 지시 또는 /명령어 입력 (/plan, /boost, /ps, /cmd ...)'
              }
              style={{ flex: 1, padding: '8px 11px', fontSize: 13 }}
            />
            <button
              disabled={isRunning || !pmMessage.trim()}
              onClick={handleAddPmNoteOnly}
              title="바로 실행하지 않고 단톡방과 HANDOFF.md에만 지시사항을 추가합니다"
            >
              <MessageSquarePlus size={14} />
              지시만 남기기
            </button>
            <button
              className="btn-purple"
              disabled={isRunning || activeSlots.length === 0 || !pmMessage.trim()}
              onClick={() => handleRunNext(1)}
              title="지시 또는 /명령어를 반영해 즉시 다음 에이전트 1턴을 실행합니다"
            >
              <Send size={14} />
              지시 + 실행
            </button>
          </div>
        </div>

        {/* Right: HANDOFF.md & File Viewer Inspector */}
        {showInspector && (
          <div className="relay-inspector">
            <div className="relay-inspector-tabs">
              <button
                className={`relay-itab ${inspectorTab === 'handoff' ? 'active' : ''}`}
                onClick={() => setInspectorTab('handoff')}
              >
                <FileText size={13} />
                HANDOFF.md
                {handoffDirty && <span className="relay-dirty-dot" title="저장되지 않은 수정 있음" />}
              </button>
              <button
                className={`relay-itab ${inspectorTab === 'files' ? 'active' : ''}`}
                onClick={() => setInspectorTab('files')}
              >
                <FileCode2 size={13} />
                파일 뷰어 {changedFilePaths.length > 0 ? `(${changedFilePaths.length})` : ''}
              </button>
            </div>

            {inspectorTab === 'handoff' ? (
              <div className="relay-inspector-pane">
                <div className="relay-inspector-toolbar">
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    매 턴 자동 갱신 · 직접 수정 가능
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {handoffDirty && (
                      <button
                        className="btn-sm btn-ghost"
                        onClick={() => {
                          setHandoffDraft(session.handoffMarkdown ?? '');
                          setHandoffDirty(false);
                        }}
                      >
                        <RotateCcw size={12} />
                        되돌리기
                      </button>
                    )}
                    <button
                      className={`btn-sm ${handoffDirty ? 'btn-success' : ''}`}
                      disabled={!handoffDirty}
                      onClick={handleSaveHandoff}
                    >
                      <Save size={12} />
                      저장
                    </button>
                  </div>
                </div>
                <textarea
                  className="relay-handoff-textarea"
                  value={handoffDraft}
                  onChange={(e) => {
                    setHandoffDraft(e.target.value);
                    setHandoffDirty(true);
                  }}
                />
              </div>
            ) : (
              <div className="relay-inspector-pane">
                <div className="relay-inspector-toolbar" style={{ gap: 6 }}>
                  <select
                    value={selectedFile}
                    onChange={(e) => void loadFilePreview(e.target.value)}
                    style={{ flex: 1, minWidth: 0, padding: '4px 7px', fontSize: 12 }}
                  >
                    <option value="" disabled>
                      볼 파일 선택...
                    </option>
                    {changedFilePaths.length > 0 && (
                      <optgroup label="이번 릴레이에서 변경된 파일">
                        {changedFilePaths.map((p) => (
                          <option key={`chg:${p}`} value={p}>
                            ★ {p}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {session.pinnedFiles.length > 0 && (
                      <optgroup label="핀 고정된 참고 파일">
                        {session.pinnedFiles.map((p) => (
                          <option key={`pin:${p}`} value={p}>
                            📌 {p}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="프로젝트 전체 파일">
                      {allTreeFiles.map((p) => (
                        <option key={`all:${p}`} value={p}>
                          {p}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <button
                    className="btn-sm"
                    onClick={() => {
                      onRefreshTree();
                      if (selectedFile) void loadFilePreview(selectedFile);
                    }}
                    title="파일 내용 및 트리 새로고침"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>

                {fileLoading ? (
                  <div className="empty-box" style={{ margin: 12 }}>
                    <Loader2 size={14} className="spin" /> 파일 읽는 중...
                  </div>
                ) : fileError ? (
                  <div className="empty-box" style={{ margin: 12, color: '#f85149' }}>
                    {fileError}
                  </div>
                ) : !selectedFile ? (
                  <div className="empty-box" style={{ margin: 12 }}>
                    <Eye size={14} /> 상단 드롭다운에서 프로젝트 파일을 선택하면 내용이 표시됩니다.
                  </div>
                ) : (
                  <pre className="relay-file-code">{fileContent}</pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
