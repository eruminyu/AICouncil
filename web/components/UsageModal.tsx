import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Cpu,
  Database,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { AgentId, UsageSnapshot } from '../../shared/types';
import { formatCostUsd, formatDurationShort, formatTokens } from '../utils/usageFormat';
import { ElapsedTimer } from './ActivityFeed';

interface UsageModalProps {
  snapshot: UsageSnapshot | null;
  onRefresh: () => Promise<void>;
  onReset: () => Promise<void>;
  onClose: () => void;
}

const AGENT_COLOR: Record<AgentId, { label: string; color: string; badge: string }> = {
  claude: { label: 'CLAUDE', color: '#a371f7', badge: 'relay-eng-claude' },
  agy: { label: 'AGY', color: '#58a6ff', badge: 'relay-eng-agy' },
  codex: { label: 'CODEX', color: '#3fb950', badge: 'relay-eng-codex' },
};

const MODE_LABEL: Record<string, string> = {
  relay: '릴레이',
  council: '회의',
  // 예전 실행 기록에 남아 있는 값이라 지우면 기록이 영문 그대로 보인다.
  debate: '토론',
  build: '제작·검수',
};

export function UsageModal({
  snapshot,
  onRefresh,
  onReset,
  onClose,
}: UsageModalProps) {
  const [range, setRange] = useState<'today' | 'week' | 'all'>('today');
  const [tab, setTab] = useState<'models' | 'recent' | 'claude_cache'>('models');
  const [busy, setBusy] = useState(false);

  const summary = useMemo(() => {
    if (!snapshot) return null;
    return range === 'today' ? snapshot.today : range === 'week' ? snapshot.week : snapshot.all;
  }, [snapshot, range]);

  const maxModelTokens = useMemo(() => {
    if (!summary || summary.byModel.length === 0) return 1;
    return Math.max(1, ...summary.byModel.map((m) => m.totalTokens));
  }, [summary]);

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!confirm('AICouncil에 누적된 사용량 기록을 모두 초기화할까요? (로컬 세션 문서는 유지됩니다)')) {
      return;
    }
    setBusy(true);
    try {
      await onReset();
    } finally {
      setBusy(false);
    }
  };

  const activeRuns = snapshot?.activeRuns ?? [];
  const rateLimitAlerts = snapshot?.rateLimitAlerts ?? [];
  const claudeCache = snapshot?.claudeLocalCache;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-box"
        style={{ width: 'min(860px, 95vw)', maxHeight: '88vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart3 size={18} color="#58a6ff" />
            <h3 style={{ margin: 0 }}>모델별 실시간 사용량</h3>
            {activeRuns.length > 0 && (
              <span className="badge badge-blue">
                <Activity size={11} /> 실시간 실행 중 ({activeRuns.length})
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="btn-sm btn-ghost"
              disabled={busy}
              onClick={() => void handleRefresh()}
              title="사용량 새로고침"
            >
              <RefreshCw size={13} className={busy ? 'spin' : ''} />
              새로고침
            </button>
            <button
              className="btn-sm btn-ghost"
              disabled={busy || !snapshot || snapshot.all.turns === 0}
              onClick={() => void handleReset()}
              title="AICouncil 사용량 기록 초기화"
            >
              <Trash2 size={13} />
              초기화
            </button>
            <button className="btn-sm btn-ghost" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* 1. Live Active Streaming Runs */}
          {activeRuns.length > 0 && (
            <div className="usage-live-box">
              <div className="usage-section-title">
                <Activity size={14} color="#58a6ff" />
                <span>지금 실시간으로 실행 중인 모델 ({activeRuns.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {activeRuns.map((run) => {
                  const meta = AGENT_COLOR[run.agentId];
                  return (
                    <div key={run.runId} className="usage-live-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span className="usage-pulse-dot" style={{ background: meta.color }} />
                        <span className={`badge ${meta.badge}`}>{meta.label}</span>
                        <strong style={{ fontSize: 12.5 }}>{run.model}</strong>
                        <span className="badge">{MODE_LABEL[run.mode] || run.mode}</span>
                        {run.slotLabel && (
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {run.slotLabel}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, fontFamily: 'var(--font-mono)' }}>
                        <span style={{ color: '#a6d1ff', fontWeight: 700 }}>
                          {formatTokens(run.usage.totalTokens)} tok
                        </span>
                        {run.usage.thinkingTokens > 0 && (
                          <span style={{ color: '#d2b3ff' }}>
                            think {formatTokens(run.usage.thinkingTokens)}
                          </span>
                        )}
                        <span style={{ color: 'var(--text-muted)' }}>
                          <ElapsedTimer startedAt={run.startedAt} active />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. Rate-limit Alerts (last 2 hours) */}
          {rateLimitAlerts.length > 0 && (
            <div className="usage-alert-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, color: '#ffa19b', marginBottom: 4 }}>
                <AlertTriangle size={14} />
                최근 2시간 내 한도(Rate Limit / Quota) 도달 감지
              </div>
              {rateLimitAlerts.map((a) => (
                <div key={`${a.agentId}:${a.model}`} style={{ fontSize: 12, color: 'var(--text)', marginTop: 3 }}>
                  <strong>[{a.agentId.toUpperCase()}] {a.model}</strong>{' '}
                  <span style={{ color: 'var(--text-muted)' }}>
                    ({new Date(a.timestamp).toLocaleTimeString('ko-KR', { hour12: false })})
                  </span>
                  : {a.message}
                </div>
              ))}
            </div>
          )}

          {/* 3. Timeframe selector + Subtabs */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div className="mode-tabs">
              <button
                className={`mode-tab ${range === 'today' ? 'active' : ''}`}
                onClick={() => setRange('today')}
              >
                오늘
              </button>
              <button
                className={`mode-tab ${range === 'week' ? 'active' : ''}`}
                onClick={() => setRange('week')}
              >
                최근 7일
              </button>
              <button
                className={`mode-tab ${range === 'all' ? 'active' : ''}`}
                onClick={() => setRange('all')}
              >
                전체 누적
              </button>
            </div>

            <div className="mode-tabs">
              <button
                className={`mode-tab ${tab === 'models' ? 'active' : ''}`}
                onClick={() => setTab('models')}
              >
                <Cpu size={13} />
                모델별 집계
              </button>
              <button
                className={`mode-tab ${tab === 'recent' ? 'active' : ''}`}
                onClick={() => setTab('recent')}
              >
                <Clock size={13} />
                최근 기록 ({snapshot?.recentRuns.length ?? 0})
              </button>
              {claudeCache && claudeCache.models.length > 0 && (
                <button
                  className={`mode-tab ${tab === 'claude_cache' ? 'active' : ''}`}
                  onClick={() => setTab('claude_cache')}
                  title="~/.claude/stats-cache.json에서 읽은 Claude CLI 전체 로컬 통계 (AICouncil 외부 사용 포함)"
                >
                  <Database size={13} />
                  Claude 로컬 통계
                </button>
              )}
            </div>
          </div>

          {/* 4. KPI Summary Cards */}
          {summary && (
            <div className="usage-kpi-grid">
              <div className="usage-kpi-card">
                <div className="usage-kpi-label">총 토큰</div>
                <div className="usage-kpi-value">{formatTokens(summary.totalTokens)}</div>
                <div className="usage-kpi-sub">
                  입력 {formatTokens(summary.inputTokens)} · 출력 {formatTokens(summary.outputTokens)}
                </div>
              </div>

              <div className="usage-kpi-card">
                <div className="usage-kpi-label">캐시 · 추론 토큰</div>
                <div className="usage-kpi-value">
                  {formatTokens(summary.cacheReadTokens + summary.cacheWriteTokens)}
                </div>
                <div className="usage-kpi-sub">
                  캐시 읽기 {formatTokens(summary.cacheReadTokens)} · 추론 {formatTokens(summary.thinkingTokens)}
                </div>
              </div>

              <div className="usage-kpi-card">
                <div className="usage-kpi-label">실행 턴 수</div>
                <div className="usage-kpi-value">{summary.turns.toLocaleString()}회</div>
                <div className="usage-kpi-sub">
                  누적 실행 시간 {formatDurationShort(summary.totalDurationMs)}
                </div>
              </div>

              <div className="usage-kpi-card">
                <div className="usage-kpi-label">추정 비용 (보고된 값)</div>
                <div className="usage-kpi-value">{formatCostUsd(summary.costUsd)}</div>
                <div className="usage-kpi-sub">Claude CLI 공식 보고 기준</div>
              </div>
            </div>
          )}

          {/* 5. Main Tab Content */}
          {tab === 'models' && (
            <div className="remote-section">
              <div className="remote-section-title" style={{ justifyContent: 'space-between' }}>
                <span>모델별 상세 사용량</span>
                <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-muted)' }}>
                  공식 CLI JSON 스트림 기반 실시간 집계
                </span>
              </div>

              {!summary || summary.byModel.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '14px 4px' }}>
                  선택한 기간에 기록된 실행 내역이 아직 없습니다. 릴레이·회의·제작/검수를 실행하면
                  모델별 토큰 사용량이 실시간으로 표시됩니다.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {summary.byModel.map((m) => {
                    const meta = AGENT_COLOR[m.agentId];
                    const pct = Math.max(2, Math.round((m.totalTokens / maxModelTokens) * 100));
                    return (
                      <div key={`${m.agentId}::${m.model}`} className="usage-model-card">
                        <div className="usage-model-top">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                            <span className={`badge ${meta.badge}`}>{meta.label}</span>
                            <strong style={{ fontSize: 13 }}>{m.model}</strong>
                            <span className="badge">{m.turns}턴</span>
                            {m.errorTurns > 0 && (
                              <span className="badge" style={{ color: '#ff8a84', borderColor: 'rgba(248,81,73,0.4)' }}>
                                오류 {m.errorTurns}
                              </span>
                            )}
                            {m.rateLimitedAt && (
                              <span className="badge" style={{ color: '#ffa19b', background: 'rgba(248,81,73,0.18)', borderColor: '#f85149' }}>
                                한도 경고
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>
                            <strong style={{ color: '#e6edf3' }}>{formatTokens(m.totalTokens)} tok</strong>
                            {m.costUsd > 0 && (
                              <span style={{ color: '#7ee787' }}>{formatCostUsd(m.costUsd)}</span>
                            )}
                          </div>
                        </div>

                        <div className="usage-bar-track">
                          <div
                            className="usage-bar-fill"
                            style={{ width: `${pct}%`, background: meta.color }}
                          />
                        </div>

                        <div className="usage-model-meta">
                          <span>입력 {formatTokens(m.inputTokens)}</span>
                          <span>출력 {formatTokens(m.outputTokens)}</span>
                          {m.cacheReadTokens > 0 && <span>캐시읽기 {formatTokens(m.cacheReadTokens)}</span>}
                          {m.cacheWriteTokens > 0 && <span>캐시쓰기 {formatTokens(m.cacheWriteTokens)}</span>}
                          {m.thinkingTokens > 0 && <span>추론 {formatTokens(m.thinkingTokens)}</span>}
                          <span>평균 {formatDurationShort(m.avgDurationMs)}</span>
                          <span>
                            최근 {new Date(m.lastUsedAt).toLocaleTimeString('ko-KR', { hour12: false })}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'recent' && (
            <div className="remote-section">
              <div className="remote-section-title">최근 실행 로그 (최대 30건)</div>
              {!snapshot || snapshot.recentRuns.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '12px 4px' }}>
                  기록된 실행 로그가 없습니다.
                </div>
              ) : (
                <div className="usage-log-list">
                  {snapshot.recentRuns.map((r) => {
                    const meta = AGENT_COLOR[r.agentId];
                    return (
                      <div key={r.id} className="usage-log-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                          <span style={{ fontSize: 11, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                            {new Date(r.timestamp).toLocaleString('ko-KR', {
                              month: '2-digit',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: false,
                            })}
                          </span>
                          <span className={`badge ${meta.badge}`} style={{ fontSize: 10 }}>
                            {meta.label}
                          </span>
                          <strong style={{ fontSize: 12 }}>{r.model}</strong>
                          <span className="badge" style={{ fontSize: 10 }}>
                            {MODE_LABEL[r.mode] || r.mode}
                          </span>
                          {r.slotLabel && (
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              {r.slotLabel}
                            </span>
                          )}
                          {r.status !== 'done' && (
                            <span className="badge" style={{ fontSize: 10, color: '#ff8a84' }}>
                              {r.status}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11.5, flexShrink: 0 }}>
                          <span title={`입력 ${r.inputTokens.toLocaleString()} / 출력 ${r.outputTokens.toLocaleString()} / 캐시 ${r.cacheReadTokens.toLocaleString()}`}>
                            {formatTokens(r.totalTokens)} tok
                          </span>
                          {r.costUsd && r.costUsd > 0 && (
                            <span style={{ color: '#7ee787' }}>{formatCostUsd(r.costUsd)}</span>
                          )}
                          <span style={{ color: 'var(--text-muted)' }}>
                            {formatDurationShort(r.durationMs)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'claude_cache' && claudeCache && (
            <div className="remote-section">
              <div className="remote-section-title" style={{ justifyContent: 'space-between' }}>
                <span>Claude CLI 전체 로컬 캐시 (~/.claude/stats-cache.json)</span>
                {claudeCache.lastComputedDate && (
                  <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-muted)' }}>
                    기준일: {claudeCache.lastComputedDate}
                  </span>
                )}
              </div>
              <p className="remote-desc" style={{ marginBottom: 10 }}>
                AICouncil 밖에서 Claude Code CLI로 직접 사용한 누적 통계까지 포함한 로컬 캐시 참고치입니다.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {claudeCache.models.map((cm) => (
                  <div key={cm.model} className="usage-log-row">
                    <div>
                      <strong style={{ fontSize: 12.5 }}>{cm.model}</strong>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                        입력 {formatTokens(cm.inputTokens)} · 출력 {formatTokens(cm.outputTokens)} ·
                        캐시읽기 {formatTokens(cm.cacheReadTokens)} · 캐시쓰기 {formatTokens(cm.cacheWriteTokens)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                      <div><strong>{formatTokens(cm.totalTokens)} tok</strong></div>
                      {cm.costUsd > 0 && (
                        <div style={{ color: '#7ee787', fontSize: 11.5 }}>{formatCostUsd(cm.costUsd)}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            ※ 각 CLI의 공식 JSON 스트림에서 보고되는 토큰·비용만 로컬에 집계합니다. 구독 플랜의 서버측 잔여 한도(%)는
            CLI에서 비대화형 조회를 공식 제공하지 않아 표시되지 않으며, 한도 도달 오류가 발생하면 상단에 경고로 표시됩니다.
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
