import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  CouncilBrief,
  CouncilCheckpoint,
  CouncilIssue,
  CouncilKind,
  CouncilLimits,
  CouncilLineup,
  CouncilLogEntry,
  CouncilParticipant,
  CouncilSeat,
  CouncilState,
  SessionState,
  TurnUsage,
} from '../../shared/types.js';
import {
  COUNCIL_AGENT_LABEL,
  COUNCIL_FIELD_LABEL,
  COUNCIL_LINEUP_CUSTOM,
  COUNCIL_LINEUP_CUSTOM_LABEL,
  COUNCIL_PHASE_LABEL,
  councilLineupText,
  councilSeatText,
  isCouncilActivePhase,
} from '../../shared/councilLabels.js';
import { getAdapter } from '../adapters/registry.js';
import type { AgentRunResult, AgentToolPolicy } from '../adapters/types.js';
import { loadConfig, mergeCouncilDefaults } from '../config.js';
import {
  renderCouncilReport,
  type ReportCheckpoint,
  type ReportVariant,
} from '../report/councilReport.js';
import { detectRateLimit, runTrackedAgent } from '../usage/tracker.js';
import { findBinary } from '../utils/windows.js';
import { getSessionDir, readPinnedFiles } from '../workspace/files.js';
import { parseTasksMarkdown } from '../workspace/tasks.js';
import { eventBus } from './bus.js';
import {
  CouncilBusyError,
  CouncilInputError,
  councilPaths,
  holdRunLock,
  isRunningElsewhere,
  requestAbortElsewhere,
  stampReportPaths,
  toReportInput,
  writeCouncilArtifacts,
} from './councilFiles.js';
import {
  buildBriefPrompt,
  buildFinalPrompt,
  buildRaiserPrompt,
  buildRepairPrompt,
  buildReviewPrompt,
  buildTriagePrompt,
  buildVerifyPrompt,
  type PromptPair,
} from './councilPrompts.js';
import { LINEUP_REQUIRED_MESSAGE } from './councilLineup.js';
import {
  applyBriefEdits,
  applyReplies,
  buildFallbackBrief,
  buildIssueLedger,
  buildTasksExport,
  cleanText,
  escalateDeadlock,
  extractJsonObject,
  normalizeBrief,
  normalizeFinal,
  normalizeFindings,
  raiserAssignments,
  resolveCheckedIssue,
  summarizeLedger,
  verifierAssignments,
  type BriefEdits,
} from './councilRules.js';
import type { ContextSnippet } from './prompts.js';
import { getLiveSession, persistLiveSession, reloadLiveSession } from './store.js';

// 회의 진행기. 다섯 단계를 정해진 순서로 한 번씩만 돌린다.
//
//   ① 목적서(사회자) → [사용자 확인] → ② 각자 검토(참석자 전원, 동시에) → ③ 쟁점 정리(사회자)
//   → ④ 짧은 문답(지목된 참석자만, 최대 2번 주고받기) → ⑤ 결론(사회자)
//
// 예전 토론이 길어지던 이유는 "언제 끝낼지"와 "무엇을 다룰지"를 AI의 글에 맡겼기 때문이다.
// 여기서는 순서 · 횟수 · 종료를 전부 이 파일이 갖고, AI는 각 단계의 칸만 채운다.
// AI 호출 수는 많아야 1 + 참석자 + 1 + 참석자 + 참석자 + 1 이고, 쟁점이 늘어도 호출 수는 늘지 않는다.

export { CouncilBusyError, CouncilInputError };

class CouncilAbortError extends Error {
  constructor() {
    super('회의가 중단되었습니다.');
  }
}

type Raw = Record<string, unknown>;

const ALL_AGENTS: AgentId[] = ['claude', 'agy', 'codex'];
const MAX_PARTICIPANTS = 4;
const MAX_LOG_ENTRIES = 300;

// 참석자마다 먼저 볼 관점을 다르게 준다. 같은 지시를 받으면 같은 곳만 보게 되어 여러 명을 부르는 의미가 줄어든다.
// 대신 "관점 밖이라도 큰 문제는 적으라"고 해서, 정말 중요한 문제는 여러 명이 겹쳐 지적하도록 둔다.
const LENSES: Record<CouncilKind, string[]> = {
  review: [
    '사실 확인 — 문서에 적힌 내용이 실제 파일 · 코드와 맞는가',
    '빠진 것과 모순 — 문서 안에서 서로 어긋나거나 빠진 항목이 있는가',
    '실행 가능성 — 이대로 진행했을 때 막히는 곳이나 순서 문제가 있는가',
  ],
  discuss: [
    '실용성 — 가장 적은 노력으로 목적을 이루는 방법',
    '위험 — 나중에 문제가 될 수 있는 지점',
    '쓰는 사람 입장 — 실제로 쓸 때 체감되는 차이',
  ],
};

export interface CouncilParticipantSpec {
  agentId: AgentId;
  lens?: string;
}

/** 누가 참석하고 누가 사회를 볼지에 대한 요청. 비워 두면 설정과 설치 상태에서 정한다. */
export interface CouncilSeatRequest {
  participantAgentIds?: AgentId[];
  participants?: CouncilParticipantSpec[];
  moderatorAgentId?: AgentId;
}

export interface CouncilStartParams extends CouncilSeatRequest {
  projectPath: string;
  sessionId: string;
  kind: CouncilKind;
  /**
   * 사용자가 고른 모델 조합과 추론 강도를 자리별로 풀어 놓은 것(councilLineup.ts의 resolveLineup이 만든다).
   * 없으면 회의를 시작하지 않는다. 설정값으로 조용히 채우면, 사용자가 모르는 모델과 사용량으로 회의가 돈다.
   */
  lineup: CouncilLineup;
  autoApproveBrief?: boolean;
  limits?: Partial<CouncilLimits>;
}

export interface CouncilRunHandle {
  session: SessionState;
  /** 실행이 멈출 때(확인 대기 · 완료 · 오류 · 중단) 끝난다. 실패해도 reject하지 않고 상태에 남긴다. */
  finished: Promise<SessionState>;
}

export interface CouncilSnapshot {
  council: CouncilState | null;
  runStatus: SessionState['runStatus'];
  gateMessage?: string;
  running: boolean;
}

// ── 실행 맥락 ────────────────────────────────────────────────────────────────

interface RunContext {
  session: SessionState;
  council: CouncilState;
  config: AppConfig;
  signal: AbortSignal;
  log: (kind: CouncilLogEntry['kind'], text: string) => void;
  /** 화면에 알리고 디스크에 남긴다. 여러 참석자가 동시에 끝나도 파일 쓰기가 겹치지 않게 차례로 처리한다. */
  save: (checkpoint?: CouncilCheckpoint) => Promise<void>;
  throwIfAborted: () => void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function emitCouncil(session: SessionState): void {
  if (!session.council) return;
  eventBus.emit(session.id, {
    type: 'council_updated',
    sessionId: session.id,
    council: session.council,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage,
  });
}

function pushLog(council: CouncilState, kind: CouncilLogEntry['kind'], text: string): void {
  council.log.push({ time: new Date().toISOString(), phase: council.phase, kind, text });
  if (council.log.length > MAX_LOG_ENTRIES) council.log.splice(0, council.log.length - MAX_LOG_ENTRIES);
}

async function persistCouncil(session: SessionState, checkpoint?: CouncilCheckpoint): Promise<void> {
  stampReportPaths(session, checkpoint);
  await persistLiveSession(session);
  await writeCouncilArtifacts(session, checkpoint);
}

function createContext(session: SessionState, council: CouncilState, config: AppConfig, signal: AbortSignal): RunContext {
  const runStartedAt = Date.now();
  const baseDuration = council.stats.durationMs;
  let chain: Promise<void> = Promise.resolve();

  return {
    session,
    council,
    config,
    signal,
    log: (kind, text) => pushLog(council, kind, text),
    save: (checkpoint) => {
      council.stats.durationMs = baseDuration + (Date.now() - runStartedAt);
      emitCouncil(session);
      chain = chain
        .then(() => persistCouncil(session, checkpoint))
        .catch((err) => {
          // 저장 실패가 회의 자체를 멈추게 하지는 않는다. 다음 저장에서 다시 시도된다.
          console.warn(`[AICouncil] 회의 상태 저장 실패: ${errorMessage(err)}`);
        });
      return chain;
    },
    throwIfAborted: () => {
      if (signal.aborted) throw new CouncilAbortError();
    },
  };
}

// ── AI 호출 ──────────────────────────────────────────────────────────────────

interface CallSpec {
  actorId: string; // 'moderator' 또는 참석자 id
  agentId: AgentId;
  modelOverride?: string;
  effortOverride?: string;
  slotLabel: string;
  pair: PromptPair;
  toolPolicy: AgentToolPolicy;
  timeoutSec: number;
}

function addUsage(council: CouncilState, usage: TurnUsage | undefined): void {
  council.stats.calls += 1;
  if (!usage) return;
  council.stats.totalTokens += Math.max(0, Math.round(usage.totalTokens || 0));
  if (typeof usage.costUsd === 'number' && usage.costUsd > 0) council.stats.costUsd += usage.costUsd;
}

function formatSeconds(sec: number): string {
  return sec >= 120 ? `${Math.round(sec / 60)}분` : `${sec}초`;
}

async function runOnce(
  ctx: RunContext,
  spec: CallSpec,
  pair: PromptPair,
  toolPolicy: AgentToolPolicy,
  timeoutSec: number
): Promise<AgentRunResult> {
  ctx.throwIfAborted();
  const base = ctx.config.agents[spec.agentId];
  // 시작할 때 사용자가 고른 값이 있으면 빈 글자("그 도구의 기본값")까지 그대로 쓴다.
  // 빈 값을 설정값으로 되돌리면 사용자가 고르지 않은 모델로 돌게 된다. 그 기록이 없는 예전 회의만 설정값으로 채운다.
  const exact = Boolean(ctx.council.lineup);
  const agentConfig: AgentConfig = {
    ...base,
    model: exact && spec.modelOverride !== undefined ? spec.modelOverride.trim() : spec.modelOverride?.trim() || base.model,
    effort: exact && spec.effortOverride !== undefined ? spec.effortOverride.trim() : spec.effortOverride?.trim() || base.effort,
  };

  // 호출마다 시간 제한을 따로 건다. 한 참석자가 오래 걸려도 회의 전체가 그 참석자를 기다리며 멈추지 않게 한다.
  const local = new AbortController();
  let timedOut = false;
  const onParentAbort = () => local.abort();
  ctx.signal.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    local.abort();
  }, timeoutSec * 1000);

  try {
    const result = await runTrackedAgent({
      agentId: spec.agentId,
      mode: 'council',
      sessionId: ctx.session.id,
      projectPath: ctx.session.projectPath,
      slotLabel: spec.slotLabel,
      request: {
        cwd: ctx.session.projectPath,
        systemPrompt: pair.systemPrompt,
        prompt: pair.prompt,
        permissionMode: 'read-only',
        toolPolicy,
        agentConfig,
        jsonSchema: pair.schema,
        signal: local.signal,
        onActivity: (item) =>
          eventBus.emit(ctx.session.id, {
            type: 'council_activity',
            sessionId: ctx.session.id,
            actorId: spec.actorId,
            item,
          }),
      },
    });
    addUsage(ctx.council, result.usage);
    return result;
  } catch (err) {
    ctx.council.stats.calls += 1;
    if (ctx.signal.aborted) throw new CouncilAbortError();
    if (timedOut) throw new Error(`시간 제한(${formatSeconds(timeoutSec)})을 넘겨 멈췄습니다.`);
    const message = errorMessage(err);
    const limit = detectRateLimit(message);
    throw new Error(limit.limited ? `사용 한도에 걸렸습니다 (${limit.message ?? message})` : message);
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * 읽어 낸 JSON이 이 단계가 요청한 칸을 하나라도 갖고 있는가.
 * CLI가 오류 내용을 JSON으로 돌려주는 경우가 있는데, 그것을 답으로 받아들이면 "지적 없음"으로 읽혀
 * 문제가 없다는 잘못된 결과가 된다.
 */
function matchesSchema(raw: Raw, schema: Record<string, unknown>): boolean {
  const required = Array.isArray(schema.required) ? schema.required : [];
  return required.length === 0 || required.some((key) => typeof key === 'string' && key in raw);
}

/**
 * AI를 한 번 부르고 답을 JSON 객체로 받는다.
 * 형식이 틀렸으면 "같은 내용을 형식만 맞춰 다시" 한 번만 시킨다(검토를 통째로 다시 시키면 시간과 토큰이 두 배다).
 */
async function callStructured(ctx: RunContext, spec: CallSpec): Promise<Raw> {
  const first = await runOnce(ctx, spec, spec.pair, spec.toolPolicy, spec.timeoutSec);
  const parsed = extractJsonObject(first.structuredJson, first.text);
  if (parsed && matchesSchema(parsed, spec.pair.schema)) return parsed;

  // 한도에 걸리면 CLI가 오류 문구를 "답"처럼 돌려주는 경우가 있다. 이때 형식 복구를 시도하면 같은 한도에 또 걸린다.
  const limit = first.usage?.rateLimited ? { limited: true, message: first.usage.rateLimitMessage } : detectRateLimit(first.text.slice(0, 400));
  if (limit.limited) throw new Error(`사용 한도에 걸렸습니다 (${limit.message ?? '자세한 내용 없음'})`);
  if (!first.text.trim()) throw new Error('빈 답이 돌아왔습니다.');

  ctx.log('warn', `${spec.slotLabel}: 답이 정해진 형식이 아니어서 형식만 다시 맞추게 했습니다.`);
  const second = await runOnce(
    ctx,
    { ...spec, slotLabel: `${spec.slotLabel} (형식 맞추기)` },
    buildRepairPrompt(first.text, spec.pair.schema),
    'none',
    Math.min(spec.timeoutSec, 180)
  );
  const repaired = extractJsonObject(second.structuredJson, second.text);
  if (repaired && matchesSchema(repaired, spec.pair.schema)) return repaired;
  throw new Error('답을 정해진 형식으로 읽지 못했습니다.');
}

/**
 * 사회자를 부른다. 실패하면 다른 CLI 하나로 한 번 더 시도하고, 그래도 안 되면 null을 돌려준다.
 * null이면 부르는 쪽이 규칙만으로 그 단계를 처리한다 — 사회자 한 명의 한도 소진으로 회의 전체가 날아가지 않게.
 */
async function callModerator(
  ctx: RunContext,
  step: string,
  makePair: () => PromptPair,
  toolPolicy: AgentToolPolicy
): Promise<Raw | null> {
  const { council, config } = ctx;
  const primary = council.moderator;
  const candidates: Array<{ agentId: AgentId; model?: string; effort?: string }> = [
    { agentId: primary.agentId, model: primary.modelOverride, effort: primary.effortOverride },
  ];
  if (council.lineup) {
    // 이어받는 쪽도 사용자가 고른 모델로만 부른다. 회의에 앉지 않은 도구는 고른 적이 없으므로 넘기지 않는다.
    const backup = council.participants.find((p) => p.agentId !== primary.agentId);
    if (backup) candidates.push({ agentId: backup.agentId, model: backup.modelOverride, effort: backup.effortOverride });
  } else {
    const backup = ALL_AGENTS.find((id) => id !== primary.agentId && config.agents[id]?.enabled);
    if (backup) candidates.push({ agentId: backup });
  }

  for (const [index, candidate] of candidates.entries()) {
    ctx.throwIfAborted();
    try {
      const raw = await callStructured(ctx, {
        actorId: 'moderator',
        agentId: candidate.agentId,
        modelOverride: candidate.model,
        effortOverride: candidate.effort,
        slotLabel: `사회자 · ${step}`,
        pair: makePair(),
        toolPolicy,
        timeoutSec: council.limits.moderatorTimeoutSec,
      });
      if (index > 0) {
        // 같은 이유로 다음 단계에서도 실패할 가능성이 높으니 남은 회의는 바꾼 쪽이 맡는다.
        council.moderator = council.lineup
          ? { agentId: candidate.agentId, modelOverride: candidate.model, effortOverride: candidate.effort }
          : { agentId: candidate.agentId };
        const seat = council.lineup ? `(${councilSeatText({ model: candidate.model, effort: candidate.effort })})` : '';
        ctx.log('warn', `남은 회의의 사회는 ${COUNCIL_AGENT_LABEL[candidate.agentId]}${seat}가 맡습니다.`);
      }
      return raw;
    } catch (err) {
      if (err instanceof CouncilAbortError) throw err;
      ctx.log('warn', `사회자(${COUNCIL_AGENT_LABEL[candidate.agentId]})가 ${step}에 실패했습니다 — ${errorMessage(err)}`);
    }
  }
  return null;
}

async function loadDocuments(session: SessionState): Promise<{ pinned: ContextSnippet[]; unreadable: string[] }> {
  const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
  const loaded = new Set(pinned.map((file) => file.path));
  return { pinned, unreadable: session.pinnedFiles.filter((file) => !loaded.has(file)) };
}

function participantCall(ctx: RunContext, p: CouncilParticipant, step: string, pair: PromptPair, timeoutSec: number): Promise<Raw> {
  return callStructured(ctx, {
    actorId: p.id,
    agentId: p.agentId,
    modelOverride: p.modelOverride,
    effortOverride: p.effortOverride,
    slotLabel: `${p.label} · ${step}`,
    pair,
    // 근거를 직접 확인해야 하므로 읽기 · 찾기는 열어 둔다. 명령 실행까지 열면 프로젝트 전체를 훑느라 길어진다.
    toolPolicy: 'read-light',
    timeoutSec,
  });
}

// ── 단계 ─────────────────────────────────────────────────────────────────────

const GATE_MESSAGE = '목적서를 확인해 주세요. 승인하면 참석자 검토를 시작합니다.';

/** ① 목적서. 돌려주는 값은 "사회자가 실제로 썼는가"이다(못 썼으면 자동 승인하지 않는다). */
async function runBriefPhase(ctx: RunContext, revise?: { previous: CouncilBrief; userNote: string }): Promise<boolean> {
  const { session, council } = ctx;
  council.phase = 'briefing';
  ctx.log('info', revise ? '사회자가 수정 요청을 반영해 목적서를 다시 쓰는 중입니다.' : '사회자가 목적서를 쓰는 중입니다.');
  await ctx.save();

  const docs = await loadDocuments(session);
  const raw = await callModerator(
    ctx,
    '목적서',
    () =>
      buildBriefPrompt({
        kind: council.kind,
        agenda: session.agenda,
        projectPath: session.projectPath,
        pinned: docs.pinned,
        unreadable: docs.unreadable,
        previous: revise?.previous,
        userNote: revise?.userNote,
      }),
    // 대상 문서가 지정되지 않은 안건에서 관련 문서를 찾아볼 수 있게 읽기만 연다.
    'read-light'
  );

  if (raw) {
    council.brief = normalizeBrief(raw, session.agenda, council.kind);
    ctx.log('info', '목적서가 준비되었습니다.');
    return true;
  }
  council.brief = revise
    ? { ...revise.previous, approved: false, approvedAt: undefined }
    : buildFallbackBrief(session.agenda, session.pinnedFiles, council.kind);
  ctx.log(
    'warn',
    revise
      ? '사회자가 목적서를 다시 쓰지 못해 직전 목적서를 그대로 두었습니다. 직접 고쳐서 승인할 수 있습니다.'
      : '사회자가 목적서를 쓰지 못해 안건을 그대로 옮긴 목적서를 만들었습니다. 범위와 질문을 직접 확인해 주세요.'
  );
  return false;
}

async function pauseForBrief(ctx: RunContext): Promise<void> {
  const { session, council } = ctx;
  council.phase = 'awaiting_brief';
  session.runStatus = 'paused_gate';
  session.gateMessage = GATE_MESSAGE;
  ctx.log('info', '목적서 확인을 기다립니다.');
  await ctx.save('plan');
}

function approveBrief(council: CouncilState): void {
  if (!council.brief) return;
  council.brief.approved = true;
  council.brief.approvedAt = new Date().toISOString();
}

/**
 * 검토부터 (다시) 시작할 때의 초기화. 승인 · 재시도 요청이 "시작됨"을 알리기 전, 곧 첫 저장 전에 끝나야 한다.
 * 늦으면 그 틈에 상태를 읽은 쪽(wait · 화면 · Orca 패널)이 옛 단계나 이전 시도의 중간 요약을 지금 것으로 본다.
 */
function resetForReview(council: CouncilState): void {
  council.phase = 'reviewing';
  council.findings = [];
  council.participantSummaries = {};
  council.issues = [];
  council.midSummary = undefined;
  council.final = undefined;
  council.error = undefined;
  delete council.checkpoints.midpoint;
  delete council.checkpoints.final;
  for (const p of council.participants) {
    p.status = 'pending';
    p.error = undefined;
  }
}

/** ② 각자 검토. 참석자 전원이 서로의 답을 보지 않고 동시에 한 번씩 낸다. */
async function runReviewPhase(ctx: RunContext): Promise<void> {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error('목적서가 없어 검토를 시작할 수 없습니다.');
  const words = COUNCIL_FIELD_LABEL[council.kind];

  resetForReview(council);
  // 이전 시도가 남긴 중간 · 최종 사본 파일이 이번 회의의 것처럼 폴더에 남지 않게 치운다.
  const paths = councilPaths(session.projectPath, session.id);
  await Promise.all(
    (['midpoint', 'final'] as const).map((key) => fs.rm(paths.checkpoint(key), { force: true }).catch(() => {}))
  );
  ctx.log('info', `참석자 ${council.participants.length}명이 각자 ${council.kind === 'review' ? '검토를' : '제안을'} 시작합니다.`);
  // 승인된 목적서를 "초기 플랜" 사본으로 고정한다(확인 단계에서 고친 내용 포함).
  await ctx.save('plan');

  const docs = await loadDocuments(session);
  await Promise.all(
    council.participants.map(async (p) => {
      p.status = 'working';
      emitCouncil(session);
      try {
        const raw = await participantCall(
          ctx,
          p,
          council.kind === 'review' ? '검토' : '제안',
          buildReviewPrompt({
            kind: council.kind,
            brief,
            participant: p,
            projectPath: session.projectPath,
            pinned: docs.pinned,
            unreadable: docs.unreadable,
            limits: council.limits,
          }),
          council.limits.reviewTimeoutSec
        );
        const result = normalizeFindings({
          raw,
          participantId: p.id,
          kind: council.kind,
          max: council.limits.maxFindingsPerParticipant,
          questionCount: brief.questions.length,
        });
        // "문제 없음"은 참석자가 총평으로 분명히 말했을 때만 인정한다. 아무것도 적지 않은 답을
        // 문제 없음으로 읽으면, 제대로 보지 못한 검토가 통과로 기록된다.
        if (result.findings.length === 0 && !result.overall) {
          throw new Error('의견도 총평도 없는 빈 답이 돌아왔습니다.');
        }
        council.findings.push(...result.findings);
        council.participantSummaries[p.id] = result.overall;
        p.status = 'done';
        ctx.log(
          'info',
          `${p.label}: ${words.item} ${result.findings.length}건` +
            (result.overLimit > 0 ? ` (상한을 넘은 ${result.overLimit}건은 받지 않았습니다)` : '')
        );
      } catch (err) {
        if (err instanceof CouncilAbortError) throw err;
        p.status = 'failed';
        p.error = cleanText(errorMessage(err), 300);
        ctx.log('warn', `${p.label}: 의견을 내지 못했습니다 — ${p.error}`);
      }
      await ctx.save();
    })
  );
  ctx.throwIfAborted();

  const done = council.participants.filter((p) => p.status === 'done');
  if (done.length === 0) {
    throw new Error(
      `참석자가 모두 의견을 내지 못했습니다. ${council.participants.map((p) => `${p.label}: ${p.error ?? '알 수 없는 오류'}`).join(' / ')}`
    );
  }
  if (done.length === 1) {
    ctx.log('warn', `${done[0].label}만 의견을 냈습니다. 다른 참석자의 확인 없이 정리합니다.`);
  }
  // 끝난 순서가 아니라 참석자 순서로 둔다(같은 회의를 다시 돌려도 번호가 비슷하게 나오도록).
  const order = new Map(council.participants.map((p, index) => [p.id, index]));
  council.findings.sort((a, b) => (order.get(a.participantId) ?? 0) - (order.get(b.participantId) ?? 0));
}

/** ③ 쟁점 정리. 사회자는 묶기와 분류 제안만 하고, 상태는 규칙이 정한다. */
async function runTriagePhase(ctx: RunContext): Promise<void> {
  const { council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error('목적서가 없습니다.');
  council.phase = 'triaging';
  await ctx.save();

  const doneIds = council.participants.filter((p) => p.status === 'done').map((p) => p.id);
  let raw: Raw | null = null;
  if (council.findings.length > 0) {
    ctx.log('info', '사회자가 겹치는 의견을 합쳐 쟁점으로 정리하는 중입니다.');
    await ctx.save();
    raw = await callModerator(
      ctx,
      '쟁점 정리',
      () =>
        buildTriagePrompt({
          kind: council.kind,
          brief,
          participants: council.participants,
          findings: council.findings,
          summaries: council.participantSummaries,
        }),
      'none'
    );
  }

  const ledger = buildIssueLedger({
    kind: council.kind,
    raw,
    findings: council.findings,
    verifierPool: doneIds,
    limits: council.limits,
    now: new Date().toISOString(),
    participants: council.participants,
  });
  council.issues = ledger.issues;
  council.midSummary = {
    plainSummary:
      council.findings.length === 0
        ? council.kind === 'review'
          ? `검토를 마친 참석자 ${doneIds.length}명 모두 고칠 점을 찾지 못했습니다.`
          : '참석자들이 낸 제안이 없습니다.'
        : ledger.plainSummary,
    glossary: ledger.glossary,
  };
  for (const note of ledger.notes) ctx.log('warn', note);
  ctx.log('info', `쟁점 ${council.issues.length}건으로 정리했습니다 (${summarizeLedger(council.issues, council.kind)}).`);

  // 다음에 할 일을 정해 둔 상태로 "중간 요약" 사본을 고정한다.
  // 자유 회의에는 새로 물어볼 사람 없이 반대에 답하는 일만 남은 쟁점도 있어, 물어볼 사람 수가 아니라 쟁점 상태로 가른다.
  council.phase = council.issues.some((issue) => issue.status === 'checking') ? 'discussing' : 'concluding';
  await ctx.save('midpoint');
}

async function askRound(ctx: RunContext, round: 1 | 2, assignments: Map<string, CouncilIssue[]>): Promise<void> {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) return;

  await Promise.all(
    [...assignments].map(async ([participantId, issues]) => {
      const p = council.participants.find((item) => item.id === participantId);
      if (!p) return;
      p.status = 'working';
      emitCouncil(session);
      try {
        const base = {
          kind: council.kind,
          brief,
          participant: p,
          participants: council.participants,
          issues,
          findings: council.findings,
          projectPath: session.projectPath,
          limits: council.limits,
        };
        const raw = await participantCall(
          ctx,
          p,
          round === 1 ? (council.kind === 'review' ? '확인' : '찬반') : '다시 답하기',
          round === 1
            ? buildVerifyPrompt({
                ...base,
                myPicks: council.issues.filter((issue) => issue.pickedBy?.includes(participantId)).map((issue) => issue.title),
              })
            : buildRaiserPrompt(base),
          council.limits.shortTimeoutSec
        );
        const result = applyReplies({
          asked: issues,
          participantId,
          round,
          raw,
          maxReplyChars: council.limits.maxReplyChars,
          now: new Date().toISOString(),
        });
        ctx.log('info', `${p.label}: 쟁점 ${issues.length}건 중 ${result.applied}건에 답했습니다.`);
      } catch (err) {
        if (err instanceof CouncilAbortError) throw err;
        // 문답에 답하지 못해도 이미 낸 검토 의견은 유효하므로 참석자를 실패로 돌리지 않는다.
        ctx.log('warn', `${p.label}: 문답에 답하지 못했습니다 — ${cleanText(errorMessage(err), 300)}`);
      } finally {
        p.status = 'done';
      }
      await ctx.save();
    })
  );
  // 답이 도착한 순서가 아니라 참석자 순서로 둔다(같은 회의를 다시 돌려도 문답 기록이 같은 순서로 남도록).
  const order = new Map(council.participants.map((p, index) => [p.id, index]));
  for (const issue of new Set([...assignments.values()].flat())) {
    issue.stances.sort((a, b) => a.round - b.round || (order.get(a.participantId) ?? 0) - (order.get(b.participantId) ?? 0));
  }
  ctx.throwIfAborted();
}

/** ④ 짧은 문답. 확인이 필요한 쟁점만, 많아야 두 번 주고받고 머릿수로 가른다. */
async function runDiscussPhase(ctx: RunContext): Promise<void> {
  const { council } = ctx;
  const review = council.kind === 'review';
  const open = council.issues.filter((issue) => issue.status === 'checking');
  if (open.length === 0) {
    ctx.log('info', review ? '다른 참석자의 확인이 필요한 쟁점이 없어 문답을 건너뜁니다.' : '찬반을 더 물을 제안이 없어 문답을 건너뜁니다.');
    return;
  }
  council.phase = 'discussing';

  // 자유 회의에서는 모두가 처음부터 입장을 밝혀 새로 물을 사람이 없는 쟁점도 있다. 그때는 반대에 답하는 차례만 돈다.
  const round1 = verifierAssignments(council.issues);
  if (round1.size > 0) {
    const asked = open.filter((issue) => issue.askWhom.length > 0).length;
    ctx.log(
      'info',
      review ? `쟁점 ${asked}건을 다른 참석자에게 확인받습니다.` : `제안 ${asked}건에 대해, 아직 입장을 밝히지 않은 참석자의 찬반을 듣습니다.`
    );
    await ctx.save();
    await askRound(ctx, 1, round1);
  }

  const round2 = raiserAssignments(council.issues, council.limits);
  if (round2.size > 0) {
    ctx.log(
      'info',
      review ? '반대가 나온 쟁점을 처음 낸 참석자에게 한 번 되묻습니다.' : '반대가 나온 제안을 지지한 참석자에게 한 번 되묻습니다.'
    );
    await ctx.save();
    await askRound(ctx, 2, round2);
  }

  for (const issue of council.issues) {
    if (issue.status !== 'checking') continue;
    const outcome = resolveCheckedIssue(issue, council.kind);
    issue.status = outcome.status;
    issue.resolution = outcome.resolution;
  }
  if (!review) {
    const escalated = escalateDeadlock(council.issues);
    if (escalated.length > 0) {
      ctx.log('warn', `참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없어, 가장 많이 고른 제안 ${escalated.length}건을 직접 정하실 것으로 올렸습니다.`);
    }
  }
  ctx.log('info', `문답을 마쳤습니다 (${summarizeLedger(council.issues, council.kind)}).`);
  await ctx.save();
}

/** ⑤ 결론. 사회자의 글을 쟁점 장부와 대조해 장부에 없는 내용은 걸러 낸다. */
async function runFinalPhase(ctx: RunContext): Promise<void> {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error('목적서가 없습니다.');
  council.phase = 'concluding';
  ctx.log('info', '사회자가 결론을 쓰는 중입니다.');
  await ctx.save();

  const raw = await callModerator(
    ctx,
    '결론',
    () =>
      buildFinalPrompt({
        kind: council.kind,
        brief,
        participants: council.participants,
        issues: council.issues,
        summaries: council.participantSummaries,
      }),
    'none'
  );
  const { final, notes } = normalizeFinal({
    raw,
    kind: council.kind,
    brief,
    issues: council.issues,
    participants: council.participants,
  });
  council.final = final;
  for (const note of notes) ctx.log('warn', note);

  ctx.log('info', '회의가 끝났습니다.');
  council.phase = 'done';
  council.stats.finishedAt = new Date().toISOString();
  session.runStatus = 'completed';
  session.gateMessage =
    final.userDecisions.length > 0
      ? `회의가 끝났습니다. 직접 정하셔야 할 것이 ${final.userDecisions.length}건 있습니다.`
      : `회의가 끝났습니다. ${summarizeLedger(council.issues, council.kind)}`;
  await ctx.save('final');
}

// ── 실행 시작 · 종료 ─────────────────────────────────────────────────────────

const LOST_RUN_PREFIX = '회의를 진행하던 프로그램이';

/**
 * 회의가 "돌리던 프로그램이 사라져서" 멈춘 것인지. AI가 실패한 오류와 달리 띄운 방식을 바꿔야 풀리는 경우가 있어
 * (명령이 끝날 때 딸린 프로그램까지 끝내는 실행 도구) 명령줄 도구가 따로 알아보고 안내한다.
 */
export function isLostRun(council: CouncilState): boolean {
  return council.phase === 'error' && Boolean(council.error?.startsWith(LOST_RUN_PREFIX));
}

/**
 * 프로세스가 죽어서 "진행 중"인 채로 남은 회의를 오류 상태로 정리한다.
 * 정리하지 않으면 화면에 다시 진행 · 새 회의 버튼이 나오지 않아 세션이 그대로 묶인다.
 * 돌려주는 세션이 최신이므로 부른 쪽은 그것을 이어서 써야 한다.
 */
async function reconcileStaleRun(session: SessionState): Promise<SessionState> {
  if (!session.council || !isCouncilActivePhase(session.council.phase)) return session;
  if (eventBus.isRunning(session.id)) return session;
  if (await isRunningElsewhere(session.projectPath, session.id)) return session;

  // 다른 프로세스의 실행은 "마지막 저장 → 잠금 해제" 순서로 끝난다. 잠금이 풀린 것을 본 지금 다시 읽으면
  // 방금 끝난 실행의 결과가 보인다. 이 확인 없이 정리하면 막 나온 결론을 오류 상태로 덮어쓸 수 있다.
  const fresh = await reloadLiveSession(session.projectPath, session.id).catch(() => session);
  const council = fresh.council;
  if (!council || !isCouncilActivePhase(council.phase)) return fresh;

  const message = `${LOST_RUN_PREFIX} "${COUNCIL_PHASE_LABEL[council.phase]}" 단계에서 끝나 버려 멈춘 것으로 처리했습니다.`;
  pushLog(council, 'error', message);
  council.phase = 'error';
  council.error = message;
  for (const p of council.participants) {
    if (p.status === 'working') p.status = 'pending';
  }
  fresh.runStatus = 'error';
  fresh.gateMessage = message;
  await persistCouncil(fresh);
  emitCouncil(fresh);
  return fresh;
}

async function ensureNotRunning(session: SessionState): Promise<void> {
  if (eventBus.isRunning(session.id)) {
    throw new CouncilBusyError('이 세션에서 이미 실행 중인 작업이 있습니다.');
  }
  if (await isRunningElsewhere(session.projectPath, session.id)) {
    throw new CouncilBusyError('다른 곳(명령줄 · Orca)에서 이 회의가 이미 진행 중입니다.');
  }
}

/**
 * 실행 잠금을 잡고 body를 돌린다. body가 던진 오류와 중단은 회의 상태로 바꿔 남기고,
 * 어떤 경우에도 잠금과 실행 표시를 푼다.
 */
async function launch(
  session: SessionState,
  council: CouncilState,
  config: AppConfig,
  prepare: (ctx: RunContext) => void,
  body: (ctx: RunContext) => Promise<void>
): Promise<CouncilRunHandle> {
  let ctrl: AbortController;
  try {
    ctrl = eventBus.startRun(session.id);
  } catch {
    // 확인과 시작 사이에 같은 요청이 한 번 더 들어온 경우.
    throw new CouncilBusyError('이 세션에서 이미 실행 중인 작업이 있습니다.');
  }
  let release: () => Promise<void>;
  try {
    release = await holdRunLock(session.projectPath, session.id, () => ctrl.abort());
  } catch (err) {
    eventBus.endRun(session.id);
    throw err;
  }

  const ctx = createContext(session, council, config, ctrl.signal);
  try {
    session.mode = 'council';
    session.runStatus = 'running';
    session.gateMessage = undefined;
    prepare(ctx);
    await ctx.save();
  } catch (err) {
    await release();
    eventBus.endRun(session.id);
    throw err;
  }

  const finished = (async (): Promise<SessionState> => {
    try {
      await body(ctx);
    } catch (err) {
      for (const p of council.participants) {
        if (p.status === 'working') p.status = 'pending';
      }
      if (err instanceof CouncilAbortError || ctrl.signal.aborted) {
        ctx.log('warn', '회의를 중단했습니다.');
        council.phase = 'aborted';
        session.runStatus = 'idle';
        session.gateMessage = '회의를 중단했습니다. 같은 목적서로 다시 진행하거나 새 회의를 시작할 수 있습니다.';
      } else {
        const message = cleanText(errorMessage(err), 600);
        ctx.log('error', message);
        council.phase = 'error';
        council.error = message;
        session.runStatus = 'error';
        session.gateMessage = message;
      }
    } finally {
      await ctx.save();
      await release();
      eventBus.endRun(session.id);
      activeRuns.delete(session.id);
    }
    return session;
  })();

  activeRuns.set(session.id, finished);
  return { session, finished };
}

// 이 프로세스가 돌리고 있는 회의. 세션을 지우기 전에 마지막 저장이 끝나기를 기다리는 데 쓴다.
const activeRuns = new Map<string, Promise<SessionState>>();

/**
 * 이 프로세스가 돌리던 회의가 완전히 멈출 때까지 기다린다(돌리고 있지 않으면 바로 끝난다).
 * 중단된 실행은 멈추면서 상태를 한 번 더 저장하므로, 그 전에 폴더를 지우면 폴더가 다시 생긴다.
 */
export async function waitForCouncilRun(sessionId: string, timeoutMs = 15_000): Promise<void> {
  const running = activeRuns.get(sessionId);
  if (!running) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    running.then(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
}

/** 다른 프로세스(명령줄 · Orca)가 이 세션의 회의를 돌리고 있는가. */
export function isCouncilRunningElsewhere(projectPath: string, sessionId: string): Promise<boolean> {
  return isRunningElsewhere(projectPath, sessionId);
}

async function runAfterBrief(ctx: RunContext): Promise<void> {
  await runReviewPhase(ctx);
  await runTriagePhase(ctx);
  await runDiscussPhase(ctx);
  await runFinalPhase(ctx);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function resolveLimits(config: AppConfig, override?: Partial<CouncilLimits>): CouncilLimits {
  const base = mergeCouncilDefaults(config.council).limits;
  const merged = { ...base, ...(override ?? {}) };
  return {
    maxFindingsPerParticipant: clampInt(merged.maxFindingsPerParticipant, 1, 12, base.maxFindingsPerParticipant),
    maxDiscussIssues: clampInt(merged.maxDiscussIssues, 0, 12, base.maxDiscussIssues),
    // 세 번째 주고받기부터는 예전 토론의 핑퐁과 같아져서 2를 넘기지 않는다.
    maxExchangesPerIssue: clampInt(merged.maxExchangesPerIssue, 1, 2, base.maxExchangesPerIssue),
    maxReplyChars: clampInt(merged.maxReplyChars, 100, 1200, base.maxReplyChars),
    reviewTimeoutSec: clampInt(merged.reviewTimeoutSec, 60, 3600, base.reviewTimeoutSec),
    shortTimeoutSec: clampInt(merged.shortTimeoutSec, 60, 3600, base.shortTimeoutSec),
    moderatorTimeoutSec: clampInt(merged.moderatorTimeoutSec, 60, 3600, base.moderatorTimeoutSec),
  };
}

async function requireUsableAgent(config: AppConfig, agentId: AgentId, role: string): Promise<void> {
  if (!ALL_AGENTS.includes(agentId)) {
    throw new CouncilInputError(`알 수 없는 도구입니다: ${String(agentId)}`);
  }
  if (!config.agents[agentId]?.enabled) {
    throw new CouncilInputError(`${role}로 고른 ${COUNCIL_AGENT_LABEL[agentId]}가 설정에서 꺼져 있습니다.`);
  }
  if (!(await isInstalled(agentId))) {
    throw new CouncilInputError(`${role}로 고른 ${COUNCIL_AGENT_LABEL[agentId]}의 명령줄 도구가 이 컴퓨터에 설치되어 있지 않습니다.`);
  }
}

async function isInstalled(agentId: AgentId): Promise<boolean> {
  return Boolean(await findBinary(getAdapter(agentId).binaryName));
}

/** 누가 참석할지 정한다. 직접 고른 것이 없으면 설정에서 켜 두었고 이 컴퓨터에 있는 도구 전부다. */
async function chooseParticipants(config: AppConfig, request: CouncilSeatRequest): Promise<CouncilParticipantSpec[]> {
  const chosen: CouncilParticipantSpec[] | null =
    request.participants && request.participants.length > 0
      ? request.participants
      : request.participantAgentIds && request.participantAgentIds.length > 0
        ? request.participantAgentIds.map((agentId) => ({ agentId }))
        : null;

  let specs: CouncilParticipantSpec[];
  if (chosen) {
    specs = chosen;
  } else {
    // 사용자가 고른 것이 아니라 설정의 기본값이다. 켜져 있어도 이 컴퓨터에 없는 도구는 오류로 막지 않고 빼고 간다
    // (설정이 만들어진 뒤에 도구를 지웠거나, 도구가 하나도 없을 때 처음 실행해 셋 다 켜진 채로 남은 경우).
    specs = [];
    for (const agentId of ALL_AGENTS) {
      if (config.agents[agentId]?.enabled && (await isInstalled(agentId))) specs.push({ agentId });
    }
  }

  if (specs.length < 2) {
    throw new CouncilInputError(
      chosen
        ? '참석자가 2명 이상이어야 합니다. 서로 다른 참석자가 확인해 주는 것이 이 회의의 핵심이라 혼자서는 진행하지 않습니다.'
        : `참석자가 2명 이상이어야 하는데, 이 컴퓨터에 설치되어 있고 설정에서 켜진 AI 도구가 ${specs.length}개뿐입니다. doctor 명령으로 어느 도구가 빠졌는지 확인해 주세요.`
    );
  }
  if (specs.length > MAX_PARTICIPANTS) {
    throw new CouncilInputError(`참석자는 ${MAX_PARTICIPANTS}명까지 고를 수 있습니다.`);
  }
  for (const spec of specs) await requireUsableAgent(config, spec.agentId, '참석자');
  return specs;
}

/** 누가 사회를 볼지 정한다. */
async function chooseModerator(
  config: AppConfig,
  request: CouncilSeatRequest,
  specs: CouncilParticipantSpec[]
): Promise<AgentId> {
  if (request.moderatorAgentId) {
    await requireUsableAgent(config, request.moderatorAgentId, '사회자');
    return request.moderatorAgentId;
  }
  const preferred = mergeCouncilDefaults(config.council).moderatorAgent;
  // 기본 사회자가 꺼져 있거나 이 컴퓨터에 없으면 참석자 중 첫 번째에게 맡긴다(사용자가 고른 것이 아니므로 오류로 막지 않는다).
  if (!config.agents[preferred]?.enabled || !(await isInstalled(preferred))) return specs[0].agentId;
  return preferred;
}

/**
 * 회의의 자리(참석자 · 사회자)를 정한다. 모델 조합을 묻거나 풀어 내려면 누가 앉는지부터 알아야 해서,
 * 회의를 여는 쪽(명령줄 · 앱 서버)이 시작 전에 부른다. startCouncil도 같은 규칙으로 정하므로 둘이 어긋나지 않는다.
 */
export async function planCouncilSeats(
  request: CouncilSeatRequest = {}
): Promise<{ participants: AgentId[]; moderator: AgentId }> {
  const config = await loadConfig();
  const specs = await chooseParticipants(config, request);
  return {
    participants: specs.map((spec) => spec.agentId),
    moderator: await chooseModerator(config, request, specs),
  };
}

function cleanSeat(seat: CouncilSeat | undefined): CouncilSeat | null {
  if (!seat || typeof seat !== 'object') return null;
  return {
    model: typeof seat.model === 'string' ? seat.model.trim() : '',
    effort: typeof seat.effort === 'string' ? seat.effort.trim() : '',
  };
}

/** 받은 조합이 이 회의의 모든 자리를 채우는지 확인하고, 기록에 남길 모양으로 다듬는다. */
function checkLineup(
  lineup: CouncilLineup | undefined,
  specs: CouncilParticipantSpec[],
  moderatorId: AgentId
): CouncilLineup {
  if (!lineup || typeof lineup !== 'object') throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);
  const agents: Partial<Record<AgentId, CouncilSeat>> = {};
  for (const agentId of new Set(specs.map((spec) => spec.agentId))) {
    const seat = cleanSeat(lineup.agents?.[agentId]);
    if (!seat) {
      throw new CouncilInputError(`${COUNCIL_AGENT_LABEL[agentId]}에 쓸 모델과 추론 강도가 정해지지 않았습니다.`);
    }
    agents[agentId] = seat;
  }
  const moderator = cleanSeat(lineup.moderator);
  if (!moderator) {
    throw new CouncilInputError(`사회자(${COUNCIL_AGENT_LABEL[moderatorId]})에 쓸 모델과 추론 강도가 정해지지 않았습니다.`);
  }
  return {
    preset: cleanText(lineup.preset, 40) || COUNCIL_LINEUP_CUSTOM,
    presetLabel: cleanText(lineup.presetLabel, 60) || cleanText(lineup.preset, 40) || COUNCIL_LINEUP_CUSTOM_LABEL,
    effort: cleanText(lineup.effort, 40) || COUNCIL_LINEUP_CUSTOM,
    effortLabel: cleanText(lineup.effortLabel, 60) || cleanText(lineup.effort, 40) || COUNCIL_LINEUP_CUSTOM_LABEL,
    agents,
    moderator,
    notes: (Array.isArray(lineup.notes) ? lineup.notes : [])
      .map((note) => cleanText(note, 300))
      .filter(Boolean)
      .slice(0, 12),
  };
}

function seatParticipants(
  kind: CouncilKind,
  specs: CouncilParticipantSpec[],
  lineup: CouncilLineup
): CouncilParticipant[] {
  const total = new Map<AgentId, number>();
  for (const spec of specs) total.set(spec.agentId, (total.get(spec.agentId) ?? 0) + 1);
  const seen = new Map<AgentId, number>();
  const lenses = LENSES[kind];

  return specs.map((spec, index) => {
    const nth = (seen.get(spec.agentId) ?? 0) + 1;
    seen.set(spec.agentId, nth);
    const base = COUNCIL_AGENT_LABEL[spec.agentId];
    return {
      id: `p${index + 1}`,
      agentId: spec.agentId,
      // 같은 도구를 두 번 부른 경우에만 번호를 붙여 구분한다.
      label: (total.get(spec.agentId) ?? 1) > 1 ? `${base} ${nth}` : base,
      lens: cleanText(spec.lens, 200) || lenses[index % lenses.length],
      modelOverride: lineup.agents[spec.agentId]?.model ?? '',
      effortOverride: lineup.agents[spec.agentId]?.effort ?? '',
      status: 'pending',
    };
  });
}

// ── 밖에서 부르는 함수 ───────────────────────────────────────────────────────

/** 새 회의를 시작한다. 이 세션에 있던 이전 회의 결과는 새 회의로 바뀐다. */
export async function startCouncil(params: CouncilStartParams): Promise<CouncilRunHandle> {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(session);

  if (params.kind !== 'review' && params.kind !== 'discuss') {
    throw new CouncilInputError('회의 종류는 review(문서 검토) 또는 discuss(자유 회의)여야 합니다.');
  }
  if (!session.agenda.trim()) {
    throw new CouncilInputError('안건을 먼저 입력해 주세요.');
  }

  // 자리를 따지기 전에 먼저 본다. 조합을 아예 고르지 않은 요청에는 그 이유를 알려야지, 다른 오류가 앞서면 안 된다.
  if (!params.lineup) throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);

  const defaults = mergeCouncilDefaults(config.council);
  const specs = await chooseParticipants(config, params);
  const moderatorId = await chooseModerator(config, params, specs);
  const lineup = checkLineup(params.lineup, specs, moderatorId);

  const council: CouncilState = {
    version: 1,
    kind: params.kind,
    phase: 'briefing',
    moderator: {
      agentId: moderatorId,
      modelOverride: lineup.moderator.model,
      effortOverride: lineup.moderator.effort,
    },
    participants: seatParticipants(params.kind, specs, lineup),
    limits: resolveLimits(config, params.limits),
    autoApproveBrief: params.autoApproveBrief ?? defaults.autoApproveBrief,
    lineup,
    findings: [],
    participantSummaries: {},
    issues: [],
    log: [],
    stats: { calls: 0, totalTokens: 0, costUsd: 0, startedAt: new Date().toISOString(), durationMs: 0 },
    checkpoints: {},
  };

  return launch(
    session,
    council,
    config,
    (ctx) => {
      session.council = council;
      // 어떤 모델로 도는지 진행 기록의 첫 줄에 남긴다. 고른 대로 맞추지 못한 것은 경고로 따로 적는다.
      ctx.log('info', `모델 조합 ${lineup.presetLabel} · 추론 강도 ${lineup.effortLabel} — ${councilLineupText(council)}`);
      for (const note of lineup.notes) ctx.log('warn', note);
    },
    async (ctx) => {
      // 이전 회의의 시점 사본이 새 회의의 것처럼 남아 있지 않게 치운다(이 폴더에는 우리가 만든 HTML만 있다).
      await fs
        .rm(path.join(getSessionDir(session.projectPath, session.id), 'checkpoints'), { recursive: true, force: true })
        .catch(() => {});
      const written = await runBriefPhase(ctx);
      if (!council.autoApproveBrief || !written) {
        await pauseForBrief(ctx);
        return;
      }
      approveBrief(council);
      ctx.log('info', '목적서 확인 없이 진행하도록 설정되어 있어 바로 검토로 넘어갑니다.');
      await runAfterBrief(ctx);
    }
  );
}

/**
 * 목적서를 승인하고 끝까지 진행한다. 확인 대기 중일 때, 그리고 오류 · 중단으로 멈춘 회의를
 * 같은 목적서로 다시 돌릴 때 쓴다(목적서를 다시 쓰는 비용 없이 검토부터 재시도).
 */
export async function continueCouncil(params: {
  projectPath: string;
  sessionId: string;
  brief?: BriefEdits;
  userNote?: string;
}): Promise<CouncilRunHandle> {
  const loaded = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(loaded);
  const session = await reconcileStaleRun(loaded);

  const council = session.council;
  if (!council) throw new CouncilInputError('이 세션에는 진행한 회의가 없습니다.');
  const resumable = council.phase === 'awaiting_brief' || council.phase === 'error' || council.phase === 'aborted';
  if (!resumable || !council.brief) {
    throw new CouncilInputError(`지금 단계(${COUNCIL_PHASE_LABEL[council.phase]})에서는 이어서 진행할 수 없습니다.`);
  }
  const retry = council.phase !== 'awaiting_brief';
  const nextBrief = applyBriefEdits(council.brief, params.brief, council.kind);
  const note = cleanText(params.userNote, 1000);

  return launch(
    session,
    council,
    config,
    (ctx) => {
      council.brief = nextBrief;
      if (note) council.brief.userNote = note;
      approveBrief(council);
      ctx.log('info', retry ? '같은 목적서로 검토부터 다시 진행합니다.' : '목적서를 승인했습니다.');
      resetForReview(council);
    },
    runAfterBrief
  );
}

/** 사용자의 수정 메모를 반영해 목적서를 다시 쓰게 한다. 끝나면 다시 확인을 기다린다. */
export async function reviseCouncilBrief(params: {
  projectPath: string;
  sessionId: string;
  userNote: string;
}): Promise<CouncilRunHandle> {
  const loaded = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(loaded);
  const session = await reconcileStaleRun(loaded);

  const council = session.council;
  if (!council) throw new CouncilInputError('이 세션에는 진행한 회의가 없습니다.');
  const previous = council.brief;
  if (council.phase !== 'awaiting_brief' || !previous) {
    throw new CouncilInputError('목적서를 확인하는 단계에서만 다시 쓰게 할 수 있습니다.');
  }
  const userNote = cleanText(params.userNote, 2000);
  if (!userNote) throw new CouncilInputError('무엇을 고칠지 메모를 적어 주세요.');

  return launch(
    session,
    council,
    config,
    () => {
      // 첫 저장에 '확인 대기'가 남으면, 다시 쓰기를 시킨 직후의 wait가 옛 목적서를 새것으로 알고 돌아간다.
      council.phase = 'briefing';
    },
    async (ctx) => {
      await runBriefPhase(ctx, { previous, userNote });
      // 사용자가 직접 고쳐 달라고 한 것이므로 결과를 반드시 다시 보여 준다.
      await pauseForBrief(ctx);
    }
  );
}

/** 결론의 수정 목록을 제작 · 검수 탭이 쓰는 SPEC / TASKS로 옮긴다. 원본 문서는 건드리지 않는다. */
export async function exportCouncilTasks(params: { projectPath: string; sessionId: string }): Promise<SessionState> {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  await ensureNotRunning(session);
  const council = session.council;
  if (!council?.final) throw new CouncilInputError('결론이 나온 회의만 내보낼 수 있습니다.');

  const exported = buildTasksExport({
    title: session.title,
    agenda: session.agenda,
    brief: council.brief,
    final: council.final,
  });
  if (exported.taskCount === 0) {
    throw new CouncilInputError('반영할 수정 목록이 없어 내보낼 태스크가 없습니다.');
  }

  // 이 세션에 이미 있던 SPEC / TASKS를 덮어쓰게 되므로 직전 내용을 옆에 남겨 둔다.
  const dir = getSessionDir(session.projectPath, session.id);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (session.tasksMarkdown.trim() && session.tasksMarkdown !== exported.tasksMarkdown) {
    await fs.writeFile(path.join(dir, `TASKS.before-${stamp}.md`), session.tasksMarkdown, 'utf8');
  }
  if (session.specMarkdown.trim() && session.specMarkdown !== exported.specMarkdown) {
    await fs.writeFile(path.join(dir, `SPEC.before-${stamp}.md`), session.specMarkdown, 'utf8');
  }

  session.specMarkdown = exported.specMarkdown;
  session.tasksMarkdown = exported.tasksMarkdown;
  session.tasks = parseTasksMarkdown(exported.tasksMarkdown, []);
  pushLog(council, 'info', `수정 목록 ${exported.taskCount}건을 TASKS로 내보냈습니다.`);
  await persistCouncil(session);
  eventBus.emit(session.id, { type: 'session_updated', session });
  return session;
}

export async function getCouncilSnapshot(params: { projectPath: string; sessionId: string }): Promise<CouncilSnapshot> {
  const session = await reconcileStaleRun(await getLiveSession(params.projectPath, params.sessionId));
  const running =
    eventBus.isRunning(session.id) || (await isRunningElsewhere(session.projectPath, session.id));
  return {
    council: session.council ?? null,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage,
    running,
  };
}

/**
 * 회의를 멈춘다. 이 프로세스가 돌리는 중이면 바로, 다른 프로세스가 돌리는 중이면 중단 요청을 남긴다.
 * 목적서 확인을 기다리는 중이면(실행 중이 아님) 그 자리에서 그만둔 것으로 정리한다.
 */
export async function abortCouncil(params: { projectPath?: string; sessionId: string }): Promise<boolean> {
  if (eventBus.abortRun(params.sessionId)) return true;
  if (!params.projectPath) return false;

  if (await isRunningElsewhere(params.projectPath, params.sessionId)) {
    await requestAbortElsewhere(params.projectPath, params.sessionId);
    return true;
  }

  const session = await getLiveSession(params.projectPath, params.sessionId).catch(() => null);
  const council = session?.council;
  if (session && council && council.phase === 'awaiting_brief') {
    pushLog(council, 'warn', '목적서 확인 단계에서 회의를 그만두었습니다.');
    council.phase = 'aborted';
    session.runStatus = 'idle';
    session.gateMessage = '목적서 확인 단계에서 회의를 그만두었습니다.';
    await persistCouncil(session);
    emitCouncil(session);
    return true;
  }
  return false;
}

/** 지금 상태로 보고서 HTML을 그려 돌려준다(파일로 남기는 것과 별개로, 화면 · 명령줄이 요청할 때). */
export async function renderCouncilReportHtml(params: {
  projectPath: string;
  sessionId: string;
  variant?: ReportVariant;
  upTo?: ReportCheckpoint;
}): Promise<string> {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  const input = toReportInput(session);
  if (!input) throw new CouncilInputError('이 세션에는 진행한 회의가 없습니다.');
  const variant = params.variant === 'embed' ? 'embed' : 'standalone';
  if (variant === 'embed' && params.upTo) {
    // 확인 지점의 문서는 그 시점에 그려 둔 사본을 그대로 준다. 사본이 없는 예전 회의만 지금 상태로 다시 그린다.
    const saved = await fs
      .readFile(councilPaths(session.projectPath, session.id).checkpointEmbed(params.upTo), 'utf8')
      .catch(() => null);
    if (saved) return saved;
  }
  return renderCouncilReport(input, {
    variant,
    upTo: params.upTo,
    autoRefreshSec: variant === 'standalone' && !params.upTo && isCouncilActivePhase(input.council.phase) ? 10 : 0,
  });
}

export { councilPaths };
