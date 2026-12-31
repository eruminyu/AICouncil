import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileOutput,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import {
  COUNCIL_CONFIDENCE_LABEL,
  COUNCIL_FIELD_LABEL,
  COUNCIL_KIND_HINT,
  COUNCIL_KIND_LABEL,
  COUNCIL_LINEUP_CUSTOM,
  COUNCIL_PARTICIPANT_STATUS_LABEL,
  COUNCIL_PARTICIPANT_STATUS_TONE,
  COUNCIL_PHASE_LABEL,
  COUNCIL_POSITION_HINT,
  COUNCIL_POSITION_LABEL,
  COUNCIL_SEVERITY_HINT,
  COUNCIL_SEVERITY_LABEL,
  COUNCIL_STANCE_LABEL,
  COUNCIL_STATUS_TONE,
  COUNCIL_STEPS,
  councilStatusHints,
  councilStatusLabels,
  councilStepIndex,
  COUNCIL_REPLY_HINT,
  councilReplyParts,
  councilSeatText,
  councilSupportParts,
  isCouncilActivePhase,
} from '../../shared/councilLabels';
import type {
  ActivityItem,
  AgentHealth,
  AgentId,
  CouncilBrief,
  CouncilFinal,
  CouncilIssue,
  CouncilKind,
  CouncilPhase,
  CouncilState,
  DebateTurn,
  SessionState,
} from '../../shared/types';
import {
  api,
  type CouncilBriefEdits,
  type CouncilLineupChoice,
  type CouncilLineupOptions,
  type CouncilLineupSummary,
} from '../api';
import { MarkdownView } from './MarkdownView';

const POLL_INTERVAL_MS = 4000;
const KINDS: CouncilKind[] = ['review', 'discuss'];


interface CouncilViewProps {
  session: SessionState;
  agents: AgentHealth[];
  activity: Record<string, ActivityItem[]>;
  onPatchSession: (patch: Partial<SessionState>) => void;
  onSessionReplaced: (session: SessionState) => void;
  onCouncilLoaded: (
    sessionId: string,
    next: { council: CouncilState; runStatus: SessionState['runStatus']; gateMessage?: string }
  ) => void;
  onOpenSpecEditor: () => void;
  onSwitchToBuild: () => void;
  onShowToast: (message: string) => void;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function participantName(council: CouncilState, id: string): string {
  return council.participants.find((p) => p.id === id)?.label ?? id;
}

/** 오류나 중단으로 끝나면 phase에 위치가 남지 않아, 진행 기록에서 마지막으로 있던 칸을 찾는다. */
function reachedStep(council: CouncilState): number {
  const current = councilStepIndex(council.phase);
  if (current >= 0) return current;
  for (let i = council.log.length - 1; i >= 0; i -= 1) {
    const step = councilStepIndex(council.log[i].phase);
    if (step >= 0) return step;
  }
  return -1;
}

function TextList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <div className="council-muted">{empty}</div>;
  return (
    <ul>
      {items.map((item, idx) => (
        <li key={idx} className="council-text">
          {item}
        </li>
      ))}
    </ul>
  );
}

function ActivityLines({ items }: { items?: ActivityItem[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="council-activity">
      {items.map((item, idx) => (
        <div key={idx} title={item.text}>
          {item.time} {item.text}
        </div>
      ))}
    </div>
  );
}

// ── 준비 영역 ──

interface StartOptions {
  kind: CouncilKind;
  agenda: string;
  participantAgentIds: AgentId[];
  moderatorAgentId: AgentId;
  lineup: CouncilLineupChoice;
  autoApproveBrief: boolean;
}

/** 서버에서 받은 답. requestKey로 지금 화면의 선택에 대한 답인지 가린다(늦게 온 답을 쓰지 않기 위해서다). */
interface LineupAnswer {
  seatsKey: string;
  requestKey: string;
  options?: CouncilLineupOptions;
  resolved?: CouncilLineupSummary;
  error?: string;
}

type SeatOption = CouncilLineupOptions['seats'][number];

// 사회자 자리는 누가 사회를 보느냐에 따라 고를 수 있는 모델이 달라진다. 도구가 바뀌면 고른 것도 버려지도록 도구까지 넣어 가린다.
const seatModelKey = (seat: SeatOption) => `${seat.seat}:${seat.agentId}`;

function pickedSeatModel(options: CouncilLineupOptions, seat: SeatOption, picked: Record<string, string>): string {
  const model = picked[seatModelKey(seat)] ?? '';
  return (options.models[seat.agentId] ?? []).some((item) => item.id === model) ? model : '';
}

/** 다 골랐으면 서버에 보낼 선택을, 아직이면 null을 돌려준다. "자리마다 직접"은 모든 자리의 모델을 골라야 다 고른 것이다. */
function lineupChoice(
  options: CouncilLineupOptions | null,
  preset: string,
  effort: string,
  picked: Record<string, string>
): CouncilLineupChoice | null {
  if (!options || !preset || !effort) return null;
  if (preset !== COUNCIL_LINEUP_CUSTOM) return { preset, effort };
  const seats: Record<string, { model: string }> = {};
  for (const seat of options.seats) {
    const model = pickedSeatModel(options, seat, picked);
    if (!model) return null;
    seats[seat.seat] = { model };
  }
  return { preset, effort, seats };
}

/** 고른 것이 자리마다 어떤 모델 · 추론 강도가 되는지, 그리고 고른 대로 맞추지 못한 것. */
function LineupSeats({ lineup }: { lineup: CouncilLineupSummary }) {
  return (
    <>
      <table className="council-table council-lineup-table">
        <tbody>
          {lineup.seats.map((seat, idx) => (
            <tr key={idx}>
              <th scope="row">{seat.name}</th>
              <td className="council-text">{seat.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {lineup.notes.length > 0 && (
        <div className="council-notice">
          <h4>고른 대로 맞추지 못한 것</h4>
          <ul>
            {lineup.notes.map((note, idx) => (
              <li key={idx} className="council-text">
                {note}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function SetupPanel({
  session,
  agents,
  starting,
  otherRunning,
  onPatchSession,
  onStart,
  onCancel,
}: {
  session: SessionState;
  agents: AgentHealth[];
  starting: boolean;
  otherRunning: boolean;
  onPatchSession: (patch: Partial<SessionState>) => void;
  onStart: (options: StartOptions) => void;
  onCancel?: () => void;
}) {
  const previous = session.council;
  const [kind, setKind] = useState<CouncilKind>(previous?.kind ?? 'review');
  const [agenda, setAgenda] = useState(session.agenda);
  const [picked, setPicked] = useState<AgentId[] | null>(
    previous && previous.participants.length > 0
      ? previous.participants.map((p) => p.agentId)
      : null
  );
  const [moderatorPick, setModeratorPick] = useState<AgentId | null>(
    previous?.moderator.agentId ?? null
  );
  const [autoApprove, setAutoApprove] = useState(false);
  const agendaFocused = useRef(false);

  // 모델 조합 · 추론 강도는 회의마다 직접 고르게 한다. 이전 회의의 값이나 설정값을 미리 골라 두지 않는다.
  const [preset, setPreset] = useState('');
  const [effort, setEffort] = useState('');
  const [seatModels, setSeatModels] = useState<Record<string, string>>({});
  const [lineupAnswer, setLineupAnswer] = useState<LineupAnswer | null>(null);
  const [lineupRetry, setLineupRetry] = useState(0);
  const lineupName = useId();

  // 저장 응답이 늦게 돌아왔을 때 그사이 이어서 쓴 글이 지워지지 않도록, 입력 중에는 맞추지 않는다.
  useEffect(() => {
    if (!agendaFocused.current) setAgenda(session.agenda);
  }, [session.agenda]);

  const enabled = agents.filter((a) => a.enabled);
  const enabledIds = enabled.map((a) => a.id);
  const installedIds = enabled.filter((a) => a.installed).map((a) => a.id);
  const selected = picked
    ? enabledIds.filter((id) => picked.includes(id))
    : installedIds.length > 0
      ? installedIds
      : enabledIds;
  const moderator: AgentId | undefined =
    moderatorPick && enabledIds.includes(moderatorPick)
      ? moderatorPick
      : enabledIds.includes('claude')
        ? 'claude'
        : enabledIds[0];

  // 참석자 · 사회자가 정해져야 자리가 정해지고, 자리가 정해져야 고를 수 있는 모델을 받을 수 있다.
  const seatsKey = selected.length >= 2 && moderator ? JSON.stringify([selected, moderator]) : null;
  const lineupOptions =
    seatsKey !== null && lineupAnswer?.seatsKey === seatsKey ? (lineupAnswer.options ?? null) : null;
  const choice = lineupChoice(lineupOptions, preset, effort, seatModels);
  // 요청 내용이 곧 열쇠다. 고른 것이 바뀌면 열쇠가 바뀌어 다시 묻고, 예전 요청의 답은 열쇠가 달라 쓰이지 않는다.
  const requestKey =
    seatsKey !== null
      ? JSON.stringify({
          participantAgentIds: selected,
          moderatorAgentId: moderator,
          ...(choice ? { lineup: choice } : {}),
        })
      : null;
  const answered = requestKey !== null && lineupAnswer?.requestKey === requestKey ? lineupAnswer : null;
  const lineupError = answered?.error ?? null;
  const resolved = choice && answered?.resolved ? answered.resolved : null;

  useEffect(() => {
    if (requestKey === null || seatsKey === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const { resolved: summary, ...options } = await api.councilLineup(JSON.parse(requestKey));
        if (!cancelled) setLineupAnswer({ seatsKey, requestKey, options, resolved: summary });
      } catch (err) {
        if (cancelled) return;
        // 선택지는 이미 받아 둔 것을 계속 보여 준다. 그래야 다른 것을 골라 다시 확인할 수 있다.
        setLineupAnswer((before) => ({
          seatsKey,
          requestKey,
          options: before?.seatsKey === seatsKey ? before.options : undefined,
          error: errorText(err),
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestKey, seatsKey, lineupRetry]);

  const retryLineup = () => {
    // 실패한 답만 지운다. 받아 둔 선택지는 남겨야 고르던 화면이 사라지지 않는다.
    setLineupAnswer((before) =>
      before ? { seatsKey: before.seatsKey, requestKey: '', options: before.options } : before
    );
    setLineupRetry((n) => n + 1);
  };

  const blocked = otherRunning
    ? '이 세션에서 다른 작업이 실행 중입니다. 끝나거나 중단한 뒤에 시작할 수 있습니다.'
    : !agenda.trim()
      ? '안건을 입력하면 시작할 수 있습니다.'
      : selected.length < 2
        ? `참석자가 2명 이상 필요합니다. 지금은 ${selected.length}명입니다.`
        : !moderator
          ? '사회자를 맡을 AI가 없습니다. 설정에서 AI를 켜 주세요.'
          : !lineupOptions
            ? lineupError
              ? '고를 수 있는 모델을 불러오지 못했습니다. 다시 불러온 뒤에 시작할 수 있습니다.'
              : '고를 수 있는 모델을 불러오는 중입니다.'
            : !preset || !effort
              ? '모델 조합과 추론 강도를 고르면 시작할 수 있습니다.'
              : !choice
                ? '자리마다 쓸 모델을 모두 고르면 시작할 수 있습니다.'
                : lineupError
                  ? '이 선택으로는 시작할 수 없습니다. 모델 조합 아래의 안내를 확인해 주세요.'
                  : !resolved
                    ? '고른 모델을 확인하는 중입니다.'
                    : null;

  const toggleAgent = (id: AgentId) =>
    setPicked(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="council-card">
      <h3>회의 준비</h3>

      <div className="council-field">
        <span className="field-label">회의 종류</span>
        <div className="council-chip-row">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className="council-toggle"
              aria-pressed={kind === k}
              disabled={starting}
              onClick={() => setKind(k)}
            >
              {COUNCIL_KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="council-muted" style={{ marginTop: 6 }}>
          {COUNCIL_KIND_HINT[kind]}
        </div>
      </div>

      <div className="council-field">
        <label className="field-label" htmlFor="council-agenda">
          안건
        </label>
        <textarea
          id="council-agenda"
          placeholder={
            kind === 'review'
              ? '무엇을 확인하고 싶은지 적어 주세요. 예: 이 태스크 목록이 기획서와 어긋나는 곳이 있는지 봐 주세요.'
              : '무엇을 정하고 싶은지 적어 주세요. 예: 저장 방식을 파일과 데이터베이스 중 무엇으로 할지 비교해 주세요.'
          }
          value={agenda}
          disabled={starting}
          onChange={(e) => setAgenda(e.target.value)}
          onFocus={() => {
            agendaFocused.current = true;
          }}
          onBlur={() => {
            agendaFocused.current = false;
            if (agenda !== session.agenda) onPatchSession({ agenda });
          }}
        />
      </div>

      <div className="council-field">
        <span className="field-label">대상 문서</span>
        {session.pinnedFiles.length > 0 ? (
          <div className="council-text">
            {session.pinnedFiles.length}개: {session.pinnedFiles.join(', ')}
          </div>
        ) : (
          <div className="council-muted">
            {kind === 'review'
              ? '왼쪽 파일 목록에서 검토할 문서를 핀으로 지정하면 범위가 정확해집니다.'
              : '지정한 문서가 없습니다. 필요하면 왼쪽 파일 목록에서 고를 수 있습니다.'}
          </div>
        )}
      </div>

      <div className="council-field">
        <span className="field-label">참석자 (2명 이상)</span>
        <div className="council-chip-row">
          {enabled.map((a) => (
            <button
              key={a.id}
              type="button"
              className="council-toggle"
              aria-pressed={selected.includes(a.id)}
              disabled={starting}
              onClick={() => toggleAgent(a.id)}
            >
              {selected.includes(a.id) && <Check size={13} />}
              {a.name}
              {!a.installed && ' (설치 확인 안 됨)'}
            </button>
          ))}
          {enabled.length === 0 && (
            <span className="council-muted">사용할 수 있는 AI가 없습니다. 설정에서 켜 주세요.</span>
          )}
        </div>
      </div>

      <div className="council-field">
        <label className="field-label" htmlFor="council-moderator">
          사회자
        </label>
        <select
          id="council-moderator"
          value={moderator ?? ''}
          disabled={starting || enabled.length === 0}
          onChange={(e) => setModeratorPick(e.target.value as AgentId)}
        >
          {enabled.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <div className="council-muted" style={{ marginTop: 6 }}>
          사회자는 의견을 내지 않고 범위를 지키며 쟁점을 정리합니다.
        </div>
      </div>

      <div className="council-field">
        <span className="field-label">모델 조합 (회의마다 직접 고릅니다)</span>
        {seatsKey === null ? (
          <div className="council-muted">참석자와 사회자를 정하면 고를 수 있습니다.</div>
        ) : !lineupOptions ? (
          lineupError ? (
            <div className="council-notice">
              <h4>고를 수 있는 모델을 불러오지 못했습니다</h4>
              <div className="council-text">{lineupError}</div>
              <button
                type="button"
                className="btn-sm"
                style={{ marginTop: 8 }}
                onClick={retryLineup}
              >
                <RefreshCw size={13} />
                다시 불러오기
              </button>
            </div>
          ) : (
            <div className="council-muted council-chip-row">
              <Loader2 size={13} className="spin" />
              고를 수 있는 모델을 불러오는 중
            </div>
          )
        ) : (
          <>
            <div className="council-options" role="radiogroup" aria-label="모델 조합">
              {lineupOptions.presets.map((item) => (
                <label key={item.id} className="council-option">
                  <input
                    type="radio"
                    name={lineupName}
                    value={item.id}
                    checked={preset === item.id}
                    disabled={starting}
                    onChange={() => setPreset(item.id)}
                  />
                  <span>
                    <strong>{item.label}</strong>
                    <span className="council-muted council-text">{item.text || item.description}</span>
                  </span>
                </label>
              ))}
            </div>
            {preset === COUNCIL_LINEUP_CUSTOM && (
              <div className="council-seat-grid">
                {lineupOptions.seats.map((seat) => (
                  <label key={seatModelKey(seat)}>
                    <span className="field-label">{seat.name}의 모델</span>
                    <select
                      value={pickedSeatModel(lineupOptions, seat, seatModels)}
                      disabled={starting}
                      onChange={(e) =>
                        setSeatModels((before) => ({ ...before, [seatModelKey(seat)]: e.target.value }))
                      }
                    >
                      <option value="" disabled>
                        모델을 골라 주세요
                      </option>
                      {(lineupOptions.models[seat.agentId] ?? []).map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {lineupOptions && (
        <div className="council-field">
          <label className="field-label" htmlFor="council-effort">
            추론 강도 (회의마다 직접 고릅니다)
          </label>
          <select
            id="council-effort"
            value={effort}
            disabled={starting}
            onChange={(e) => setEffort(e.target.value)}
          >
            <option value="" disabled>
              추론 강도를 골라 주세요
            </option>
            {lineupOptions.efforts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label} ({item.id})
              </option>
            ))}
          </select>
          <div className="council-muted" style={{ marginTop: 6 }}>
            {lineupOptions.efforts.find((item) => item.id === effort)?.description ??
              '추론 강도는 AI가 답하기 전에 얼마나 오래 생각하는지입니다. 높을수록 느리고 사용량이 늘어납니다.'}
          </div>
        </div>
      )}

      {lineupOptions && choice && (
        <div className="council-field">
          <span className="field-label">이렇게 시작합니다</span>
          {resolved ? (
            <LineupSeats lineup={resolved} />
          ) : lineupError ? (
            <div className="council-notice">
              <h4>이 선택으로는 시작할 수 없습니다</h4>
              <div className="council-text">{lineupError}</div>
              <button
                type="button"
                className="btn-sm"
                style={{ marginTop: 8 }}
                disabled={starting}
                onClick={retryLineup}
              >
                <RefreshCw size={13} />
                다시 확인
              </button>
            </div>
          ) : (
            <div className="council-muted council-chip-row">
              <Loader2 size={13} className="spin" />
              고른 모델을 확인하는 중
            </div>
          )}
        </div>
      )}

      <label className="council-chip-row council-field">
        <input
          type="checkbox"
          checked={autoApprove}
          disabled={starting}
          onChange={(e) => setAutoApprove(e.target.checked)}
        />
        목적서 확인 없이 바로 끝까지 진행
      </label>

      {previous && previous.phase !== 'idle' && (
        <div className="council-notice">
          새 회의를 시작하면 이 세션의 이전 회의 결과가 지워집니다.
        </div>
      )}

      <div className="council-chip-row">
        <button
          type="button"
          className="btn-primary"
          disabled={starting || blocked !== null}
          onClick={() => {
            // 미리 보여 준 것(resolved)이 없으면 보내지 않는다. 보여 준 것과 다른 모델로 열리지 않게 하기 위해서다.
            if (!moderator || !choice || !resolved) return;
            onStart({
              kind,
              agenda,
              participantAgentIds: selected,
              moderatorAgentId: moderator,
              lineup: choice,
              autoApproveBrief: autoApprove,
            });
          }}
        >
          {starting ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          {starting ? '시작하는 중' : '회의 시작'}
        </button>
        {onCancel && (
          <button type="button" disabled={starting} onClick={onCancel}>
            이전 결과로 돌아가기
          </button>
        )}
        {blocked && <span className="council-muted">{blocked}</span>}
      </div>
    </div>
  );
}

// ── 단계 표시 ──

function StepBar({ council }: { council: CouncilState }) {
  const reached = reachedStep(council);
  const stopped = council.phase === 'error' || council.phase === 'aborted';
  return (
    <ol className="council-steps" aria-label="회의 진행 단계">
      {COUNCIL_STEPS.map((step, idx) => {
        const done = idx < reached;
        const current = idx === reached;
        const state = done ? 'is-done' : current ? (stopped ? 'is-stopped' : 'is-current') : '';
        return (
          <li
            key={step.key}
            className={`council-step ${state}`}
            aria-current={current ? 'step' : undefined}
          >
            <span className="council-step-mark">
              {done ? (
                <Check size={15} color="#3fb950" aria-label="완료" />
              ) : current && stopped ? (
                <X size={15} color="#f85149" aria-label="여기서 멈춤" />
              ) : (
                idx + 1
              )}
            </span>
            <span>
              {step.label}
              <small>{step.who}</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ── 목적서 ──

interface DraftItem {
  id: number;
  text: string;
}

function EditableList({
  title,
  items,
  disabled,
  onChange,
}: {
  title: string;
  items: DraftItem[];
  disabled: boolean;
  onChange: (items: DraftItem[]) => void;
}) {
  const [addedId, setAddedId] = useState<number | null>(null);
  const add = () => {
    const id = items.reduce((max, item) => Math.max(max, item.id), -1) + 1;
    setAddedId(id);
    onChange([...items, { id, text: '' }]);
  };
  return (
    <div>
      <h4>{title}</h4>
      {items.map((item, idx) => (
        <div key={item.id} className="council-edit-row">
          <input
            type="text"
            aria-label={`${title} ${idx + 1}번`}
            value={item.text}
            disabled={disabled}
            autoFocus={item.id === addedId}
            onChange={(e) =>
              onChange(items.map((x) => (x.id === item.id ? { ...x, text: e.target.value } : x)))
            }
            onKeyDown={(e) => {
              // 한글 조합을 끝내는 Enter까지 받으면 빈 칸이 하나 더 생긴다.
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
          />
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={disabled}
            aria-label={`${title} ${idx + 1}번 지우기`}
            title="지우기"
            onClick={() => onChange(items.filter((x) => x.id !== item.id))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn-sm" disabled={disabled} onClick={add}>
        <Plus size={12} />
        항목 추가
      </button>
    </div>
  );
}

const toDraft = (items: string[]): DraftItem[] => items.map((text, id) => ({ id, text }));
const fromDraft = (items: DraftItem[]): string[] =>
  items.map((item) => item.text.trim()).filter(Boolean);
const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((text, idx) => text === b[idx]);

function BriefIntro({ brief }: { brief: CouncilBrief }) {
  return (
    <>
      <p className="council-text">{brief.plainSummary}</p>
      {brief.missingInfo.length > 0 && (
        <div className="council-notice">
          <h4>확인이 필요한 정보</h4>
          <TextList items={brief.missingInfo} empty="" />
        </div>
      )}
      <h4>목적</h4>
      <div className="council-text">{brief.goal}</div>
    </>
  );
}

function BriefEditor({
  brief,
  busy,
  onApprove,
  onRevise,
  onQuit,
}: {
  brief: CouncilBrief;
  busy: boolean;
  onApprove: (edits: CouncilBriefEdits, note: string) => void;
  onRevise: (note: string) => void;
  onQuit: () => void;
}) {
  const [inScope, setInScope] = useState(() => toDraft(brief.inScope));
  const [outOfScope, setOutOfScope] = useState(() => toDraft(brief.outOfScope));
  const [questions, setQuestions] = useState(() => toDraft(brief.questions));
  const [note, setNote] = useState('');

  const edits = {
    inScope: fromDraft(inScope),
    outOfScope: fromDraft(outOfScope),
    questions: fromDraft(questions),
  };
  const edited =
    !sameList(edits.inScope, brief.inScope) ||
    !sameList(edits.outOfScope, brief.outOfScope) ||
    !sameList(edits.questions, brief.questions);

  return (
    <div className="council-card needs-action">
      <h3>목적서를 확인해 주세요</h3>
      <p className="council-muted">
        이 범위 안에서만 회의를 진행합니다. 고칠 곳이 있으면 고친 뒤 승인해 주세요.
      </p>
      <BriefIntro brief={brief} />
      <div className="council-columns">
        <EditableList title="다루는 것" items={inScope} disabled={busy} onChange={setInScope} />
        <EditableList
          title="다루지 않는 것"
          items={outOfScope}
          disabled={busy}
          onChange={setOutOfScope}
        />
      </div>
      <EditableList
        title="답해야 할 질문"
        items={questions}
        disabled={busy}
        onChange={setQuestions}
      />
      <h4>끝나는 기준</h4>
      <div className="council-text">{brief.doneWhen}</div>

      <h4>
        <label htmlFor="council-brief-note">사회자에게 남길 메모 (선택)</label>
      </h4>
      <textarea
        id="council-brief-note"
        placeholder="예: 비용은 이미 정해졌으니 빼고, 일정만 봐 주세요."
        value={note}
        disabled={busy}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="council-chip-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => onApprove(edits, note.trim())}
        >
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
          승인하고 진행
        </button>
        <button
          type="button"
          disabled={busy || !note.trim()}
          title={note.trim() ? undefined : '메모를 적으면 누를 수 있습니다'}
          onClick={() => onRevise(note.trim())}
        >
          <RotateCcw size={14} />이 메모로 목적서 다시 쓰기
        </button>
        {/* 승인도 다시 쓰기도 원하지 않을 때 나갈 길이 없으면 세션이 확인 대기에 묶인다. */}
        <button
          type="button"
          disabled={busy}
          title="목적서는 남겨 두고 이 회의를 여기서 끝냅니다. 나중에 같은 목적서로 다시 진행할 수 있습니다."
          onClick={onQuit}
        >
          <X size={14} />
          회의 그만두기
        </button>
        {edited && note.trim() && (
          <span className="council-muted">
            다시 쓰기에는 메모만 전달됩니다. 위에서 직접 고친 항목은 승인할 때만 반영됩니다.
          </span>
        )}
      </div>
    </div>
  );
}

function BriefCard({ brief }: { brief: CouncilBrief }) {
  return (
    <div className="council-card">
      <h3>목적서</h3>
      <BriefIntro brief={brief} />
      <div className="council-columns">
        <div>
          <h4>다루는 것</h4>
          <TextList items={brief.inScope} empty="적힌 항목이 없습니다." />
        </div>
        <div>
          <h4>다루지 않는 것</h4>
          <TextList items={brief.outOfScope} empty="적힌 항목이 없습니다." />
        </div>
      </div>
      <h4>답해야 할 질문</h4>
      <TextList items={brief.questions} empty="적힌 질문이 없습니다." />
      <h4>끝나는 기준</h4>
      <div className="council-text">{brief.doneWhen}</div>
      {brief.userNote && (
        <>
          <h4>내가 남긴 메모</h4>
          <div className="council-text">{brief.userNote}</div>
        </>
      )}
    </div>
  );
}

// ── 참석자 ──

function ParticipantTable({
  council,
  activity,
  running,
}: {
  council: CouncilState;
  activity: Record<string, ActivityItem[]>;
  running: boolean;
}) {
  const fields = COUNCIL_FIELD_LABEL[council.kind];
  // 사회자는 상태 칸이 따로 없어서, 사회자가 맡은 단계인지로 진행 여부를 판단한다.
  const moderatorWorking = running && council.phase !== 'reviewing' && council.phase !== 'discussing';
  // 이 칸이 생기기 전에 열린 회의에는 고른 기록이 없다. 그때는 모델 칸을 보여 주지 않는다.
  const lineup = council.lineup;
  return (
    <div className="council-card">
      <h3>참석자</h3>
      {lineup && (
        <p className="council-text">
          모델 조합 <strong>{lineup.presetLabel}</strong> · 추론 강도 <strong>{lineup.effortLabel}</strong>
          <span className="council-muted"> — 회의를 시작할 때 고른 값입니다.</span>
        </p>
      )}
      {lineup && lineup.notes.length > 0 && (
        <div className="council-notice">
          <h4>고른 대로 맞추지 못한 것</h4>
          <ul>
            {lineup.notes.map((note, idx) => (
              <li key={idx} className="council-text">
                {note}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="council-table-wrap">
        <table className="council-table">
          <thead>
            <tr>
              <th>이름</th>
              <th>AI</th>
              {lineup && <th>모델 · 추론 강도</th>}
              <th>맡은 관점</th>
              <th>상태</th>
              <th>낸 {fields.item} 수</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="nowrap">사회자</td>
              <td className="nowrap">{council.moderator.agentId.toUpperCase()}</td>
              {lineup && (
                <td className="nowrap">
                  {councilSeatText({
                    model: council.moderator.modelOverride,
                    effort: council.moderator.effortOverride,
                  })}
                </td>
              )}
              <td className="council-lens">
                회의 진행과 쟁점 정리
                {running && <ActivityLines items={activity.moderator} />}
              </td>
              <td>
                <span className={`council-chip tone-${moderatorWorking ? 'info' : 'idle'}`}>
                  {moderatorWorking ? '진행 중' : council.phase === 'done' ? '완료' : '대기'}
                </span>
              </td>
              <td>-</td>
            </tr>
            {council.participants.map((p) => {
              const status = {
                label: COUNCIL_PARTICIPANT_STATUS_LABEL[p.status],
                tone: COUNCIL_PARTICIPANT_STATUS_TONE[p.status],
              };
              const summary = council.participantSummaries[p.id];
              return (
                <tr key={p.id}>
                  <td className="nowrap">{p.label}</td>
                  <td className="nowrap">{p.agentId.toUpperCase()}</td>
                  {lineup && (
                    <td className="nowrap">
                      {councilSeatText({ model: p.modelOverride, effort: p.effortOverride })}
                    </td>
                  )}
                  <td className="council-lens">
                    <div className="council-text">{p.lens}</div>
                    {summary && <div className="council-muted council-text">총평: {summary}</div>}
                    {p.error && (
                      <div className="council-text">
                        <strong>실패 이유:</strong> {p.error}
                      </div>
                    )}
                    {running && <ActivityLines items={activity[p.id]} />}
                  </td>
                  <td>
                    <span className={`council-chip tone-${status.tone}`}>{status.label}</span>
                  </td>
                  <td>{council.findings.filter((f) => f.participantId === p.id).length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── 쟁점 ──

function IssueDetail({ council, issue }: { council: CouncilState; issue: CouncilIssue }) {
  const fields = COUNCIL_FIELD_LABEL[council.kind];
  const findings = council.findings.filter((f) => issue.findingIds.includes(f.id));
  return (
    <>
      {issue.reason && (
        <p className="council-text">
          <strong>이렇게 분류한 이유:</strong> {issue.reason}
        </p>
      )}
      {issue.suggestion && (
        <p className="council-text">
          <strong>{fields.suggestion}:</strong> {issue.suggestion}
        </p>
      )}
      {findings.map((f) => (
        <div key={f.id} className="council-finding">
          <strong>
            {participantName(council, f.participantId)}의 {fields.item}
            {f.position && ` (${COUNCIL_POSITION_LABEL[f.position]})`}: {f.title}
          </strong>
          <dl>
            <dt>{fields.detail}</dt>
            <dd className="council-text">{f.detail}</dd>
            <dt>{fields.evidence}</dt>
            <dd className="council-text">{f.evidence || '적지 않음'}</dd>
            <dt>{fields.suggestion}</dt>
            <dd className="council-text">{f.suggestion || '적지 않음'}</dd>
          </dl>
        </div>
      ))}
      {(issue.question || issue.stances.length > 0) && (
        <div className="council-finding">
          {issue.question && (
            <div className="council-text">
              <strong>{council.kind === 'review' ? '사회자의 확인 질문' : '참석자에게 물은 질문'}</strong>
              {issue.askWhom.length > 0 &&
                ` (${issue.askWhom.map((id) => participantName(council, id)).join(', ')}에게)`}
              : {issue.question}
            </div>
          )}
          {issue.stances.length > 0 && (
            <ul style={{ marginTop: 6 }}>
              {issue.stances.map((s, idx) => (
                <li key={idx} className="council-text">
                  <strong>
                    {participantName(council, s.participantId)}: {COUNCIL_STANCE_LABEL[s.stance]}
                  </strong>{' '}
                  {s.reason}
                  {s.amendment && <div>고친 내용: {s.amendment}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {issue.resolution && (
        <div className="council-finding council-text">
          <strong>정리 결과:</strong> {issue.resolution}
        </div>
      )}
    </>
  );
}

function IssueTable({ council }: { council: CouncilState }) {
  const [openIds, setOpenIds] = useState<string[]>([]);
  const fields = COUNCIL_FIELD_LABEL[council.kind];
  const statusLabels = councilStatusLabels(council.kind);
  const statusHints = councilStatusHints(council.kind);
  // 자유 회의의 제안은 중요도가 모두 같은 값이라 보여 줘도 구분에 도움이 되지 않는다.
  // 그 대신 어느 질문의 답인지를 보여 줘서 같은 질문의 선택지끼리 견주게 한다.
  const showSeverity = council.kind === 'review';
  const showQuestion = !showSeverity && council.issues.some((issue) => issue.questionIndex);
  const columns = 4 + (showSeverity ? 1 : 0) + (showQuestion ? 1 : 0);
  const toggle = (id: string) =>
    setOpenIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <div className="council-card">
      <h3>
        {fields.items} ({council.issues.length})
      </h3>
      {council.midSummary && <p className="council-text">{council.midSummary.plainSummary}</p>}
      {council.issues.length === 0 ? (
        <div className="empty-box">
          {council.kind === 'review' ? '지적된 문제가 없습니다' : '나온 제안이 없습니다'}
        </div>
      ) : (
        <div className="council-table-wrap">
          <table className="council-table">
            <thead>
              <tr>
                <th>번호</th>
                <th>내용</th>
                {showSeverity && <th>중요도</th>}
                {showQuestion && <th>질문</th>}
                <th>상태</th>
                <th>{fields.stand}</th>
              </tr>
            </thead>
            <tbody>
              {council.issues.map((issue) => {
                const open = openIds.includes(issue.id);
                // 자유 회의에서는 같은 제안에 지지와 반대가 함께 묶인다. 이름만 나열하면 반대한 사람도 지지한 것처럼 읽힌다.
                const stand = council.kind === 'discuss' ? councilSupportParts(issue) : null;
                return (
                  <Fragment key={issue.id}>
                    <tr className="council-issue-row" onClick={() => toggle(issue.id)}>
                      <td className="nowrap">
                        <button
                          type="button"
                          className="btn-ghost council-expand"
                          aria-expanded={open}
                          aria-label={`${issue.id} 자세히 보기`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(issue.id);
                          }}
                        >
                          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          {issue.id}
                        </button>
                      </td>
                      <td>
                        <strong>{issue.title}</strong>
                        <div className="council-text council-muted">{issue.summary}</div>
                      </td>
                      {showSeverity && (
                        <td className="nowrap" title={COUNCIL_SEVERITY_HINT[issue.severity]}>
                          {COUNCIL_SEVERITY_LABEL[issue.severity]}
                        </td>
                      )}
                      {showQuestion && (
                        <td className="nowrap">{issue.questionIndex ? `질문 ${issue.questionIndex}` : '-'}</td>
                      )}
                      <td>
                        <span
                          className={`council-chip tone-${COUNCIL_STATUS_TONE[issue.status]}`}
                          title={statusHints[issue.status]}
                        >
                          {statusLabels[issue.status]}
                        </span>
                      </td>
                      <td>
                        {stand
                          ? [
                              ...stand.map((part) => ({ key: part.position, label: part.label, ids: part.ids, hint: COUNCIL_POSITION_HINT[part.position] })),
                              // 문답에서 나온 찬반도 같은 칸에 적는다. 처음 입장만 보이면 문답 끝에 다수가 된 까닭이 보이지 않는다.
                              ...councilReplyParts(issue).map((part) => ({ key: `reply-${part.stance}`, label: part.label, ids: part.ids, hint: COUNCIL_REPLY_HINT })),
                            ].map((part) => (
                              <div key={part.key} className="council-text" title={part.hint}>
                                <span className="council-muted">{part.label}</span>{' '}
                                {part.ids.map((id) => participantName(council, id)).join(', ')}
                              </div>
                            ))
                          : issue.raisedBy.map((id) => participantName(council, id)).join(', ')}
                      </td>
                    </tr>
                    {open && (
                      <tr className="council-issue-detail">
                        <td colSpan={columns}>
                          <IssueDetail council={council} issue={issue} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── 결론 ──

function FinalCard({
  council,
  final,
  exporting,
  exportDisabled,
  exportedCount,
  onExport,
  onOpenSpecEditor,
  onSwitchToBuild,
}: {
  council: CouncilState;
  final: CouncilFinal;
  exporting: boolean;
  exportDisabled: boolean;
  exportedCount: number | null;
  onExport: () => void;
  onOpenSpecEditor: () => void;
  onSwitchToBuild: () => void;
}) {
  const fields = COUNCIL_FIELD_LABEL[council.kind];
  return (
    <div className="council-card">
      <h3>결론</h3>
      <p className="council-text">{final.plainSummary}</p>

      {final.userDecisions.length > 0 && (
        <div className="council-notice">
          <h4>직접 정하셔야 할 것</h4>
          {final.userDecisions.map((d, idx) => (
            <div key={idx} style={{ marginBottom: 10 }}>
              <strong className="council-text">
                {d.question}
                {d.issueId && ` (${d.issueId})`}
              </strong>
              <ul>
                {d.options.map((o, optionIdx) => (
                  <li key={optionIdx} className="council-text">
                    <strong>{o.label}</strong>
                    {' · '}
                    {o.supporters.length > 0
                      ? `지지: ${o.supporters.map((id) => participantName(council, id)).join(', ')}`
                      : '지지한 참석자 없음'}
                    {o.reason && <div>{o.reason}</div>}
                  </li>
                ))}
              </ul>
              {d.recommendation && (
                <div className="council-text">사회자 권고: {d.recommendation}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {final.answers.length > 0 && (
        <>
          <h4>질문별 답</h4>
          <ul>
            {final.answers.map((a, idx) => (
              <li key={idx} className="council-text">
                <strong>{a.question}</strong>
                <div>
                  {a.answer}{' '}
                  <span className="council-muted">({COUNCIL_CONFIDENCE_LABEL[a.confidence]})</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>결정 사항</h4>
      <TextList items={final.decisions} empty="결정된 내용이 없습니다." />

      <h4>{fields.actions}</h4>
      {final.actionItems.length === 0 ? (
        <div className="council-muted">{fields.noActions}</div>
      ) : (
        <ol>
          {final.actionItems.map((item, idx) => (
            <li key={idx} className="council-text">
              {item.text}
              {item.issueId && ` (${item.issueId})`}
              {item.doneWhen && <div className="council-muted">끝난 기준: {item.doneWhen}</div>}
            </li>
          ))}
        </ol>
      )}

      {final.parked.length > 0 && (
        <>
          <h4>보류한 것</h4>
          <TextList items={final.parked} empty="" />
        </>
      )}

      <div className="council-chip-row" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="btn-success"
          disabled={exporting || exportDisabled || final.actionItems.length === 0}
          onClick={onExport}
        >
          {exporting ? <Loader2 size={14} className="spin" /> : <FileOutput size={14} />}
          TASKS로 내보내기
        </button>
        {exportedCount !== null && (
          <>
            <span>태스크 {exportedCount}개로 내보냈습니다. 제작 · 검수 탭에서 이어서 진행할 수 있습니다.</span>
            <button type="button" className="btn-sm" onClick={onOpenSpecEditor}>
              내용 보기
            </button>
            <button type="button" className="btn-sm" onClick={onSwitchToBuild}>
              제작 · 검수로 이동
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── 접힌 기록 ──

function LogCard({ council }: { council: CouncilState }) {
  if (council.log.length === 0) return null;
  return (
    <details className="council-card council-fold">
      <summary>진행 기록 ({council.log.length})</summary>
      <ul>
        {council.log.map((entry, idx) => (
          <li key={idx} className="council-text">
            <span className="council-muted">
              {new Date(entry.time).toLocaleTimeString('ko-KR')} · {COUNCIL_PHASE_LABEL[entry.phase]}
            </span>{' '}
            {entry.kind === 'error' ? '[오류] ' : entry.kind === 'warn' ? '[주의] ' : ''}
            {entry.text}
          </li>
        ))}
      </ul>
    </details>
  );
}

function LegacyDebate({ turns }: { turns: DebateTurn[] }) {
  const [open, setOpen] = useState(false);
  if (turns.length === 0) return null;
  return (
    <details className="council-card council-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>예전 토론 기록 (읽기 전용)</summary>
      {/* 발언 전문이 길어서, 펼치기 전에는 마크다운 변환을 하지 않는다. */}
      {open &&
        turns.map((turn) => (
          <div key={turn.id} className={`turn-card slot-${turn.slot}`}>
            <div className="turn-header">
              <strong>
                {turn.round}회차 · {turn.roleLabel}
              </strong>
              {turn.agentId && <span className="badge badge-blue">{turn.agentId.toUpperCase()}</span>}
            </div>
            <div className="turn-body">
              <MarkdownView content={turn.content} />
              {turn.error && <div className="council-muted">오류: {turn.error}</div>}
            </div>
          </div>
        ))}
    </details>
  );
}

// ── 회의 화면 ──

export function CouncilView({
  session,
  agents,
  activity,
  onPatchSession,
  onSessionReplaced,
  onCouncilLoaded,
  onOpenSpecEditor,
  onSwitchToBuild,
  onShowToast,
}: CouncilViewProps) {
  const { id: sessionId, projectPath, council } = session;
  const phase: CouncilPhase = council?.phase ?? 'idle';
  const active = isCouncilActivePhase(phase);

  const [setupOpen, setSetupOpen] = useState(false);
  const [tab, setTab] = useState<'progress' | 'report'>('progress');
  const [reportRefresh, setReportRefresh] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportedCount, setExportedCount] = useState<number | null>(null);
  // 요청을 보낸 시점의 단계. 서버가 다음 단계를 알려 올 때까지 버튼을 잠가 두 번 눌리는 것을 막는다.
  const [requestedFrom, setRequestedFrom] = useState<CouncilPhase | null>(null);
  const waiting = requestedFrom !== null && requestedFrom === phase;

  // SSE에는 실행 여부가 없어서 조회 응답으로만 알 수 있다.
  const [serverRunning, setServerRunning] = useState(false);

  const councilRef = useRef(council);
  councilRef.current = council;

  useEffect(() => {
    if (requestedFrom !== null && requestedFrom !== phase) {
      setRequestedFrom(null);
      // 시작하자마자 오류로 끝나도 준비 영역에 가려지지 않게 한다.
      setSetupOpen(false);
    }
    if (active) {
      setSetupOpen(false);
      setExportedCount(null);
    }
  }, [phase, active, requestedFrom]);

  // 명령줄이나 Orca에서 시작한 회의는 다른 프로세스에서 돌아 SSE가 오지 않으므로 직접 조회한다.
  // 진행 중이 아닐 때도 화면을 열 때 한 번은 조회해야 그사이 밖에서 시작된 회의를 알아챌 수 있다.
  const shouldPoll = active || waiting || (serverRunning && phase !== 'awaiting_brief');
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const before = councilRef.current;
      try {
        const res = await api.getCouncil(sessionId, projectPath);
        if (!cancelled) setServerRunning(res.running);
        // 조회하는 동안 SSE로 더 새로운 상태가 왔다면 늦은 응답으로 되돌리지 않는다.
        if (!cancelled && res.council && councilRef.current === before) {
          onCouncilLoaded(sessionId, {
            council: res.council,
            runStatus: res.runStatus,
            gateMessage: res.gateMessage,
          });
        }
        if (!cancelled && shouldPoll) setRequestedFrom(null);
      } catch {
        // 잠깐 끊긴 것일 수 있어 알리지 않고 다음 차례에 다시 조회한다.
      }
      if (!cancelled && shouldPoll) timer = setTimeout(() => void load(), POLL_INTERVAL_MS);
    };
    if (shouldPoll) timer = setTimeout(() => void load(), POLL_INTERVAL_MS);
    else void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionId, projectPath, shouldPoll, onCouncilLoaded]);

  const send = async (action: () => Promise<unknown>) => {
    setRequestedFrom(phase);
    try {
      await action();
    } catch (err) {
      setRequestedFrom(null);
      onShowToast(errorText(err));
    }
  };

  const handleStart = (options: StartOptions) => {
    if (
      council &&
      council.phase !== 'idle' &&
      !confirm('새 회의를 시작하면 이 세션의 이전 회의 결과가 지워집니다. 시작할까요?')
    ) {
      return;
    }
    const { agenda, ...start } = options;
    void send(async () => {
      // 서버는 세션에 저장된 안건으로 시작하므로 저장이 끝난 것을 확인한 뒤에 시작한다.
      const saved = await api.patchSession(projectPath, sessionId, { agenda, mode: 'council' });
      onSessionReplaced(saved.session);
      await api.startCouncil(sessionId, { projectPath, ...start });
    });
  };

  const handleResume = () => {
    if (
      council &&
      council.findings.length > 0 &&
      !confirm('각자 검토부터 다시 진행합니다. 지금까지 나온 의견과 쟁점은 지워집니다. 진행할까요?')
    ) {
      return;
    }
    void send(() => api.continueCouncil(sessionId, { projectPath }));
  };

  const handleAbort = async () => {
    try {
      const res = await api.abortSession(sessionId, projectPath);
      if (!res.aborted) {
        onShowToast('실행 중인 회의를 찾지 못해 중단하지 못했습니다. 이미 끝났을 수 있습니다.');
      }
    } catch (err) {
      onShowToast(errorText(err));
    }
  };

  const handleExport = async () => {
    if (
      (session.tasks.length > 0 || session.specMarkdown.trim() || session.tasksMarkdown.trim()) &&
      !confirm('이 세션에 이미 있는 SPEC · TASKS 내용이 바뀔 수 있습니다. 내보낼까요?')
    ) {
      return;
    }
    setExporting(true);
    try {
      const res = await api.exportCouncilTasks(sessionId, { projectPath });
      onSessionReplaced(res.session);
      setExportedCount(res.session.tasks.length);
    } catch (err) {
      onShowToast(errorText(err));
    } finally {
      setExporting(false);
    }
  };

  const otherRunning = session.runStatus === 'running' && !active && !waiting;
  const legacy = <LegacyDebate turns={session.turns} />;

  if (!council || phase === 'idle' || setupOpen) {
    return (
      <div className="main-pane council-view">
        <div className="content-scroll">
          <SetupPanel
            session={session}
            agents={agents}
            starting={waiting}
            otherRunning={otherRunning}
            onPatchSession={onPatchSession}
            onStart={handleStart}
            onCancel={setupOpen ? () => setSetupOpen(false) : undefined}
          />
          {legacy}
        </div>
      </div>
    );
  }

  const { brief, final } = council;
  const ended = phase === 'done' || phase === 'error' || phase === 'aborted';
  const reportUrl = api.councilReportUrl(sessionId, projectPath);
  const showReport = tab === 'report' && Boolean(brief);
  const issuesReady = council.issues.length > 0 || reachedStep(council) >= 3;

  const bannerTone = active
    ? 'running'
    : phase === 'error'
      ? 'error'
      : phase === 'done'
        ? 'done'
        : 'gate';
  const bannerText = active
    ? COUNCIL_PHASE_LABEL[phase]
    : phase === 'error'
      ? council.error || session.gateMessage || COUNCIL_PHASE_LABEL.error
      : session.gateMessage || COUNCIL_PHASE_LABEL[phase];

  const briefCard = brief && <BriefCard brief={brief} />;

  return (
    <div className="main-pane council-view">
      <div className="control-strip">
        <strong>{COUNCIL_KIND_LABEL[council.kind]}</strong>
        {brief && (
          <>
            <div className="mode-tabs">
              <button
                type="button"
                className={`mode-tab ${showReport ? '' : 'active'}`}
                aria-pressed={!showReport}
                onClick={() => setTab('progress')}
              >
                진행 상황
              </button>
              <button
                type="button"
                className={`mode-tab ${showReport ? 'active' : ''}`}
                aria-pressed={showReport}
                onClick={() => setTab('report')}
              >
                보고서
              </button>
            </div>
            {showReport && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => setReportRefresh((n) => n + 1)}
              >
                <RefreshCw size={13} />
                보고서 새로고침
              </button>
            )}
            <button
              type="button"
              className="btn-sm"
              onClick={() => window.open(reportUrl, '_blank', 'noopener')}
            >
              <ExternalLink size={13} />
              보고서 열기
            </button>
          </>
        )}
        {ended && (
          <div className="council-chip-row" style={{ marginLeft: 'auto' }}>
            {phase !== 'done' && brief && (
              <button
                type="button"
                className="btn-sm btn-primary"
                disabled={waiting || otherRunning}
                onClick={handleResume}
              >
                {waiting ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
                같은 목적서로 다시 진행
              </button>
            )}
            <button
              type="button"
              className="btn-sm"
              disabled={waiting}
              onClick={() => setSetupOpen(true)}
            >
              <Plus size={13} />새 회의
            </button>
          </div>
        )}
      </div>

      <StepBar council={council} />

      <div className={`status-banner ${bannerTone}`} role="status">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {active && <Loader2 size={15} className="spin" />}
          <span className="council-text">{bannerText}</span>
        </div>
        {active && (
          <button type="button" className="btn-sm btn-danger" onClick={() => void handleAbort()}>
            <Square size={12} />
            중단
          </button>
        )}
      </div>

      {showReport ? (
        // 보고서에는 AI가 쓴 글이 들어가므로, 앱과 같은 출처 권한을 주지 않는다.
        <iframe
          key={`${phase}-${reportRefresh}`}
          className="council-report-frame"
          title="회의 보고서"
          src={reportUrl}
          sandbox="allow-popups"
        />
      ) : (
        <div className="content-scroll">
          {brief && phase === 'awaiting_brief' ? (
            <BriefEditor
              // 목적서가 다시 쓰였을 때만 입력칸을 새 내용으로 바꾼다.
              key={JSON.stringify([
                brief.goal,
                brief.doneWhen,
                brief.inScope,
                brief.outOfScope,
                brief.questions,
              ])}
              brief={brief}
              busy={waiting || otherRunning}
              onApprove={(edits, note) =>
                void send(() =>
                  api.continueCouncil(sessionId, {
                    projectPath,
                    brief: edits,
                    userNote: note || undefined,
                  })
                )
              }
              onRevise={(note) =>
                void send(() => api.reviseCouncilBrief(sessionId, { projectPath, userNote: note }))
              }
              onQuit={() =>
                void send(async () => {
                  const res = await api.abortSession(sessionId, projectPath);
                  // 그사이 밖(명령줄 · Orca)에서 상태가 바뀌었을 수 있다. 실패를 던져야 버튼 잠금이 바로 풀린다.
                  if (!res.aborted) {
                    throw new Error('회의를 그만두지 못했습니다. 상태가 바뀌었을 수 있으니 잠시 뒤 다시 확인해 주세요.');
                  }
                })
              }
            />
          ) : final ? (
            <FinalCard
              council={council}
              final={final}
              exporting={exporting}
              exportDisabled={active || otherRunning}
              exportedCount={exportedCount}
              onExport={() => void handleExport()}
              onOpenSpecEditor={onOpenSpecEditor}
              onSwitchToBuild={onSwitchToBuild}
            />
          ) : (
            briefCard
          )}
          {issuesReady && <IssueTable council={council} />}
          <ParticipantTable council={council} activity={activity} running={active} />
          {final && phase !== 'awaiting_brief' && briefCard}
          <LogCard council={council} />
          {legacy}
        </div>
      )}
    </div>
  );
}
