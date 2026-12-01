import { useEffect, useState } from 'react';
import {
  Play,
  Square,
  ArrowLeftRight,
  FileEdit,
  RotateCcw,
  CheckCircle2,
  Wrench,
  AlertTriangle,
  AlertOctagon,
  Loader2,
  Terminal,
  Rocket,
} from 'lucide-react';
import type {
  AgentHealth,
  AgentId,
  BuildAttempt,
  HostShellKind,
  SessionState,
  SlashCommandDef,
} from '../../shared/types';
import { resolveSlashInput } from '../utils/slashCommands';
import { formatTokens, formatUsageTooltip } from '../utils/usageFormat';
import { MarkdownView } from './MarkdownView';
import { DiffViewer } from './DiffViewer';
import { ActivityFeed, ElapsedTimer } from './ActivityFeed';
import { SlashCommandInput } from './SlashCommandInput';

interface BuildViewProps {
  session: SessionState;
  agents: AgentHealth[];
  slashCommands: SlashCommandDef[];
  statusMessage: string;
  onPatchSession: (patch: Partial<SessionState>) => void;
  onRunBuild: (taskId?: string, ultraBoost?: boolean) => void;
  onApproveGate: (
    action: 'approve_next' | 'revise',
    customFixHint?: string,
    ultraBoost?: boolean
  ) => void;
  onRollbackAttempt: (attemptId: string) => void;
  onAbort: () => void;
  onOpenSpecEditor: () => void;
  onSwitchToDebate: () => void;
  onRunInShell: (command: string, shell?: HostShellKind) => void;
  onOpenSettings: () => void;
  onOpenUsage: () => void;
}

function AttemptCard({
  attempt,
  isRunning,
  onRollback,
}: {
  attempt: BuildAttempt;
  isRunning: boolean;
  onRollback: (id: string) => void;
}) {
  const [tab, setTab] = useState<'verdict' | 'diff' | 'worker' | 'verify'>('verdict');

  const verdict = attempt.verdict;
  const verdictIcon =
    verdict?.verdict === 'PASS' ? (
      <CheckCircle2 size={16} color="#3fb950" />
    ) : verdict?.verdict === 'MINOR_FIX' ? (
      <AlertTriangle size={16} color="#d29922" />
    ) : verdict?.verdict === 'BLOCKER' ? (
      <AlertOctagon size={16} color="#f85149" />
    ) : null;

  return (
    <div className="attempt-card">
      <div className="attempt-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong>
            [{attempt.taskId}] {attempt.taskTitle}
          </strong>
          <span className="badge">시도 #{attempt.attempt}</span>
          <span className="badge badge-blue">Worker: {attempt.workerAgentId.toUpperCase()}</span>
          <span className="badge badge-purple">Reviewer: {attempt.reviewerAgentId.toUpperCase()}</span>
          {attempt.ultraBoost && (
            <span className="badge badge-ultra">
              <Rocket size={10} />
              ULTRA
            </span>
          )}
          {(attempt.status === 'working' ||
            attempt.status === 'verifying' ||
            attempt.status === 'reviewing') && (
            <span className="badge badge-blue">
              <Loader2 size={11} className="spin" />
              {attempt.status === 'working'
                ? '작업 중'
                : attempt.status === 'verifying'
                  ? '검증 명령 중'
                  : '리뷰 중'}
            </span>
          )}
          {verdict && (
            <span
              className={`badge ${
                verdict.verdict === 'PASS'
                  ? 'badge-git'
                  : verdict.verdict === 'MINOR_FIX'
                    ? 'badge-local'
                    : ''
              }`}
              style={
                verdict.verdict === 'BLOCKER'
                  ? { background: 'rgba(248,81,73,0.2)', color: '#ffa19b', borderColor: '#f85149' }
                  : undefined
              }
            >
              {verdict.verdict}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {attempt.workerUsage && attempt.workerUsage.totalTokens > 0 && (
            <span
              className={`usage-token-pill ${attempt.workerUsage.isLive ? 'is-live' : ''}`}
              title={`[Worker]\n${formatUsageTooltip(attempt.workerUsage)}`}
            >
              W {formatTokens(attempt.workerUsage.totalTokens)}
            </span>
          )}
          {attempt.reviewerUsage && attempt.reviewerUsage.totalTokens > 0 && (
            <span
              className={`usage-token-pill ${attempt.reviewerUsage.isLive ? 'is-live' : ''}`}
              title={`[Reviewer]\n${formatUsageTooltip(attempt.reviewerUsage)}`}
            >
              R {formatTokens(attempt.reviewerUsage.totalTokens)}
            </span>
          )}
          <ElapsedTimer
            startedAt={attempt.createdAt}
            active={
              attempt.status === 'working' ||
              attempt.status === 'verifying' ||
              attempt.status === 'reviewing'
            }
          />
          {attempt.durationMs && (
            <span style={{ fontSize: 11.5, color: '#8b98ab' }}>
              {(attempt.durationMs / 1000).toFixed(1)}s
            </span>
          )}
          {attempt.snapshotId && (
            <button
              className="btn-sm btn-danger"
              disabled={isRunning}
              onClick={() => {
                if (
                  confirm(
                    `[${attempt.taskId}] 시도 #${attempt.attempt} 작업 직전 스냅샷으로 프로젝트 파일을 되돌릴까요?`
                  )
                ) {
                  onRollback(attempt.id);
                }
              }}
              title="이 태스크 작업 직전 파일 스냅샷으로 복원"
            >
              <RotateCcw size={12} />
              롤백
            </button>
          )}
        </div>
      </div>

      <div className="attempt-tabs">
        <button
          className={`attempt-tab ${tab === 'verdict' ? 'active' : ''}`}
          onClick={() => setTab('verdict')}
        >
          리뷰 판정
        </button>
        <button
          className={`attempt-tab ${tab === 'diff' ? 'active' : ''}`}
          onClick={() => setTab('diff')}
        >
          변경 Diff ({attempt.diffFiles.length})
        </button>
        <button
          className={`attempt-tab ${tab === 'worker' ? 'active' : ''}`}
          onClick={() => setTab('worker')}
        >
          Worker 출력
        </button>
        {attempt.verifyCommand && (
          <button
            className={`attempt-tab ${tab === 'verify' ? 'active' : ''}`}
            onClick={() => setTab('verify')}
          >
            검증 명령 (exit {attempt.verifyExitCode ?? '…'})
          </button>
        )}
      </div>

      <div className="attempt-body">
        <ActivityFeed
          items={attempt.activities}
          running={
            attempt.status === 'working' ||
            attempt.status === 'verifying' ||
            attempt.status === 'reviewing'
          }
        />
        {tab === 'verdict' && (
          <>
            {verdict ? (
              <div className={`verdict-box verdict-${verdict.verdict}`}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  {verdictIcon}
                  <strong>판정: {verdict.verdict}</strong>
                  <span className="badge">스펙 정합성: {verdict.specAlignment}</span>
                </div>
                <div style={{ fontSize: 13.5 }}>{verdict.summary}</div>

                {verdict.issues.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    {verdict.issues.map((issue, idx) => (
                      <div key={idx} className="issue-card">
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
                          <span className="badge">{issue.severity.toUpperCase()}</span>
                          <code style={{ color: '#8cc5ff' }}>{issue.file}</code>
                        </div>
                        <div style={{ marginTop: 4 }}>{issue.problem}</div>
                        {issue.fixHint && (
                          <div style={{ marginTop: 4, fontSize: 12.5, color: '#7ee787' }}>
                            → 수정 힌트: {issue.fixHint}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="muted-italic">
                {attempt.status === 'working'
                  ? 'Worker가 작업을 수행 중입니다. 완료되면 자동으로 Diff 추출 및 Reviewer 검수가 이어집니다...'
                  : attempt.status === 'reviewing'
                    ? 'Reviewer가 변경된 Diff와 SPEC.md를 대조 검수 중입니다...'
                    : attempt.gateReason || '아직 리뷰 판정이 없습니다.'}
              </div>
            )}
          </>
        )}

        {tab === 'diff' && <DiffViewer files={attempt.diffFiles} diffText={attempt.diffText} />}

        {tab === 'worker' && (
          <MarkdownView
            content={attempt.workerOutput}
            streaming={attempt.status === 'working'}
          />
        )}

        {tab === 'verify' && (
          <div>
            <div style={{ marginBottom: 8, fontSize: 12.5, color: '#8b98ab' }}>
              명령: <code>{attempt.verifyCommand}</code> · Exit Code:{' '}
              <strong>{attempt.verifyExitCode ?? '실행 중'}</strong>
            </div>
            <pre className="diff-code" style={{ padding: 12 }}>
              {attempt.verifyOutput || '(출력 없음)'}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

export function BuildView({
  session,
  agents,
  slashCommands,
  statusMessage,
  onPatchSession,
  onRunBuild,
  onApproveGate,
  onRollbackAttempt,
  onAbort,
  onOpenSpecEditor,
  onSwitchToDebate,
  onRunInShell,
  onOpenSettings,
  onOpenUsage,
}: BuildViewProps) {
  const [verifyDraft, setVerifyDraft] = useState(session.verifyCommand);
  const [customFixHint, setCustomFixHint] = useState('');
  const [ultraBoost, setUltraBoost] = useState(false);

  useEffect(() => {
    setVerifyDraft(session.verifyCommand);
    setUltraBoost(false);
  }, [session.id, session.verifyCommand]);

  const enabledAgents = agents.filter((a) => a.enabled);
  const isRunning = session.runStatus === 'running';
  const lastAttempt = session.buildAttempts[session.buildAttempts.length - 1];
  const isPausedGate =
    session.runStatus === 'paused_gate' &&
    lastAttempt &&
    (lastAttempt.status === 'waiting_gate' || lastAttempt.status === 'blocked');

  const pendingCount = session.tasks.filter((t) => !t.completed).length;

  return (
    <div className="main-pane">
      {/* Control Bar */}
      <div className="control-strip">
        <div className="control-group">
          <span>Worker (쓰기 O)</span>
          <select
            value={session.workerAgent}
            disabled={isRunning}
            onChange={(e) => onPatchSession({ workerAgent: e.target.value as AgentId })}
          >
            {enabledAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <button
            className="btn-sm btn-ghost"
            disabled={isRunning}
            title="Worker와 Reviewer 맞바꾸기"
            onClick={() =>
              onPatchSession({
                workerAgent: session.reviewerAgent,
                reviewerAgent: session.workerAgent,
              })
            }
          >
            <ArrowLeftRight size={14} />
          </button>

          <span>Reviewer (읽기 전용)</span>
          <select
            value={session.reviewerAgent}
            disabled={isRunning}
            onChange={(e) => onPatchSession({ reviewerAgent: e.target.value as AgentId })}
          >
            {enabledAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div className="control-group">
          <Terminal size={13} />
          <input
            type="text"
            placeholder="선택 검증 커맨드 (예: npm test)"
            value={verifyDraft}
            disabled={isRunning}
            onChange={(e) => setVerifyDraft(e.target.value)}
            onBlur={() => {
              if (verifyDraft !== session.verifyCommand) {
                onPatchSession({ verifyCommand: verifyDraft });
              }
            }}
            style={{ width: 200, padding: '4px 8px', fontSize: 12.5 }}
          />
        </div>

        {session.automationMode === 'semi-auto' && (
          <div className="control-group">
            <span>자동 수정 상한</span>
            <input
              type="number"
              min={0}
              max={4}
              value={session.maxRetries}
              disabled={isRunning}
              onChange={(e) =>
                onPatchSession({
                  maxRetries: Math.max(0, Math.min(4, Number(e.target.value) || 0)),
                })
              }
              style={{ width: 52, padding: '4px 6px' }}
            />
          </div>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className={`ultra-toggle btn-sm ${ultraBoost ? 'active' : ''}`}
            disabled={isRunning || pendingCount === 0}
            onClick={() => setUltraBoost((v) => !v)}
            title="1회성 울트라 부스트: 이번 Worker 태스크 1회만 Claude(ultracode/xhigh) · AGY(max) · Codex(ultra)로 실행 후 자동 해제됩니다."
          >
            <Rocket size={12} />
            {ultraBoost ? '울트라 ON (1회)' : '울트라 (1회성)'}
          </button>

          <button className="btn-sm" onClick={onOpenSpecEditor}>
            <FileEdit size={14} />
            SPEC · TASKS 편집
          </button>

          {!isRunning ? (
            <button
              className="btn-primary btn-sm"
              disabled={pendingCount === 0}
              onClick={() => {
                const useUltra = ultraBoost;
                setUltraBoost(false);
                onRunBuild(undefined, useUltra);
              }}
            >
              {ultraBoost ? <Rocket size={13} /> : <Play size={13} />}
              {pendingCount > 0
                ? ultraBoost
                  ? `울트라 태스크 실행 (남은 ${pendingCount}개)`
                  : `다음 태스크 실행 (남은 ${pendingCount}개)`
                : '모든 태스크 완료'}
            </button>
          ) : (
            <button className="btn-danger btn-sm" onClick={onAbort}>
              <Square size={13} />
              중단
            </button>
          )}
        </div>
      </div>

      {/* Status Banner */}
      {(isRunning || session.gateMessage) && (
        <div
          className={`status-banner ${
            isRunning
              ? 'running'
              : session.runStatus === 'completed'
                ? 'done'
                : session.runStatus === 'error'
                  ? 'error'
                  : 'gate'
          }`}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isRunning && <Loader2 size={15} className="spin" />}
            <span>{isRunning ? statusMessage || '제작 · 검수 진행 중...' : session.gateMessage}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="content-scroll">
        {session.tasks.length === 0 ? (
          <div className="empty-box" style={{ margin: 'auto', maxWidth: 540 }}>
            <h3 style={{ marginTop: 0, color: '#e6edf3' }}>아직 등록된 TASKS 체크리스트가 없습니다</h3>
            <p>
              <strong>기획 · 토론 모드</strong>에서 토론을 마무리하고 <strong>SPEC + TASKS로 확정</strong>하거나,
              직접 SPEC/TASKS를 입력해 태스크 단위 자동 검수 워크플로우를 시작할 수 있습니다.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
              <button className="btn-primary" onClick={onSwitchToDebate}>
                토론 모드로 이동
              </button>
              <button onClick={onOpenSpecEditor}>SPEC · TASKS 직접 작성</button>
            </div>
          </div>
        ) : session.buildAttempts.length === 0 ? (
          <div className="empty-box" style={{ margin: 'auto', maxWidth: 540 }}>
            <h3 style={{ marginTop: 0, color: '#e6edf3' }}>
              준비된 태스크 {pendingCount}개가 대기 중입니다
            </h3>
            <p style={{ marginBottom: 10 }}>
              <strong>Single-Writer 원칙</strong>: <strong>{session.workerAgent.toUpperCase()}</strong>가
              태스크 1개를 구현하면 자동으로 변경분(Diff)을 추출해 읽기 전용{' '}
              <strong>{session.reviewerAgent.toUpperCase()}</strong>가 검수합니다.
            </p>
            <p style={{ fontSize: 12.5, marginBottom: 14 }}>
              현재 모드:{' '}
              <strong>
                {session.automationMode === 'semi-auto'
                  ? `⚡ 반자동 (PASS 시 자동 진행, MINOR_FIX 최대 ${session.maxRetries}회 자동 수정)`
                  : '🛡️ 안전 모드 (매 태스크 검수 후 승인 대기)'}
              </strong>
            </p>
            <button className="btn-primary" onClick={() => onRunBuild()}>
              <Play size={14} />첫 번째 미완료 태스크 시작
            </button>
          </div>
        ) : (
          [...session.buildAttempts]
            .reverse()
            .map((attempt) => (
              <AttemptCard
                key={attempt.id}
                attempt={attempt}
                isRunning={isRunning}
                onRollback={onRollbackAttempt}
              />
            ))
        )}
      </div>

      {/* Human Gate Action Dock (shown when paused for decision) */}
      {isPausedGate && lastAttempt && (
        <div className="steering-dock">
          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f5d276' }}>
            ★ Human Gate 대기 중 — [{lastAttempt.taskId}] 다음 동작을 선택하세요:
          </div>
          <div className="steering-row">
            <SlashCommandInput
              multiline
              mode="build"
              commands={slashCommands}
              placeholder="수정 지시 또는 /명령어 입력 (/fix, /boost, /refactor, /ps, /cmd ... · 비워두면 Reviewer 지적 그대로 전달)"
              value={customFixHint}
              onChange={setCustomFixHint}
              onSubmit={() => {
                const rawHint = customFixHint.trim();
                let finalHint = rawHint;
                let useUltra = ultraBoost;
                if (rawHint.startsWith('/')) {
                  const resolved = resolveSlashInput(rawHint, slashCommands, 'build');
                  if (resolved.kind === 'shell') {
                    setCustomFixHint('');
                    onRunInShell(resolved.command, resolved.shell);
                    return;
                  }
                  if (resolved.kind === 'action' && resolved.action === 'settings') {
                    setCustomFixHint('');
                    onOpenSettings();
                    return;
                  }
                  if (resolved.kind === 'action' && resolved.action === 'usage') {
                    setCustomFixHint('');
                    onOpenUsage();
                    return;
                  }
                  if (resolved.kind === 'prompt') {
                    finalHint = resolved.expandedText;
                    useUltra = useUltra || Boolean(resolved.ultraBoost);
                  }
                }
                setCustomFixHint('');
                setUltraBoost(false);
                onApproveGate('revise', finalHint || undefined, useUltra);
              }}
            />
          </div>
          <div className="steering-actions">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn-success"
                onClick={() => {
                  setCustomFixHint('');
                  onApproveGate('approve_next');
                }}
              >
                <CheckCircle2 size={14} />
                승인 &amp; 다음 태스크 진행
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  const rawHint = customFixHint.trim();
                  let finalHint = rawHint;
                  let useUltra = ultraBoost;
                  if (rawHint.startsWith('/')) {
                    const resolved = resolveSlashInput(rawHint, slashCommands, 'build');
                    if (resolved.kind === 'shell') {
                      setCustomFixHint('');
                      onRunInShell(resolved.command, resolved.shell);
                      return;
                    }
                    if (resolved.kind === 'action' && resolved.action === 'settings') {
                      setCustomFixHint('');
                      onOpenSettings();
                      return;
                    }
                    if (resolved.kind === 'action' && resolved.action === 'usage') {
                      setCustomFixHint('');
                      onOpenUsage();
                      return;
                    }
                    if (resolved.kind === 'prompt') {
                      finalHint = resolved.expandedText;
                      useUltra = useUltra || Boolean(resolved.ultraBoost);
                    }
                  }
                  setCustomFixHint('');
                  setUltraBoost(false);
                  onApproveGate('revise', finalHint || undefined, useUltra);
                }}
              >
                {ultraBoost ? <Rocket size={14} /> : <Wrench size={14} />}
                {ultraBoost ? '울트라 수정 재실행 (1회)' : '수정 지시 후 Worker 재실행'}
              </button>
            </div>

            {lastAttempt.snapshotId && (
              <button
                className="btn-danger"
                onClick={() => onRollbackAttempt(lastAttempt.id)}
              >
                <RotateCcw size={14} />
                이번 작업 롤백
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
