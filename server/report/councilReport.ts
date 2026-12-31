import type {
  AgentId,
  CouncilBrief,
  CouncilCheckpoint,
  CouncilFinal,
  CouncilFinding,
  CouncilIssue,
  CouncilIssueStatus,
  CouncilKind,
  CouncilLineup,
  CouncilParticipant,
  CouncilSeverity,
  CouncilState,
  GlossaryEntry,
} from '../../shared/types.js';
import {
  COUNCIL_AGENT_LABEL,
  COUNCIL_CHECKPOINT_LABEL,
  COUNCIL_CONFIDENCE_LABEL,
  COUNCIL_FIELD_LABEL,
  COUNCIL_KIND_HINT,
  COUNCIL_KIND_LABEL,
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
  COUNCIL_REPLY_HINT,
  councilBuiltinGlossary,
  councilLineupText,
  councilReplyParts,
  councilSeatText,
  councilStatusHints,
  councilStatusLabels,
  councilStepIndex,
  councilSupportParts,
  isCouncilActivePhase,
} from '../../shared/councilLabels.js';

export type ReportVariant = 'standalone' | 'embed';
export type ReportCheckpoint = CouncilCheckpoint;

export interface CouncilReportInput {
  sessionId: string;
  title: string;
  agenda: string;
  projectPath: string;
  pinnedFiles: string[];
  council: CouncilState;
}

export interface RenderCouncilReportOptions {
  variant?: ReportVariant;
  /** 시점 사본용: 이 단계까지만 그린다. 생략하면 도달한 단계 전부. */
  upTo?: ReportCheckpoint;
  /** ISO 시각. 같은 값을 주면 출력이 완전히 같다. */
  generatedAt?: string;
  /** standalone 전용. 0보다 크면 새로고침 메타 태그를 넣는다. */
  autoRefreshSec?: number;
}

type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'idle';

const CHECKPOINT_ORDER: ReportCheckpoint[] = ['plan', 'midpoint', 'final'];
const CHECKPOINT_LABEL = COUNCIL_CHECKPOINT_LABEL;
const AGENT_LABEL = COUNCIL_AGENT_LABEL;

function participantStatus(status: CouncilParticipant['status']): { label: string; tone: Tone } {
  return {
    label: label(COUNCIL_PARTICIPANT_STATUS_LABEL, status),
    tone: Object.hasOwn(COUNCIL_PARTICIPANT_STATUS_TONE, status) ? COUNCIL_PARTICIPANT_STATUS_TONE[status] : 'idle',
  };
}

const STATUS_ORDER: CouncilIssueStatus[] = [
  'needs_user',
  'confirmed',
  'checking',
  'unchecked',
  'minor',
  'parked',
  'dropped',
];
const SEVERITY_ORDER: CouncilSeverity[] = ['blocker', 'major', 'minor'];
const SEVERITY_TONE: Record<CouncilSeverity, Tone> = { blocker: 'bad', major: 'warn', minor: 'idle' };

// ── 공통 도우미 ─────────────────────────────────────────────────────────────

// 세션 파일은 이전 버전이나 도중에 끊긴 실행에서 올 수 있어, 타입상 있어야 할 칸도 비어 있을 수 있다.
function list<T>(value: T[] | undefined | null): T[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
}

function label<K extends string>(table: Record<K, string>, key: K): string {
  return Object.hasOwn(table, key) ? table[key] : str(key);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatTime(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return str(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}시간 ${minutes}분`;
  if (minutes > 0) return `${minutes}분 ${seconds}초`;
  return `${seconds}초`;
}

function formatNumber(value: number): string {
  return Math.round(value || 0).toLocaleString('en-US');
}

function hasObjection(issue: CouncilIssue): boolean {
  return (
    issue.status === 'confirmed' &&
    list(issue.stances).some((s) => s.stance === 'disagree' || s.stance === 'maintain')
  );
}

/**
 * 자유 회의의 제안을 누가 고르고, 받아들일 수 있다고 하고, 권하지 않았는지. 입장을 받지 않은 회의면 null이다.
 * 같은 제안에 지지와 반대가 함께 묶이므로 이름만 나열하면 반대한 사람도 지지한 것처럼 읽힌다.
 */
function supportParts(council: CouncilState, issue: CouncilIssue): ReturnType<typeof councilSupportParts> {
  if (council.kind !== 'discuss' || !Array.isArray(issue.pickedBy)) return null;
  return councilSupportParts({ raisedBy: list(issue.raisedBy), pickedBy: issue.pickedBy, opposedBy: list(issue.opposedBy) });
}

function replyParts(issue: CouncilIssue): ReturnType<typeof councilReplyParts> {
  return councilReplyParts({ stances: list(issue.stances), opposedBy: list(issue.opposedBy) });
}

function buildNames(council: CouncilState): Map<string, string> {
  return new Map(list(council.participants).map((p) => [p.id, str(p.label) || str(p.id)]));
}

function reachedCheckpoints(council: CouncilState, upTo?: ReportCheckpoint): ReportCheckpoint[] {
  const reached: Record<ReportCheckpoint, boolean> = {
    plan: Boolean(council.brief),
    midpoint: list(council.issues).length > 0 || Boolean(council.midSummary),
    final: Boolean(council.final),
  };
  const limit = upTo ? CHECKPOINT_ORDER.indexOf(upTo) : CHECKPOINT_ORDER.length - 1;
  return CHECKPOINT_ORDER.filter((key, index) => index <= limit && reached[key]);
}

// '문제 없음'은 실제로 검토를 마친 참석자가 있을 때만 할 수 있는 말이다.
// 전원이 실패해 쟁점이 0건인 경우를 좋은 소식처럼 보여 주면 안 된다.
function noIssuesMessage(council: CouncilState): { tone: Tone; text: string } {
  if (!list(council.participants).some((p) => p.status === 'done')) {
    return { tone: 'warn', text: '검토를 마친 참석자가 없어 문제가 있는지 판단할 수 없습니다.' };
  }
  const unsorted = list(council.findings).length;
  if (unsorted > 0) {
    return { tone: 'warn', text: `참석자가 낸 의견 ${unsorted}건이 있지만 아직 표로 정리되지 않았습니다.` };
  }
  return council.kind === 'discuss'
    ? { tone: 'idle', text: '따로 정리할 안건이 나오지 않았습니다.' }
    : { tone: 'ok', text: '지적된 문제가 없습니다. 검토를 마친 참석자 모두 고칠 점을 찾지 못했습니다.' };
}

interface StatusText {
  tone: Tone;
  title: string;
  detail: string;
}

function describeStatus(council: CouncilState): StatusText {
  const phase = council.phase;
  const phaseLabel = label(COUNCIL_PHASE_LABEL, phase);
  if (phase === 'awaiting_brief') {
    return {
      tone: 'warn',
      title: '목적서를 확인해 주세요',
      detail: '아래 범위와 질문이 맞으면 승인하고, 다르면 고칠 점을 알려 주세요. 승인하기 전에는 다음 단계로 넘어가지 않습니다.',
    };
  }
  if (phase === 'error') {
    return { tone: 'bad', title: '오류로 멈췄습니다', detail: str(council.error) || '오류 내용이 기록되지 않았습니다.' };
  }
  if (phase === 'aborted') {
    return { tone: 'idle', title: phaseLabel, detail: '회의를 도중에 멈췄습니다. 멈추기 전까지 정리된 내용만 보여 드립니다.' };
  }
  if (phase === 'done') {
    const waiting = list(council.final?.userDecisions).length;
    return {
      tone: waiting > 0 ? 'warn' : 'ok',
      title: '회의가 끝났습니다',
      detail: waiting > 0 ? `직접 정하셔야 할 것이 ${waiting}건 있습니다.` : '직접 정하셔야 할 것은 없습니다.',
    };
  }
  if (isCouncilActivePhase(phase)) {
    const index = councilStepIndex(phase);
    return {
      tone: 'info',
      title: phaseLabel,
      detail: `다섯 단계 중 ${index + 1}번째 · 맡은 쪽: ${COUNCIL_STEPS[index].who}`,
    };
  }
  return { tone: 'idle', title: phaseLabel, detail: '회의를 시작하면 이 문서에 단계별 내용이 채워집니다.' };
}

// ── 용어 풀이 ───────────────────────────────────────────────────────────────

interface Term {
  key: string;
  term: string;
  plain: string;
  pattern: RegExp;
}

function cleanTerm(value: unknown): string {
  return str(value).replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

/** 뒤에 오는 묶음이 같은 용어의 앞선 풀이를 덮는다. 순서는 처음 나온 자리를 지킨다. */
function mergeGlossary(...groups: Array<GlossaryEntry[] | undefined>): GlossaryEntry[] {
  const merged = new Map<string, GlossaryEntry>();
  for (const group of groups) {
    for (const entry of list(group)) {
      const term = cleanTerm(entry?.term);
      const plain = str(entry?.plain);
      if (term && plain) merged.set(term.toLowerCase(), { term, plain });
    }
  }
  return [...merged.values()];
}

function compileTerms(entries: GlossaryEntry[]): Term[] {
  return entries
    .map(({ term, plain }) => {
      // 'API'가 'rapid' 안에서, '봇'이 '로봇' 안에서 걸리지 않게 막는다.
      // 한글은 뒤에 조사가 붙으므로 뒤쪽 경계는 두지 않는다.
      const before = /^[A-Za-z0-9_]/.test(term) ? '(?<![A-Za-z0-9_])' : /^[가-힣]$/.test(term) ? '(?<![가-힣])' : '';
      const after = /[A-Za-z0-9_]$/.test(term) ? '(?![A-Za-z0-9_])' : '';
      return { key: term.toLowerCase(), term, plain, pattern: new RegExp(before + escapeRegExp(term) + after, 'gi') };
    })
    .sort((a, b) => b.term.length - a.term.length || (a.key < b.key ? -1 : 1));
}

interface Range {
  start: number;
  end: number;
}

function looksLikePath(token: string): boolean {
  const separators = token.match(/[\\/]/g)?.length ?? 0;
  if (separators === 0) return /^[\w.\-가-힣]*[\w\-가-힣]\.[a-z][a-z0-9]{0,5}(?![A-Za-z0-9])/.test(token);
  return (
    token.includes('\\') ||
    /^(?:[A-Za-z]:|\.{0,2}|~)\//.test(token) ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(token) ||
    /\.[A-Za-z][A-Za-z0-9]{0,7}(?![A-Za-z0-9])/.test(token) ||
    // '승인/보류/기각' 같은 한글 나열은 경로로 보지 않는다.
    (separators >= 2 && /^[\w.@-]+\//.test(token))
  );
}

function findPathRanges(text: string): Range[] {
  const ranges: Range[] = [];
  for (const match of text.matchAll(/[^\s"'()[\]{}<>,;|“”‘’「」]+/g)) {
    const token = match[0].replace(/[.:!?…]+$/, '');
    if (looksLikePath(token)) ranges.push({ start: match.index, end: match.index + token.length });
  }
  return ranges;
}

function annotate(text: string, terms: Term[], used: Set<string>, clipTip: (s: string) => string): string {
  const paths = findPathRanges(text);
  const claimed: Range[] = [];
  const wraps: Array<Range & { term: Term }> = [];
  for (const term of terms) {
    for (const match of text.matchAll(term.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const overlaps = (r: Range) => start < r.end && end > r.start;
      if (claimed.some(overlaps)) continue;
      // 'Node.js'처럼 파일 이름꼴인 용어는 그 자체를 풀이하려는 것이므로 통째로 맞을 때만 허용한다.
      const insidePath = paths.some(
        (r) => overlaps(r) && !(start === r.start && /[\\/.]/.test(match[0]) && !/[\\/.]/.test(text.slice(end, r.end))),
      );
      if (insidePath) continue;
      // 이미 풀이한 긴 용어가 다시 나온 자리도 맡아 둔다. 안 그러면 그 안쪽의 짧은 용어가 감싸진다.
      claimed.push({ start, end });
      if (!used.has(term.key)) {
        used.add(term.key);
        wraps.push({ start, end, term });
      }
    }
  }
  wraps.sort((a, b) => a.start - b.start);
  let html = '';
  let cursor = 0;
  for (const { start, end, term } of wraps) {
    html += escapeHtml(text.slice(cursor, start));
    html += `<span class="term" tabindex="0" data-tip="${escapeHtml(clipTip(term.plain))}">${escapeHtml(text.slice(start, end))}</span>`;
    cursor = end;
  }
  return html + escapeHtml(text.slice(cursor));
}

// ── 그리기 도구 ─────────────────────────────────────────────────────────────

interface Caps {
  text: number;
  finding: number; // 0이면 원래 지적은 제목만 남긴다
  items: number;
}

const FULL: Caps = { text: Infinity, finding: Infinity, items: Infinity };

// Orca 채팅은 512KB를 넘는 문서를 받지 않는다. 결론보다 부록(원래 지적 전문)을 먼저 버린다.
// 마지막 칸은 어떤 입력에서도 한도 아래로 내려가기 위한 바닥이다.
const SHRINK_STEPS: Caps[] = [
  FULL,
  { text: Infinity, finding: 400, items: Infinity },
  { text: Infinity, finding: 0, items: Infinity },
  { text: 600, finding: 0, items: 60 },
  { text: 200, finding: 0, items: 25 },
  { text: 80, finding: 0, items: 10 },
];
const EMBED_LIMIT_BYTES = 480 * 1024;

function clip(value: string, max: number): string {
  // 이모지 같은 두 칸짜리 글자가 반으로 잘리면 깨진 글자가 남는다.
  return value.length <= max ? value : `${value.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/**
 * 구역 하나의 글을 그리는 도구. '처음 한 번만 풀이' 규칙이 구역 단위라서 used를 구역마다 새로 둔다.
 * rich()는 문서에 나오는 순서대로 불러야 첫 등장 위치가 맞는다.
 */
class Pen {
  private readonly used = new Set<string>();

  constructor(
    readonly caps: Caps,
    private readonly names: Map<string, string>,
    private readonly terms: Term[] = [],
  ) {}

  plain(value: unknown, max = this.caps.text): string {
    return escapeHtml(clip(str(value), max));
  }

  rich(value: unknown, max = this.caps.text): string {
    return clip(str(value), max)
      .split(/(`[^`\n]+`)/)
      .map((part, index) =>
        index % 2 === 1
          ? `<code>${escapeHtml(part.slice(1, -1))}</code>`
          : annotate(part, this.terms, this.used, (tip) => clip(tip, this.caps.text)),
      )
      .join('')
      .replace(/\n/g, '<br>');
  }

  people(ids: string[] | undefined): string {
    const all = list(ids);
    const shown = all.slice(0, this.caps.items).map((id) => this.plain(this.names.get(id) ?? id));
    return shown.join(', ') + (all.length > shown.length ? ` 외 ${all.length - shown.length}명` : '');
  }

  each<T>(items: T[] | undefined, draw: (item: T, index: number) => string, more: (note: string) => string): string {
    const all = list(items);
    const shown = all.slice(0, this.caps.items);
    const rest = all.length - shown.length;
    return shown.map(draw).join('') + (rest > 0 ? more(`외 ${rest}건은 길이 때문에 줄였습니다.`) : '');
  }

  bullets(items: string[] | undefined, tag: 'ul' | 'ol' = 'ul'): string {
    const filled = list(items).filter((item) => str(item));
    if (filled.length === 0) return '';
    return `<${tag}>${this.each(filled, (item) => `<li>${this.rich(item)}</li>`, (note) => `<li class="note">${note}</li>`)}</${tag}>`;
  }
}

function chip(tone: Tone, text: string): string {
  return `<span class="chip ${tone}">${escapeHtml(text)}</span>`;
}

function statusChip(status: CouncilIssueStatus, kind: CouncilKind): string {
  return chip(COUNCIL_STATUS_TONE[status] ?? 'idle', label(councilStatusLabels(kind), status));
}

function severityChip(severity: CouncilSeverity): string {
  return chip(SEVERITY_TONE[severity] ?? 'idle', label(COUNCIL_SEVERITY_LABEL, severity));
}

function block(title: string, body: string): string {
  return body ? `<h3>${escapeHtml(title)}</h3>\n${body}\n` : '';
}

function plainBox(pen: Pen, summary: string | undefined): string {
  const body = pen.rich(summary);
  return body ? `<div class="plain"><h3>쉬운 말 요약</h3><p>${body}</p></div>\n` : '';
}

// ── 구역: 초기 플랜 ─────────────────────────────────────────────────────────

function renderAgenda(pen: Pen, input: CouncilReportInput): string {
  const agenda = pen.rich(input.agenda);
  const files = pen.each(
    list(input.pinnedFiles),
    (file) => `<li><code>${pen.plain(file)}</code></li>`,
    (note) => `<li class="note">${note}</li>`,
  );
  return (
    block('처음에 주신 안건', agenda ? `<blockquote>${agenda}</blockquote>` : '') +
    block('대상 문서', files ? `<ul>${files}</ul>` : '')
  );
}

function renderPlan(pen: Pen, input: CouncilReportInput, brief: CouncilBrief): string {
  const none = '<p class="note">적힌 내용이 없습니다.</p>';
  let html = plainBox(pen, brief.plainSummary);
  const missing = pen.bullets(brief.missingInfo);
  if (missing) {
    html += `<div class="alert"><h3>확인이 필요한 정보</h3><p>사회자가 추측으로 채우지 않고 비워 둔 내용입니다. 알려 주시면 회의가 더 정확해집니다.</p>${missing}</div>\n`;
  }
  const goal = pen.rich(brief.goal);
  html += block('목적', goal && `<p>${goal}</p>`);
  html += `<div class="compare"><div><h3>다루는 것</h3>${pen.bullets(brief.inScope) || none}</div>`;
  html += `<div><h3>다루지 않는 것</h3>${pen.bullets(brief.outOfScope) || none}</div></div>\n`;
  html += block('답해야 할 질문', pen.bullets(brief.questions, 'ol'));
  const doneWhen = pen.rich(brief.doneWhen);
  html += block('끝나는 기준', doneWhen && `<p>${doneWhen}</p>`);
  const note = pen.rich(brief.userNote);
  html += block('사용자 메모', note && `<blockquote>${note}</blockquote>`);
  const when = brief.approvedAt ? ` (${pen.plain(formatTime(brief.approvedAt))})` : '';
  html += block(
    '승인 여부',
    brief.approved
      ? `<p>${chip('ok', '승인됨')}${when}${input.council.autoApproveBrief ? ' <span class="note">자동 승인 설정에 따라 바로 진행했습니다.</span>' : ''}</p>`
      : `<p>${chip('warn', '아직 승인 전')}</p>`,
  );
  return html + renderAgenda(pen, input);
}

// ── 구역: 중간 요약 ─────────────────────────────────────────────────────────

function renderFinding(pen: Pen, council: CouncilState, finding: CouncilFinding): string {
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const position = finding.position ? ` · ${escapeHtml(label(COUNCIL_POSITION_LABEL, finding.position))}` : '';
  const head = `<b>${pen.rich(finding.title)}</b> <span class="note">${pen.people([finding.participantId])}${position}</span>`;
  if (pen.caps.finding === 0) return `<li>${head}</li>`;
  const rows = (
    [
      [field.detail, finding.detail],
      [field.evidence, finding.evidence],
      [field.suggestion, finding.suggestion],
    ] as const
  )
    .filter(([, value]) => str(value))
    .map(([name, value]) => `<dt>${name}</dt><dd>${pen.rich(value, pen.caps.finding)}</dd>`)
    .join('');
  return `<li>${head}${rows ? `<dl class="fields">${rows}</dl>` : ''}</li>`;
}

function renderFindings(pen: Pen, council: CouncilState, findings: CouncilFinding[]): string {
  if (findings.length === 0) return '';
  return `<ul class="findings">${pen.each(
    findings,
    (finding) => renderFinding(pen, council, finding),
    (note) => `<li class="note">${note}</li>`,
  )}</ul>`;
}

function renderIssueDetail(pen: Pen, council: CouncilState, issue: CouncilIssue, byId: Map<string, CouncilFinding>): string {
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const part = (name: string, body: string) => (body ? `<h4>${name}</h4>${body}` : '');
  const paragraph = (value: unknown) => {
    const body = pen.rich(value);
    return body && `<p>${body}</p>`;
  };
  let html = part('정리 결과', paragraph(issue.resolution));
  html += part('이렇게 나눈 이유', paragraph(issue.reason));
  html += part(field.suggestion, paragraph(issue.suggestion));
  const question = pen.rich(issue.question);
  if (question) {
    const whom = pen.people(issue.askWhom);
    html += part(council.kind === 'review' ? '사회자의 확인 질문' : '참석자에게 물은 질문', `<p>${question}${whom ? ` <span class="note">(답할 참석자: ${whom})</span>` : ''}</p>`);
  }
  const stances = pen.each(
    list(issue.stances),
    (stance) => {
      const amendment = pen.plain(stance.amendment) ? pen.rich(stance.amendment) : '';
      return `<li><b>${pen.people([stance.participantId])}</b> · ${escapeHtml(label(COUNCIL_STANCE_LABEL, stance.stance))}<br>${pen.rich(stance.reason)}${amendment ? `<br><span class="note">수정안:</span> ${amendment}` : ''}</li>`;
    },
    (note) => `<li class="note">${note}</li>`,
  );
  html += part('문답', stances && `<ol>${stances}</ol>`);
  const findings = list(issue.findingIds).flatMap((id) => byId.get(id) ?? []);
  html += part(`원래 ${field.item}`, renderFindings(pen, council, findings));
  return html ? `<details><summary>자세히 보기</summary><div class="detail">${html}</div></details>` : '';
}

function renderMidpoint(pen: Pen, input: CouncilReportInput): string {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const issues = list(council.issues);
  let html = plainBox(pen, council.midSummary?.plainSummary);

  if (issues.length === 0) {
    const none = noIssuesMessage(council);
    return `${html}<p class="result">${chip(none.tone, `${field.items} 0건`)} ${none.text}</p>\n`;
  }

  const discuss = council.kind === 'discuss';
  const present = STATUS_ORDER.filter((status) => issues.some((issue) => issue.status === status));
  const counts = present
    .map((status) => `<li>${statusChip(status, council.kind)} ${issues.filter((issue) => issue.status === status).length}건</li>`)
    .join('');
  html += `<h3>${field.items} ${issues.length}건</h3>\n<ul class="counts">${counts}</ul>\n`;

  const byId = new Map(list(council.findings).map((finding) => [finding.id, finding]));
  const rows = pen.each(
    issues,
    (issue) => {
      const title = pen.rich(issue.title);
      const summary = pen.rich(issue.summary);
      const detail = renderIssueDetail(pen, council, issue, byId);
      const objection = hasObjection(issue) ? ` ${chip('warn', '반대 의견 있음')}` : '';
      const parts = supportParts(council, issue);
      const who = parts
        ? [...parts, ...replyParts(issue)]
            .map((part) => `<div><span class="note">${escapeHtml(part.label)}</span> ${pen.people(part.ids)}</div>`)
            .join('')
        : pen.people(issue.raisedBy);
      // 자유 회의의 제안에는 중요도가 없다. 그 칸에는 어느 질문의 답인지를 적어 같은 질문의 선택지끼리 견주게 한다.
      const third = discuss
        ? Number.isInteger(issue.questionIndex)
          ? `질문 ${issue.questionIndex}`
          : '<span class="note">—</span>'
        : severityChip(issue.severity);
      return (
        `<tr class="issue"><td class="num">${pen.plain(issue.id)}</td><td><b>${title}</b>${summary ? `<div>${summary}</div>` : ''}</td>` +
        `<td>${third}</td><td>${statusChip(issue.status, council.kind)}${objection}</td><td>${who}</td></tr>\n` +
        (detail ? `<tr class="more"><td></td><td colspan="4">${detail}</td></tr>\n` : '')
      );
    },
    (note) => `<tr><td></td><td colspan="4" class="note">${note}</td></tr>`,
  );
  html += `<div class="scroll"><table class="issues"><thead><tr><th scope="col">번호</th><th scope="col">${field.items}</th><th scope="col">${discuss ? '질문' : '중요도'}</th><th scope="col">상태</th><th scope="col">${field.stand}</th></tr></thead><tbody>\n${rows}</tbody></table></div>\n`;

  const hints = councilStatusHints(council.kind);
  const positions = (['recommend', 'acceptable', 'against'] as const).filter((position) =>
    issues.some((issue) => supportParts(council, issue)?.some((part) => part.position === position)),
  );
  const legend =
    present.map((status) => `<dt>${statusChip(status, council.kind)}</dt><dd>${label(hints, status)}</dd>`).join('') +
    (discuss
      ? positions.map((position) => `<dt>${chip('idle', COUNCIL_POSITION_LABEL[position])}</dt><dd>${COUNCIL_POSITION_HINT[position]}</dd>`).join('') +
        (issues.some((issue) => supportParts(council, issue) && replyParts(issue).length > 0)
          ? `<dt>${chip('idle', '문답 …')}</dt><dd>${COUNCIL_REPLY_HINT}</dd>`
          : '')
      : SEVERITY_ORDER.filter((severity) => issues.some((issue) => issue.severity === severity))
          .map((severity) => `<dt>${severityChip(severity)}</dt><dd>${COUNCIL_SEVERITY_HINT[severity]}</dd>`)
          .join(''));
  html += block('표시 읽는 법', `<dl class="gloss">${legend}</dl>`);

  // 사회자가 묶는 과정에서 빠뜨린 의견을 숨기면 누락을 알아챌 길이 없다.
  const linked = new Set(issues.flatMap((issue) => list(issue.findingIds)));
  const loose = list(council.findings).filter((finding) => !linked.has(finding.id));
  if (loose.length > 0) {
    html += `<details><summary>표에 묶이지 않은 ${field.item} ${loose.length}건</summary><div class="detail">${renderFindings(pen, council, loose)}</div></details>\n`;
  }
  return html;
}

// ── 구역: 최종 요약 ─────────────────────────────────────────────────────────

function renderFinal(pen: Pen, input: CouncilReportInput, final: CouncilFinal): string {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const moreItem = (note: string) => `<li class="note">${note}</li>`;
  const issueRef = (id: string | undefined) =>
    str(id) ? ` <span class="note">(${field.items} ${pen.plain(id)})</span>` : '';

  let html = plainBox(pen, final.plainSummary);
  if (list(council.issues).length === 0) {
    const none = noIssuesMessage(council);
    html += `<p class="result">${chip(none.tone, `${field.items} 0건`)} ${none.text}</p>\n`;
  }

  const answers = pen.each(
    list(final.answers),
    (item) =>
      `<li><b>${pen.rich(item.question)}</b><br>${pen.rich(item.answer)} ${chip(
        item.confidence === 'high' ? 'ok' : item.confidence === 'low' ? 'warn' : 'info',
        label(COUNCIL_CONFIDENCE_LABEL, item.confidence),
      )}</li>`,
    moreItem,
  );
  html += block('질문별 답', answers && `<ol class="roomy">${answers}</ol>`);
  html += block('결정 사항', pen.bullets(final.decisions));

  const actions = pen.each(
    list(final.actionItems),
    (item) => {
      const text = pen.rich(item.text);
      const doneWhen = pen.rich(item.doneWhen);
      return `<li>${text}${issueRef(item.issueId)}${doneWhen ? `<br><span class="note">끝난 기준: ${doneWhen}</span>` : ''}</li>`;
    },
    moreItem,
  );
  html += block(field.actions, actions ? `<ul class="todo">${actions}</ul>` : `<p class="note">${field.noActions}</p>`);

  const decisions = pen.each(
    list(final.userDecisions),
    (item) => {
      const question = pen.rich(item.question);
      const options = pen.each(
        list(item.options),
        (option) => {
          const name = pen.rich(option.label);
          const supporters = pen.people(option.supporters);
          return `<li><b>${name}</b> <span class="note">${supporters ? `지지: ${supporters}` : '지지한 참석자 없음'}</span><br>${pen.rich(option.reason)}</li>`;
        },
        moreItem,
      );
      const advice = pen.rich(item.recommendation);
      return `<div class="decision"><p><b>${question}</b>${issueRef(item.issueId)}</p>${options ? `<ul class="roomy">${options}</ul>` : ''}${advice ? `<p class="advice"><b>사회자 권고</b> ${advice}</p>` : ''}</div>`;
    },
    (note) => `<p class="note">${note}</p>`,
  );
  html += block('직접 정하셔야 할 것', decisions || '<p class="note">직접 정하셔야 할 것은 없습니다.</p>');
  html += block('보류한 것', pen.bullets(final.parked));
  return html;
}

// ── 문서 머리 · 꼬리 ────────────────────────────────────────────────────────

interface StepView {
  doneCount: number;
  current: number;
  stopped: boolean;
}

// 오류 · 중단은 단계 번호를 갖지 않는다(councilStepIndex가 -1). 어디서 멈췄는지는 사용자가 가장
// 궁금해하는 정보라서 기록에서, 기록도 없으면 남은 자료에서 거꾸로 짚는다.
function lastKnownStep(council: CouncilState): number {
  const log = list(council.log);
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const index = councilStepIndex(log[i].phase);
    if (index >= 0 && index < COUNCIL_STEPS.length) return index;
  }
  if (list(council.issues).length > 0 || council.midSummary) return 3;
  if (list(council.findings).length > 0) return 2;
  return council.brief?.approved ? 1 : 0;
}

function stepView(council: CouncilState, pastCheckpoint?: ReportCheckpoint): StepView {
  if (pastCheckpoint) return { doneCount: pastCheckpoint === 'plan' ? 1 : 3, current: -1, stopped: false };
  if (council.phase === 'error' || council.phase === 'aborted') {
    const index = lastKnownStep(council);
    return { doneCount: index, current: index, stopped: true };
  }
  const index = councilStepIndex(council.phase);
  return { doneCount: Math.max(index, 0), current: index < COUNCIL_STEPS.length ? index : -1, stopped: false };
}

function renderSteps(council: CouncilState, view: StepView): string {
  const items = COUNCIL_STEPS.map((step, index) => {
    const skipped =
      step.key === 'discuss' &&
      index < view.doneCount &&
      !list(council.issues).some((issue) => list(issue.stances).length > 0);
    const [cls, note] =
      index === view.current
        ? view.stopped
          ? ['stop', '여기서 멈춤']
          : ['now', '지금']
        : skipped
          ? ['', '건너뜀']
          : index < view.doneCount
            ? ['past', '끝남']
            : ['', '예정'];
    return `<li${cls ? ` class="${cls}"` : ''}${cls === 'now' ? ' aria-current="step"' : ''}><b>${index + 1}. ${step.label}</b> <small>${step.who} · ${note}</small></li>`;
  });
  return `<ol class="stages" aria-label="회의 단계">${items.join('')}</ol>\n`;
}

/** 사본의 시점이 이미 지난 상태인지. 지났으면 지금 상태 띠가 사본 내용과 어긋난다. */
function isPastCheckpoint(council: CouncilState, upTo?: ReportCheckpoint): boolean {
  if (!upTo || upTo === 'final') return false;
  const { phase } = council;
  const index = phase === 'error' || phase === 'aborted' ? lastKnownStep(council) : councilStepIndex(phase);
  return index > (upTo === 'plan' ? 0 : 3);
}

/** 회의를 시작할 때 사용자가 고른 모델 조합과 추론 강도를 한 줄로. 그 기록이 없는 예전 회의에서는 빈 글자다. */
function lineupLine(council: CouncilState): string {
  const lineup = council.lineup;
  if (!lineup) return '';
  return `모델 조합 ${str(lineup.presetLabel)} · 추론 강도 ${str(lineup.effortLabel)} — ${councilLineupText(council)}`;
}

/** 고른 대로 맞추지 못한 것(그 모델이 받지 않는 강도 등). 조용히 바뀐 채 넘어가지 않게 눈에 띄는 상자로 적는다. */
function renderLineupNotes(pen: Pen, lineup: CouncilLineup): string {
  const notes = pen.bullets(list(lineup.notes));
  return notes ? `<div class="alert"><h3>고른 대로 맞추지 못한 것</h3>${notes}</div>\n` : '';
}

function renderParticipants(pen: Pen, council: CouncilState, showSummary: boolean): string {
  const lineup = council.lineup;
  // 시작할 때 모델 · 추론 강도를 고른 회의는 빈 값도 "그 도구의 기본값"을 고른 것이라 그렇게 적는다.
  // 그 기록이 없는 예전 회의는 따로 정한 값만 적는다(빈 칸은 그때의 설정값이라 지금은 알 수 없다).
  const tool = (agentId: AgentId, model?: string, effort?: string) =>
    lineup
      ? `${pen.plain(label(AGENT_LABEL, agentId))} · ${pen.plain(councilSeatText({ model, effort }))}`
      : [pen.plain(label(AGENT_LABEL, agentId)), pen.plain(model), pen.plain(effort)].filter(Boolean).join(' · ');
  const rows = pen.each(
    list(council.participants),
    (p) => {
      const state = participantStatus(p.status);
      const notes = [
        showSummary ? pen.rich(council.participantSummaries?.[p.id]) : '',
        str(p.error) ? `오류: ${pen.plain(p.error)}` : '',
      ].filter(Boolean);
      return `<tr><td><b>${pen.plain(p.label) || pen.plain(p.id)}</b></td><td>${tool(p.agentId, p.modelOverride, p.effortOverride)}</td><td>${pen.rich(p.lens)}</td><td>${chip(state.tone, state.label)}</td><td>${notes.join('<br>')}</td></tr>\n`;
    },
    (note) => `<tr><td colspan="5" class="note">${note}</td></tr>`,
  );
  const m = council.moderator;
  const moderator = m
    ? `<tr><td><b>사회자</b></td><td>${tool(m.agentId, m.modelOverride, m.effortOverride)}</td><td>회의 진행과 정리</td><td></td><td></td></tr>\n`
    : '';
  if (!rows && !moderator) return '';
  const chosen = lineup
    ? `<p>모델 조합 <b>${pen.plain(lineup.presetLabel)}</b> · 추론 강도 <b>${pen.plain(lineup.effortLabel)}</b> <span class="note">회의를 시작할 때 고른 값입니다. 자리마다 실제로 쓴 모델과 강도는 아래 표에 있습니다.</span></p>\n${renderLineupNotes(pen, lineup)}`
    : '';
  return `<section>\n<h2>참석자</h2>\n${chosen}<div class="scroll"><table><thead><tr><th scope="col">이름</th><th scope="col">도구 · 모델 · 추론 강도</th><th scope="col">맡은 관점</th><th scope="col">상태</th><th scope="col">한 줄 총평</th></tr></thead><tbody>\n${moderator}${rows}</tbody></table></div>\n</section>\n`;
}

function renderFooter(pen: Pen, input: CouncilReportInput, generatedAt: string): string {
  const stats = input.council.stats;
  const facts: string[] = [];
  if (stats) {
    facts.push(`AI 호출 ${formatNumber(stats.calls)}번`);
    facts.push(`토큰(AI가 읽고 쓴 글의 양) ${formatNumber(stats.totalTokens)}`);
    if (stats.durationMs > 0) facts.push(`걸린 시간 ${formatDuration(stats.durationMs)}`);
    if (stats.costUsd > 0) facts.push(`CLI가 보고한 환산 비용 약 $${stats.costUsd.toFixed(2)}`);
  }
  return `<footer>
<p>${facts.join(' · ')}</p>
<p>문서를 만든 시각 ${pen.plain(formatTime(generatedAt))} · 세션 <code>${pen.plain(input.sessionId)}</code> · 프로젝트 <code>${pen.plain(input.projectPath)}</code></p>
</footer>\n`;
}

// ── 스타일 ──────────────────────────────────────────────────────────────────

// Orca 토큰은 읽기만 하고 --r-* 이름으로 받아 쓴다. 토큰 이름을 다시 정의하면 채팅의 테마를 덮어쓴다.
const BASE_CSS = `
html, body { margin: 0; }
body {
  --r-bg: var(--background, #ffffff); --r-fg: var(--foreground, #171717);
  --r-muted: var(--muted, #f5f5f5); --r-dim: var(--muted-foreground, #666666);
  --r-line: var(--border, #e5e5e5); --r-pop: var(--popover, #ffffff); --r-pop-fg: var(--popover-foreground, #171717);
  --r-key: var(--primary, #171717); --r-key-fg: var(--primary-foreground, #fafafa);
  --r-round: var(--radius, 8px);
  --r-ok: #16a34a; --r-warn: #d97706; --r-bad: #dc2626; --r-info: #2563eb; --r-idle: #808080;
  position: relative;
  background: var(--r-bg); color: var(--r-fg);
  font-family: var(--font-sans, system-ui, "Segoe UI", "Malgun Gothic", sans-serif);
  font-size: 14px; line-height: 1.65; word-break: keep-all; overflow-wrap: anywhere;
}
h1 { font-size: 21px; line-height: 1.3; margin: 0 0 4px; letter-spacing: -0.01em; }
h2, summary.sec { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; }
h2 { margin: 30px 0 10px; }
h3 { font-size: 14px; margin: 20px 0 6px; }
h4 { font-size: 12.5px; margin: 12px 0 2px; color: var(--r-dim); }
p { margin: 0 0 10px; }
ul, ol { margin: 0 0 10px; padding-left: 20px; }
li { margin: 4px 0; }
.roomy > li { margin: 10px 0; }
blockquote { margin: 0 0 10px; padding: 2px 0 2px 12px; border-left: 3px solid var(--r-line); }
code { font-family: var(--font-mono, ui-monospace, Consolas, monospace); font-size: 12.5px; background: var(--r-muted); color: var(--r-fg); padding: 1px 5px; border-radius: 4px; }
.lead, .note, footer { color: var(--r-dim); }
.note { font-size: 12.5px; font-weight: 400; }
.stages { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 16px; padding: 0; list-style: none; font-size: 12.5px; }
.stages li { margin: 0; padding: 4px 11px; border-radius: 999px; border: 1px solid var(--r-line); color: var(--r-dim); }
.stages b { font-weight: 600; }
.stages small { font-size: 11.5px; }
.stages .past { color: var(--r-fg); }
.stages .now { background: var(--r-key); color: var(--r-key-fg); border-color: transparent; }
.stages .stop { color: var(--r-fg); border-color: var(--r-bad); }
.plain, .status { background: var(--r-muted); color: var(--r-fg); border-radius: var(--r-round); padding: 16px 18px; margin: 0 0 14px; }
.plain h3 { margin: 0 0 6px; font-size: 13px; color: var(--r-dim); }
.plain p, .status p, .alert > :last-child { margin-bottom: 0; }
.status { border-left: 4px solid var(--r-idle); }
.status b { font-size: 15px; }
.status.ok { border-left-color: var(--r-ok); } .status.warn { border-left-color: var(--r-warn); }
.status.bad { border-left-color: var(--r-bad); } .status.info { border-left-color: var(--r-info); }
.alert, .decision { border: 1px solid var(--r-line); border-radius: var(--r-round); padding: 14px 16px; margin: 0 0 12px; }
.alert { border-color: var(--r-warn); }
.alert h3 { margin-top: 0; }
.decision > :last-child { margin-bottom: 0; }
.advice { border-top: 1px dashed var(--r-line); padding-top: 8px; }
.compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin: 14px 0; }
.compare > div { border: 1px solid var(--r-line); border-radius: var(--r-round); padding: 12px 14px; }
.compare h3 { margin-top: 0; }
.compare ul { margin-bottom: 0; }
.counts { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 0; list-style: none; font-size: 13px; }
.counts li { margin: 0; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
table.issues { min-width: 600px; }
th, td { text-align: left; vertical-align: top; padding: 9px 10px; border-bottom: 1px solid var(--r-line); }
th { font-size: 12px; font-weight: 600; color: var(--r-dim); white-space: nowrap; }
td.num { color: var(--r-dim); white-space: nowrap; }
tr.issue:has(+ tr.more) > td { border-bottom: 0; padding-bottom: 2px; }
tr.more > td { padding-top: 0; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 1px 9px 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 400; white-space: nowrap; border: 1px solid var(--r-line); }
.chip::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--r-idle); }
.chip.ok::before { background: var(--r-ok); } .chip.warn::before { background: var(--r-warn); }
.chip.bad::before { background: var(--r-bad); } .chip.info::before { background: var(--r-info); }
summary { cursor: pointer; }
summary:focus-visible { outline: 2px solid var(--r-info); outline-offset: 2px; }
td summary { font-size: 12.5px; color: var(--r-dim); }
.detail { padding: 2px 0 8px 14px; }
.detail p, .detail ul, .detail ol { margin-bottom: 6px; }
details.past { border-top: 1px solid var(--r-line); padding: 12px 0; }
details.past[open] > summary { margin-bottom: 12px; }
.first { margin-top: 24px; margin-bottom: 26px; }
dl.fields, dl.gloss { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 4px 0 10px; font-size: 13px; }
dl.gloss { gap: 6px 14px; }
dl.fields dt { color: var(--r-dim); }
dl.gloss dt { font-weight: 600; }
dd { margin: 0; }
dl.gloss dd { color: var(--r-dim); }
.todo { list-style: none; padding-left: 0; }
.todo li { padding-left: 22px; margin: 8px 0; }
.todo li:not(.note)::before { content: ""; display: inline-block; box-sizing: border-box; width: 13px; height: 13px; margin: 0 9px 0 -22px; vertical-align: -1px; border: 1.5px solid var(--r-dim); border-radius: 3px; }
footer { border-top: 1px solid var(--r-line); margin-top: 30px; padding-top: 12px; font-size: 12.5px; }
footer p { margin-bottom: 4px; }
.term { position: relative; border-bottom: 1px dashed currentColor; cursor: help; outline: none; }
.term:focus { border-bottom-style: solid; }
.term:hover::after, .term:focus::after {
  content: attr(data-tip); position: absolute; left: 0; top: calc(100% + 6px); z-index: 5;
  box-sizing: border-box; width: max-content; max-width: min(300px, 72vw); padding: 8px 10px; border-radius: 6px;
  background: var(--r-pop); color: var(--r-pop-fg); border: 1px solid var(--r-line); box-shadow: 0 6px 18px rgba(0, 0, 0, .16);
  font-size: 12.5px; line-height: 1.5; font-weight: 400; text-align: left; white-space: normal;
}
/* 표 안이나 오른쪽 끝의 말풍선이 잘리지 않도록, 지원하는 브라우저에서는 본문 전체를 기준으로 자리를 잡는다. */
@supports (position-area: bottom span-all) and (anchor-scope: --r-term) {
  .term { position: static; anchor-name: --r-term; anchor-scope: --r-term; }
  .term:hover::after, .term:focus::after {
    left: auto; top: auto; margin: 6px 0; position-anchor: --r-term; position-area: bottom span-all; position-try-fallbacks: flip-block;
  }
}
@media (max-width: 520px) { dl.gloss, dl.fields { grid-template-columns: 1fr; } dl.gloss dd, dl.fields dd { margin-bottom: 6px; } }
`;

const STANDALONE_CSS = `
html { color-scheme: light dark; }
body { max-width: 880px; margin: 0 auto; padding: 32px 20px 56px; }
@media (prefers-color-scheme: dark) {
  body {
    --r-bg: #161616; --r-fg: #ededed; --r-muted: #232323; --r-dim: #a3a3a3; --r-line: #383838;
    --r-pop: #262626; --r-pop-fg: #ededed; --r-key: #ededed; --r-key-fg: #161616;
    --r-ok: #22c55e; --r-warn: #f59e0b; --r-bad: #f87171; --r-info: #60a5fa; --r-idle: #8a8a8a;
  }
}
`;

// ── 문서 조립 ───────────────────────────────────────────────────────────────

function renderDocument(
  input: CouncilReportInput,
  opts: RenderCouncilReportOptions,
  generatedAt: string,
  caps: Caps,
): string {
  const { council } = input;
  const standalone = opts.variant !== 'embed';
  const names = buildNames(council);
  const checkpoints = reachedCheckpoints(council, opts.upTo);

  const glossaryOf: Record<ReportCheckpoint, GlossaryEntry[] | undefined> = {
    plan: council.brief?.glossary,
    midpoint: council.midSummary?.glossary,
    final: council.final?.glossary,
  };
  const shared = checkpoints.map((key) => glossaryOf[key]);
  const glossary = mergeGlossary(councilBuiltinGlossary(council.kind), ...shared);
  // 같은 용어를 단계마다 다르게 풀었다면 그 구역에서는 그 구역의 풀이가 맞다.
  const penFor = (key?: ReportCheckpoint) =>
    new Pen(caps, names, compileTerms(key ? mergeGlossary(glossary, glossaryOf[key]) : glossary));
  const bare = new Pen(caps, names);

  const drawSection = (key: ReportCheckpoint): string => {
    const pen = penFor(key);
    if (key === 'plan') return council.brief ? renderPlan(pen, input, council.brief) : '';
    if (key === 'midpoint') return renderMidpoint(pen, input);
    return council.final ? renderFinal(pen, input, council.final) : '';
  };
  const sections = [...checkpoints]
    .reverse()
    .map((key, index) =>
      index === 0
        ? `<section class="first">\n<h2>${CHECKPOINT_LABEL[key]}</h2>\n${drawSection(key)}</section>\n`
        : `<details class="past"><summary class="sec">${CHECKPOINT_LABEL[key]} <span class="note">앞 단계 문서 · 눌러서 펼치기</span></summary>\n${drawSection(key)}</details>\n`,
    )
    .join('');

  const past = isPastCheckpoint(council, opts.upTo);
  const status: StatusText =
    past && opts.upTo
      ? {
          tone: 'idle',
          title: `${CHECKPOINT_LABEL[opts.upTo]} 시점의 사본입니다`,
          detail: '이후에 진행된 내용은 최신 보고서에서 볼 수 있습니다.',
        }
      : describeStatus(council);

  const title = str(input.title) || '제목 없는 회의';
  const refresh =
    standalone && Number.isFinite(opts.autoRefreshSec) && (opts.autoRefreshSec ?? 0) > 0
      ? Math.max(1, Math.round(opts.autoRefreshSec ?? 0))
      : 0;

  // 이스케이프가 1차 방어선이고, 단독 문서에서는 스크립트와 외부 요청을 통째로 막아 한 겹 더 둔다.
  // embed에는 넣지 않는다. Orca가 문서에 끼워 넣는 것까지 막을 수 있다.
  const head = standalone
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">\n${refresh ? `<meta http-equiv="refresh" content="${refresh}">\n` : ''}`
    : '';

  const glossaryRows = bare.each(
    // 도구 낱말보다 이번 회의에서 나온 낱말을 찾는 일이 많아 앞에 둔다.
    mergeGlossary(...shared, glossary),
    (entry) => `<dt>${bare.plain(entry.term)}</dt><dd>${bare.rich(entry.plain)}</dd>`,
    (note) => `<dt></dt><dd>${note}</dd>`,
  );

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}<title>${bare.plain(title)}</title>
<style>${BASE_CSS}${standalone ? STANDALONE_CSS : ''}</style>
</head>
<body>
<header>
<h1>${bare.plain(title)}</h1>
<p class="lead"><b>${escapeHtml(label(COUNCIL_KIND_LABEL, council.kind))}</b> — ${escapeHtml(label(COUNCIL_KIND_HINT, council.kind))}</p>
${lineupLine(council) ? `<p class="note">${bare.plain(lineupLine(council))}</p>\n` : ''}${renderSteps(council, stepView(council, past ? opts.upTo : undefined))}<div class="status ${status.tone}"><b>${escapeHtml(status.title)}</b><p>${bare.rich(status.detail)}</p></div>
${refresh ? `<p class="note">진행 중 — ${refresh}초마다 새로고침</p>\n` : ''}${caps === FULL ? '' : '<p class="note">내용이 너무 길어 원래 의견 전문 등 일부를 줄였습니다. 전체 내용은 단독 보고서 파일에서 볼 수 있습니다.</p>\n'}</header>
<main>
${sections || `<section class="first">\n${renderAgenda(penFor(), input)}</section>\n`}${renderParticipants(penFor(), council, opts.upTo !== 'plan')}<section>
<h2>용어 풀이</h2>
<dl class="gloss">${glossaryRows}</dl>
</section>
</main>
${renderFooter(bare, input, generatedAt)}</body>
</html>
`;
}

export function renderCouncilReport(input: CouncilReportInput, opts: RenderCouncilReportOptions = {}): string {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  if (opts.variant !== 'embed') return renderDocument(input, opts, generatedAt, FULL);
  let html = '';
  for (const caps of SHRINK_STEPS) {
    html = renderDocument(input, opts, generatedAt, caps);
    // 한글은 한 글자가 3바이트라 글자 수로 재면 한도를 크게 넘긴다.
    if (Buffer.byteLength(html, 'utf8') <= EMBED_LIMIT_BYTES) break;
  }
  return html;
}

// ── 마크다운 ────────────────────────────────────────────────────────────────

// 줄바꿈을 남기면 AI가 쓴 글이 제목이나 목록으로 둔갑해 문서 구조가 깨진다.
function md(value: unknown): string {
  return str(value)
    .replace(/\s+/g, ' ')
    .replace(/<(?=[A-Za-z/!?])/g, '&lt;');
}

function mdCell(value: unknown): string {
  return md(value).replace(/\|/g, '\\|');
}

export function renderCouncilMarkdown(input: CouncilReportInput): string {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const names = buildNames(council);
  const people = (ids: string[] | undefined) => list(ids).map((id) => md(names.get(id) ?? id)).join(', ');
  const out: string[] = [];
  const section = (title: string, lines: string[]) => {
    if (lines.length > 0) out.push(`${title}\n\n${lines.join('\n')}`);
  };
  const bullets = (items: string[] | undefined) =>
    list(items)
      .filter((item) => str(item))
      .map((item) => `- ${md(item)}`);

  const status = describeStatus(council);
  out.push(`# ${md(input.title) || '제목 없는 회의'}`);
  out.push(
    [
      `- 종류: ${label(COUNCIL_KIND_LABEL, council.kind)}`,
      `- 상태: ${label(COUNCIL_PHASE_LABEL, council.phase)} — ${md(status.title)}. ${md(status.detail)}`,
      ...(lineupLine(council) ? [`- 모델: ${md(lineupLine(council))}`] : []),
      ...list(council.lineup?.notes).map((note) => `- 알림: ${md(note)}`),
    ].join('\n'),
  );

  const latest = (
    [
      ['final', council.final?.plainSummary],
      ['midpoint', council.midSummary?.plainSummary],
      ['plan', council.brief?.plainSummary],
    ] as const
  ).find(([, text]) => str(text));
  if (latest) section(`## 쉬운 말 요약 (${CHECKPOINT_LABEL[latest[0]]})`, str(latest[1]).split('\n').map((line) => `> ${md(line)}`));

  const { brief, final } = council;
  if (brief) {
    out.push(`## 목적서 (${brief.approved ? '승인됨' : '아직 승인 전'})`);
    if (str(brief.goal)) out.push(`**목적**: ${md(brief.goal)}`);
    section('**다루는 것**', bullets(brief.inScope));
    section('**다루지 않는 것**', bullets(brief.outOfScope));
    section('**답해야 할 질문**', list(brief.questions).map((question, index) => `${index + 1}. ${md(question)}`));
    if (str(brief.doneWhen)) out.push(`**끝나는 기준**: ${md(brief.doneWhen)}`);
    section('**확인이 필요한 정보**', bullets(brief.missingInfo));
    if (str(brief.userNote)) out.push(`**사용자 메모**: ${md(brief.userNote)}`);
  } else if (str(input.agenda)) {
    out.push(`**안건**: ${md(input.agenda)}`);
  }

  const issues = list(council.issues);
  if (issues.length > 0) {
    const discuss = council.kind === 'discuss';
    const statusLabels = councilStatusLabels(council.kind);
    const who = (issue: CouncilIssue) => {
      const parts = supportParts(council, issue);
      return parts
        ? [...parts, ...replyParts(issue)].map((part) => `${part.label}: ${people(part.ids)}`).join(' / ')
        : people(issue.raisedBy);
    };
    const third = (issue: CouncilIssue) =>
      discuss
        ? Number.isInteger(issue.questionIndex)
          ? `질문 ${issue.questionIndex}`
          : '—'
        : label(COUNCIL_SEVERITY_LABEL, issue.severity);
    section(`## ${field.items} ${issues.length}건`, [
      `| 번호 | ${field.items} | ${discuss ? '질문' : '중요도'} | 상태 | ${field.stand} |`,
      '| --- | --- | --- | --- | --- |',
      ...issues.map(
        (issue) =>
          `| ${mdCell(issue.id)} | ${mdCell(issue.title)} | ${mdCell(third(issue))} | ${mdCell(label(statusLabels, issue.status))}${hasObjection(issue) ? ' (반대 의견 있음)' : ''} | ${mdCell(who(issue))} |`,
      ),
    ]);
  } else if (council.midSummary || final) {
    section(`## ${field.items} 0건`, [noIssuesMessage(council).text]);
  }

  if (final) {
    out.push('## 최종 결과');
    section(
      '### 질문별 답',
      list(final.answers).map(
        (item) => `- **${md(item.question)}** ${md(item.answer)} (${label(COUNCIL_CONFIDENCE_LABEL, item.confidence)})`,
      ),
    );
    section('### 결정 사항', bullets(final.decisions));
    section(
      `### ${field.actions}`,
      list(final.actionItems).map(
        (item) =>
          `- [ ] ${md(item.text)}${str(item.issueId) ? ` (${field.items} ${md(item.issueId)})` : ''}${str(item.doneWhen) ? ` — 끝난 기준: ${md(item.doneWhen)}` : ''}`,
      ),
    );
    section(
      '### 직접 정하셔야 할 것',
      list(final.userDecisions).flatMap((item) => [
        `- **${md(item.question)}**${str(item.issueId) ? ` (${field.items} ${md(item.issueId)})` : ''}`,
        ...list(item.options).map(
          (option) => `  - ${md(option.label)} (지지: ${people(option.supporters) || '없음'}) — ${md(option.reason)}`,
        ),
        ...(str(item.recommendation) ? [`  - 사회자 권고: ${md(item.recommendation)}`] : []),
      ]),
    );
    section('### 보류한 것', bullets(final.parked));
  }

  section(
    '## 참석자',
    list(council.participants).map((p) => {
      const summary = md(council.participantSummaries?.[p.id]);
      const state = md(participantStatus(p.status).label);
      return `- ${md(p.label) || md(p.id)} (${label(AGENT_LABEL, p.agentId)}) · 관점: ${md(p.lens)} · ${state}${str(p.error) ? ` · 오류: ${md(p.error)}` : ''}${summary ? ` — ${summary}` : ''}`;
    }),
  );
  return `${out.join('\n\n')}\n`;
}
