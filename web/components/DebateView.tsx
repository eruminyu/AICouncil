import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Play,
  Square,
  ArrowLeftRight,
  Sparkles,
  FileCheck2,
  Columns2,
  List,
  Loader2,
  Send,
  FileEdit,
  Rocket,
  RotateCw,
} from 'lucide-react';
import type {
  AgentHealth,
  AgentId,
  DebateTurn,
  HostShellKind,
  RolePreset,
  SessionState,
  SlashCommandDef,
} from '../../shared/types';
import { resolveSlashInput } from '../utils/slashCommands';
import { formatTokens, formatUsageTooltip } from '../utils/usageFormat';
import { MarkdownView } from './MarkdownView';
import { ActivityFeed, ElapsedTimer } from './ActivityFeed';
import { SlashCommandInput } from './SlashCommandInput';

interface DebateViewProps {
  session: SessionState;
  agents: AgentHealth[];
  rolePresets: RolePreset[];
  slashCommands: SlashCommandDef[];
  statusMessage: string;
  onPatchSession: (patch: Partial<SessionState>) => void;
  onRunDebate: (steering?: string, ultraBoost?: boolean) => void;
  onRunThirdOpinion: (agentId: AgentId, steering?: string, ultraBoost?: boolean) => void;
  onRetryTurn: (turnId: string, ultraBoost?: boolean) => void;
  onFinalize: () => void;
  onAbort: () => void;
  onOpenSpecEditor: () => void;
  onRunInShell: (command: string, shell?: HostShellKind) => void;
  onOpenSettings: () => void;
  onOpenUsage: () => void;
}

export function DebateView({
  session,
  agents,
  rolePresets,
  slashCommands,
  statusMessage,
  onPatchSession,
  onRunDebate,
  onRunThirdOpinion,
  onRetryTurn,
  onFinalize,
  onAbort,
  onOpenSpecEditor,
  onRunInShell,
  onOpenSettings,
  onOpenUsage,
}: DebateViewProps) {
  const [agendaDraft, setAgendaDraft] = useState(session.agenda);
  const [steering, setSteering] = useState('');
  const [ultraBoost, setUltraBoost] = useState(false);
  const [splitView, setSplitView] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const handleDebateScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near && el.scrollHeight > el.clientHeight + 120);
  };

  const scrollDebateToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  };

  useEffect(() => {
    setAgendaDraft(session.agenda);
    setUltraBoost(false);
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  }, [session.id, session.agenda]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      setShowScrollBottom(el.scrollHeight > el.clientHeight + 120);
    }
  }, [session.turns]);

  const enabledAgents = agents.filter((a) => a.enabled);
  const codexAgent = enabledAgents.find((a) => a.id === 'codex');
  const isRunning = session.runStatus === 'running';

  // Group turns by round for clean side-by-side split view
  const groupedRounds = useMemo(() => {
    const map = new Map<number, DebateTurn[]>();
    for (const turn of session.turns) {
      const list = map.get(turn.round) ?? [];
      list.push(turn);
      map.set(turn.round, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [session.turns]);

  const commitAgenda = () => {
    if (agendaDraft !== session.agenda) {
      onPatchSession({ agenda: agendaDraft });
    }
  };

  const handleRun = () => {
    const rawNote = steering.trim();
    if (rawNote.startsWith('/')) {
      const resolved = resolveSlashInput(rawNote, slashCommands, 'debate');
      if (resolved.kind === 'shell') {
        setSteering('');
        onRunInShell(resolved.command, resolved.shell);
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'settings') {
        setSteering('');
        onOpenSettings();
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'usage') {
        setSteering('');
        onOpenUsage();
        return;
      }
      if (resolved.kind === 'prompt') {
        commitAgenda();
        const useUltra = ultraBoost || Boolean(resolved.ultraBoost);
        setSteering('');
        setUltraBoost(false);
        onRunDebate(resolved.expandedText, useUltra);
        return;
      }
    }
    commitAgenda();
    const useUltra = ultraBoost;
    setSteering('');
    setUltraBoost(false); // 1회성: 전송 즉시 자동 해제
    onRunDebate(rawNote || undefined, useUltra);
  };

  const handleCodexOpinion = () => {
    const rawNote = steering.trim();
    let finalNote = rawNote;
    let useUltra = ultraBoost;
    if (rawNote.startsWith('/')) {
      const resolved = resolveSlashInput(rawNote, slashCommands, 'debate');
      if (resolved.kind === 'shell') {
        setSteering('');
        onRunInShell(resolved.command, resolved.shell);
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'settings') {
        setSteering('');
        onOpenSettings();
        return;
      }
      if (resolved.kind === 'action' && resolved.action === 'usage') {
        setSteering('');
        onOpenUsage();
        return;
      }
      if (resolved.kind === 'prompt') {
        finalNote = resolved.expandedText;
        useUltra = useUltra || Boolean(resolved.ultraBoost);
      }
    }
    commitAgenda();
    setSteering('');
    setUltraBoost(false); // 1회성: 전송 즉시 자동 해제
    onRunThirdOpinion('codex', finalNote || undefined, useUltra);
  };

  const renderTurnCard = (turn: DebateTurn) => (
    <div key={turn.id} className={`turn-card slot-${turn.slot}`}>
      <div className="turn-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
          <span>{turn.roleLabel}</span>
          {turn.agentId && <span className="badge badge-blue">{turn.agentId.toUpperCase()}</span>}
          {turn.ultraBoost && (
            <span className="badge badge-ultra">
              <Rocket size={10} />
              ULTRA
            </span>
          )}
          {turn.status === 'streaming' && <Loader2 size={13} className="spin" color="#58a6ff" />}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#8b98ab' }}>
          {turn.usage && turn.usage.totalTokens > 0 && (
            <span
              className={`usage-token-pill ${turn.usage.isLive ? 'is-live' : ''}`}
              title={formatUsageTooltip(turn.usage)}
            >
              {turn.usage.model && !turn.usage.model.endsWith('-default')
                ? `${turn.usage.model} · `
                : ''}
              {formatTokens(turn.usage.totalTokens)} tok
            </span>
          )}
          <ElapsedTimer startedAt={turn.createdAt} active={turn.status === 'streaming'} />
          {turn.durationMs ? `${(turn.durationMs / 1000).toFixed(1)}s` : ''}
          {(turn.slot === 'A' || turn.slot === 'B' || turn.slot === 'C') && !isRunning && (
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
              title="이전 턴들은 유지한 채 이 AI 턴만 다시 실행합니다"
            >
              <RotateCw size={12} />
              {turn.status === 'error' || turn.status === 'aborted' || !turn.content.trim()
                ? '이 턴 재시도'
                : '재시도'}
            </button>
          )}
        </div>
      </div>
      <div className="turn-body">
        <ActivityFeed items={turn.activities} running={turn.status === 'streaming'} />
        <MarkdownView content={turn.content} streaming={turn.status === 'streaming'} />
      </div>
    </div>
  );

  return (
    <div className="main-pane">
      {/* Control Strip */}
      <div className="control-strip">
        <div className="control-group">
          <span>프리셋</span>
          <select
            value={session.rolePresetId}
            disabled={isRunning}
            onChange={(e) => onPatchSession({ rolePresetId: e.target.value })}
          >
            {rolePresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="control-group">
          <span>A (초안)</span>
          <select
            value={session.agentA}
            disabled={isRunning}
            onChange={(e) => onPatchSession({ agentA: e.target.value as AgentId })}
          >
            {enabledAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.model ? ` (${a.model})` : ''}
              </option>
            ))}
          </select>

          <button
            className="btn-sm btn-ghost"
            disabled={isRunning}
            title="A와 B 역할 맞바꾸기"
            onClick={() =>
              onPatchSession({ agentA: session.agentB, agentB: session.agentA })
            }
          >
            <ArrowLeftRight size={14} />
          </button>

          <span>B (레드팀)</span>
          <select
            value={session.agentB}
            disabled={isRunning}
            onChange={(e) => onPatchSession({ agentB: e.target.value as AgentId })}
          >
            {enabledAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.model ? ` (${a.model})` : ''}
              </option>
            ))}
          </select>
        </div>

        {session.automationMode === 'semi-auto' && (
          <div className="control-group">
            <span>반자동 라운드</span>
            <input
              type="number"
              min={1}
              max={5}
              value={session.semiAutoRounds}
              disabled={isRunning}
              onChange={(e) =>
                onPatchSession({ semiAutoRounds: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })
              }
              style={{ width: 56, padding: '4px 6px' }}
            />
          </div>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <button
            className="btn-sm"
            onClick={() => setSplitView((v) => !v)}
            title="좌우 비교 / 타임라인 보기 전환"
          >
            {splitView ? <Columns2 size={14} /> : <List size={14} />}
            {splitView ? '좌우 비교' : '타임라인'}
          </button>

          {(session.specMarkdown || session.tasksMarkdown) && (
            <button className="btn-sm btn-success" onClick={onOpenSpecEditor}>
              <FileEdit size={14} />
              SPEC · TASKS ({session.tasks.length})
            </button>
          )}
        </div>
      </div>

      {/* Agenda Input */}
      <div className="agenda-bar">
        <textarea
          placeholder="토론할 안건(기획 아이디어, 시스템 설계, 아키텍처 트레이드오프 등)을 입력하세요. 좌측에서 기준 마크다운/코드 파일을 핀(Pin)해 함께 참고시킬 수 있습니다."
          value={agendaDraft}
          disabled={isRunning}
          onChange={(e) => setAgendaDraft(e.target.value)}
          onBlur={commitAgenda}
        />
      </div>

      {/* Status / Gate Banner */}
      {(isRunning || session.gateMessage) && (
        <div
          className={`status-banner ${
            isRunning
              ? 'running'
              : session.runStatus === 'error'
                ? 'error'
                : 'gate'
          }`}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isRunning && <Loader2 size={15} className="spin" />}
            <span>{isRunning ? statusMessage || '에이전트 응답 생성 중...' : session.gateMessage}</span>
          </div>
          {isRunning && (
            <button className="btn-sm btn-danger" onClick={onAbort}>
              <Square size={12} />
              중단
            </button>
          )}
        </div>
      )}

      {/* Turns Display */}
      <div className="relay-feed-wrap">
        <div className="content-scroll" ref={scrollRef} onScroll={handleDebateScroll}>
          {session.turns.length === 0 ? (
            <div className="empty-box" style={{ margin: 'auto', maxWidth: 520 }}>
              <h3 style={{ marginTop: 0, color: '#e6edf3' }}>역할 분리 듀얼 토론을 시작해 보세요</h3>
              <p style={{ marginBottom: 8 }}>
                위 안건을 입력하고 <strong>토론 시작</strong>을 누르면, <strong>{session.agentA.toUpperCase()}</strong>가
                초안을 제안하고 <strong>{session.agentB.toUpperCase()}</strong>가 레드팀 관점으로 반박합니다.
              </p>
              <p style={{ margin: 0, fontSize: 12.5 }}>
                토론 중에는 원본 프로젝트 파일이 절대 수정되지 않습니다 (Read-Only 격리).
              </p>
            </div>
          ) : (
            groupedRounds.map(([round, turns]) => {
              const userTurns = turns.filter((t) => t.slot === 'user');
              const pairTurns = turns.filter((t) => t.slot === 'A' || t.slot === 'B');
              const extraTurns = turns.filter((t) => t.slot === 'C' || t.slot === 'summary');

              return (
                <div key={round} className="round-block">
                  <div className="round-divider">Round {round}</div>
                  {userTurns.map(renderTurnCard)}
                  {pairTurns.length > 0 &&
                    (splitView ? (
                      <div className="split-grid">{pairTurns.map(renderTurnCard)}</div>
                    ) : (
                      pairTurns.map(renderTurnCard)
                    ))}
                  {extraTurns.map(renderTurnCard)}
                </div>
              );
            })
          )}
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="scroll-bottom-pill"
            onClick={scrollDebateToBottom}
            title="맨 아래 최신 응답으로 이동"
          >
            <ArrowDown size={13} />
            {isRunning ? '실시간 진행 보기' : '최신 답변으로'}
          </button>
        )}
      </div>

      {/* Bottom Human-in-the-loop Steering Dock */}
      <div className="steering-dock">
        <div className="steering-row">
          <SlashCommandInput
            multiline
            mode="debate"
            commands={slashCommands}
            placeholder={
              session.turns.length === 0
                ? '추가 방향 지시 또는 /명령어 입력 (/plan, /boost, /grill, /ps, /cmd ... · Ctrl+Enter 실행)'
                : '중간 개입 코멘트 또는 /명령어 입력 (예: "/grill", "/boost ...", "B의 2번 지적은 수용해줘" · Ctrl+Enter)'
            }
            value={steering}
            disabled={isRunning}
            onChange={setSteering}
            onSubmit={() => {
              if (!isRunning && (agendaDraft.trim() || steering.trim().startsWith('/'))) {
                handleRun();
              }
            }}
          />
        </div>
        <div className="steering-actions">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className={`ultra-toggle ${ultraBoost ? 'active' : ''}`}
              disabled={isRunning}
              onClick={() => setUltraBoost((v) => !v)}
              title="1회성 울트라 부스트: 이번 1라운드만 Claude(ultracode/xhigh) · AGY(max 심층) · Codex(ultra)로 실행하고 전송 후 자동으로 꺼집니다."
            >
              <Rocket size={13} />
              {ultraBoost ? '울트라 ON (이번 1R 후 자동 OFF)' : '울트라 (1회성)'}
            </button>

            {!isRunning ? (
              <button
                className="btn-primary"
                disabled={!agendaDraft.trim()}
                onClick={handleRun}
              >
                {ultraBoost ? (
                  <Rocket size={14} />
                ) : session.turns.length === 0 ? (
                  <Play size={14} />
                ) : (
                  <Send size={14} />
                )}
                {ultraBoost
                  ? '울트라 1라운드 실행'
                  : session.turns.length === 0
                    ? session.automationMode === 'semi-auto'
                      ? `토론 시작 (반자동 ${session.semiAutoRounds}R)`
                      : '토론 시작 (안전 1R)'
                    : steering.trim()
                      ? '개입 코멘트 반영 & 다음 라운드'
                      : session.automationMode === 'semi-auto'
                        ? `다음 ${session.semiAutoRounds}라운드 진행`
                        : '다음 1라운드 진행'}
              </button>
            ) : (
              <button className="btn-danger" onClick={onAbort}>
                <Square size={14} />
                실행 중지
              </button>
            )}

            {codexAgent && session.turns.length > 0 && (
              <button
                className="btn-purple"
                disabled={isRunning}
                onClick={handleCodexOpinion}
                title="남은 Codex 크레딧을 활용해 현재 토론에 제3의 레드팀 의견을 1턴만 받아옵니다"
              >
                <Sparkles size={14} />
                {ultraBoost ? '+ Codex 울트라 1턴 검토' : '+ Codex 1턴 추가검토'}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn-success"
              disabled={isRunning || session.turns.length === 0}
              onClick={() => {
                commitAgenda();
                onFinalize();
              }}
              title="지금까지의 토론 합의안을 SPEC.md와 TASKS.md 체크리스트로 정리합니다"
            >
              <FileCheck2 size={14} />
              SPEC + TASKS로 확정
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
