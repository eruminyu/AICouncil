#!/usr/bin/env node
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentId,
  CouncilCheckpoint,
  CouncilFile,
  CouncilIssueStatus,
  CouncilKind,
  CouncilLimits,
  CouncilLineup,
  CouncilPhase,
  CouncilState,
  SessionState,
} from '../shared/types.js';
import {
  COUNCIL_AGENT_LABEL,
  COUNCIL_CHECKPOINT_LABEL,
  COUNCIL_CONFIDENCE_LABEL,
  COUNCIL_FIELD_LABEL,
  COUNCIL_KIND_LABEL,
  COUNCIL_PARTICIPANT_STATUS_LABEL,
  COUNCIL_PHASE_LABEL,
  COUNCIL_POSITION_LABEL,
  COUNCIL_SEVERITY_LABEL,
  COUNCIL_STANCE_LABEL,
  COUNCIL_STATUS_TONE,
  COUNCIL_STEPS,
  councilStatusHints,
  councilStatusLabels,
  councilStepIndex,
  isCouncilActivePhase,
} from '../shared/councilLabels.js';
import { checkAllAgentsHealth } from './adapters/registry.js';
import { getConfigPath, loadConfig } from './config.js';
import {
  CouncilBusyError,
  CouncilInputError,
  abortCouncil,
  continueCouncil,
  councilPaths,
  exportCouncilTasks,
  getCouncilSnapshot,
  isLostRun,
  isCouncilRunningElsewhere,
  planCouncilSeats,
  renderCouncilReportHtml,
  reviseCouncilBrief,
  startCouncil,
  type CouncilRunHandle,
  type CouncilSeatRequest,
  type CouncilSnapshot,
  type CouncilStartParams,
} from './engine/council.js';
import { readCouncilFile } from './engine/councilFiles.js';
import {
  LINEUP_REQUIRED_MESSAGE,
  describeLineupOptions,
  loadLineupCatalog,
  resolveLineupChoice,
  summarizeCouncilLineup,
  summarizeLineup,
  type LineupChoice,
  type LineupSummary,
  type SeatKey,
} from './engine/councilLineup.js';
import { countByStatus, type BriefEdits } from './engine/councilRules.js';
import { createSession, resolvePinnedFiles } from './engine/sessions.js';
import { COUNCIL_DIR_NAME, deleteSession, getSessionDir, inspectProject } from './workspace/files.js';

// 회의를 앱 화면 없이 돌리는 명령줄 도구. Orca의 스킬 · 봇 · 패널이 모두 이 도구를 거친다.
//
// 앱 서버(server/index.ts)를 거치지 않고 엔진을 직접 부른다. 앱이 꺼져 있어도 회의를 돌릴 수 있어야 하고,
// 같은 엔진 · 같은 세션 폴더를 쓰므로 여기서 돌린 회의가 앱 화면에도 그대로 보인다.
// (index.ts는 불러오는 순간 서버를 띄우므로 여기서 import하면 안 된다.)

const EXIT_OK = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;
const EXIT_TIMEOUT = 3;

const AGENTS: AgentId[] = ['claude', 'agy', 'codex'];
const CHECKPOINTS: CouncilCheckpoint[] = ['plan', 'midpoint', 'final'];
// Orca가 대화에 끼워 넣을 수 있는 HTML 한 장의 크기 상한(512KB)보다 조금 작게 잡는다.
const EMBED_MAX_BYTES = 500 * 1024;

class UsageError extends Error {}

/** 모델 조합이나 추론 강도 없이 회의를 시작하려 했다. 부른 쪽(에이전트)이 사용자에게 물어야 한다는 표시를 결과에 싣는다. */
class LineupRequiredError extends UsageError {
  constructor(
    message: string,
    /** 아직 정하지 않은 것 */
    readonly missing: Array<'lineup' | 'effort'>
  ) {
    super(message);
  }
}

const HELP = `AICouncil 명령줄 도구 — 사회자가 진행하는 회의를 터미널 · Orca에서 돌립니다.

사용법
  aicouncil council lineup   [--lineup <조합> --effort <강도>] [--participants <목록>] [--moderator <도구>]
  aicouncil council start --kind review|discuss (--agenda "<안건>" | --agenda-file <파일>)
                          --lineup <조합> --effort <강도> [선택 항목]
  aicouncil council continue --session <id> [--note "<메모>" | --note-file <파일>] [--brief-file <json 파일>]
  aicouncil council revise   --session <id> (--note "<목적서 수정 요청>" | --note-file <파일>)
  aicouncil council wait     --session <id> [--until brief|midpoint|done] [--timeout-sec 480]
  aicouncil council status   --session <id>
  aicouncil council show     --session <id> [--part brief|midpoint|final]
  aicouncil council list
  aicouncil council report   --session <id> [--variant standalone|embed] [--checkpoint plan|midpoint|final] [--out <파일>]
  aicouncil council abort    --session <id>
  aicouncil council export-tasks --session <id>
  aicouncil doctor

회의 종류
  review   문서 검토 — 지정한 문서의 사실 오류 · 빠진 것 · 모순을 찾습니다.
  discuss  자유 회의 — 질문에 대한 제안을 모으고 갈리는 지점을 정리합니다.

진행 순서
  lineup → 고를 수 있는 모델 조합과 추론 강도를 봅니다. 회의마다 사용자가 이 둘을 정해야 시작할 수 있습니다.
  start  → 사회자가 목적서(이번 회의에서 다룰 것 · 다루지 않을 것)를 씁니다.
  (확인) → 목적서를 보고 continue(승인) 또는 revise(다시 쓰기)를 고릅니다. --auto-approve면 건너뜁니다.
  이후   → 각자 검토 → 쟁점 정리(중간 요약) → 짧은 문답 → 결론까지 한 번에 진행합니다.

공통 선택 항목
  --project <폴더>   프로젝트 폴더. 생략하면 지금 위치.
  --json             결과를 JSON 한 덩어리로 출력(스킬 · 플러그인용).
  --detach           (start · continue · revise) 백그라운드에서 진행하고 바로 돌아옵니다. 이후 wait로 기다립니다.
  --hold             (start · continue · revise) 결과는 바로 출력하지만, 회의가 멈출 때(확인 대기 · 완료 · 오류)까지
                     이 명령이 끝나지 않고 남습니다. 명령이 끝날 때 그 명령이 띄운 프로그램까지 끝내는 실행 도구
                     (Antigravity 등)에서 --detach 대신 쓰고, 그 도구의 백그라운드 기능으로 띄웁니다.

show 선택 항목
  --part <이름>              확인 지점 하나에서 사용자에게 전할 내용만 JSON으로 냅니다(참석자는 이름으로 적습니다).
                             brief 목적서 · midpoint 중간 요약과 쟁점 제목 · final 결론
  --ascii                    (--part와 함께) 한글을 \\uXXXX로 적습니다. 터미널에서 한글이 깨질 때 씁니다.

start 필수 항목 — 회의마다 사용자가 고릅니다. 하나라도 없으면 회의를 시작하지 않습니다.
  --lineup <조합>            모델 조합. config(설정값 그대로) · 설정에 저장한 조합의 이름(light · deep …) · custom(자리마다 직접)
  --effort <강도>            추론 강도. low | medium | high | xhigh | max | config(설정값 그대로)
  --seat <자리>=<모델>[@<강도>]
                             한 자리만 따로 정합니다(여러 번 쓸 수 있음). 자리: claude | agy | codex | moderator
                             모델에 default 를 적으면 그 도구의 기본 모델입니다. --lineup custom 이면 모든 자리에 필요합니다.
  고를 수 있는 조합과 모델은 council lineup 으로 봅니다. lineup 에 --lineup · --effort 를 붙이면 시작하지 않고 결과만 미리 봅니다.

start 선택 항목
  --file <경로>              검토할 문서 · 참고 파일. 여러 번 쓸 수 있습니다(프로젝트 폴더 기준).
  --title <제목>             세션 이름. 생략하면 안건 첫 줄.
  --participants <목록>      참석자. 예: claude,agy,codex (기본: 설정에서 켜 둔 도구 전부, 2명 이상)
  --moderator <도구>         사회자. claude | agy | codex (기본: 설정값)
  --auto-approve             목적서 확인 없이 끝까지 진행합니다.
  --max-findings <n>         참석자 한 명이 낼 수 있는 의견 수 상한.
  --max-discuss <n>          문답으로 확인할 쟁점 수 상한.

끝난 뒤의 상태 코드: 0 정상 · 1 실패 · 2 사용법 오류 · 3 wait 시간 초과(다시 wait하면 이어서 기다립니다)
`;

// ── 인자 읽기 ────────────────────────────────────────────────────────────────

const BOOLEAN_FLAGS = new Set(['json', 'detach', 'hold', 'auto-approve', 'help', 'ascii']);

interface Args {
  positional: string[];
  flags: Map<string, string[]>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  const push = (key: string, value: string) => flags.set(key, [...(flags.get(key) ?? []), value]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--') || token === '--') {
      positional.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    const key = (eq > 0 ? token.slice(2, eq) : token.slice(2)).toLowerCase();
    if (eq > 0) {
      push(key, token.slice(eq + 1));
    } else if (BOOLEAN_FLAGS.has(key)) {
      push(key, 'true');
    } else {
      const value = argv[i + 1];
      if (value === undefined) throw new UsageError(`--${key} 뒤에 값이 필요합니다.`);
      push(key, value);
      i += 1;
    }
  }
  return { positional, flags };
}

function flag(args: Args, key: string): string | undefined {
  const values = args.flags.get(key);
  return values ? values[values.length - 1] : undefined;
}

function flagAll(args: Args, key: string): string[] {
  return args.flags.get(key) ?? [];
}

function bool(args: Args, key: string): boolean {
  const value = flag(args, key);
  return value !== undefined && value !== 'false' && value !== '0';
}

function requireFlag(args: Args, key: string, what: string): string {
  const value = flag(args, key)?.trim();
  if (!value) throw new UsageError(`--${key} <${what}> 가 필요합니다.`);
  return value;
}

function intFlag(args: Args, key: string): number | undefined {
  const raw = flag(args, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${key} 에는 숫자를 적어 주세요.`);
  return Math.round(n);
}

function parseAgent(value: string, what: string): AgentId {
  const id = value.trim().toLowerCase() as AgentId;
  if (!AGENTS.includes(id)) throw new UsageError(`${what}는 claude, agy, codex 중에서 골라 주세요: ${value}`);
  return id;
}

/** --participants · --moderator 로 고른 자리. 적지 않은 것은 설정과 설치 상태에서 정해진다. */
function seatRequest(args: Args): CouncilSeatRequest {
  const participantsRaw = flag(args, 'participants');
  const moderatorRaw = flag(args, 'moderator');
  return {
    participantAgentIds: participantsRaw
      ? participantsRaw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
          .map((item) => parseAgent(item, '참석자'))
      : undefined,
    moderatorAgentId: moderatorRaw ? parseAgent(moderatorRaw, '사회자') : undefined,
  };
}

const SEAT_KEYS: SeatKey[] = ['claude', 'agy', 'codex', 'moderator'];

/** --seat <자리>=<모델>[@<강도>] 를 읽는다. "자리=@강도"처럼 모델을 비우면 그 자리의 강도만 따로 정한다. */
function seatOverrides(args: Args): NonNullable<LineupChoice['seats']> {
  const seats: NonNullable<LineupChoice['seats']> = {};
  for (const raw of flagAll(args, 'seat')) {
    const eq = raw.indexOf('=');
    const key = (eq > 0 ? raw.slice(0, eq) : '').trim().toLowerCase() as SeatKey;
    const value = eq > 0 ? raw.slice(eq + 1).trim() : '';
    if (!SEAT_KEYS.includes(key) || !value) {
      throw new UsageError(`--seat 는 "자리=모델" 또는 "자리=모델@강도" 꼴로 적어 주세요(자리: ${SEAT_KEYS.join(', ')}): ${raw}`);
    }
    const at = value.lastIndexOf('@');
    const model = (at >= 0 ? value.slice(0, at) : value).trim();
    const effort = at >= 0 ? value.slice(at + 1).trim() : '';
    seats[key] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  }
  return seats;
}

/** --lineup · --effort · --seat 로 고른 것. 조합과 강도 가운데 하나라도 없으면 undefined. */
function lineupChoice(args: Args): LineupChoice | undefined {
  const preset = flag(args, 'lineup')?.trim();
  const effort = flag(args, 'effort')?.trim();
  return preset && effort ? { preset, effort, seats: seatOverrides(args) } : undefined;
}

/** 조합 · 강도 · 자리의 이름을 잘못 적은 것은 명령을 잘못 부른 것이라, 실패(1)가 아니라 사용법 오류(2)로 알린다. */
async function resolveChoice(input: Parameters<typeof resolveLineupChoice>[0]): Promise<CouncilLineup> {
  try {
    return await resolveLineupChoice(input);
  } catch (err) {
    if (err instanceof CouncilInputError) throw new UsageError(err.message);
    throw err;
  }
}

/**
 * --session 값으로 세션 폴더를 찾는다. 앱에서 만든 세션은 이름에 한글 제목이 들어 있어 명령줄로 옮겨 적기
 * 번거롭고 깨지기 쉬우므로, 다른 세션과 겹치지 않는 앞부분(보통 날짜-시각)만 적어도 되게 한다.
 */
async function sessionRef(args: Args, projectPath: string): Promise<string> {
  const raw = requireFlag(args, 'session', '세션 id');
  const sessionsRoot = path.join(projectPath, COUNCIL_DIR_NAME, 'sessions');
  const entries = await fs.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (names.includes(raw)) return raw;
  const matches = names.filter((name) => name.startsWith(raw));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new UsageError(`"${raw}"로 시작하는 세션이 여러 개입니다. 더 길게 적어 주세요: ${matches.join(', ')}`);
  }
  throw new UsageError(`세션을 찾지 못했습니다: ${raw} (프로젝트: ${projectPath})`);
}

async function projectRoot(args: Args): Promise<string> {
  const raw = flag(args, 'project')?.trim() || process.cwd();
  try {
    return (await inspectProject(raw)).rootPath;
  } catch {
    throw new UsageError(`프로젝트 폴더를 찾지 못했습니다: ${raw}`);
  }
}

// ── 출력 ─────────────────────────────────────────────────────────────────────

/**
 * JSON은 한글을 \uXXXX로 바꿔 출력한다. Windows 터미널의 글자 인코딩 설정에 따라 한글이 깨지면
 * 받는 쪽(에이전트 · 플러그인)이 JSON을 읽지 못하는데, 이렇게 하면 어떤 설정에서도 그대로 읽힌다.
 */
function printJson(value: unknown, raw = false): void {
  const plain = JSON.stringify(value, null, 2);
  // raw: 사람이나 에이전트가 글로 읽는 출력. 한글을 바꿔 적으면 글자 수가 여섯 배가 되고 옮겨 적다 틀리기 쉽다.
  const text = raw ? plain : plain.replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  process.stdout.write(`${text}\n`);
}

function printLines(lines: Array<string | false | undefined>): void {
  process.stdout.write(`${lines.filter((line): line is string => typeof line === 'string').join('\n')}\n`);
}

type WaitingFor = 'brief' | 'run' | null;

interface StatusPayload {
  ok: true;
  sessionId: string;
  projectPath: string;
  title: string;
  kind: CouncilKind;
  kindLabel: string;
  phase: CouncilPhase;
  phaseLabel: string;
  running: boolean;
  /** brief: 목적서 확인을 기다림(사용자 차례) · run: 진행 중(기다리면 됨) · null: 끝났거나 멈춤 */
  waitingFor: WaitingFor;
  message: string;
  error?: string;
  /** 회의를 돌리던 프로그램이 도중에 사라져서 멈췄다. 어떻게 다시 띄울지는 hint에 있다. */
  runnerLost?: boolean;
  hint?: string;
  nextActions: string[];
  counts: Record<CouncilIssueStatus, number>;
  userDecisions: number;
  actionItems: number;
  stats: { calls: number; totalTokens: number; costUsd: number; durationMs: number };
  /** 이 회의에 정해진 모델 조합과 추론 강도. text는 사용자에게 그대로 전할 한 줄이다. 이 칸이 생기기 전의 회의에는 없다. */
  lineup?: LineupSummary;
  paths: {
    sessionDir: string;
    councilJson: string;
    markdown: string;
    report: string;
    runLog: string;
    checkpoints: Partial<Record<CouncilCheckpoint, string>>;
  };
  timedOut?: boolean;
}

function nextActionsFor(council: CouncilState, running: boolean): string[] {
  if (running) return ['wait', 'status', 'report', 'abort'];
  switch (council.phase) {
    case 'awaiting_brief':
      return ['continue', 'revise', 'report', 'abort'];
    case 'done':
      return council.final && council.final.actionItems.length > 0 ? ['report', 'export-tasks'] : ['report'];
    case 'error':
    case 'aborted':
      return council.brief ? ['continue', 'report'] : ['report'];
    default:
      return ['status', 'report'];
  }
}

/**
 * 돌리던 프로그램이 사라진 회의를 어떻게 다시 띄울지. 가장 흔한 원인은 "명령이 끝날 때 그 명령이 띄운 프로그램까지
 * 끝내는 실행 도구에서 --detach 를 쓴 것"이라, 고장으로 읽히지 않게 다음에 칠 명령까지 적어 준다.
 */
function lostRunHint(council: CouncilState, sessionId: string): string {
  const retry = council.brief
    ? `council continue --session "${sessionId}" --hold`
    : '처음의 council start 명령에서 --detach 만 --hold 로 바꾼 것(새 회의로 시작됩니다)';
  return [
    '회의를 진행하던 프로그램이 도중에 사라졌습니다.',
    '--detach 로 띄웠다면, 지금 쓰는 명령 실행 도구가 명령이 끝날 때 그 명령이 띄운 프로그램까지 함께 끝내는 것입니다.',
    `그런 환경에서는 --detach 대신 --hold 를 쓰고, 그 명령을 실행 도구의 백그라운드 기능으로 띄웁니다(끝나기를 기다리지 않습니다). 다시 실행할 명령: ${retry}`,
    '--hold 로 띄웠는데 이렇게 됐다면, 그 명령이 회의가 끝나기 전에 중단된 것입니다(제한 시간 · 대화 종료).',
  ].join(' ');
}

function buildStatus(
  info: { sessionId: string; projectPath: string; title: string },
  snapshot: CouncilSnapshot & { council: CouncilState }
): StatusPayload {
  const { council, running } = snapshot;
  const paths = councilPaths(info.projectPath, info.sessionId);
  // 실행 잠금이 잡혀 있으면 단계 표시와 상관없이 "기다리면 되는" 상태다(마지막 저장과 잠금 해제 사이의 짧은 틈 포함).
  const waitingFor: WaitingFor = running ? 'run' : council.phase === 'awaiting_brief' ? 'brief' : null;
  const lost = !running && isLostRun(council);
  return {
    ok: true,
    sessionId: info.sessionId,
    projectPath: info.projectPath,
    title: info.title,
    kind: council.kind,
    kindLabel: COUNCIL_KIND_LABEL[council.kind],
    phase: council.phase,
    phaseLabel: COUNCIL_PHASE_LABEL[council.phase],
    running,
    waitingFor,
    message: snapshot.gateMessage || council.log[council.log.length - 1]?.text || '',
    error: council.error,
    ...(lost ? { runnerLost: true, hint: lostRunHint(council, info.sessionId) } : {}),
    nextActions: nextActionsFor(council, running),
    counts: countByStatus(council.issues),
    userDecisions: council.final?.userDecisions.length ?? 0,
    actionItems: council.final?.actionItems.length ?? 0,
    stats: {
      calls: council.stats.calls,
      totalTokens: council.stats.totalTokens,
      costUsd: Number(council.stats.costUsd.toFixed(4)),
      durationMs: council.stats.durationMs,
    },
    ...(council.lineup ? { lineup: summarizeCouncilLineup(council) } : {}),
    paths: {
      sessionDir: paths.dir,
      councilJson: paths.councilJson,
      markdown: paths.markdown,
      report: paths.report,
      runLog: paths.runLog,
      checkpoints: council.checkpoints,
    },
  };
}

function printStatus(status: StatusPayload, json: boolean): void {
  if (json) {
    printJson(status);
    return;
  }
  const hints: Record<string, string> = {
    continue:
      status.phase === 'awaiting_brief'
        ? `목적서 승인하고 진행: aicouncil council continue --session "${status.sessionId}"`
        : `같은 목적서로 다시 진행: aicouncil council continue --session "${status.sessionId}"`,
    revise: `목적서 다시 쓰게 하기: aicouncil council revise --session "${status.sessionId}" --note "<고칠 점>"`,
    wait: `끝날 때까지 기다리기: aicouncil council wait --session "${status.sessionId}"`,
    'export-tasks': `TASKS로 내보내기: aicouncil council export-tasks --session "${status.sessionId}"`,
  };
  const checkpoints = CHECKPOINTS.filter((key) => status.paths.checkpoints[key]).map(
    (key) => `  ${COUNCIL_CHECKPOINT_LABEL[key]}: ${status.paths.checkpoints[key]}`
  );
  printLines([
    `회의: ${status.title} (${status.kindLabel})`,
    `단계: ${status.phaseLabel}${status.running ? ' — 진행 중' : ''}`,
    status.lineup ? `모델: ${status.lineup.text}` : undefined,
    ...(status.lineup?.notes ?? []).map((note) => `알림: ${note}`),
    status.message ? `안내: ${status.message}` : undefined,
    status.hint ? `다시 띄우기: ${status.hint}` : undefined,
    status.timedOut ? '기다리는 시간이 다 됐습니다. 회의는 계속 진행 중이니 같은 명령으로 다시 기다리면 됩니다.' : undefined,
    `세션: ${status.sessionId}`,
    `요약 문서: ${status.paths.markdown}`,
    `보고서(브라우저로 열기): ${status.paths.report}`,
    checkpoints.length > 0 ? `시점별 사본:\n${checkpoints.join('\n')}` : undefined,
    ...status.nextActions.filter((action) => hints[action]).map((action) => `다음 → ${hints[action]}`),
  ]);
}

// ── 공통 동작 ────────────────────────────────────────────────────────────────

async function readStatus(projectPath: string, sessionId: string): Promise<StatusPayload> {
  const snapshot = await getCouncilSnapshot({ projectPath, sessionId }).catch(() => {
    throw new CouncilInputError(`세션을 찾지 못했습니다: ${sessionId} (프로젝트: ${projectPath})`);
  });
  if (!snapshot.council) throw new CouncilInputError('이 세션에는 진행한 회의가 없습니다.');
  const file = await readCouncilFile(projectPath, sessionId);
  return buildStatus(
    { sessionId, projectPath, title: file?.title ?? sessionId },
    { ...snapshot, council: snapshot.council }
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type WaitUntil = 'brief' | 'midpoint' | 'done';

function reached(status: StatusPayload, until: WaitUntil): boolean {
  const { phase, running } = status;
  // 멈춘 상태(목적서 확인 = 사용자 차례 · 완료 · 오류 · 중단)는 무엇을 기다리던 중이든 돌아가 알린다.
  // 다만 실행 잠금이 아직 잡혀 있으면 마지막 저장과 잠금 해제 사이의 틈이다. 여기서 돌아가면 곧바로 이어지는
  // 다음 명령(continue · export-tasks)이 '진행 중'에 걸리므로, 잠금이 풀린 것을 본 뒤에 돌아간다.
  if (!isCouncilActivePhase(phase)) return !running;
  if (until === 'brief') return phase !== 'briefing';
  if (until === 'midpoint') return Boolean(status.paths.checkpoints.midpoint);
  return false;
}

async function waitFor(projectPath: string, sessionId: string, until: WaitUntil, timeoutSec: number): Promise<StatusPayload> {
  const deadline = Date.now() + timeoutSec * 1000;
  for (;;) {
    const status = await readStatus(projectPath, sessionId);
    if (reached(status, until)) return status;
    if (Date.now() >= deadline) return { ...status, timedOut: true };
    await sleep(2000);
  }
}

/** 실행하는 동안 진행 기록을 stderr로 흘려보낸다(stdout은 마지막 결과 전용으로 비워 둔다). */
function followLog(session: SessionState, since: number): () => void {
  // 이어서 진행하는 실행이 앞선 실행의 기록까지 다시 흘리지 않게, 이번 실행이 시작된 뒤의 기록부터 보여 준다.
  const earlier = session.council?.log ?? [];
  const firstNew = earlier.findIndex((entry) => Date.parse(entry.time) >= since);
  let printed = firstNew < 0 ? earlier.length : firstNew;
  const flush = () => {
    const log = session.council?.log ?? [];
    // 기록이 상한을 넘어 앞이 잘리면 길이가 줄어든다. 그때는 끝에서부터 다시 맞춘다.
    if (printed > log.length) printed = log.length;
    for (; printed < log.length; printed += 1) {
      const entry = log[printed];
      const mark = entry.kind === 'error' ? '✗' : entry.kind === 'warn' ? '!' : '·';
      process.stderr.write(`${mark} [${COUNCIL_PHASE_LABEL[entry.phase]}] ${entry.text}\n`);
    }
  };
  const timer = setInterval(flush, 1000);
  return () => {
    clearInterval(timer);
    flush();
  };
}

type RunOp = 'start' | 'continue' | 'revise';

interface RunPayload {
  op: RunOp;
  projectPath: string;
  sessionId: string;
  start?: Omit<CouncilStartParams, 'projectPath' | 'sessionId'>;
  brief?: BriefEdits;
  userNote?: string;
}

function invoke(payload: RunPayload): Promise<CouncilRunHandle> {
  const { projectPath, sessionId } = payload;
  if (payload.op === 'start') {
    if (!payload.start) throw new CouncilInputError('시작 정보가 없습니다.');
    return startCouncil({ ...payload.start, projectPath, sessionId });
  }
  if (payload.op === 'continue') {
    return continueCouncil({ projectPath, sessionId, brief: payload.brief, userNote: payload.userNote });
  }
  return reviseCouncilBrief({ projectPath, sessionId, userNote: payload.userNote ?? '' });
}

/**
 * 이 프로세스 안에서 실행하고 멈출 때(확인 대기 · 완료 · 오류)까지 기다린다.
 *
 * hold: 시작을 확인한 상태를 먼저 출력하고 남는다. 떼어 놓은 프로세스(--detach)를 명령이 끝날 때 함께 끝내 버리는
 * 실행 도구가 있어서(Antigravity의 명령 도구), 그런 곳에서는 이 명령 자체가 살아 있어야 회의가 이어진다.
 * 부른 쪽은 처음 출력만 읽고 wait로 넘어가므로, 출력의 꼴은 --detach 와 같게 맞춘다.
 */
async function runForeground(payload: RunPayload, json: boolean, hold = false): Promise<number> {
  const since = Date.now();
  const handle = await invoke(payload);
  if (hold) printStatus(await readStatus(payload.projectPath, payload.sessionId), json);
  const stopFollowing = followLog(handle.session, since);
  const onSignal = () => {
    process.stderr.write('중단 요청을 받았습니다. 정리하고 멈춥니다…\n');
    void abortCouncil({ sessionId: payload.sessionId });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    await handle.finished;
  } finally {
    stopFollowing();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
  const status = await readStatus(payload.projectPath, payload.sessionId);
  // hold에서는 표준 출력에 결과가 이미 한 번 나갔다(--json 은 JSON 한 덩어리여야 한다). 끝난 것은 표준 오류로만 알린다.
  if (hold) process.stderr.write(`· 이 명령은 여기서 끝납니다 — 단계: ${status.phaseLabel}\n`);
  else printStatus(status, json);
  return status.phase === 'error' ? EXIT_FAIL : EXIT_OK;
}

interface WorkerMessage {
  type: 'started' | 'failed';
  message?: string;
}

/**
 * 실행을 별도 프로세스로 떼어 놓고 바로 돌아온다. 에이전트의 명령 실행에는 시간 제한이 있는데
 * 회의는 10분을 넘길 수 있어서, 시작만 확인하고 돌아온 뒤 wait로 나눠 기다리게 한다.
 */
async function runDetached(payload: RunPayload, json: boolean): Promise<number> {
  const paths = councilPaths(payload.projectPath, payload.sessionId);
  await fs.mkdir(paths.dir, { recursive: true });
  const payloadFile = path.join(paths.dir, `.cli-run-${crypto.randomUUID().slice(0, 8)}.json`);
  await fs.writeFile(payloadFile, JSON.stringify(payload), 'utf8');

  const logFd = fsSync.openSync(paths.runLog, 'a');
  const child = spawn(
    process.execPath,
    [...process.execArgv, fileURLToPath(import.meta.url), 'council', '_run', '--payload', payloadFile],
    {
      cwd: payload.projectPath,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd, 'ipc'],
    }
  );
  fsSync.closeSync(logFd);

  const outcome = await new Promise<WorkerMessage>((resolve) => {
    const timer = setTimeout(
      () => resolve({ type: 'failed', message: `60초 안에 시작을 확인하지 못했습니다. 기록을 확인해 주세요: ${paths.runLog}` }),
      60_000
    );
    const finish = (message: WorkerMessage) => {
      clearTimeout(timer);
      resolve(message);
    };
    child.once('message', (message) => finish(message as WorkerMessage));
    child.once('error', (err) => finish({ type: 'failed', message: `실행 프로세스를 띄우지 못했습니다: ${err.message}` }));
    child.once('exit', (code) =>
      finish({ type: 'failed', message: `실행 프로세스가 시작 직후 끝났습니다(코드 ${code}). 기록: ${paths.runLog}` })
    );
  });

  child.removeAllListeners();
  if (child.connected) child.disconnect();
  child.unref();

  if (outcome.type === 'failed') {
    await fs.rm(payloadFile, { force: true }).catch(() => {});
    throw new CouncilInputError(outcome.message ?? '실행을 시작하지 못했습니다.');
  }
  const status = await readStatus(payload.projectPath, payload.sessionId);
  printStatus(status, json);
  return EXIT_OK;
}

/** runDetached가 띄운 프로세스가 실제로 하는 일. 사람이 직접 부르는 명령이 아니다. */
async function runWorker(args: Args): Promise<number> {
  const payloadFile = requireFlag(args, 'payload', '파일');
  const report = (message: WorkerMessage) => {
    if (process.send && process.connected) process.send(message);
  };
  let payload: RunPayload;
  let handle: CouncilRunHandle;
  const since = Date.now();
  try {
    payload = JSON.parse(await fs.readFile(payloadFile, 'utf8')) as RunPayload;
    await fs.rm(payloadFile, { force: true }).catch(() => {});
    handle = await invoke(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[${new Date().toISOString()}] 시작 실패: ${message}`);
    report({ type: 'failed', message });
    return EXIT_FAIL;
  }

  console.log(`[${new Date().toISOString()}] ${payload.op} 시작 — 세션 ${payload.sessionId} (pid ${process.pid})`);
  report({ type: 'started' });
  // 부모가 먼저 끝나면서 연결이 끊겨도 이 프로세스는 계속 돈다.
  process.on('disconnect', () => {});

  const stopFollowing = followLog(handle.session, since);
  const session = await handle.finished;
  stopFollowing();
  console.log(`[${new Date().toISOString()}] 멈춤 — 단계: ${session.council ? COUNCIL_PHASE_LABEL[session.council.phase] : '알 수 없음'}`);
  return session.council?.phase === 'error' ? EXIT_FAIL : EXIT_OK;
}

async function launchRun(payload: RunPayload, args: Args): Promise<number> {
  const json = bool(args, 'json');
  // 둘 다 붙었으면 어디서나 통하는 쪽(hold)을 따른다.
  if (bool(args, 'hold')) return runForeground(payload, json, true);
  return bool(args, 'detach') ? runDetached(payload, json) : runForeground(payload, json);
}

// ── 명령 ─────────────────────────────────────────────────────────────────────

async function readTextFile(file: string, what: string): Promise<string> {
  try {
    // 메모장 등이 붙이는 BOM은 떼어 낸다.
    return (await fs.readFile(path.resolve(file), 'utf8')).replace(/^\uFEFF/, '');
  } catch {
    throw new UsageError(`${what} 파일을 읽지 못했습니다: ${file}`);
  }
}

/**
 * 고를 수 있는 모델 조합과 추론 강도를 보여 준다. 회의를 여는 쪽(에이전트 · 패널)이 사용자에게 물을 때 쓴다.
 * --lineup · --effort 를 함께 주면 그 선택이 자리마다 어떤 모델 · 강도가 되는지도 보여 준다(회의는 시작하지 않는다).
 */
async function cmdLineup(args: Args): Promise<number> {
  const choice = lineupChoice(args);
  if (!choice && (flag(args, 'lineup') || flag(args, 'effort') || flagAll(args, 'seat').length > 0)) {
    throw new UsageError('미리 보려면 --lineup 과 --effort 를 함께 적어 주세요.');
  }
  const plan = await planCouncilSeats(seatRequest(args));
  const config = await loadConfig();
  const catalog = await loadLineupCatalog(plan);
  const options = describeLineupOptions({ plan, config, catalog });
  const resolved = choice ? summarizeLineup(await resolveChoice({ choice, plan, config }), plan) : undefined;
  const configPath = getConfigPath();

  if (bool(args, 'json')) {
    // 사용자에게 옮겨 물을 내용이라 한글 그대로 낸다. 받는 쪽에서 깨지면 --ascii로 바꿔 받는다.
    printJson(
      {
        ok: true,
        mustAsk: true,
        ask: { lineup: '어떤 모델 조합으로 회의를 진행할까요?', effort: '추론 강도는 어느 정도로 할까요?' },
        ...options,
        ...(resolved ? { resolved } : {}),
        configPath,
      },
      !bool(args, 'ascii')
    );
    return EXIT_OK;
  }
  printLines([
    '회의를 시작하기 전에 두 가지를 정합니다.',
    '',
    '① 모델 조합 (--lineup)',
    ...options.presets.map((preset) => `  ${preset.id.padEnd(8)} ${preset.label}${preset.text ? ` — ${preset.text}` : ` — ${preset.description}`}`),
    '',
    '② 추론 강도 (--effort)',
    `  ${options.efforts.map((effort) => `${effort.id} ${effort.label}`).join(' · ')}`,
    resolved ? '' : undefined,
    resolved ? `이렇게 시작합니다: ${resolved.text}` : undefined,
    ...(resolved?.notes ?? []).map((note) => `알림: ${note}`),
    '',
    `조합에 들어갈 모델은 설정 파일의 council.lineups 에서 바꿉니다: ${configPath}`,
  ]);
  return EXIT_OK;
}

async function cmdStart(args: Args): Promise<number> {
  // 무엇보다 먼저 본다. 모델과 추론 강도는 회의마다 사용자가 정하는 것이라, 없으면 세션도 만들지 않고 돌려보낸다.
  const choice = lineupChoice(args);
  if (!choice) {
    const missing: Array<'lineup' | 'effort'> = [];
    if (!flag(args, 'lineup')?.trim()) missing.push('lineup');
    if (!flag(args, 'effort')?.trim()) missing.push('effort');
    const options = missing.map((key) => (key === 'lineup' ? '--lineup <조합>' : '--effort <강도>')).join(' ');
    throw new LineupRequiredError(
      `${LINEUP_REQUIRED_MESSAGE} 대신 고르지 말고 사용자에게 물은 뒤 ${options} 를 붙여 다시 실행해 주세요. 고를 수 있는 값: council lineup --json`,
      missing
    );
  }

  const projectPath = await projectRoot(args);
  const kind = requireFlag(args, 'kind', 'review|discuss') as CouncilKind;
  if (kind !== 'review' && kind !== 'discuss') throw new UsageError('--kind 는 review 또는 discuss 입니다.');

  const agendaFile = flag(args, 'agenda-file');
  const agenda = (agendaFile ? await readTextFile(agendaFile, '안건') : flag(args, 'agenda') ?? '').trim();
  if (!agenda) throw new UsageError('안건이 필요합니다: --agenda "<안건>" 또는 --agenda-file <파일>');

  const { pinned, rejected } = await resolvePinnedFiles(projectPath, flagAll(args, 'file'));
  if (rejected.length > 0) {
    throw new UsageError(
      `지정한 파일을 쓸 수 없습니다: ${rejected.map((item) => `${item.file} (${item.reason})`).join(', ')}`
    );
  }
  if (kind === 'review' && pinned.length === 0) {
    process.stderr.write('알림: 검토할 문서를 --file 로 지정하지 않았습니다. 사회자가 안건을 보고 대상을 찾습니다.\n');
  }

  // 세션을 만들기 전에 자리와 모델을 확정한다. 조합 이름이 틀렸거나 참석자가 모자라면 빈 세션을 남기지 않고 바로 알린다.
  const seats = seatRequest(args);
  const plan = await planCouncilSeats(seats);
  const lineup = await resolveChoice({ choice, plan, config: await loadConfig() });

  const limits: Partial<CouncilLimits> = {};
  const maxFindings = intFlag(args, 'max-findings');
  const maxDiscuss = intFlag(args, 'max-discuss');
  if (maxFindings !== undefined) limits.maxFindingsPerParticipant = maxFindings;
  if (maxDiscuss !== undefined) limits.maxDiscussIssues = maxDiscuss;

  const title = flag(args, 'title')?.trim() || agenda.split(/\r?\n/)[0].slice(0, 40).trim() || '회의';
  const session = await createSession({
    projectPath,
    title,
    agenda,
    mode: 'council',
    pinnedFiles: pinned,
    // 이 이름은 이후 명령에서 계속 다시 적게 되므로 영문 · 숫자로만 만든다(제목은 따로 그대로 남는다).
    idSlug: `council-${crypto.randomBytes(2).toString('hex')}`,
  });

  try {
    return await launchRun(
      {
        op: 'start',
        projectPath: session.projectPath,
        sessionId: session.id,
        start: {
          kind,
          ...seats,
          lineup,
          autoApproveBrief: args.flags.has('auto-approve') ? bool(args, 'auto-approve') : undefined,
          limits: Object.keys(limits).length > 0 ? limits : undefined,
        },
      },
      args
    );
  } catch (err) {
    await discardUnstartedSession(session.projectPath, session.id);
    throw err;
  }
}

/**
 * 시작 조건을 못 맞춰(참석자 부족 등) 회의가 열리지 않았으면 방금 만든 빈 세션을 지운다.
 * 남겨 두면 실패할 때마다 목록에 빈 세션이 쌓인다. 회의가 한 번이라도 열렸으면 건드리지 않는다.
 */
async function discardUnstartedSession(projectPath: string, sessionId: string): Promise<void> {
  try {
    if (await isCouncilRunningElsewhere(projectPath, sessionId)) return;
    if (await readCouncilFile(projectPath, sessionId)) return;
    await deleteSession(projectPath, sessionId);
  } catch {
    // 정리에 실패해도 원래 오류를 그대로 알리는 것이 먼저다.
  }
}

async function cmdContinue(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const briefFile = flag(args, 'brief-file');
  let brief: BriefEdits | undefined;
  if (briefFile) {
    try {
      brief = JSON.parse(await readTextFile(briefFile, '목적서 수정')) as BriefEdits;
    } catch (err) {
      if (err instanceof UsageError) throw err;
      throw new UsageError(`목적서 수정 파일이 JSON 형식이 아닙니다: ${briefFile}`);
    }
  }
  const noteFile = flag(args, 'note-file');
  const userNote = noteFile ? await readTextFile(noteFile, '메모') : flag(args, 'note');
  return launchRun({ op: 'continue', projectPath, sessionId, brief, userNote }, args);
}

async function cmdRevise(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const noteFile = flag(args, 'note-file');
  const userNote = (noteFile ? await readTextFile(noteFile, '수정 요청') : flag(args, 'note') ?? '').trim();
  if (!userNote) throw new UsageError('무엇을 고칠지 적어 주세요: --note "<수정 요청>" 또는 --note-file <파일>');
  return launchRun({ op: 'revise', projectPath, sessionId, userNote }, args);
}

async function cmdWait(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const until = (flag(args, 'until') ?? 'done') as WaitUntil;
  if (!['brief', 'midpoint', 'done'].includes(until)) throw new UsageError('--until 은 brief, midpoint, done 중 하나입니다.');
  const timeoutSec = Math.min(3600, Math.max(5, intFlag(args, 'timeout-sec') ?? 480));
  const status = await waitFor(projectPath, sessionId, until, timeoutSec);
  printStatus(status, bool(args, 'json'));
  return status.timedOut ? EXIT_TIMEOUT : EXIT_OK;
}

async function cmdStatus(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  printStatus(await readStatus(projectPath, await sessionRef(args, projectPath)), bool(args, 'json'));
  return EXIT_OK;
}

/**
 * 회의 내용 전체. 사람에게는 요약 문서를, --json 에는 회의 상태와 화면에 쓸 낱말 표를 함께 준다.
 * 낱말 표를 같이 주는 이유: Orca 패널처럼 이 저장소 밖에서 도는 화면이 "확인됨 · 결정 필요" 같은 표시를
 * 따로 베껴 두면 앱과 말이 달라진다. 여기서 받아 쓰게 해서 한곳에서만 정한다.
 */
const SHOW_PARTS = ['brief', 'midpoint', 'final'] as const;
type ShowPart = (typeof SHOW_PARTS)[number];

/**
 * 진행 담당(스킬 · 봇)이 확인 지점 하나에서 사용자에게 전할 내용만 추린다.
 * 전체 출력은 화면을 그리는 이름표와 모든 의견 · 문답까지 담아 4만 자를 넘는데, 진행 담당이 읽는 것은 그 가운데 한 덩어리다.
 * 사용자에게 그대로 전할 내용이므로 참석자를 번호(p1)가 아니라 이름으로 적는다.
 */
function showPart(part: ShowPart, status: StatusPayload, council: CouncilState): Record<string, unknown> {
  const nameOf = new Map(council.participants.map((p) => [p.id, p.label]));
  const names = (ids: string[] | undefined) => (ids ?? []).map((id) => nameOf.get(id) ?? id);
  const base = {
    ok: true,
    sessionId: status.sessionId,
    title: status.title,
    kind: status.kind,
    kindLabel: status.kindLabel,
    phase: status.phase,
    phaseLabel: status.phaseLabel,
    part,
    moderator: COUNCIL_AGENT_LABEL[council.moderator.agentId] ?? council.moderator.agentId,
    participants: council.participants.map((p) => ({
      name: p.label,
      lens: p.lens,
      status: COUNCIL_PARTICIPANT_STATUS_LABEL[p.status] ?? p.status,
    })),
    // 어떤 모델과 추론 강도로 도는 회의인지. 확인 지점마다 사용자에게 함께 전한다.
    ...(status.lineup ? { lineup: status.lineup } : {}),
  };
  const notYet = { ...base, ready: false, message: `아직 이 단계에 이르지 않았습니다(지금: ${status.phaseLabel}).` };

  if (part === 'brief') {
    return council.brief ? { ...base, ready: true, brief: council.brief } : notYet;
  }
  if (part === 'midpoint') {
    if (!council.midSummary) return notYet;
    const statusLabel = councilStatusLabels(council.kind);
    return {
      ...base,
      ready: true,
      midSummary: council.midSummary,
      counts: status.counts,
      issues: council.issues.map((issue) => ({
        id: issue.id,
        title: issue.title,
        status: statusLabel[issue.status],
        // 자유 회의에서만 있는 칸: 이 제안을 고른 참석자.
        ...(issue.pickedBy ? { pickedBy: names(issue.pickedBy) } : {}),
      })),
    };
  }
  if (!council.final) return notYet;
  return {
    ...base,
    ready: true,
    final: {
      ...council.final,
      userDecisions: council.final.userDecisions.map((decision) => ({
        ...decision,
        options: decision.options.map((option) => ({ ...option, supporters: names(option.supporters) })),
      })),
    },
    stats: status.stats,
  };
}

async function cmdShow(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const partRaw = flag(args, 'part');
  if (partRaw !== undefined && !SHOW_PARTS.includes(partRaw as ShowPart)) {
    throw new UsageError(`--part 는 ${SHOW_PARTS.join(', ')} 중 하나입니다: ${partRaw}`);
  }
  const status = await readStatus(projectPath, sessionId);
  const file = await readCouncilFile(projectPath, sessionId);
  if (!file) throw new CouncilInputError('회의 내용을 읽지 못했습니다.');

  if (partRaw !== undefined) {
    // 읽고 옮겨 적으라고 내는 출력이라 한글 그대로 낸다. 받는 쪽 터미널에서 깨지면 --ascii로 바꿔 받을 수 있다.
    printJson(showPart(partRaw as ShowPart, status, file.council), !bool(args, 'ascii'));
    return EXIT_OK;
  }
  if (!bool(args, 'json')) {
    process.stdout.write(await fs.readFile(status.paths.markdown, 'utf8').catch(() => ''));
    return EXIT_OK;
  }
  printJson({
    ok: true,
    status,
    agenda: file.agenda,
    pinnedFiles: file.pinnedFiles,
    updatedAt: file.updatedAt,
    stepIndex: councilStepIndex(file.council.phase),
    council: file.council,
    labels: {
      steps: COUNCIL_STEPS,
      kind: COUNCIL_KIND_LABEL,
      phase: COUNCIL_PHASE_LABEL,
      // 같은 상태도 회의 종류에 따라 읽는 말이 다르다(검토의 '확인됨'은 자유 회의에서 '지지 다수').
      status: councilStatusLabels(file.council.kind),
      statusHint: councilStatusHints(file.council.kind),
      statusTone: COUNCIL_STATUS_TONE,
      severity: COUNCIL_SEVERITY_LABEL,
      stance: COUNCIL_STANCE_LABEL,
      position: COUNCIL_POSITION_LABEL,
      confidence: COUNCIL_CONFIDENCE_LABEL,
      participantStatus: COUNCIL_PARTICIPANT_STATUS_LABEL,
      checkpoint: COUNCIL_CHECKPOINT_LABEL,
      agent: COUNCIL_AGENT_LABEL,
      field: COUNCIL_FIELD_LABEL[file.council.kind],
    },
  });
  return EXIT_OK;
}

async function cmdList(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionsRoot = path.join(projectPath, COUNCIL_DIR_NAME, 'sessions');
  const entries = await fs.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const files: CouncilFile[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // session.json은 릴레이 기록 때문에 수 MB일 수 있어, 회의만 담긴 작은 council.json을 읽는다.
    const file = await readCouncilFile(projectPath, entry.name);
    if (file) files.push(file);
  }
  files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const councils = [];
  for (const file of files) {
    let council = file.council;
    let running = false;
    if (isCouncilActivePhase(council.phase)) {
      // 파일에 "진행 중"이라 적혀 있어도 돌리던 프로그램이 죽었을 수 있다. 그런 회의만 한 번 더 확인한다
      // (죽은 실행은 이때 오류로 정리된다). 목록을 보는 쪽이 회의마다 status를 다시 부르지 않아도 되게 하려는 것이다.
      const snapshot = await getCouncilSnapshot({ projectPath, sessionId: file.sessionId }).catch(() => null);
      if (snapshot?.council) {
        council = snapshot.council;
        running = snapshot.running;
      }
    }
    const paths = councilPaths(projectPath, file.sessionId);
    councils.push({
      sessionId: file.sessionId,
      title: file.title,
      kind: council.kind,
      kindLabel: COUNCIL_KIND_LABEL[council.kind],
      phase: council.phase,
      phaseLabel: COUNCIL_PHASE_LABEL[council.phase],
      running,
      updatedAt: file.updatedAt,
      userDecisions: council.final?.userDecisions.length ?? 0,
      report: paths.report,
      councilJson: paths.councilJson,
    });
  }

  if (bool(args, 'json')) {
    printJson({ ok: true, projectPath, councils });
  } else if (councils.length === 0) {
    printLines([`이 프로젝트에는 아직 회의가 없습니다: ${projectPath}`]);
  } else {
    printLines(
      councils.map(
        (item) =>
          `${localTime(item.updatedAt)}  ${item.phaseLabel}${item.running ? ' — 진행 중' : ''}  ·  ${item.kindLabel}  ·  ${item.title}\n    세션: ${item.sessionId}`
      )
    );
  }
  return EXIT_OK;
}

/** 저장된 시각은 UTC라 그대로 보여 주면 9시간 어긋나 보인다. 사람이 읽는 출력에서만 이 컴퓨터의 시각으로 바꾼다. */
function localTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function cmdReport(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const json = bool(args, 'json');
  const variant = flag(args, 'variant') === 'embed' ? 'embed' : 'standalone';
  const checkpointRaw = flag(args, 'checkpoint');
  const upTo = CHECKPOINTS.find((key) => key === checkpointRaw);
  if (checkpointRaw && !upTo) throw new UsageError('--checkpoint 는 plan, midpoint, final 중 하나입니다.');

  const status = await readStatus(projectPath, sessionId);
  const out = flag(args, 'out')?.trim();
  const scratch = (process.env.ORCA_CHAT_SCRATCH_DIR || '').trim();

  // 브라우저로 볼 보고서는 실행하면서 이미 파일로 남겨 두었다. 새로 그릴 필요가 없으면 그 경로만 알려 준다.
  if (variant === 'standalone' && !out) {
    const file = (upTo && status.paths.checkpoints[upTo]) || status.paths.report;
    if (json) printJson({ ok: true, sessionId, variant, file, phase: status.phase });
    else printLines([file]);
    return EXIT_OK;
  }

  const html = await renderCouncilReportHtml({ projectPath, sessionId, variant, upTo });
  let file = out ? path.resolve(out) : '';
  if (!file) {
    if (!scratch) {
      throw new UsageError('--variant embed 는 저장할 곳이 필요합니다: --out <파일> (Orca 대화 안에서는 자동으로 정해집니다)');
    }
    // Orca는 한 번 보여 준 파일 이름을 다시 쓰지 못하게 하므로 매번 새 이름을 붙인다.
    file = path.join(scratch, `council-${upTo ?? status.phase}-${crypto.randomUUID().slice(0, 6)}.html`);
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (variant === 'embed' && bytes > EMBED_MAX_BYTES) {
    throw new CouncilInputError(
      `대화에 끼워 넣기에는 보고서가 너무 큽니다(${Math.round(bytes / 1024)}KB). 브라우저용 보고서를 여세요: ${status.paths.report}`
    );
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, html, 'utf8');

  const titleText = `${upTo ? COUNCIL_CHECKPOINT_LABEL[upTo] : status.phaseLabel} — ${status.title}`.replace(/["{}\r\n]/g, ' ');
  // Orca 대화에 그림으로 끼워 넣는 한 줄. 대화용 임시 폴더에 저장했을 때만 쓸 수 있다.
  const directive =
    scratch && path.dirname(file).toLowerCase() === path.resolve(scratch).toLowerCase()
      ? `::orca-visual{file="${path.basename(file)}" title="${titleText}"}`
      : undefined;

  if (json) {
    printJson({ ok: true, sessionId, variant, file, bytes, phase: status.phase, directive });
  } else {
    printLines([file, directive ? `대화에 보여 주려면 답변에 이 한 줄을 그대로 넣으세요:\n${directive}` : undefined]);
  }
  return EXIT_OK;
}

async function cmdAbort(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const aborted = await abortCouncil({ projectPath, sessionId });
  if (aborted) {
    // 다른 프로세스가 돌리는 회의는 몇 초 뒤에 중단 요청을 알아챈다. 멈춘 것을 확인하고 돌아간다.
    for (let i = 0; i < 15; i += 1) {
      const status = await readStatus(projectPath, sessionId);
      if (!status.running) break;
      await sleep(1000);
    }
  }
  const status = await readStatus(projectPath, sessionId);
  if (bool(args, 'json')) printJson({ ...status, aborted });
  else {
    if (!aborted) printLines(['멈출 회의가 없습니다(이미 끝났거나 진행 중이 아닙니다).']);
    printStatus(status, false);
  }
  return EXIT_OK;
}

async function cmdExportTasks(args: Args): Promise<number> {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const session = await exportCouncilTasks({ projectPath, sessionId });
  const dir = getSessionDir(projectPath, sessionId);
  const result = {
    ok: true,
    sessionId,
    taskCount: session.tasks.length,
    tasksFile: path.join(dir, 'TASKS.md'),
    specFile: path.join(dir, 'SPEC.md'),
  };
  if (bool(args, 'json')) printJson(result);
  else printLines([`${result.taskCount}건을 TASKS로 내보냈습니다.`, `할 일 목록: ${result.tasksFile}`, `기획서: ${result.specFile}`]);
  return EXIT_OK;
}

async function cmdDoctor(args: Args): Promise<number> {
  const config = await loadConfig();
  const agents = await checkAllAgentsHealth(config);
  const usable = agents.filter((agent) => agent.installed && agent.enabled);
  const configPath = getConfigPath();
  const moderator = config.council?.moderatorAgent ?? 'claude';
  // 기본 사회자를 쓸 수 없으면 회의는 첫 참석자에게 사회를 맡긴다. 실제로 누가 맡는지를 같이 알려 준다.
  const moderatorActual = usable.some((agent) => agent.id === moderator) ? moderator : (usable[0]?.id ?? null);
  const result = {
    ok: usable.length >= 2,
    node: process.version,
    cli: fileURLToPath(import.meta.url),
    configPath,
    configExists: fsSync.existsSync(configPath),
    agents: agents.map((agent) => ({
      id: agent.id,
      name: COUNCIL_AGENT_LABEL[agent.id],
      installed: agent.installed,
      enabled: agent.enabled,
      model: agent.model,
      effort: agent.effort,
    })),
    moderator,
    moderatorActual,
    autoApproveBrief: config.council?.autoApproveBrief ?? false,
    orcaChat: Boolean((process.env.ORCA_CHAT_SCRATCH_DIR || '').trim()),
  };
  if (bool(args, 'json')) {
    printJson(result);
  } else {
    printLines([
      `Node ${result.node}`,
      `설정 파일: ${result.configPath}${result.configExists ? '' : ' (없음 — 기본값 사용)'}`,
      ...result.agents.map(
        (agent) =>
          `${agent.installed && agent.enabled ? '✓' : '✗'} ${agent.name}: ${
            !agent.installed ? '설치되지 않음' : !agent.enabled ? '설정에서 꺼져 있음' : `${agent.model || '기본 모델'}${agent.effort ? ` · ${agent.effort}` : ''}`
          }`
      ),
      `사회자 기본값: ${COUNCIL_AGENT_LABEL[result.moderator]}${
        moderatorActual && moderatorActual !== moderator ? ` (지금은 쓸 수 없어 ${COUNCIL_AGENT_LABEL[moderatorActual]}가 맡습니다)` : ''
      }`,
      result.ok
        ? `회의를 열 수 있습니다(참석 가능 ${usable.length}명).`
        : `회의에는 참석자가 2명 이상 필요합니다. 지금 쓸 수 있는 도구: ${usable.length}개`,
    ]);
  }
  return result.ok ? EXIT_OK : EXIT_FAIL;
}

// ── 진입점 ───────────────────────────────────────────────────────────────────

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const [group, command] = args.positional;

  if (!group || group === 'help' || bool(args, 'help')) {
    process.stdout.write(HELP);
    return EXIT_OK;
  }
  if (group === 'doctor') return cmdDoctor(args);
  if (group !== 'council') throw new UsageError(`알 수 없는 명령입니다: ${group}`);

  switch (command) {
    case 'lineup':
      return cmdLineup(args);
    case 'start':
      return cmdStart(args);
    case 'continue':
      return cmdContinue(args);
    case 'revise':
      return cmdRevise(args);
    case 'wait':
      return cmdWait(args);
    case 'status':
      return cmdStatus(args);
    case 'show':
      return cmdShow(args);
    case 'list':
      return cmdList(args);
    case 'report':
      return cmdReport(args);
    case 'abort':
      return cmdAbort(args);
    case 'export-tasks':
      return cmdExportTasks(args);
    case '_run':
      return runWorker(args);
    default:
      throw new UsageError(command ? `알 수 없는 명령입니다: council ${command}` : 'council 뒤에 할 일을 적어 주세요(start, wait, status …).');
  }
}

const wantsJson = process.argv.includes('--json');

/**
 * 뒤에 남은 타이머(사용량 기록 등) 때문에 프로세스가 붙잡혀 있지 않도록 직접 끝낸다.
 * 다만 출력이 파이프로 이어진 경우 다 써지기 전에 끝내면 결과가 잘리므로, 쓰기가 끝난 뒤에 끝낸다.
 */
function exitAfterFlush(code: number): void {
  process.exitCode = code;
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

main(process.argv.slice(2))
  .then(exitAfterFlush)
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const usage = err instanceof UsageError;
    const code = usage ? EXIT_USAGE : EXIT_FAIL;
    if (wantsJson) {
      printJson({
        ok: false,
        error: message,
        busy: err instanceof CouncilBusyError || undefined,
        usage: usage || undefined,
        // 모델 조합 · 추론 강도를 사용자에게 물어야 한다는 표시와, 아직 정하지 않은 것.
        needsLineup: err instanceof LineupRequiredError || undefined,
        missing: err instanceof LineupRequiredError ? err.missing : undefined,
      });
    } else {
      process.stderr.write(`오류: ${message}\n`);
      if (usage) process.stderr.write('사용법은 aicouncil help 로 볼 수 있습니다.\n');
    }
    exitAfterFlush(code);
  });
