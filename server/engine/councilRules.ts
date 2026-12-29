import type {
  CouncilBrief,
  CouncilFinal,
  CouncilFinding,
  CouncilIssue,
  CouncilIssueStatus,
  CouncilKind,
  CouncilLimits,
  CouncilParticipant,
  CouncilPosition,
  CouncilSeverity,
  CouncilStance,
  CouncilUserDecision,
  GlossaryEntry,
} from '../../shared/types.js';
import { COUNCIL_STATUS_LABEL, councilStatusLabels } from '../../shared/councilLabels.js';

// 회의의 "규칙" 부분. AI가 낸 답을 그대로 믿지 않고 여기서 다듬고 판정한다.
// 진행 여부 · 쟁점 상태 · 종료를 AI의 말이 아니라 이 파일의 규칙이 정하기 때문에
// 회의가 스스로 길어지거나 주제를 넓힐 수 없다. 파일 · 네트워크 · 시계에 의존하지 않는 순수 함수만 둔다.

type Raw = Record<string, unknown>;

export function isRecord(value: unknown): value is Raw {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function cleanText(value: unknown, max: number): string {
  let text = '';
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
  text = text.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  if (text.length > max) text = `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
  return text;
}

export function cleanList(value: unknown, maxItems: number, maxLen: number): string[] {
  const source: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string' && value.trim()
      ? value.split(/\r?\n/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    // 글머리 기호까지 붙여 답하는 경우가 흔해 떼어 낸다.
    const raw = isRecord(item)
      ? Object.values(item)
          .filter((v) => typeof v === 'string')
          .join(' — ')
      : item;
    const text = cleanText(raw, maxLen + 8)
      .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
      .trim();
    const clipped = cleanText(text, maxLen);
    if (!clipped) continue;
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clipped);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function cleanGlossary(value: unknown, maxItems = 12): GlossaryEntry[] {
  if (!Array.isArray(value)) return [];
  const out: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) continue;
    const term = cleanText(item.term ?? item.word ?? item.name, 40);
    const plain = cleanText(item.plain ?? item.meaning ?? item.definition ?? item.description, 220);
    if (!term || !plain) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ term, plain });
    if (out.length >= maxItems) break;
  }
  return out;
}

// ── 참석자 번호를 이름으로 ───────────────────────────────────────────────────

type Named = Pick<CouncilParticipant, 'id' | 'label'>;

const ID_BEFORE = '(?<![A-Za-z0-9_-])';
// 뒤에 '-f2'가 붙으면 의견 번호(p1-f2)이고, 글자가 이어지면 다른 낱말이다.
const ID_AFTER = '(?![A-Za-z0-9_]|-[A-Za-z0-9])';
/** [끝소리에 받침이 있을 때, 없을 때] */
const PARTICLES: Record<string, [string, string]> = {
  은: ['은', '는'],
  는: ['은', '는'],
  이: ['이', '가'],
  가: ['이', '가'],
  을: ['을', '를'],
  를: ['을', '를'],
  과: ['과', '와'],
  와: ['과', '와'],
  으로: ['으로', '로'],
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function endsWithBatchim(word: string): boolean {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  // 한글이 아닌 이름은 한국어로 읽을 때를 어림한다(엘 · 엠 · 엔, 영 · 일 · 삼 · 육 · 칠 · 팔). 틀려도 뜻은 통한다.
  return /[lmnLMN013678]/.test(last);
}

/**
 * 사회자가 글에 적은 참석자 번호(p1, p2 …)를 이름으로 바꾼다.
 * 번호는 사회자와 프로그램이 주고받는 표기라, 사용자가 읽는 글에 남으면 "p3가 총평에서 제시"처럼 누구인지 알 수 없는 문장이 된다.
 * 실제 회의 5건 가운데 4건에서 이런 문장이 나왔고, 프롬프트로 막아도 샐 수 있어 저장할 때 한 번 더 거른다.
 * 의견 번호(p1-f2)나 다른 낱말의 일부는 건드리지 않는다. 대문자 P1은 우선순위 표기로 흔히 쓰여 바꾸지 않는다.
 */
export function nameParticipants(text: string, participants: Named[]): string {
  if (!text || participants.length === 0) return text;
  const labelOf = new Map(participants.map((p) => [p.id, p.label]));
  let out = text;
  for (const p of participants) {
    const id = escapeRegExp(p.id);
    const label = escapeRegExp(p.label);
    // 번호와 이름을 함께 적은 "p3(Codex)" · "Codex(p3)"는 먼저 번호 하나로 줄인다. 그대로 바꾸면 "Codex(Codex)"가 된다.
    out = out
      .replace(new RegExp(`${ID_BEFORE}${id}\\s*\\(\\s*${label}\\s*\\)`, 'g'), p.id)
      .replace(new RegExp(`${label}\\s*\\(\\s*${id}\\s*\\)`, 'g'), p.id);
  }
  return out.replace(
    new RegExp(`${ID_BEFORE}(p\\d+)${ID_AFTER}(?:(으로|[은는이가을를과와])(?=[\\s,.·)\\]]|$))?`, 'g'),
    (match: string, id: string, particle: string | undefined) => {
      const label = labelOf.get(id);
      if (!label) return match;
      // 번호(피원)와 이름(클로드 코드)은 끝소리가 달라, 붙어 있던 조사가 어긋날 수 있다.
      return particle ? `${label}${PARTICLES[particle][endsWithBatchim(label) ? 0 : 1]}` : label;
    }
  );
}

// ── JSON 찾기 ────────────────────────────────────────────────────────────────

function tryParseRecord(text: string): Raw | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** start 위치의 '{'에 짝이 맞는 '}'까지 잘라 낸다. 문자열 안의 중괄호는 세지 않는다. */
function sliceBalanced(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * CLI마다 구조화 출력 지원이 달라서(전용 칸 / 본문 / 코드 블록 안) 여러 모양을 받아 준다.
 * 설명 문장이 앞뒤에 붙어도 가장 큰 JSON 객체를 골라낸다.
 */
export function extractJsonObject(structured: unknown, rawText: string): Raw | null {
  if (isRecord(structured)) return structured;
  if (typeof structured === 'string') {
    const fromStructured = tryParseRecord(structured.trim());
    if (fromStructured) return fromStructured;
  }
  const text = (rawText ?? '').trim();
  if (!text) return null;

  const direct = tryParseRecord(text);
  if (direct) return direct;

  for (const match of text.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) {
    const fenced = tryParseRecord(match[1].trim());
    if (fenced) return fenced;
  }

  let best: Raw | null = null;
  let bestLength = 0;
  let scanned = 0;
  for (let i = text.indexOf('{'); i !== -1 && scanned < 80; i = text.indexOf('{', i + 1)) {
    scanned += 1;
    const chunk = sliceBalanced(text, i);
    if (!chunk || chunk.length <= bestLength) continue;
    const parsed = tryParseRecord(chunk);
    if (parsed) {
      best = parsed;
      bestLength = chunk.length;
    }
  }
  return best;
}

// ── 목적서 ───────────────────────────────────────────────────────────────────

function defaultQuestion(kind: CouncilKind): string {
  return kind === 'review'
    ? '안건에서 요청한 점검 결과, 고쳐야 할 문제가 있는가?'
    : '안건에 대해 지금 가장 나은 방안은 무엇인가?';
}

export function normalizeBrief(raw: Raw | null, agenda: string, kind: CouncilKind): CouncilBrief {
  const goal = cleanText(raw?.goal, 300) || cleanText(agenda, 300);
  const questions = cleanList(raw?.questions, 5, 240);
  return {
    plainSummary: cleanText(raw?.plainSummary ?? raw?.plain_summary, 700) || goal,
    goal,
    inScope: cleanList(raw?.inScope ?? raw?.in_scope, 8, 220),
    outOfScope: cleanList(raw?.outOfScope ?? raw?.out_of_scope, 8, 220),
    questions: questions.length > 0 ? questions : [defaultQuestion(kind)],
    doneWhen: cleanText(raw?.doneWhen ?? raw?.done_when, 300),
    missingInfo: cleanList(raw?.missingInfo ?? raw?.missing_info, 5, 240),
    glossary: cleanGlossary(raw?.glossary, 12),
    approved: false,
  };
}

/** 사회자가 목적서를 쓰지 못했을 때 쓰는 최소한의 목적서. 범위를 넓히지 않도록 안건을 그대로 옮긴다. */
export function buildFallbackBrief(agenda: string, pinnedFiles: string[], kind: CouncilKind): CouncilBrief {
  return {
    plainSummary:
      '사회자가 목적서를 쓰지 못해 안건을 그대로 옮겼습니다. 아래 범위와 질문이 맞는지 직접 확인하고 고쳐 주세요.',
    goal: cleanText(agenda, 300),
    inScope: pinnedFiles.length > 0 ? pinnedFiles.slice(0, 8).map((f) => `문서: ${f}`) : ['안건에 적힌 내용'],
    outOfScope: ['안건에 없는 새 설계 · 새 계획'],
    questions: [defaultQuestion(kind)],
    doneWhen: '위 질문에 답이 나오면 끝냅니다.',
    missingInfo: [],
    glossary: [],
    approved: false,
  };
}

export interface BriefEdits {
  goal?: string;
  inScope?: string[];
  outOfScope?: string[];
  questions?: string[];
  doneWhen?: string;
}

/** 사용자가 확인 단계에서 고친 내용을 반영한다. 목적과 질문은 비워 둘 수 없어 빈 값이면 원래 것을 지킨다. */
export function applyBriefEdits(brief: CouncilBrief, edits: BriefEdits | undefined, kind: CouncilKind): CouncilBrief {
  if (!edits) return brief;
  const next: CouncilBrief = { ...brief };
  if (typeof edits.goal === 'string') next.goal = cleanText(edits.goal, 300) || brief.goal;
  if (Array.isArray(edits.inScope)) next.inScope = cleanList(edits.inScope, 8, 220);
  if (Array.isArray(edits.outOfScope)) next.outOfScope = cleanList(edits.outOfScope, 8, 220);
  if (Array.isArray(edits.questions)) {
    const questions = cleanList(edits.questions, 5, 240);
    next.questions = questions.length > 0 ? questions : brief.questions.length > 0 ? brief.questions : [defaultQuestion(kind)];
  }
  if (typeof edits.doneWhen === 'string') next.doneWhen = cleanText(edits.doneWhen, 300);
  return next;
}

// ── 각자 검토 결과 ───────────────────────────────────────────────────────────

const SEVERITY_RANK: Record<CouncilSeverity, number> = { blocker: 0, major: 1, minor: 2 };

export function normalizeSeverity(value: unknown, fallback: CouncilSeverity = 'major'): CouncilSeverity {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (['blocker', 'critical', '막힘', '치명', '치명적'].includes(v)) return 'blocker';
  if (['major', 'high', 'medium', '중요', '보통'].includes(v)) return 'major';
  if (['minor', 'low', 'trivial', 'nit', '사소', '경미'].includes(v)) return 'minor';
  return fallback;
}

export const NO_EVIDENCE_TEXT = '(근거를 적지 않음)';

function normalizePosition(value: unknown): CouncilPosition | null {
  const v = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (['recommend', 'recommended', 'pick', 'picked', 'choose', 'chosen', '추천', '선택', '고름'].includes(v)) return 'recommend';
  if (['acceptable', 'accept', 'alternative', 'ok', 'support', '수용', '차선', '대안', '받아들일_수_있음'].includes(v)) return 'acceptable';
  if (['against', 'oppose', 'reject', 'not_recommended', '반대', '비추천', '권하지_않음'].includes(v)) return 'against';
  return null;
}

function questionRef(value: unknown, questionCount: number): number | undefined {
  // 질문이 하나뿐이면 번호를 적지 않아도 그 질문의 답이다.
  if (questionCount <= 1) return 1;
  const match = /(\d+)/.exec(typeof value === 'number' || typeof value === 'string' ? String(value) : '');
  const index = match ? Number(match[1]) : 0;
  return index >= 1 && index <= questionCount ? index : undefined;
}

/**
 * 자유 회의의 제안마다 입장을 확정한다. 한 질문에 대한 참석자의 "선택"은 많아야 하나여야 머릿수를 셀 수 있다.
 *  - 입장을 하나도 적지 않은 답(예전 형식)은 "가장 권하는 것부터" 적는 규칙대로 질문마다 첫 제안을 선택으로 본다.
 *  - 입장을 적었는데 선택이 없으면 그대로 둔다(고르지 않겠다는 뜻을 대신 정하지 않는다).
 */
function assignPositions(findings: CouncilFinding[], declared: Array<CouncilPosition | null>): void {
  const anyDeclared = declared.some((position) => position !== null);
  const seen = new Set<number>();
  const picked = new Set<number>();
  findings.forEach((finding, index) => {
    const group = finding.questionIndex ?? 0;
    const first = !seen.has(group);
    seen.add(group);
    let position: CouncilPosition = declared[index] ?? (!anyDeclared && first ? 'recommend' : 'acceptable');
    if (position === 'recommend') {
      if (picked.has(group)) position = 'acceptable';
      picked.add(group);
    }
    finding.position = position;
  });
}

export function normalizeFindings(params: {
  raw: Raw | null;
  participantId: string;
  kind: CouncilKind;
  max: number;
  /** 목적서의 질문 수. 자유 회의에서 제안이 어느 질문의 답인지 가리는 데 쓴다. */
  questionCount?: number;
}): { overall: string; findings: CouncilFinding[]; overLimit: number } {
  const { raw, participantId, kind, max } = params;
  const questionCount = Math.max(1, Math.floor(params.questionCount ?? 1));
  const source = raw?.findings ?? raw?.proposals ?? raw?.items;
  const list = Array.isArray(source) ? source : [];
  const findings: CouncilFinding[] = [];
  const declared: Array<CouncilPosition | null> = [];
  let valid = 0;

  for (const item of list) {
    if (!isRecord(item)) continue;
    const detail = cleanText(item.detail ?? item.problem ?? item.description, 700);
    const title = cleanText(item.title ?? item.name, 120) || cleanText(detail, 60);
    if (!title && !detail) continue;
    valid += 1;
    if (findings.length >= max) continue;

    let evidence = cleanText(item.evidence ?? item.pros ?? item.basis, 500);
    const suggestion = cleanText(item.suggestion ?? item.fix ?? item.concerns ?? item.risks, 500);
    let severity: CouncilSeverity = kind === 'review' ? normalizeSeverity(item.severity) : 'major';
    if (kind === 'review' && !evidence) {
      // 근거 위치가 없는 지적은 확인할 방법이 없다. 버리지는 않되 확인 예산을 쓰지 않게 가장 낮은 중요도로 둔다.
      evidence = NO_EVIDENCE_TEXT;
      severity = 'minor';
    }
    const finding: CouncilFinding = {
      id: `${participantId}-F${findings.length + 1}`,
      participantId,
      title,
      detail,
      evidence,
      suggestion,
      severity,
    };
    if (kind === 'discuss') {
      const question = questionRef(item.question ?? item.questionIndex ?? item.question_index, questionCount);
      if (question) finding.questionIndex = question;
    }
    findings.push(finding);
    declared.push(normalizePosition(item.stance ?? item.position));
  }
  if (kind === 'discuss') assignPositions(findings, declared);

  return {
    overall: cleanText(raw?.overall ?? raw?.summary, 300),
    findings,
    overLimit: Math.max(0, valid - findings.length),
  };
}

// ── 쟁점 장부 ────────────────────────────────────────────────────────────────

type TriageCategory = 'confirmed' | 'check' | 'minor' | 'parked';

function normalizeCategory(value: unknown): TriageCategory {
  const v = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (['confirmed', 'confirm', '확인됨', '합의'].includes(v)) return 'confirmed';
  if (['minor', '경미', '사소'].includes(v)) return 'minor';
  if (['parked', 'park', 'out_of_scope', '보류', '범위_밖'].includes(v)) return 'parked';
  return 'check';
}

function findingRefs(value: unknown): string[] {
  const text = Array.isArray(value) ? value.join(' ') : typeof value === 'string' ? value : '';
  return (text.match(/p\d+-f\d+/gi) ?? []).map((id) => id.toLowerCase());
}

function worstSeverity(findings: CouncilFinding[]): CouncilSeverity {
  return findings.reduce<CouncilSeverity>(
    (worst, f) => (SEVERITY_RANK[f.severity] < SEVERITY_RANK[worst] ? f.severity : worst),
    'minor'
  );
}

function defaultCheckQuestion(kind: CouncilKind, title: string): string {
  return kind === 'review'
    ? `이 지적이 사실인지 근거 위치를 직접 확인해 주세요: ${title}`
    : `이 제안에 찬성합니까: ${title}`;
}

interface IssueDraft {
  findings: CouncilFinding[];
  title: string;
  summary: string;
  category: TriageCategory;
  question: string;
  reason: string;
  suggestion: string;
  /** 사회자의 정리에서 빠져 규칙이 따로 올린 것. 이때의 reason은 사회자가 아니라 규칙이 쓴 것이다. */
  orphan?: boolean;
}

/** 문서 검토의 장부: 같은 문제를 서로 다른 2명이 짚었으면 확인된 것으로 보고, 한 명만 짚었으면 다른 참석자에게 확인받는다. */
function problemLedger(drafts: IssueDraft[], verifierPool: string[], maxChecks: number, notes: string[]): CouncilIssue[] {
  const ordered = drafts
    .map((draft, index) => ({ draft, index, severity: worstSeverity(draft.findings) }))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.index - b.index);

  let checking = 0;
  let overBudget = 0;

  const issues: CouncilIssue[] = ordered.map(({ draft, severity }, index) => {
    const raisedBy = [...new Set(draft.findings.map((f) => f.participantId))];
    const verifiers = verifierPool.filter((id) => !raisedBy.includes(id));
    let status: CouncilIssueStatus;
    let reason = draft.reason;
    let askWhom: string[] = [];

    // '막힘' 수준을 확인 없이 '경미'로 넘기는 일은 없게 한다.
    const category: TriageCategory = draft.category === 'minor' && severity === 'blocker' ? 'check' : draft.category;

    if (category === 'parked') status = 'parked';
    else if (category === 'minor') status = 'minor';
    else if (category === 'confirmed' && raisedBy.length >= 2) status = 'confirmed';
    else if (verifiers.length === 0) {
      if (raisedBy.length >= 2) status = 'confirmed';
      else {
        status = 'unchecked';
        reason = '확인해 줄 다른 참석자가 없습니다.';
      }
    } else if (checking >= maxChecks) {
      status = 'unchecked';
      reason = `한 회의에서 확인하는 쟁점 수(${maxChecks}건)를 넘어 확인하지 못했습니다.`;
      overBudget += 1;
    } else {
      status = 'checking';
      askWhom = verifiers;
      checking += 1;
    }

    return {
      id: `I${index + 1}`,
      title: draft.title,
      summary: draft.summary,
      severity,
      status,
      raisedBy,
      findingIds: draft.findings.map((f) => f.id),
      question: status === 'checking' ? draft.question || defaultCheckQuestion('review', draft.title) : draft.question || undefined,
      askWhom,
      stances: [],
      suggestion: draft.suggestion || undefined,
      reason: reason || undefined,
    };
  });
  if (overBudget > 0) notes.push(`확인 상한을 넘은 쟁점 ${overBudget}건은 '${COUNCIL_STATUS_LABEL.unchecked}'으로 남겼습니다.`);
  return issues;
}

interface Standing {
  supporters: string[];
  pickers: string[];
  opponents: Array<{ participantId: string; reason: string }>;
}

function standingOf(findings: CouncilFinding[]): Standing {
  const supporters = [...new Set(findings.filter((f) => f.position !== 'against').map((f) => f.participantId))];
  const pickers = [...new Set(findings.filter((f) => f.position === 'recommend').map((f) => f.participantId))];
  const opponents: Standing['opponents'] = [];
  for (const f of findings) {
    // 같은 제안에 지지와 반대를 함께 적은 참석자는 지지로 센다(조건부 지지를 반대로 읽지 않는다).
    if (f.position !== 'against' || supporters.includes(f.participantId)) continue;
    if (opponents.some((o) => o.participantId === f.participantId)) continue;
    opponents.push({ participantId: f.participantId, reason: f.suggestion || f.detail });
  }
  return { supporters, pickers, opponents };
}

/** 합쳐진 제안이 답하는 질문. 참석자마다 번호를 다르게 적었으면 많은 쪽을 따르고, 아무도 적지 않았으면 0(미지정)이다. */
function questionOf(findings: CouncilFinding[]): number {
  const counts = new Map<number, number>();
  for (const f of findings) {
    if (f.questionIndex) counts.set(f.questionIndex, (counts.get(f.questionIndex) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [index, count] of counts) {
    if (count > bestCount) {
      best = index;
      bestCount = count;
    }
  }
  return best;
}

/**
 * 자유 회의의 장부. 제안마다 "누가 골랐고, 누가 받아들일 수 있다고 했고, 누가 권하지 않았는가"로 상태를 정한다.
 * 같은 선택지를 적었다는 것만으로는 지지가 아니다 — 참석자는 고르지 않는 선택지도 비교하려고 함께 적는다.
 *  - 지지한 사람이 없으면 바로 기각
 *  - 누군가 고른 제안은 아직 입장을 밝히지 않은 참석자 모두에게 찬반을 묻는다. 과반이 골랐어도 묻는다:
 *    결과는 같더라도 소수 쪽의 반대 이유와 그에 대한 답이 이 회의에서 얻으려는 것이기 때문이다.
 *  - 처음부터 권하지 않는다고 한 사람은 문답 1회차의 반대로 적어 두고 다시 묻지 않는다
 *  - 같은 질문에 고른 제안이 따로 있는데 아무도 고르지 않은 제안은 '차선'으로 적어만 둔다(문답 예산을 쓰지 않는다)
 * 사회자의 분류는 '범위 밖'만 받는다. 지지 여부는 참석자가 적은 입장으로 세므로 사회자가 대신 정할 것이 없다.
 */
function proposalLedger(params: {
  drafts: IssueDraft[];
  verifierPool: string[];
  limits: CouncilLimits;
  notes: string[];
  now: string;
}): CouncilIssue[] {
  const { drafts, verifierPool, limits, notes, now } = params;
  const maxChecks = Math.max(0, Math.floor(limits.maxDiscussIssues));
  const hardLimit = Math.max(80, Math.round(limits.maxReplyChars * 1.5));
  const entries = drafts.map((draft, index) => ({
    draft,
    index,
    question: questionOf(draft.findings),
    ...standingOf(draft.findings),
  }));

  // 범위 밖으로 보류된 제안을 고른 것은 그 질문의 선택으로 치지 않는다.
  const pickedQuestions = new Set(
    entries.filter((entry) => entry.draft.category !== 'parked' && entry.pickers.length > 0).map((entry) => entry.question)
  );

  let checking = 0;
  let overBudget = 0;
  const built = [...entries]
    // 찬반을 물을 수 있는 수가 정해져 있으므로 많이 고른 제안부터 그 예산을 쓴다.
    .sort((a, b) => b.pickers.length - a.pickers.length || b.supporters.length - a.supporters.length || a.index - b.index)
    .map((entry) => {
      const { draft, supporters, pickers, opponents } = entry;
      const opposedBy = opponents.map((o) => o.participantId);
      const verifiers = verifierPool.filter((id) => !supporters.includes(id) && !opposedBy.includes(id));
      const others = supporters.length - pickers.length;
      // 반대한 쪽이 더 많으면 지지한 쪽이 전부 유지해도 결과가 같아서 되묻지 않는다(raiserAssignments와 같은 기준).
      const willAskSupporters = limits.maxExchangesPerIssue >= 2 && opponents.length > 0 && supporters.length >= opponents.length;
      let status: CouncilIssueStatus;
      // 사회자의 분류는 '범위 밖'만 받으므로 그 이유도 그때만 싣는다. 나머지 상태의 이유는 규칙이 적는다.
      let reason = draft.category === 'parked' || draft.orphan ? draft.reason : '';
      let resolution = '';
      let askWhom: string[] = [];
      let settleNow = false;

      if (draft.category === 'parked') status = 'parked';
      else if (supporters.length === 0) {
        status = 'dropped';
        resolution = `이 제안을 지지한 참석자가 없습니다(권하지 않음 ${opponents.length}명).`;
      } else if (pickers.length === 0 && pickedQuestions.has(entry.question)) {
        const tally = `받아들일 수 있음 ${supporters.length}명${opponents.length > 0 ? ` · 권하지 않음 ${opponents.length}명` : ''}`;
        if (opponents.length > supporters.length) {
          status = 'dropped';
          resolution = `고른 참석자가 없고 권하지 않는다는 의견이 더 많습니다(${tally}).`;
        } else {
          status = 'minor';
          reason = `고른 참석자가 없습니다(${tally}).`;
        }
      } else if (verifiers.length === 0 && opponents.length === 0) {
        if (supporters.length >= 2) {
          status = 'confirmed';
          resolution =
            `의견을 낸 참석자 ${supporters.length}명이 모두 지지했습니다(고름 ${pickers.length}명` +
            `${others > 0 ? ` · 받아들일 수 있음 ${others}명` : ''}).`;
        } else {
          status = 'unchecked';
          reason = '찬반을 물어볼 다른 참석자가 없습니다.';
        }
      } else if (verifiers.length === 0 && !willAskSupporters) {
        // 모두가 이미 입장을 밝혔고 되물을 것도 없다. 부를 사람이 없으니 예산을 쓰지 않고 지금 가른다.
        status = 'checking';
        settleNow = true;
      } else if (checking >= maxChecks) {
        status = 'unchecked';
        reason = `한 회의에서 찬반을 묻는 제안 수(${maxChecks}건)를 넘어 묻지 못했습니다.`;
        overBudget += 1;
      } else {
        status = 'checking';
        askWhom = verifiers;
        checking += 1;
      }

      const issue: CouncilIssue = {
        id: '',
        title: draft.title,
        summary: draft.summary,
        severity: 'major',
        status,
        raisedBy: supporters,
        pickedBy: pickers,
        opposedBy,
        ...(entry.question ? { questionIndex: entry.question } : {}),
        findingIds: draft.findings.map((f) => f.id),
        question: status === 'checking' && !settleNow ? draft.question || defaultCheckQuestion('discuss', draft.title) : undefined,
        askWhom,
        stances: opponents.map((o) => ({
          participantId: o.participantId,
          round: 1,
          stance: 'disagree' as const,
          reason: cleanText(o.reason, hardLimit),
          createdAt: now,
        })),
        suggestion: draft.suggestion || undefined,
        resolution: resolution || undefined,
        reason: reason || undefined,
      };
      if (settleNow) {
        const outcome = resolveCheckedIssue(issue, 'discuss');
        issue.status = outcome.status;
        issue.resolution = outcome.resolution;
      }
      return { issue, entry };
    });
  if (overBudget > 0) {
    notes.push(`찬반을 묻는 상한을 넘은 제안 ${overBudget}건은 '${councilStatusLabels('discuss').unchecked}'으로 남겼습니다.`);
  }

  // 번호는 질문 순서로 매긴다(질문을 모르는 제안은 맨 뒤). 같은 질문의 선택지가 표에서 이웃해야 비교하기 쉽다.
  const issues = built
    .sort(
      (a, b) =>
        (a.entry.question || Number.MAX_SAFE_INTEGER) - (b.entry.question || Number.MAX_SAFE_INTEGER) ||
        b.entry.pickers.length - a.entry.pickers.length ||
        b.entry.supporters.length - a.entry.supporters.length ||
        a.entry.index - b.entry.index
    )
    .map(({ issue }, index) => ({ ...issue, id: `I${index + 1}` }));
  // 서로의 선택에 처음부터 반대해 문답 없이 전부 기각된 경우도 여기서 '결정 필요'로 올린다.
  const escalated = escalateDeadlock(issues);
  if (escalated.length > 0) {
    notes.push(`참석자마다 다른 제안을 고르고 서로의 선택을 권하지 않아, 가장 많이 고른 제안 ${escalated.length}건을 직접 정하실 것으로 올렸습니다.`);
  }
  return issues;
}

/**
 * 사회자의 정리(raw)를 받아 쟁점 장부를 만든다. raw가 없으면 지적 하나를 쟁점 하나로 옮긴다.
 *
 * 사회자가 정하는 것은 "어떤 지적을 합칠지"와 "분류 제안"뿐이다. 아래는 코드가 강제한다.
 *  - 지적에 없는 쟁점은 받지 않는다 / 빠뜨린 지적은 따로 올린다(조용히 사라지지 않게)
 *  - 중요도는 참석자가 매긴 값 중 가장 높은 것 (사회자가 낮춰서 확인을 건너뛰지 못하게)
 *  - '확인됨'은 서로 다른 참석자 2명 이상이 지적했을 때만
 *  - 확인하러 가는 쟁점 수는 상한까지만
 * 위 두 줄(확인됨 · 상한)은 문서 검토의 규칙이다. 자유 회의는 "같은 것을 적었다"가 지지를 뜻하지 않아
 * 상태를 정하는 규칙이 따로 있다(proposalLedger).
 */
export function buildIssueLedger(params: {
  kind: CouncilKind;
  raw: Raw | null;
  findings: CouncilFinding[];
  verifierPool: string[];
  limits: CouncilLimits;
  /** 자유 회의에서 "처음부터 권하지 않음"을 문답 기록으로 옮길 때 찍는 시각. 이 파일은 시계를 읽지 않는다. */
  now?: string;
  /** 사회자가 글에 적은 참석자 번호를 이름으로 바꾸는 데 쓴다. */
  participants?: Named[];
}): { issues: CouncilIssue[]; plainSummary: string; glossary: GlossaryEntry[]; notes: string[] } {
  const { kind, raw, findings, verifierPool, limits } = params;
  const say = (value: unknown, max: number) => nameParticipants(cleanText(value, max), params.participants ?? []);
  const byId = new Map(findings.map((f) => [f.id.toLowerCase(), f]));
  const used = new Set<string>();
  const drafts: IssueDraft[] = [];
  const notes: string[] = [];
  let invented = 0;

  const rawIssues = Array.isArray(raw?.issues) ? raw.issues : [];
  for (const item of rawIssues.slice(0, 60)) {
    if (!isRecord(item)) continue;
    const members: CouncilFinding[] = [];
    for (const ref of findingRefs(item.findingIds ?? item.finding_ids ?? item.findings)) {
      const finding = byId.get(ref);
      if (!finding || used.has(finding.id) || members.includes(finding)) continue;
      members.push(finding);
    }
    if (members.length === 0) {
      invented += 1;
      continue;
    }
    members.forEach((f) => used.add(f.id));
    drafts.push({
      findings: members,
      title: say(item.title, 120) || members[0].title,
      summary: say(item.summary, 400) || members[0].detail,
      category: normalizeCategory(item.category ?? item.status),
      question: say(item.question, 300),
      reason: say(item.reason, 240),
      suggestion: say(item.suggestion, 400) || members.find((f) => f.suggestion)?.suggestion || '',
    });
  }

  const orphans = findings.filter((f) => !used.has(f.id));
  for (const finding of orphans) {
    drafts.push({
      findings: [finding],
      title: finding.title,
      summary: finding.detail,
      category: 'check',
      question: '',
      reason: raw ? '사회자의 정리에서 빠져 있어 따로 올렸습니다.' : '',
      suggestion: finding.suggestion,
      orphan: true,
    });
  }
  const itemWord = kind === 'review' ? '지적' : '제안';
  if (invented > 0) notes.push(`근거가 되는 ${itemWord}이 없는 쟁점 ${invented}건은 받지 않았습니다.`);
  if (raw && orphans.length > 0) notes.push(`사회자의 정리에서 빠진 ${itemWord} ${orphans.length}건을 따로 쟁점으로 올렸습니다.`);
  if (!raw && findings.length > 0) notes.push(`사회자가 정리하지 못해, ${itemWord}을 합치지 않고 하나씩 쟁점으로 옮겼습니다.`);

  const issues =
    kind === 'review'
      ? problemLedger(drafts, verifierPool, Math.max(0, Math.floor(limits.maxDiscussIssues)), notes)
      : proposalLedger({ drafts, verifierPool, limits, notes, now: params.now ?? '' });

  const raisers = new Set(findings.map((f) => f.participantId)).size;
  const written =
    say(raw?.plainSummary ?? raw?.plain_summary, 700) ||
    (findings.length === 0
      ? '참석자들이 낸 의견이 없습니다.'
      : `참석자 ${raisers}명이 낸 의견 ${findings.length}건을 쟁점 ${issues.length}건으로 정리했습니다.`);
  // 누가 몇 명이나 골랐는지는 사회자의 글이 아니라 장부에서 세어 덧붙인다(사회자가 "가장 많이 나온 안"을 잘못 적은 일이 있었다).
  const tally = kind === 'discuss' ? pickTally(issues) : '';
  const plainSummary = tally ? `${written} ${tally}` : written;

  return { issues, plainSummary, glossary: cleanGlossary(raw?.glossary, 12), notes };
}

/** 자유 회의의 중간 요약에 덧붙이는 한 문장: 질문마다 어떤 제안을 몇 명이 골랐는가. 고른 제안이 없으면 빈 문자열. */
function pickTally(issues: CouncilIssue[]): string {
  const byQuestion = new Map<number, CouncilIssue[]>();
  for (const issue of issues) {
    if (issue.status === 'parked' || (issue.pickedBy ?? []).length === 0) continue;
    const key = issue.questionIndex ?? 0;
    byQuestion.set(key, [...(byQuestion.get(key) ?? []), issue]);
  }
  if (byQuestion.size === 0) return '';
  const many = new Set(issues.map((issue) => issue.questionIndex ?? 0)).size > 1;
  const groups = [...byQuestion]
    .sort(([a], [b]) => (a || Number.MAX_SAFE_INTEGER) - (b || Number.MAX_SAFE_INTEGER))
    .map(([question, group]) => {
      const picks = [...group]
        .sort((a, b) => (b.pickedBy ?? []).length - (a.pickedBy ?? []).length)
        .map((issue) => `${issue.title}(${(issue.pickedBy ?? []).length}명)`)
        .join(', ');
      return many ? `${question ? `질문 ${question}` : '질문 미지정'} — ${picks}` : picks;
    });
  return `참석자들이 고른 제안: ${groups.join(' / ')}.`;
}

// ── 짧은 문답 ────────────────────────────────────────────────────────────────

/** 참석자별로 확인해 줄 쟁점을 묶는다. 쟁점마다 따로 부르지 않고 한 번에 물어 호출 수를 참석자 수로 묶는다. */
export function verifierAssignments(issues: CouncilIssue[]): Map<string, CouncilIssue[]> {
  const map = new Map<string, CouncilIssue[]>();
  for (const issue of issues) {
    if (issue.status !== 'checking') continue;
    for (const pid of issue.askWhom) {
      const bucket = map.get(pid) ?? [];
      bucket.push(issue);
      map.set(pid, bucket);
    }
  }
  return map;
}

function latestStances(issue: CouncilIssue, round: number): CouncilStance[] {
  const byParticipant = new Map<string, CouncilStance>();
  for (const stance of issue.stances) {
    if (stance.round === round) byParticipant.set(stance.participantId, stance);
  }
  return [...byParticipant.values()];
}

export function tallyRound1(issue: CouncilIssue): { support: number; oppose: number; responded: number } {
  const stances = latestStances(issue, 1);
  const oppose = stances.filter((s) => s.stance === 'disagree').length;
  return { support: stances.length - oppose, oppose, responded: stances.length };
}

/**
 * 반대가 나온 쟁점 중, 지적한 쪽의 답에 따라 결과가 달라질 수 있는 것만 되묻는다.
 * 지적자 전원이 유지해도 반대가 더 많으면 결과가 같으므로 묻지 않는다(호출 절약).
 */
export function raiserAssignments(issues: CouncilIssue[], limits: CouncilLimits): Map<string, CouncilIssue[]> {
  const map = new Map<string, CouncilIssue[]>();
  if (limits.maxExchangesPerIssue < 2) return map;
  for (const issue of issues) {
    if (issue.status !== 'checking') continue;
    const { support, oppose } = tallyRound1(issue);
    if (oppose === 0 || issue.raisedBy.length + support < oppose) continue;
    for (const pid of issue.raisedBy) {
      const bucket = map.get(pid) ?? [];
      bucket.push(issue);
      map.set(pid, bucket);
    }
  }
  return map;
}

function normalizeStance(value: unknown, round: 1 | 2): CouncilStance['stance'] | null {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (round === 1) {
    if (['agree', 'yes', 'support', '동의', '찬성', '맞음'].includes(v)) return 'agree';
    if (['disagree', 'no', 'oppose', 'reject', '반대', '틀림'].includes(v)) return 'disagree';
    if (['amend', 'partial', '수정', '수정 제안', '보완'].includes(v)) return 'amend';
    return null;
  }
  if (['withdraw', 'retract', '철회'].includes(v)) return 'withdraw';
  if (['maintain', 'keep', '유지'].includes(v)) return 'maintain';
  if (['amend', '수정', '수정 제안', '보완'].includes(v)) return 'amend';
  return null;
}

function normalizeIssueRef(value: unknown): string {
  const match = /(\d+)/.exec(String(value ?? ''));
  return match ? `I${Number(match[1])}` : '';
}

/**
 * 한 참석자의 답 묶음을 쟁점에 반영한다. 묻지 않은 쟁점에 대한 답과 알 수 없는 입장은 버린다.
 * 답하지 않은 쟁점은 그대로 둔다 — "확인하지 못함"을 동의나 반대로 세지 않기 위해서다.
 */
export function applyReplies(params: {
  asked: CouncilIssue[];
  participantId: string;
  round: 1 | 2;
  raw: Raw | null;
  maxReplyChars: number;
  now: string;
}): { applied: number; ignored: number } {
  const { asked, participantId, round, raw, maxReplyChars, now } = params;
  const source = raw?.replies ?? raw?.answers ?? raw?.items;
  const list = Array.isArray(source) ? source : [];
  const byIssue = new Map(asked.map((issue) => [issue.id, issue]));
  // 지시한 길이를 조금 넘긴 답을 문장 중간에서 자르지 않도록 여유를 둔다.
  const hardLimit = Math.max(80, Math.round(maxReplyChars * 1.5));
  let applied = 0;
  let ignored = 0;

  for (const item of list) {
    if (!isRecord(item)) continue;
    const issue = byIssue.get(normalizeIssueRef(item.issueId ?? item.issue_id ?? item.id));
    const stance = normalizeStance(item.stance ?? item.answer ?? item.vote, round);
    if (!issue || !stance) {
      ignored += 1;
      continue;
    }
    const entry: CouncilStance = {
      participantId,
      round,
      stance,
      reason: cleanText(item.reason ?? item.comment, hardLimit),
      createdAt: now,
    };
    const amendment = cleanText(item.amendment, hardLimit);
    if (stance === 'amend' && amendment) entry.amendment = amendment;

    const existing = issue.stances.findIndex((s) => s.participantId === participantId && s.round === round);
    if (existing >= 0) issue.stances[existing] = entry;
    else issue.stances.push(entry);
    applied += 1;
  }
  return { applied, ignored };
}

/**
 * 문답이 끝난 쟁점의 최종 상태를 정한다. AI에게 "합의됐는지"를 묻지 않고 머릿수로 가른다.
 *  - 반대 없음 → 확인됨 / 아무도 답하지 않음 → 미확인
 *  - 반대 있음 → 지적자 전원 철회면 기각, 아니면 찬성(남은 지적자 + 동의한 확인자)과 반대를 비교
 *    (찬성 > 반대: 확인됨 · 같음: 결정 필요 · 찬성 < 반대: 기각)
 * 되묻지 않았거나 답하지 않은 지적자는 원래 입장을 유지한 것으로 본다.
 */
export function resolveCheckedIssue(
  issue: CouncilIssue,
  kind: CouncilKind
): { status: CouncilIssueStatus; resolution: string } {
  const round1 = latestStances(issue, 1);
  const { support, oppose, responded } = tallyRound1(issue);
  const raiserWord = kind === 'review' ? '지적한' : '지지한';

  if (responded === 0) {
    return { status: 'unchecked', resolution: '확인을 요청했지만 답한 참석자가 없습니다.' };
  }
  if (oppose === 0) {
    const amended = round1.some((s) => s.stance === 'amend');
    const base = kind === 'review' ? '다른 참석자가 확인했습니다.' : '다른 참석자가 찬성했습니다.';
    return { status: 'confirmed', resolution: amended ? `${base} 고칠 점이 함께 나왔습니다.` : base };
  }

  const standing = issue.raisedBy.length - withdrawnBy(issue).size;
  if (standing <= 0) {
    return { status: 'dropped', resolution: `${raiserWord} 참석자가 반대 근거를 보고 철회했습니다.` };
  }
  const yes = standing + support;
  const tally = `찬성 ${yes}명 · 반대 ${oppose}명`;
  if (yes > oppose) {
    return { status: 'confirmed', resolution: `${tally}으로 다수가 동의했습니다. 반대 의견이 남아 있습니다.` };
  }
  if (yes === oppose) {
    return { status: 'needs_user', resolution: `${tally}으로 의견이 갈렸습니다. 직접 정해 주셔야 합니다.` };
  }
  return { status: 'dropped', resolution: `${tally}으로 다수가 반대했습니다.` };
}

/** 반대 근거를 보고 지지를 거둔 참석자(2회차에서 철회라고 답한 사람). */
function withdrawnBy(issue: CouncilIssue): Set<string> {
  return new Set(
    latestStances(issue, 2)
      .filter((s) => s.stance === 'withdraw' && issue.raisedBy.includes(s.participantId))
      .map((s) => s.participantId)
  );
}

function standingPickers(issue: CouncilIssue): string[] {
  const withdrawn = withdrawnBy(issue);
  return (issue.pickedBy ?? []).filter((id) => !withdrawn.has(id));
}

/**
 * 교착 풀기(자유 회의). 한 질문에서 참석자들이 서로 다른 제안을 고르고 서로의 것에 반대하면, 머릿수 규칙으로는
 * 고른 제안이 전부 '기각'이 된다. 그대로 두면 "선택이 갈렸다"는 가장 중요한 결과가 "쓸 만한 제안이 없었다"로
 * 읽히므로, 그 질문에서 가장 많이 고른 제안들을 '결정 필요'로 되돌려 사용자에게 넘긴다.
 * 고른 사람이 스스로 거둔 제안은 되살리지 않는다. 돌려주는 값은 이번에 되돌린 쟁점이다.
 */
export function escalateDeadlock(issues: CouncilIssue[]): CouncilIssue[] {
  const byQuestion = new Map<number, CouncilIssue[]>();
  for (const issue of issues) {
    const key = issue.questionIndex ?? 0;
    byQuestion.set(key, [...(byQuestion.get(key) ?? []), issue]);
  }
  const escalated: CouncilIssue[] = [];
  for (const group of byQuestion.values()) {
    // 살아남은 제안이 하나라도 있으면 그 질문에는 답이 있다. 아직 묻는 중이면 끝난 뒤에 다시 본다.
    if (group.some((issue) => ['confirmed', 'needs_user', 'checking'].includes(issue.status))) continue;
    const stuck = group
      .filter((issue) => issue.status === 'dropped')
      .map((issue) => ({ issue, picks: standingPickers(issue).length }))
      .filter((entry) => entry.picks > 0);
    if (stuck.length < 2) continue;
    const top = Math.max(...stuck.map((entry) => entry.picks));
    for (const { issue, picks } of stuck) {
      if (picks < top) continue;
      issue.status = 'needs_user';
      issue.resolution = `참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없습니다(이 제안을 고른 참석자 ${picks}명). 직접 정해 주셔야 합니다.`;
      escalated.push(issue);
    }
  }
  return escalated;
}

export function countByStatus(issues: CouncilIssue[]): Record<CouncilIssueStatus, number> {
  const counts: Record<CouncilIssueStatus, number> = {
    confirmed: 0,
    checking: 0,
    needs_user: 0,
    dropped: 0,
    parked: 0,
    minor: 0,
    unchecked: 0,
  };
  for (const issue of issues) counts[issue.status] += 1;
  return counts;
}

/** "확인됨 3 · 결정 필요 1" 처럼 0이 아닌 것만 한 줄로. 같은 상태도 회의 종류에 따라 부르는 말이 다르다. */
export function summarizeLedger(issues: CouncilIssue[], kind: CouncilKind = 'review'): string {
  if (issues.length === 0) return '쟁점 없음';
  const counts = countByStatus(issues);
  const labels = councilStatusLabels(kind);
  const order: CouncilIssueStatus[] = ['confirmed', 'needs_user', 'checking', 'unchecked', 'minor', 'parked', 'dropped'];
  return order
    .filter((status) => counts[status] > 0)
    .map((status) => `${labels[status]} ${counts[status]}`)
    .join(' · ');
}

// ── 결론 ─────────────────────────────────────────────────────────────────────

// 할 일의 근거로 댈 수 있는 상태. 자유 회의의 'minor'는 아무도 고르지 않은 차선이라 할 일이 될 수 없다.
const ACTIONABLE: Record<CouncilKind, CouncilIssueStatus[]> = {
  review: ['confirmed', 'minor'],
  discuss: ['confirmed'],
};

function issueRefs(value: unknown): string[] {
  const text = Array.isArray(value) ? value.join(' ') : typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return [...new Set((text.match(/I\s*\d+/gi) ?? []).map((ref) => normalizeIssueRef(ref)))];
}

function normalizeConfidence(value: unknown): 'high' | 'medium' | 'low' {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (['high', '높음', '확신 높음'].includes(v)) return 'high';
  if (['low', '낮음', '확신 낮음'].includes(v)) return 'low';
  return 'medium';
}

function resolveSupporters(value: unknown, participants: CouncilParticipant[]): string[] {
  const tokens = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,/]/) : [];
  const out: string[] = [];
  for (const token of tokens) {
    const text = String(token ?? '').trim();
    if (!text) continue;
    const lower = text.toLowerCase();
    // 사회자가 id 대신 이름을 쓰는 경우가 있어 둘 다 받는다. 같은 CLI가 여러 번 참석했으면 이름만으로는 가를 수 없어 버린다.
    const byId = participants.find((p) => p.id.toLowerCase() === lower || lower.startsWith(`${p.id.toLowerCase()} `) || lower.startsWith(`${p.id.toLowerCase()}(`));
    const byLabel = participants.filter((p) => p.label.toLowerCase() === lower || p.agentId === lower);
    const match = byId ?? (byLabel.length === 1 ? byLabel[0] : undefined);
    if (match && !out.includes(match.id)) out.push(match.id);
  }
  return out;
}

/** 사회자가 '결정 필요' 쟁점의 선택지를 쓰지 않았을 때, 문답 기록에서 양쪽 입장을 그대로 옮겨 만든다. */
export function synthesizeUserDecision(issue: CouncilIssue, kind: CouncilKind): CouncilUserDecision {
  const round1 = latestStances(issue, 1);
  const round2 = latestStances(issue, 2);
  const withdrawn = withdrawnBy(issue);
  const forIds = [
    ...issue.raisedBy.filter((id) => !withdrawn.has(id)),
    ...round1.filter((s) => s.stance !== 'disagree').map((s) => s.participantId),
  ];
  const againstIds = round1.filter((s) => s.stance === 'disagree').map((s) => s.participantId);
  const forReason =
    round2.find((s) => s.stance !== 'withdraw' && s.reason)?.reason ||
    round1.find((s) => s.stance !== 'disagree' && s.reason)?.reason ||
    issue.summary;
  const againstReason = round1.find((s) => s.stance === 'disagree' && s.reason)?.reason || '';
  return {
    issueId: issue.id,
    question: kind === 'review' ? `${issue.title} — 지적대로 고칠까요?` : `${issue.title} — 이 제안을 채택할까요?`,
    options: [
      { label: kind === 'review' ? '지적대로 고친다' : '채택한다', supporters: [...new Set(forIds)], reason: forReason },
      { label: kind === 'review' ? '지금대로 둔다' : '채택하지 않는다', supporters: [...new Set(againstIds)], reason: againstReason },
    ],
  };
}

/**
 * 한 질문에서 선택이 갈린 제안들을 "어느 것으로 갈지" 하나의 결정으로 묶는다.
 * 제안마다 "채택할까요?"를 따로 물으면 같은 결정을 여러 번 하게 되고, 무엇과 무엇 사이의 선택인지 보이지 않는다.
 */
function synthesizeChoice(issues: CouncilIssue[], questionText: string | undefined): CouncilUserDecision {
  return {
    issueId: issues.map((issue) => issue.id).join(', '),
    question: questionText
      ? `${questionText} — 참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.`
      : '참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.',
    options: issues.map((issue) => {
      const pickers = standingPickers(issue);
      const withdrawn = withdrawnBy(issue);
      return {
        label: issue.title,
        // 고른 사람이 없는 제안(찬반 동수로 올라온 경우)은 지지한 사람을 대신 적는다.
        supporters: pickers.length > 0 ? pickers : issue.raisedBy.filter((id) => !withdrawn.has(id)),
        reason: issue.summary,
      };
    }),
  };
}

function mechanicalSummary(issues: CouncilIssue[], kind: CouncilKind): string {
  if (issues.length === 0) {
    return kind === 'review'
      ? '참석자들이 고칠 점을 찾지 못했습니다. 지적된 문제가 없습니다.'
      : '참석자들이 낸 제안이 없습니다.';
  }
  return `쟁점 ${issues.length}건을 정리했습니다 (${summarizeLedger(issues, kind)}).`;
}

/**
 * 사회자의 결론(raw)을 쟁점 장부와 대조해 다듬는다. raw가 없으면 장부만으로 결론을 만든다.
 * 결론은 장부를 요약하는 자리이지 새 일을 만드는 자리가 아니어서, 아래를 코드가 강제한다.
 *  - 수정 목록은 '확인됨 · 경미' 쟁점을 근거로 댄 것만 (기각 · 보류 · 미확인에서 할 일이 생기지 않게).
 *    자유 회의에서는 '지지 다수' 쟁점만이다
 *  - 결정 사항은 '확인됨' 쟁점을 근거로 댄 것만 (회의에서 정하지 않은 것이 "확정"으로 적히지 않게)
 *  - '확인됨' 쟁점은 수정 목록에서 빠지지 않게 (검토 회의)
 *  - '결정 필요' 쟁점은 빠짐없이 사용자 결정 목록에. 한 질문에서 갈린 제안들은 하나의 결정으로 묶는다 (자유 회의)
 *  - 보류 목록은 장부에서 그대로
 */
export function normalizeFinal(params: {
  raw: Raw | null;
  kind: CouncilKind;
  brief?: CouncilBrief;
  issues: CouncilIssue[];
  participants: CouncilParticipant[];
}): { final: CouncilFinal; notes: string[] } {
  const { raw, kind, brief, issues, participants } = params;
  const notes: string[] = [];
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const labels = councilStatusLabels(kind);
  const say = (value: unknown, max: number) => nameParticipants(cleanText(value, max), participants);
  if (!raw) notes.push('사회자가 결론을 쓰지 못해 쟁점 장부만으로 정리했습니다.');

  const rawAnswers = Array.isArray(raw?.answers) ? raw.answers : [];
  const answers = (brief?.questions ?? []).map((question, index) => {
    const item = rawAnswers[index];
    const answer = isRecord(item) ? say(item.answer, 500) : say(item, 500);
    return answer
      ? { question, answer, confidence: normalizeConfidence(isRecord(item) ? item.confidence : undefined) }
      : { question, answer: '회의에서 이 질문의 답을 정리하지 못했습니다.', confidence: 'low' as const };
  });

  // 수정 목록
  const actionItems: CouncilFinal['actionItems'] = [];
  const covered = new Set<string>();
  let rejected = 0;
  const rawActions = Array.isArray(raw?.actionItems ?? raw?.action_items) ? ((raw?.actionItems ?? raw?.action_items) as unknown[]) : [];
  for (const item of rawActions) {
    if (!isRecord(item)) continue;
    const text = say(item.text ?? item.title, 300);
    if (!text) continue;
    const refs = issueRefs(item.issueId ?? item.issue_id ?? item.issueIds).filter((ref) => {
      const issue = byId.get(ref);
      return issue !== undefined && ACTIONABLE[kind].includes(issue.status);
    });
    if (refs.length === 0) {
      rejected += 1;
      continue;
    }
    refs.forEach((ref) => covered.add(ref));
    if (actionItems.length >= 16) continue;
    const doneWhen = say(item.doneWhen ?? item.done_when, 240);
    actionItems.push({ text, issueId: refs[0], ...(doneWhen ? { doneWhen } : {}) });
  }
  if (rejected > 0) {
    notes.push(
      kind === 'review'
        ? `확인되지 않은 쟁점을 근거로 한 수정 항목 ${rejected}건은 받지 않았습니다.`
        : `'${labels.confirmed}' 쟁점을 근거로 대지 않은 할 일 ${rejected}건은 받지 않았습니다.`
    );
  }
  if (kind === 'review') {
    let added = 0;
    for (const issue of issues) {
      if (issue.status !== 'confirmed' || covered.has(issue.id) || actionItems.length >= 16) continue;
      actionItems.push({ text: issue.suggestion || issue.title, issueId: issue.id });
      added += 1;
    }
    if (raw && added > 0) notes.push(`결론에서 빠진 '확인됨' 쟁점 ${added}건을 수정 목록에 넣었습니다.`);
  }

  // 사용자 결정
  const userDecisions: CouncilUserDecision[] = [];
  const decided = new Set<string>();
  const rawDecisions = Array.isArray(raw?.userDecisions ?? raw?.user_decisions) ? ((raw?.userDecisions ?? raw?.user_decisions) as unknown[]) : [];
  for (const item of rawDecisions) {
    if (!isRecord(item) || userDecisions.length >= 10) continue;
    const question = say(item.question, 300);
    const options = (Array.isArray(item.options) ? item.options : [])
      .filter(isRecord)
      .map((option) => ({
        label: say(option.label ?? option.title, 160),
        supporters: resolveSupporters(option.supporters, participants),
        reason: say(option.reason, 400),
      }))
      .filter((option) => option.label)
      .slice(0, 4);
    // 갈린 제안 여러 개를 하나의 결정으로 묶어 쓰면 쟁점 번호가 여러 개 온다. 모두 다뤄진 것으로 친다.
    const cited = issueRefs(item.issueId ?? item.issue_id ?? item.issueIds ?? item.issue_ids)
      .map((ref) => byId.get(ref))
      .filter((found): found is CouncilIssue => found !== undefined);
    // 선택지가 하나뿐이면 결정할 것이 없다. 쟁점을 알 수 있으면 문답 기록으로 다시 만든다.
    if (!question || options.length < 2) continue;
    cited.forEach((found) => decided.add(found.id));
    const recommendation = say(item.recommendation, 300);
    userDecisions.push({
      ...(cited.length > 0 ? { issueId: cited.map((found) => found.id).join(', ') } : {}),
      question,
      options,
      ...(recommendation ? { recommendation } : {}),
    });
  }
  const undecided = issues.filter((issue) => issue.status === 'needs_user' && !decided.has(issue.id));
  if (kind === 'discuss') {
    const byQuestion = new Map<number, CouncilIssue[]>();
    for (const issue of undecided) {
      const key = issue.questionIndex ?? 0;
      byQuestion.set(key, [...(byQuestion.get(key) ?? []), issue]);
    }
    for (const [question, group] of byQuestion) {
      if (group.length < 2) continue;
      userDecisions.push(synthesizeChoice(group, question > 0 ? brief?.questions[question - 1] : undefined));
      group.forEach((issue) => decided.add(issue.id));
    }
  }
  for (const issue of undecided) {
    if (!decided.has(issue.id)) userDecisions.push(synthesizeUserDecision(issue, kind));
  }

  let decisions: string[] = [];
  let unfounded = 0;
  for (const item of Array.isArray(raw?.decisions) ? (raw.decisions as unknown[]) : []) {
    const text = isRecord(item) ? say(item.text ?? item.title, 300) : say(item, 300);
    if (!text) continue;
    const founded =
      isRecord(item) && issueRefs(item.issueId ?? item.issue_id ?? item.issueIds).some((ref) => byId.get(ref)?.status === 'confirmed');
    if (!founded) {
      unfounded += 1;
      continue;
    }
    if (decisions.length < 12 && !decisions.includes(text)) decisions.push(text);
  }
  if (unfounded > 0) notes.push(`'${labels.confirmed}' 쟁점을 근거로 대지 않은 결정 사항 ${unfounded}건은 받지 않았습니다.`);
  if (decisions.length === 0) {
    const manyQuestions = (brief?.questions.length ?? 0) > 1;
    decisions = issues
      .filter((issue) => issue.status === 'confirmed')
      .map((issue) => {
        if (!issue.pickedBy) return cleanText(issue.title, 300);
        // 자유 회의에서는 '지지 다수'가 여러 개일 수 있어, 어느 질문의 답이고 몇 명이 골랐는지 함께 적어야 결론으로 읽힌다.
        const where = manyQuestions && issue.questionIndex ? `질문 ${issue.questionIndex} — ` : '';
        const count =
          issue.pickedBy.length > 0 ? `고른 참석자 ${issue.pickedBy.length}명` : `받아들일 수 있다는 참석자 ${issue.raisedBy.length}명`;
        return cleanText(`${where}${issue.title} (${count})`, 300);
      });
  }

  const parked = issues
    .filter((issue) => issue.status === 'parked')
    .map((issue) => cleanText(issue.reason ? `${issue.title} — ${issue.reason}` : issue.title, 300));

  return {
    final: {
      plainSummary: say(raw?.plainSummary ?? raw?.plain_summary, 900) || mechanicalSummary(issues, kind),
      answers,
      decisions,
      actionItems,
      userDecisions,
      parked,
      glossary: cleanGlossary(raw?.glossary, 12),
    },
    notes,
  };
}

// ── TASKS 내보내기 ───────────────────────────────────────────────────────────

function oneLine(text: string): string {
  // TASKS.md는 한 줄에 한 태스크이고 '|'로 완료 기준을 나눈다. 둘 다 본문에 섞이면 형식이 깨진다.
  return text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '/').trim();
}

/** 결론의 수정 목록을 제작 · 검수 탭이 읽는 SPEC / TASKS 형식으로 옮긴다. */
export function buildTasksExport(params: {
  title: string;
  agenda: string;
  brief?: CouncilBrief;
  final: CouncilFinal;
}): { specMarkdown: string; tasksMarkdown: string; taskCount: number } {
  const { title, agenda, brief, final } = params;

  const taskLines = final.actionItems.map((item, index) => {
    const source = item.issueId ? ` (쟁점 ${item.issueId})` : '';
    const criteria = item.doneWhen ? oneLine(item.doneWhen) : '회의에서 지적된 문제가 더 이상 남아 있지 않음';
    return `- [ ] [T${index + 1}] ${oneLine(item.text)}${source} | 완료기준: ${criteria}`;
  });
  const tasksMarkdown = ['# Tasks', '', ...taskLines, ''].join('\n');

  const bullets = (items: string[], empty: string) => (items.length > 0 ? items.map((item) => `- ${oneLine(item)}`) : [`- ${empty}`]);
  const spec: string[] = [
    `# ${oneLine(title)} — 회의 결론`,
    '',
    '## 1. 목표 및 배경',
    '',
    brief?.goal || agenda || '(안건 없음)',
    '',
    final.plainSummary,
    '',
    '## 2. 확정 사항',
    '',
    ...bullets(final.decisions, '확정된 사항이 없습니다.'),
    '',
    '## 3. 다루지 않는 것',
    '',
    ...bullets([...(brief?.outOfScope ?? []), ...final.parked], '없음'),
    '',
    '## 4. 미결 사항 (직접 정해야 함)',
    '',
  ];
  if (final.userDecisions.length === 0) spec.push('- 없음');
  for (const decision of final.userDecisions) {
    spec.push(`- ${oneLine(decision.question)}`);
    for (const option of decision.options) {
      spec.push(`  - ${oneLine(option.label)}${option.reason ? `: ${oneLine(option.reason)}` : ''}`);
    }
    if (decision.recommendation) spec.push(`  - 사회자 권고: ${oneLine(decision.recommendation)}`);
  }
  spec.push('');

  return { specMarkdown: spec.join('\n'), tasksMarkdown, taskCount: taskLines.length };
}
