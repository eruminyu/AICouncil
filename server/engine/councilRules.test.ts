import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COUNCIL_STATUS_LABEL } from '../../shared/councilLabels.js';
import type {
  CouncilFinding,
  CouncilIssue,
  CouncilIssueStatus,
  CouncilLimits,
  CouncilParticipant,
  CouncilPosition,
  CouncilSeverity,
  CouncilStance,
} from '../../shared/types.js';
import {
  NO_EVIDENCE_TEXT,
  applyBriefEdits,
  applyReplies,
  buildFallbackBrief,
  buildIssueLedger,
  buildTasksExport,
  cleanGlossary,
  cleanList,
  cleanText,
  escalateDeadlock,
  extractJsonObject,
  nameParticipants,
  normalizeBrief,
  normalizeFinal,
  normalizeFindings,
  raiserAssignments,
  resolveCheckedIssue,
  summarizeLedger,
  tallyRound1,
  verifierAssignments,
} from './councilRules.js';

// 회의가 "산으로 가지 않게" 막는 장치는 전부 이 규칙들이다.
// AI가 무엇을 답하든 규칙이 같은 판정을 내리는지를, AI 없이 표로 확인한다.

const LIMITS: CouncilLimits = {
  maxFindingsPerParticipant: 5,
  maxDiscussIssues: 6,
  maxExchangesPerIssue: 2,
  maxReplyChars: 400,
  reviewTimeoutSec: 600,
  shortTimeoutSec: 180,
  moderatorTimeoutSec: 300,
};

const PEOPLE: CouncilParticipant[] = [
  { id: 'p1', agentId: 'claude', label: 'Claude Code', lens: '사실 확인', status: 'done' },
  { id: 'p2', agentId: 'agy', label: 'AGY', lens: '빠진 것 찾기', status: 'done' },
  { id: 'p3', agentId: 'codex', label: 'Codex', lens: '실행 가능성', status: 'done' },
];

function finding(id: string, title: string, severity: CouncilSeverity = 'major', suggestion = ''): CouncilFinding {
  return { id, participantId: id.split('-')[0], title, detail: `${title} 설명`, evidence: '근거 위치', suggestion, severity };
}

function stance(participantId: string, round: 1 | 2, value: CouncilStance['stance'], reason = ''): CouncilStance {
  return { participantId, round, stance: value, reason, createdAt: '2026-01-01T00:00:00.000Z' };
}

function issue(id: string, patch: Partial<CouncilIssue> = {}): CouncilIssue {
  return {
    id,
    title: `쟁점 ${id}`,
    summary: `${id} 요약`,
    severity: 'major',
    status: 'checking',
    raisedBy: ['p1'],
    findingIds: ['p1-F1'],
    askWhom: ['p2', 'p3'],
    stances: [],
    ...patch,
  };
}

const ledger = (raw: Record<string, unknown> | null, findings: CouncilFinding[], patch: Partial<Parameters<typeof buildIssueLedger>[0]> = {}) =>
  buildIssueLedger({ kind: 'review', raw, findings, verifierPool: ['p1', 'p2', 'p3'], limits: LIMITS, ...patch });

const titles = (issues: CouncilIssue[]) => issues.map((item) => item.title);

test('글 다듬기: 제어 문자 · 길이 · 글머리 기호 · 중복을 정리한다', () => {
  assert.equal(cleanText('a\u0000b\r\nc', 10), 'ab\nc');
  assert.equal(cleanText('x'.repeat(20), 10), `${'x'.repeat(9)}…`);
  assert.equal(cleanText(42, 10), '42');
  assert.equal(cleanText({ a: 1 }, 10), '', '글이 아닌 값은 빈 글로 본다');

  assert.deepEqual(cleanList('- 하나\n2) 둘\n• 셋\n하나', 5, 50), ['하나', '둘', '셋']);
  assert.deepEqual(cleanList(['a', 'b', 'c'], 2, 10), ['a', 'b']);
  assert.deepEqual(cleanList([{ a: 'x', b: 'y', n: 1 }], 5, 50), ['x — y']);
  assert.deepEqual(cleanList(undefined, 5, 50), []);

  assert.deepEqual(
    cleanGlossary([
      { term: 'API', plain: '프로그램끼리 주고받는 약속' },
      { word: 'api', meaning: '같은 낱말' },
      { term: '', plain: '낱말이 없음' },
      '글자만',
    ]),
    [{ term: 'API', plain: '프로그램끼리 주고받는 약속' }]
  );
});

test('답에서 JSON 찾기: 전용 칸 · 본문 · 코드 블록 · 설명 사이에 낀 것까지 받는다', () => {
  assert.deepEqual(extractJsonObject({ a: 1 }, ''), { a: 1 });
  assert.deepEqual(extractJsonObject('{"a":1}', '무시되는 본문'), { a: 1 });
  assert.deepEqual(extractJsonObject(undefined, '  {"a":1}  '), { a: 1 });
  assert.deepEqual(extractJsonObject(undefined, '결과입니다.\n```json\n{"a":1}\n```\n이상입니다.'), { a: 1 });
  assert.deepEqual(
    extractJsonObject(undefined, '예를 들면 {"a":1} 같은 것이고, 실제 답은 {"note":"중괄호 } 가 든 글","items":[{"x":1}]} 입니다.'),
    { note: '중괄호 } 가 든 글', items: [{ x: 1 }] },
    '여러 개면 가장 큰 것을 고르고, 글자 안의 중괄호는 세지 않는다'
  );
  assert.equal(extractJsonObject(undefined, '[1, 2, 3]'), null, '목록은 답으로 받지 않는다');
  assert.equal(extractJsonObject(undefined, '죄송합니다, 검토하지 못했습니다.'), null);
  assert.equal(extractJsonObject(null, ''), null);
});

test('목적서: 비어 있으면 안건을 옮기고, 사용자가 고칠 때 목적과 질문은 비울 수 없다', () => {
  const empty = normalizeBrief(null, '저장 계획을 검토해 줘', 'review');
  assert.equal(empty.goal, '저장 계획을 검토해 줘');
  assert.equal(empty.questions.length, 1, '질문이 없으면 기본 질문 하나를 둔다');
  assert.equal(empty.approved, false);

  const brief = normalizeBrief({ goal: 'G', in_scope: ['a'], questions: ['Q1'], done_when: '끝' }, '안건', 'review');
  assert.deepEqual(brief.inScope, ['a']);
  assert.equal(brief.doneWhen, '끝');
  assert.equal(brief.plainSummary, 'G', '쉬운 요약이 없으면 목적을 쓴다');

  const edited = applyBriefEdits(brief, { goal: '   ', questions: [], inScope: ['- a', 'a', 'b'], doneWhen: '' }, 'review');
  assert.equal(edited.goal, 'G');
  assert.deepEqual(edited.questions, ['Q1']);
  assert.deepEqual(edited.inScope, ['a', 'b']);
  assert.equal(edited.doneWhen, '');
  assert.equal(applyBriefEdits(brief, undefined, 'review'), brief);

  const fallback = buildFallbackBrief('안건 그대로', ['docs/a.md'], 'discuss');
  assert.equal(fallback.goal, '안건 그대로');
  assert.deepEqual(fallback.inScope, ['문서: docs/a.md']);
  assert.equal(fallback.approved, false);
});

test('각자 검토: 근거 없는 지적은 가장 낮은 중요도로 두고, 상한을 넘은 것은 세기만 한다', () => {
  const result = normalizeFindings({
    raw: {
      overall: ' 두 가지가 빠졌습니다. ',
      findings: [
        { title: 'A', detail: 'd', evidence: 'docs/a.md 2번', suggestion: 's', severity: 'blocker' },
        { title: 'B', detail: 'd2', severity: 'blocker' },
        '객체가 아닌 것',
        { title: '', detail: '' },
        { title: 'C', detail: 'd3', evidence: 'e3' },
      ],
    },
    participantId: 'p2',
    kind: 'review',
    max: 2,
  });
  assert.equal(result.overall, '두 가지가 빠졌습니다.');
  assert.deepEqual(result.findings.map((f) => [f.id, f.title, f.severity, f.evidence]), [
    ['p2-F1', 'A', 'blocker', 'docs/a.md 2번'],
    ['p2-F2', 'B', 'minor', NO_EVIDENCE_TEXT],
  ]);
  assert.equal(result.overLimit, 1);

  const proposals = normalizeFindings({
    raw: { proposals: [{ title: 'X', detail: 'd', pros: '빠르다', concerns: '어렵다', severity: 'minor' }, { title: 'Y', detail: 'd' }] },
    participantId: 'p1',
    kind: 'discuss',
    max: 5,
  });
  assert.deepEqual(proposals.findings.map((f) => [f.evidence, f.suggestion, f.severity]), [
    ['빠르다', '어렵다', 'major'],
    ['', '', 'major'],
  ], '자유 회의의 제안에는 중요도를 매기지 않는다');

  assert.deepEqual(normalizeFindings({ raw: null, participantId: 'p1', kind: 'review', max: 5 }), { overall: '', findings: [], overLimit: 0 });
});

test('쟁점 장부: 사회자는 합치고 분류를 제안할 뿐, 확인 여부 · 중요도 · 누락은 규칙이 정한다', () => {
  const findings = [
    finding('p1-F1', '복구 없음', 'major', '임시 파일을 쓴다'),
    finding('p2-F1', '복구 절차 없음', 'blocker'),
    finding('p1-F2', '오타', 'minor'),
    finding('p3-F1', '속도 목표 없음', 'major'),
    finding('p2-F2', '완료 기준 없음', 'blocker'),
  ];
  const result = ledger(
    {
      plainSummary: '다섯 건을 네 가지로 정리했습니다.',
      issues: [
        { title: '복구 절차 없음', findingIds: ['p1-F1', 'P2-F1'], category: 'confirmed' },
        { title: '오타', findingIds: ['p1-F2'], category: 'minor', reason: '뜻은 통함' },
        { title: '속도 목표 없음', findingIds: ['p3-F1'], category: 'confirmed' },
        { title: '완료 기준 없음', findingIds: ['p2-F2'], category: 'minor' },
        { title: '사회자가 지어낸 쟁점', findingIds: [], category: 'check' },
        { title: '없는 지적을 가리킴', findingIds: ['p9-F9'], category: 'confirmed' },
      ],
    },
    findings
  );

  assert.deepEqual(titles(result.issues), ['복구 절차 없음', '완료 기준 없음', '속도 목표 없음', '오타'], '중요한 것부터 번호를 매긴다');
  assert.deepEqual(result.issues.map((item) => item.id), ['I1', 'I2', 'I3', 'I4']);

  const [merged, blocker, single, typo] = result.issues;
  assert.equal(merged.status, 'confirmed');
  assert.equal(merged.severity, 'blocker', '합친 쟁점의 중요도는 참석자가 매긴 것 중 가장 높은 값');
  assert.deepEqual(merged.raisedBy, ['p1', 'p2']);
  assert.equal(merged.suggestion, '임시 파일을 쓴다');
  assert.deepEqual(merged.askWhom, []);

  assert.equal(blocker.status, 'checking', "'막힘' 수준은 확인 없이 '경미'로 넘기지 못한다");
  assert.deepEqual(blocker.askWhom, ['p1', 'p3']);

  assert.equal(single.status, 'checking', "한 명만 지적한 것은 사회자가 '확인됨'이라 해도 확인을 거친다");
  assert.deepEqual(single.askWhom, ['p1', 'p2']);
  assert.match(single.question ?? '', /속도 목표 없음/);

  assert.equal(typo.status, 'minor');
  assert.equal(typo.reason, '뜻은 통함');

  assert.equal(result.plainSummary, '다섯 건을 네 가지로 정리했습니다.');
  assert.ok(result.notes.some((note) => note.includes('지적이 없는 쟁점 2건')));
});

test('쟁점 장부: 사회자가 빠뜨린 지적은 따로 올리고, 확인하러 가는 수는 상한까지만', () => {
  const findings = [finding('p1-F1', 'A'), finding('p1-F2', 'B'), finding('p2-F1', 'C'), finding('p3-F1', 'D')];
  const result = ledger(
    {
      issues: [
        { title: 'A', findingIds: 'p1-F1', category: 'check', question: 'A가 맞습니까?' },
        // 이미 쓴 지적을 다시 가리키는 쟁점은 근거가 없는 것과 같다(같은 지적이 두 번 세어지지 않게).
        { title: 'A를 한 번 더', findingIds: ['p1-F1'], category: 'check' },
      ],
    },
    findings,
    { limits: { ...LIMITS, maxDiscussIssues: 2 } }
  );

  assert.deepEqual(titles(result.issues), ['A', 'B', 'C', 'D']);
  assert.deepEqual(result.issues.map((item) => item.status), ['checking', 'checking', 'unchecked', 'unchecked']);
  assert.equal(result.issues[0].question, 'A가 맞습니까?');
  assert.match(result.issues[1].reason ?? '', /정리에서 빠져/);
  assert.match(result.issues[2].reason ?? '', /2건\)를 넘어/);
  assert.deepEqual(result.issues[2].askWhom, []);
  assert.ok(result.notes.some((note) => note.includes('지적이 없는 쟁점 1건')));
  assert.ok(result.notes.some((note) => note.includes('빠진 지적 3건')));
  assert.ok(result.notes.some((note) => note.includes('확인 상한을 넘은 쟁점 2건') && note.includes(COUNCIL_STATUS_LABEL.unchecked)));

  // 상한 0이면 아무것도 확인하러 보내지 않는다.
  const none = ledger(null, findings, { limits: { ...LIMITS, maxDiscussIssues: 0 } });
  assert.ok(none.issues.every((item) => item.status === 'unchecked'));
});

test('쟁점 장부: 사회자의 정리가 없으면 지적을 하나씩 옮기고, 확인해 줄 사람이 없으면 미확인으로 둔다', () => {
  const moved = ledger(null, [finding('p1-F1', 'A'), finding('p2-F1', 'B', 'blocker')]);
  assert.deepEqual(titles(moved.issues), ['B', 'A']);
  assert.ok(moved.issues.every((item) => item.status === 'checking'));
  assert.equal(moved.plainSummary, '참석자 2명이 낸 의견 2건을 쟁점 2건으로 정리했습니다.');
  assert.ok(moved.notes.some((note) => note.includes('사회자가 정리하지 못해')));

  // 다른 참석자가 모두 실패해 혼자 남은 경우.
  const alone = ledger(null, [finding('p1-F1', 'A')], { verifierPool: ['p1'] });
  assert.equal(alone.issues[0].status, 'unchecked');
  assert.match(alone.issues[0].reason ?? '', /확인해 줄 다른 참석자가 없습니다/);

  // 남은 두 명이 같은 것을 지적했으면 서로가 확인한 셈이다.
  const pair = ledger(
    { issues: [{ title: 'A', findingIds: ['p1-F1', 'p2-F1'], category: 'check' }] },
    [finding('p1-F1', 'A'), finding('p2-F1', 'A')],
    { verifierPool: ['p1', 'p2'] }
  );
  assert.equal(pair.issues[0].status, 'confirmed');

  const parked = ledger({ issues: [{ title: 'A', findingIds: ['p1-F1'], category: '범위 밖', reason: '다음 회의에서' }] }, [finding('p1-F1', 'A')]);
  assert.equal(parked.issues[0].status, 'parked');
  assert.equal(parked.issues[0].question, undefined);

  const nothing = ledger(null, []);
  assert.deepEqual(nothing.issues, []);
  assert.deepEqual(nothing.notes, []);
  assert.equal(nothing.plainSummary, '참석자들이 낸 의견이 없습니다.');

  const idea = ledger(null, [finding('p1-F1', '이진 파일', 'blocker')], { kind: 'discuss' });
  assert.equal(idea.issues[0].severity, 'major');
  assert.equal(idea.issues[0].question, '이 제안에 찬성합니까: 이진 파일');
});

test('짧은 문답: 묻지 않은 쟁점 · 알 수 없는 입장은 버리고, 같은 사람의 답은 마지막 것만 남긴다', () => {
  const i1 = issue('I1');
  const i2 = issue('I2');
  const first = applyReplies({
    asked: [i1, i2],
    participantId: 'p2',
    round: 1,
    raw: {
      replies: [
        { issueId: 'I1', stance: 'agree', reason: '확인했습니다', amendment: '동의에는 붙지 않는 칸' },
        { issueId: '2', stance: '반대', reason: 'x'.repeat(900) },
        { issueId: 'I7', stance: 'agree' },
        { issueId: 'I1', stance: 'maybe' },
        '객체가 아닌 것',
      ],
    },
    maxReplyChars: 100,
    now: 'T1',
  });
  assert.deepEqual(first, { applied: 2, ignored: 2 });
  assert.deepEqual(i1.stances, [{ participantId: 'p2', round: 1, stance: 'agree', reason: '확인했습니다', createdAt: 'T1' }]);
  assert.equal(i2.stances[0].stance, 'disagree');
  assert.equal(i2.stances[0].reason.length, 150, '지시한 길이의 1.5배에서 자른다');

  applyReplies({
    asked: [i1],
    participantId: 'p2',
    round: 1,
    raw: { answers: [{ issue_id: 'i1', stance: 'amend', reason: '조건을 달면 맞다', amendment: '저장 중에만' }] },
    maxReplyChars: 100,
    now: 'T2',
  });
  assert.equal(i1.stances.length, 1);
  assert.equal(i1.stances[0].stance, 'amend');
  assert.equal(i1.stances[0].amendment, '저장 중에만');

  // 2회차(지적한 쪽)에는 철회 · 유지 · 수정만 뜻이 있다.
  const second = applyReplies({
    asked: [i2],
    participantId: 'p1',
    round: 2,
    raw: { replies: [{ issueId: 'I2', stance: 'agree' }, { issueId: 'I2', stance: '철회', reason: '제가 잘못 봤습니다' }] },
    maxReplyChars: 100,
    now: 'T3',
  });
  assert.deepEqual(second, { applied: 1, ignored: 1 });
  assert.deepEqual(i2.stances.map((s) => [s.participantId, s.round, s.stance]), [
    ['p2', 1, 'disagree'],
    ['p1', 2, 'withdraw'],
  ]);

  assert.deepEqual(applyReplies({ asked: [i1], participantId: 'p3', round: 1, raw: null, maxReplyChars: 100, now: 'T4' }), { applied: 0, ignored: 0 });
});

test('짧은 문답: 확인할 사람 · 되물을 사람을 참석자별로 묶고, 결과가 바뀔 수 없으면 되묻지 않는다', () => {
  const closeCall = issue('I1', { stances: [stance('p2', 1, 'disagree')] });
  const lost = issue('I2', { stances: [stance('p2', 1, 'disagree'), stance('p3', 1, 'disagree')] });
  const agreed = issue('I3', { stances: [stance('p2', 1, 'agree'), stance('p3', 1, 'amend')] });
  const settled = issue('I4', { status: 'confirmed', askWhom: [], stances: [stance('p2', 1, 'disagree')] });
  const shared = issue('I5', { raisedBy: ['p1', 'p2'], askWhom: ['p3'], stances: [stance('p3', 1, 'disagree')] });
  const all = [closeCall, lost, agreed, settled, shared];

  const verifiers = verifierAssignments(all);
  assert.deepEqual(verifiers.get('p2')?.map((item) => item.id), ['I1', 'I2', 'I3']);
  assert.deepEqual(verifiers.get('p3')?.map((item) => item.id), ['I1', 'I2', 'I3', 'I5']);
  assert.equal(verifiers.has('p1'), false);

  assert.deepEqual(tallyRound1(agreed), { support: 2, oppose: 0, responded: 2 });
  assert.deepEqual(tallyRound1(lost), { support: 0, oppose: 2, responded: 2 });

  const raisers = raiserAssignments(all, LIMITS);
  assert.deepEqual(raisers.get('p1')?.map((item) => item.id), ['I1', 'I5']);
  assert.deepEqual(raisers.get('p2')?.map((item) => item.id), ['I5']);
  assert.equal(raiserAssignments(all, { ...LIMITS, maxExchangesPerIssue: 1 }).size, 0);
});

test('쟁점 판정: 합의됐는지 AI에게 묻지 않고 머릿수로 가른다', () => {
  const cases: Array<{ name: string; patch: Partial<CouncilIssue>; status: CouncilIssueStatus; resolution: RegExp }> = [
    { name: '아무도 답하지 않음', patch: {}, status: 'unchecked', resolution: /답한 참석자가 없습니다/ },
    { name: '전원 동의', patch: { stances: [stance('p2', 1, 'agree'), stance('p3', 1, 'agree')] }, status: 'confirmed', resolution: /^다른 참석자가 확인했습니다\.$/ },
    { name: '반대 없이 수정 제안', patch: { stances: [stance('p2', 1, 'amend')] }, status: 'confirmed', resolution: /고칠 점이 함께/ },
    {
      name: '동의 1 · 반대 1 (지적자 포함 2:1)',
      patch: { stances: [stance('p2', 1, 'agree'), stance('p3', 1, 'disagree')] },
      status: 'confirmed',
      resolution: /찬성 2명 · 반대 1명.*반대 의견이 남아/,
    },
    { name: '반대 1 · 지적자 유지 (1:1)', patch: { stances: [stance('p2', 1, 'disagree'), stance('p1', 2, 'maintain')] }, status: 'needs_user', resolution: /찬성 1명 · 반대 1명/ },
    { name: '반대 1 · 되묻지 않음 (유지로 본다)', patch: { stances: [stance('p2', 1, 'disagree')] }, status: 'needs_user', resolution: /의견이 갈렸습니다/ },
    { name: '반대 2 (1:2)', patch: { stances: [stance('p2', 1, 'disagree'), stance('p3', 1, 'disagree')] }, status: 'dropped', resolution: /다수가 반대/ },
    { name: '지적자 철회', patch: { stances: [stance('p2', 1, 'disagree'), stance('p1', 2, 'withdraw')] }, status: 'dropped', resolution: /철회했습니다/ },
    {
      name: '지적자 2명 중 1명 철회 (1:1)',
      patch: { raisedBy: ['p1', 'p2'], stances: [stance('p3', 1, 'disagree'), stance('p1', 2, 'withdraw'), stance('p2', 2, 'maintain')] },
      status: 'needs_user',
      resolution: /찬성 1명 · 반대 1명/,
    },
    {
      name: '지적자가 아닌 사람의 2회차 철회는 세지 않는다',
      patch: { stances: [stance('p2', 1, 'disagree'), stance('p3', 2, 'withdraw')] },
      status: 'needs_user',
      resolution: /찬성 1명 · 반대 1명/,
    },
    {
      name: '같은 사람이 입장을 바꾸면 마지막 것만 센다',
      patch: { stances: [stance('p2', 1, 'disagree'), stance('p2', 1, 'agree')] },
      status: 'confirmed',
      resolution: /^다른 참석자가 확인했습니다\.$/,
    },
  ];
  for (const item of cases) {
    const result = resolveCheckedIssue(issue('I1', item.patch), 'review');
    assert.equal(result.status, item.status, item.name);
    assert.match(result.resolution, item.resolution, item.name);
  }
  assert.match(resolveCheckedIssue(issue('I1', { stances: [stance('p2', 1, 'agree')] }), 'discuss').resolution, /찬성했습니다/);
});

function finalLedger(): CouncilIssue[] {
  return [
    issue('I1', { title: '복구 없음', status: 'confirmed', suggestion: '임시 파일을 쓴다', raisedBy: ['p1', 'p2'] }),
    issue('I2', { title: '버튼 조건', status: 'confirmed' }),
    issue('I3', { title: '오타', status: 'minor' }),
    issue('I4', { title: '속도', status: 'dropped' }),
    issue('I5', {
      title: '완료 기준',
      status: 'needs_user',
      raisedBy: ['p3'],
      stances: [stance('p1', 1, 'disagree', '수동 확인으로 충분하다'), stance('p3', 2, 'maintain', '자동 검사여야 한다')],
    }),
    issue('I6', { title: '불러오기', status: 'parked', reason: '이번 범위 밖' }),
    issue('I7', { title: '기타', status: 'unchecked' }),
  ];
}

test('결론: 장부에 근거가 없는 할 일 · 결정은 걸러 내고, 빠뜨린 것은 채운다', () => {
  const brief = normalizeBrief({ goal: 'G', questions: ['Q1', 'Q2'] }, '안건', 'review');
  const { final, notes } = normalizeFinal({
    kind: 'review',
    brief,
    issues: finalLedger(),
    participants: PEOPLE,
    raw: {
      plainSummary: '두 가지를 고치고 한 가지는 직접 정하셔야 합니다.',
      answers: [{ question: '사회자가 바꿔 적은 질문', answer: 'A1', confidence: 'high' }],
      decisions: ['근거를 대지 않은 결정', { text: 'D1', issueId: 'I1' }, { text: '정해지지 않은 것', issueId: 'I5' }, { text: 'D1', issueId: 'I2' }],
      actionItems: [
        { text: '복구 절차를 적는다', issueId: 'I1', doneWhen: '1번 항목에 순서가 적혀 있음' },
        { text: '오타를 고친다', issueId: 'I3' },
        { text: '기각된 쟁점의 할 일', issueId: 'I4' },
        { text: '보류된 쟁점의 할 일', issueId: 'I6' },
        { text: '확인하지 못한 쟁점의 할 일', issueId: 'I7' },
        { text: '쟁점이 없는 할 일' },
        { text: '없는 쟁점의 할 일', issueId: 'I99' },
      ],
      // 선택지가 하나뿐이면 고를 것이 없으므로 문답 기록으로 다시 만든다.
      userDecisions: [{ issueId: 'I5', question: '자동 검사로 할까요?', options: [{ label: '자동', supporters: ['Codex'], reason: 'r' }] }],
      glossary: [{ term: '임시 파일', plain: '잠깐 쓰고 지우는 파일' }],
    },
  });

  assert.equal(final.plainSummary, '두 가지를 고치고 한 가지는 직접 정하셔야 합니다.');
  assert.deepEqual(final.answers, [
    { question: 'Q1', answer: 'A1', confidence: 'high' },
    { question: 'Q2', answer: '회의에서 이 질문의 답을 정리하지 못했습니다.', confidence: 'low' },
  ]);
  assert.deepEqual(final.decisions, ['D1']);
  assert.deepEqual(final.actionItems, [
    { text: '복구 절차를 적는다', issueId: 'I1', doneWhen: '1번 항목에 순서가 적혀 있음' },
    { text: '오타를 고친다', issueId: 'I3' },
    { text: '버튼 조건', issueId: 'I2' },
  ]);
  assert.deepEqual(final.userDecisions, [
    {
      issueId: 'I5',
      question: '완료 기준 — 지적대로 고칠까요?',
      options: [
        { label: '지적대로 고친다', supporters: ['p3'], reason: '자동 검사여야 한다' },
        { label: '지금대로 둔다', supporters: ['p1'], reason: '수동 확인으로 충분하다' },
      ],
    },
  ]);
  assert.deepEqual(final.parked, ['불러오기 — 이번 범위 밖']);
  assert.deepEqual(final.glossary, [{ term: '임시 파일', plain: '잠깐 쓰고 지우는 파일' }]);
  assert.ok(notes.some((note) => note.includes('수정 항목 5건')));
  assert.ok(notes.some((note) => note.includes('결정 사항 2건')));
  assert.ok(notes.some((note) => note.includes('쟁점 1건을 수정 목록에')));
});

test('결론: 사회자가 쓴 선택지는 받되 지지자는 참석자 번호로 맞추고, 누구인지 가를 수 없으면 뺀다', () => {
  const { final } = normalizeFinal({
    kind: 'review',
    issues: finalLedger(),
    participants: PEOPLE,
    raw: {
      userDecisions: [
        {
          issueId: 'I5',
          question: '완료 기준을 자동 검사로 할까요?',
          options: [
            { label: '자동 검사', supporters: ['Codex', 'p1 (Claude Code)', '없는 사람'], reason: '사람이 빠뜨리지 않는다' },
            { label: '수동 확인', supporters: 'agy, p3', reason: '지금은 충분하다' },
          ],
          recommendation: '자동 검사를 권합니다.',
        },
        { question: '쟁점과 무관하게 사회자가 물은 것', options: [{ label: '가' }, { label: '나' }] },
      ],
    },
  });
  assert.equal(final.userDecisions.length, 2, "'결정 필요' 쟁점을 이미 다뤘으면 다시 만들지 않는다");
  assert.deepEqual(final.userDecisions[0].options.map((option) => option.supporters), [['p3', 'p1'], ['p2', 'p3']]);
  assert.equal(final.userDecisions[0].recommendation, '자동 검사를 권합니다.');
  assert.equal(final.userDecisions[1].issueId, undefined);
  assert.deepEqual(final.answers, [], '목적서가 없으면 답할 질문도 없다');

  const twins: CouncilParticipant[] = [
    { ...PEOPLE[0], label: 'Claude Code 1' },
    { ...PEOPLE[0], id: 'p2', label: 'Claude Code 2' },
  ];
  const ambiguous = normalizeFinal({
    kind: 'review',
    issues: [],
    participants: twins,
    raw: { userDecisions: [{ question: 'Q', options: [{ label: '가', supporters: ['claude', 'Claude Code 2'] }, { label: '나', supporters: [] }] }] },
  });
  assert.deepEqual(ambiguous.final.userDecisions[0].options[0].supporters, ['p2']);
});

test('결론: 사회자가 쓰지 못하면 장부만으로 만들고, 자유 회의는 제안을 할 일로 바꾸지 않는다', () => {
  const mechanical = normalizeFinal({ kind: 'review', raw: null, issues: finalLedger(), participants: PEOPLE });
  assert.match(mechanical.final.plainSummary, /^쟁점 7건을 정리했습니다 \(/);
  assert.ok(mechanical.final.plainSummary.includes(summarizeLedger(finalLedger())));
  assert.deepEqual(mechanical.final.decisions, ['복구 없음', '버튼 조건']);
  assert.deepEqual(mechanical.final.actionItems, [
    { text: '임시 파일을 쓴다', issueId: 'I1' },
    { text: '버튼 조건', issueId: 'I2' },
  ]);
  assert.equal(mechanical.final.userDecisions.length, 1);
  assert.deepEqual(mechanical.notes, ['사회자가 결론을 쓰지 못해 쟁점 장부만으로 정리했습니다.']);

  const discuss = normalizeFinal({ kind: 'discuss', raw: { plainSummary: '끝' }, issues: finalLedger(), participants: PEOPLE });
  assert.deepEqual(discuss.final.actionItems, []);
  assert.equal(discuss.final.userDecisions[0].question, '완료 기준 — 이 제안을 채택할까요?');

  const clean = normalizeFinal({ kind: 'review', raw: null, issues: [], participants: PEOPLE });
  assert.match(clean.final.plainSummary, /지적된 문제가 없습니다/);
  assert.deepEqual(clean.final.actionItems, []);
  assert.equal(summarizeLedger([]), '쟁점 없음');
});

test('TASKS 내보내기: 한 줄에 한 일, 구분 기호가 본문에 섞여도 형식이 깨지지 않는다', () => {
  const brief = normalizeBrief({ goal: '저장 계획이 맞는지 확인한다.', outOfScope: ['불러오기'] }, '안건', 'review');
  const exported = buildTasksExport({
    title: '저장 계획 검토',
    agenda: '안건',
    brief,
    final: {
      plainSummary: '두 가지를 고칩니다.',
      answers: [],
      decisions: ['임시 파일을 쓴다'],
      actionItems: [{ text: '첫 줄\n둘째 줄 | 세로줄', issueId: 'I1', doneWhen: '기준 | 둘' }, { text: '기준이 없는 일' }],
      userDecisions: [
        {
          question: '자동 검사로 할까요?',
          options: [
            { label: '자동', supporters: ['p3'], reason: '빠뜨리지 않는다' },
            { label: '수동', supporters: ['p1'], reason: '' },
          ],
          recommendation: '자동',
        },
      ],
      parked: ['성능'],
      glossary: [],
    },
  });

  assert.equal(exported.taskCount, 2);
  assert.equal(
    exported.tasksMarkdown,
    [
      '# Tasks',
      '',
      '- [ ] [T1] 첫 줄 둘째 줄 / 세로줄 (쟁점 I1) | 완료기준: 기준 / 둘',
      '- [ ] [T2] 기준이 없는 일 | 완료기준: 회의에서 지적된 문제가 더 이상 남아 있지 않음',
      '',
    ].join('\n')
  );
  assert.match(exported.specMarkdown, /^# 저장 계획 검토 — 회의 결론\n/);
  assert.match(exported.specMarkdown, /## 2\. 확정 사항\n\n- 임시 파일을 쓴다\n/);
  assert.match(exported.specMarkdown, /## 3\. 다루지 않는 것\n\n- 불러오기\n- 성능\n/);
  assert.match(exported.specMarkdown, /- 자동 검사로 할까요\?\n {2}- 자동: 빠뜨리지 않는다\n {2}- 수동\n {2}- 사회자 권고: 자동\n/);

  const empty = buildTasksExport({
    title: 't',
    agenda: '안건 그대로',
    final: { plainSummary: 's', answers: [], decisions: [], actionItems: [], userDecisions: [], parked: [], glossary: [] },
  });
  assert.equal(empty.taskCount, 0);
  assert.match(empty.specMarkdown, /안건 그대로/);
  assert.match(empty.specMarkdown, /- 확정된 사항이 없습니다\./);
  assert.match(empty.specMarkdown, /## 4\. 미결 사항 \(직접 정해야 함\)\n\n- 없음\n/);
});

// ── 자유 회의 ────────────────────────────────────────────────────────────────
// 참석자는 고르지 않는 선택지도 비교하려고 함께 적는다. "적었다"를 "지지한다"로 세면, 모두가 반대한 선택지가
// 지지를 받은 것으로 집계된다(실제 AI로 돌린 시험에서 나온 문제). 아래는 그 구분을 지키는지 본다.

const NOW = '2026-01-01T00:00:00.000Z';

function proposal(id: string, title: string, position: CouncilPosition, questionIndex = 1, suggestion = ''): CouncilFinding {
  return { ...finding(id, title, 'major', suggestion), position, questionIndex };
}

/** 사회자의 정리를 흉내 낸다: 제목과 묶을 제안 번호만 적고, 분류는 일부러 실제 사회자가 틀렸던 값(confirmed)을 준다. */
const merged = (...groups: Array<[string, string[]]>) => ({
  issues: groups.map(([title, findingIds]) => ({ title, findingIds, category: 'confirmed' })),
});

const proposals = (raw: Record<string, unknown> | null, findings: CouncilFinding[], limits: Partial<CouncilLimits> = {}) =>
  buildIssueLedger({ kind: 'discuss', raw, findings, verifierPool: ['p1', 'p2', 'p3'], limits: { ...LIMITS, ...limits }, now: NOW });

const stand = (item: CouncilIssue) => ({ picked: item.pickedBy, raised: item.raisedBy, opposed: item.opposedBy, status: item.status, ask: item.askWhom });

test('자유 회의 — 각자 제안: 질문마다 하나만 고른 것으로 치고, 입장을 적지 않은 답은 첫 제안을 고른 것으로 본다', () => {
  const read = (items: Array<Record<string, unknown>>, questionCount = 2) =>
    normalizeFindings({ raw: { overall: '총평', findings: items }, participantId: 'p1', kind: 'discuss', max: 6, questionCount }).findings.map(
      (f) => [f.title, f.position, f.questionIndex]
    );

  assert.deepEqual(
    read([
      { title: 'A', detail: 'd', question: 1, stance: 'recommend' },
      { title: 'B', detail: 'd', question: 1, stance: 'recommend' },
      { title: 'C', detail: 'd', question: 'Q2', stance: '추천' },
      { title: 'D', detail: 'd', question: 5, stance: 'against' },
      { title: 'E', detail: 'd', stance: 'acceptable' },
      { title: 'F', detail: 'd', question: 2, stance: '모르는 말' },
    ]),
    [
      ['A', 'recommend', 1],
      ['B', 'acceptable', 1],
      ['C', 'recommend', 2],
      ['D', 'against', undefined],
      ['E', 'acceptable', undefined],
      ['F', 'acceptable', 2],
    ],
    '같은 질문의 두 번째 선택은 선택으로 세지 않고, 없는 질문 번호는 버린다'
  );
  assert.deepEqual(
    read([
      { title: 'X', detail: 'd', question: 1 },
      { title: 'Y', detail: 'd', question: 1 },
      { title: 'Z', detail: 'd', question: 2 },
    ]),
    [
      ['X', 'recommend', 1],
      ['Y', 'acceptable', 1],
      ['Z', 'recommend', 2],
    ],
    '입장을 하나도 적지 않은 답은 질문마다 첫 제안이 선택이다'
  );
  assert.deepEqual(
    read([
      { title: 'X', detail: 'd', question: 1, stance: 'acceptable' },
      { title: 'Y', detail: 'd', question: 1, stance: 'against' },
    ]).map((row) => row[1]),
    ['acceptable', 'against'],
    '고르지 않겠다는 답에 선택을 대신 만들어 넣지 않는다'
  );
  assert.deepEqual(
    read([{ title: 'X', detail: 'd', question: 7 }, { title: 'Y', detail: 'd' }], 1).map((row) => row[2]),
    [1, 1],
    '질문이 하나뿐이면 번호를 적지 않아도 그 질문의 답이다'
  );

  const review = normalizeFindings({ raw: { findings: [{ title: 'T', detail: 'd', evidence: 'e', stance: 'recommend', question: 1 }] }, participantId: 'p1', kind: 'review', max: 5 });
  assert.equal(review.findings[0].position, undefined, '문서 검토의 지적에는 입장이 없다');
  assert.equal(review.findings[0].questionIndex, undefined);
});

test('자유 회의 장부: 적었다고 지지가 아니다 — 고른 사람 · 받아들일 수 있다는 사람 · 권하지 않는 사람을 갈라 센다', () => {
  // 실제 시험에서 나온 모양: 둘이 A를, 한 명이 C를 골랐고, B는 적은 사람 모두가 권하지 않았다.
  const findings = [
    proposal('p1-F1', 'C 수동 저장', 'recommend'),
    proposal('p1-F2', 'A 타이머 저장', 'against', 1, '입력 중에 끊긴다'),
    proposal('p1-F3', 'B 변경 감지', 'against', 1, '구현이 무겁다'),
    proposal('p2-F1', 'A 타이머 저장', 'recommend'),
    proposal('p2-F2', 'B 변경 감지', 'against', 1, '과하다'),
    proposal('p3-F1', 'A 타이머 저장', 'recommend'),
  ];
  const { issues, notes, plainSummary } = proposals(
    merged(['A 타이머 저장', ['p1-F2', 'p2-F1', 'p3-F1']], ['B 변경 감지', ['p1-F3', 'p2-F2']], ['C 수동 저장', ['p1-F1']]),
    findings
  );
  assert.deepEqual(notes, []);
  assert.equal(
    plainSummary,
    '참석자 3명이 낸 의견 6건을 쟁점 3건으로 정리했습니다. 참석자들이 고른 제안: A 타이머 저장(2명), C 수동 저장(1명).',
    '몇 명이 골랐는지는 사회자의 글이 아니라 장부에서 세어 적는다'
  );
  assert.deepEqual(titles(issues), ['A 타이머 저장', 'C 수동 저장', 'B 변경 감지'], '많이 고른 제안부터 번호를 매긴다');
  const [a, c, b] = issues;

  assert.deepEqual(stand(a), { picked: ['p2', 'p3'], raised: ['p2', 'p3'], opposed: ['p1'], status: 'checking', ask: [] });
  assert.deepEqual(
    a.stances,
    [{ participantId: 'p1', round: 1, stance: 'disagree', reason: '입력 중에 끊긴다', createdAt: NOW }],
    '처음부터 권하지 않는다고 한 사람은 반대로 적어 두고 다시 묻지 않는다'
  );
  assert.deepEqual(stand(c), { picked: ['p1'], raised: ['p1'], opposed: [], status: 'checking', ask: ['p2', 'p3'] });
  assert.deepEqual(stand(b), { picked: [], raised: [], opposed: ['p1', 'p2'], status: 'dropped', ask: [] }, "사회자가 '확인됨'이라 해도 지지한 사람이 없으면 기각이다");
  assert.match(b.resolution ?? '', /지지한 참석자가 없습니다\(권하지 않음 2명\)/);
  assert.equal(issues.every((item) => item.questionIndex === 1), true);

  // 1회차: 아직 입장을 밝히지 않은 사람만 답한다.
  const round1 = verifierAssignments(issues);
  assert.deepEqual([...round1.keys()].sort(), ['p2', 'p3']);
  for (const pid of ['p2', 'p3']) {
    applyReplies({ asked: round1.get(pid) ?? [], participantId: pid, round: 1, raw: { replies: [{ issueId: c.id, stance: 'disagree', reason: 'A가 낫다' }] }, maxReplyChars: 400, now: NOW });
  }
  // 2회차: 반대를 받은 쪽이 한 번 답한다. 혼자 고른 C는 유지해도 결과가 같아 되묻지 않는다.
  const round2 = raiserAssignments(issues, LIMITS);
  assert.deepEqual([...round2].map(([pid, list]) => [pid, list.map((item) => item.title)]), [
    ['p2', ['A 타이머 저장']],
    ['p3', ['A 타이머 저장']],
  ]);
  for (const pid of ['p2', 'p3']) {
    applyReplies({ asked: round2.get(pid) ?? [], participantId: pid, round: 2, raw: { replies: [{ issueId: a.id, stance: 'maintain', reason: '끊김은 설정으로 줄일 수 있다' }] }, maxReplyChars: 400, now: NOW });
  }
  for (const item of issues) {
    if (item.status === 'checking') Object.assign(item, resolveCheckedIssue(item, 'discuss'));
  }
  assert.equal(a.status, 'confirmed');
  assert.match(a.resolution ?? '', /^찬성 2명 · 반대 1명으로 다수가 동의했습니다\. 반대 의견이 남아 있습니다\.$/);
  assert.equal(c.status, 'dropped');
  assert.match(c.resolution ?? '', /^찬성 1명 · 반대 2명으로 다수가 반대했습니다\.$/);
  assert.deepEqual(escalateDeadlock(issues), [], '다수의 지지를 얻은 제안이 있으면 되돌릴 것이 없다');
  assert.equal(summarizeLedger(issues, 'discuss'), '지지 다수 1 · 기각 2');
  assert.equal(summarizeLedger(issues), `${COUNCIL_STATUS_LABEL.confirmed} 1 · ${COUNCIL_STATUS_LABEL.dropped} 2`, '문서 검토의 낱말은 그대로다');
});

test('자유 회의 장부: 모두가 이미 지지했으면 묻지 않고, 아무도 고르지 않은 제안은 차선으로 적어만 둔다', () => {
  const findings = [
    proposal('p1-F1', 'A', 'recommend'),
    proposal('p1-F2', 'B', 'acceptable'),
    proposal('p1-F3', 'B2', 'acceptable'),
    proposal('p1-F4', 'X', 'acceptable', 2),
    proposal('p2-F1', 'A', 'recommend'),
    proposal('p2-F2', 'B', 'acceptable'),
    proposal('p2-F3', 'B2', 'against', 1, '위험하다'),
    proposal('p3-F1', 'C', 'recommend'),
    proposal('p3-F2', 'A', 'acceptable'),
    proposal('p3-F3', 'B2', 'against', 1, '비싸다'),
  ];
  const { issues } = proposals(
    merged(['A', ['p1-F1', 'p2-F1', 'p3-F2']], ['B', ['p1-F2', 'p2-F2']], ['B2', ['p1-F3', 'p2-F3', 'p3-F3']], ['C', ['p3-F1']], ['X', ['p1-F4']]),
    findings
  );
  assert.deepEqual(titles(issues), ['A', 'C', 'B', 'B2', 'X'], '질문 순서로, 그 안에서는 많이 고른 것부터');
  const [a, c, b, b2, x] = issues;

  assert.deepEqual(stand(a), { picked: ['p1', 'p2'], raised: ['p1', 'p2', 'p3'], opposed: [], status: 'confirmed', ask: [] });
  assert.equal(a.resolution, '의견을 낸 참석자 3명이 모두 지지했습니다(고름 2명 · 받아들일 수 있음 1명).');
  assert.deepEqual(stand(c), { picked: ['p3'], raised: ['p3'], opposed: [], status: 'checking', ask: ['p1', 'p2'] }, '과반이 고른 제안이 있어도 소수의 선택은 찬반을 듣는다');

  assert.equal(b.status, 'minor', '같은 질문에 고른 제안이 따로 있으면, 아무도 고르지 않은 제안은 묻지 않는다');
  assert.equal(b.reason, '고른 참석자가 없습니다(받아들일 수 있음 2명).');
  assert.deepEqual(b.askWhom, []);
  assert.equal(b2.status, 'dropped');
  assert.match(b2.resolution ?? '', /고른 참석자가 없고 권하지 않는다는 의견이 더 많습니다\(받아들일 수 있음 1명 · 권하지 않음 2명\)/);

  // 아무도 고르지 않은 질문은 고른 사람 대신 지지한 사람을 기준으로 예전처럼 찬반을 듣는다.
  assert.deepEqual(stand(x), { picked: [], raised: ['p1'], opposed: [], status: 'checking', ask: ['p2', 'p3'] });
  assert.equal(x.questionIndex, 2);
});

test('자유 회의 장부: 찬반을 묻는 수는 상한까지만이고, 부를 사람이 없는 판정은 상한을 쓰지 않는다', () => {
  const split = [
    proposal('p1-F1', 'A', 'recommend'),
    proposal('p2-F1', 'A', 'recommend'),
    proposal('p3-F1', 'C', 'recommend'),
  ];
  const raw = merged(['C', ['p3-F1']], ['A', ['p1-F1', 'p2-F1']]);
  const capped = proposals(raw, split, { maxDiscussIssues: 1 });
  const [a, c] = capped.issues;
  assert.deepEqual([a.title, a.status, a.askWhom], ['A', 'checking', ['p3']], '상한은 많이 고른 제안부터 쓴다');
  assert.equal(c.status, 'unchecked');
  assert.match(c.reason ?? '', /찬반을 묻는 제안 수\(1건\)를 넘어/);
  assert.ok(capped.notes.some((note) => note.includes('상한을 넘은 제안 1건') && note.includes(COUNCIL_STATUS_LABEL.unchecked)));

  // 모두가 처음부터 입장을 밝혔고 되묻기도 꺼 두었으면, 부를 사람이 없으므로 그 자리에서 머릿수로 가른다.
  const known = [
    proposal('p1-F1', 'A', 'against', 1, '느리다'),
    proposal('p2-F1', 'A', 'recommend'),
    proposal('p3-F1', 'A', 'recommend'),
  ];
  const settled = proposals(merged(['A', ['p1-F1', 'p2-F1', 'p3-F1']]), known, { maxDiscussIssues: 0, maxExchangesPerIssue: 1 });
  assert.equal(settled.issues[0].status, 'confirmed');
  assert.equal(settled.issues[0].resolution, '찬성 2명 · 반대 1명으로 다수가 동의했습니다. 반대 의견이 남아 있습니다.');
  assert.equal(settled.issues[0].question, undefined, '아무에게도 묻지 않는 제안에는 확인 질문을 두지 않는다');

  // 되묻기가 켜져 있으면 지지한 쪽이 반대 근거에 한 번 답할 기회를 갖는다(새로 물을 사람은 없다).
  const pending = proposals(merged(['A', ['p1-F1', 'p2-F1', 'p3-F1']]), known);
  assert.deepEqual([pending.issues[0].status, pending.issues[0].askWhom], ['checking', []]);
  assert.deepEqual([...verifierAssignments(pending.issues).keys()], []);
  assert.deepEqual([...raiserAssignments(pending.issues, LIMITS).keys()], ['p2', 'p3']);
});

test('자유 회의 장부: 사회자의 분류는 범위 밖만 받고, 그 이유도 그때만 싣는다', () => {
  const findings = [
    proposal('p1-F1', 'A', 'recommend'),
    proposal('p2-F1', 'A', 'recommend'),
    proposal('p3-F1', 'A', 'recommend'),
    proposal('p1-F2', '화면 색 바꾸기', 'acceptable'),
    proposal('p2-F2', '빠뜨린 제안', 'acceptable'),
  ];
  const { issues, notes } = proposals(
    {
      issues: [
        { title: 'A', findingIds: ['p1-F1', 'p2-F1', 'p3-F1'], category: 'check', reason: '찬반으로 답할 수 있는 선택지입니다.' },
        { title: '화면 색 바꾸기', findingIds: ['p1-F2'], category: 'parked', reason: '목적서의 다루지 않는 것에 해당합니다.' },
      ],
    },
    findings
  );
  const byTitle = (title: string) => issues.find((item) => item.title === title)!;
  assert.equal(byTitle('A').status, 'confirmed');
  assert.equal(byTitle('A').reason, undefined, "'범위 밖'이 아닌 분류의 이유는 쓸 데가 없어 싣지 않는다");
  assert.deepEqual([byTitle('화면 색 바꾸기').status, byTitle('화면 색 바꾸기').reason], ['parked', '목적서의 다루지 않는 것에 해당합니다.']);
  // 사회자가 빠뜨린 제안은 조용히 사라지지 않고, 왜 따로 올라왔는지가 남는다.
  assert.equal(byTitle('빠뜨린 제안').status, 'minor');
  assert.equal(byTitle('빠뜨린 제안').reason, '고른 참석자가 없습니다(받아들일 수 있음 1명).');
  assert.ok(notes.some((note) => note.includes('사회자의 정리에서 빠진 제안 1건')));

  // 같은 질문에 고른 제안이 없어 찬반을 묻게 되는 빠진 제안에는 그 사정을 적어 둔다.
  const lone = proposals({ issues: [] }, [proposal('p1-F1', '혼자 낸 제안', 'recommend')]);
  assert.deepEqual([lone.issues[0].status, lone.issues[0].reason], ['checking', '사회자의 정리에서 빠져 있어 따로 올렸습니다.']);
});

test('자유 회의 교착: 서로 다른 제안을 골라 전부 기각되면, 가장 많이 고른 제안들을 사용자 결정으로 올린다', () => {
  // 질문 1은 모두 A를 골랐고, 질문 2는 셋이 저마다 다른 것을 고르고 서로의 선택을 권하지 않았다.
  const findings = [
    proposal('p1-F1', 'A', 'recommend'),
    proposal('p1-F2', 'X', 'recommend', 2),
    proposal('p1-F3', 'Y', 'against', 2, 'Y는 느리다'),
    proposal('p1-F4', 'Z', 'against', 2, 'Z는 비싸다'),
    proposal('p2-F1', 'A', 'recommend'),
    proposal('p2-F2', 'Y', 'recommend', 2),
    proposal('p2-F3', 'X', 'against', 2, 'X는 위험하다'),
    proposal('p2-F4', 'Z', 'against', 2, 'Z는 비싸다'),
    proposal('p3-F1', 'A', 'recommend'),
    proposal('p3-F2', 'Z', 'recommend', 2),
    proposal('p3-F3', 'X', 'against', 2, 'X는 위험하다'),
    proposal('p3-F4', 'Y', 'against', 2, 'Y는 느리다'),
  ];
  const raw = merged(
    ['A', ['p1-F1', 'p2-F1', 'p3-F1']],
    ['X', ['p1-F2', 'p2-F3', 'p3-F3']],
    ['Y', ['p1-F3', 'p2-F2', 'p3-F4']],
    ['Z', ['p1-F4', 'p2-F4', 'p3-F2']]
  );
  // 찬반을 물을 예산이 0이어도, 모두가 입장을 밝힌 제안은 부를 사람이 없어 그대로 판정된다.
  const { issues, notes } = proposals(raw, findings, { maxDiscussIssues: 0 });
  assert.deepEqual(issues.map((item) => [item.id, item.title, item.status, item.questionIndex]), [
    ['I1', 'A', 'confirmed', 1],
    ['I2', 'X', 'needs_user', 2],
    ['I3', 'Y', 'needs_user', 2],
    ['I4', 'Z', 'needs_user', 2],
  ]);
  assert.match(issues[1].resolution ?? '', /다수의 지지를 얻은 제안이 없습니다\(이 제안을 고른 참석자 1명\)/);
  assert.match(
    proposals({ ...raw, plainSummary: '두 가지를 정합니다.' }, findings).plainSummary,
    /^두 가지를 정합니다\. 참석자들이 고른 제안: 질문 1 — A\(3명\) \/ 질문 2 — X\(1명\), Y\(1명\), Z\(1명\)\.$/
  );
  assert.ok(notes.some((note) => note.includes('제안 3건을 직접 정하실 것으로 올렸습니다')));
  assert.equal(verifierAssignments(issues).size, 0, '모두가 입장을 밝혔으니 더 물을 것이 없다');

  // 결론: 갈린 세 제안을 "어느 것으로 갈지" 하나의 결정으로 묶는다.
  const brief = normalizeBrief({ goal: 'G', questions: ['저장 형식은?', '저장 시점은?'] }, '안건', 'discuss');
  const mechanical = normalizeFinal({ kind: 'discuss', raw: null, brief, issues, participants: PEOPLE });
  assert.deepEqual(mechanical.final.userDecisions, [
    {
      issueId: 'I2, I3, I4',
      question: '저장 시점은? — 참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.',
      options: [
        { label: 'X', supporters: ['p1'], reason: 'X 설명' },
        { label: 'Y', supporters: ['p2'], reason: 'Y 설명' },
        { label: 'Z', supporters: ['p3'], reason: 'Z 설명' },
      ],
    },
  ]);
  assert.deepEqual(mechanical.final.decisions, ['질문 1 — A (고른 참석자 3명)'], '질문이 여럿이면 어느 질문의 답인지 함께 적는다');
  assert.match(mechanical.final.plainSummary, /지지 다수 1 · 결정 필요 3/);

  // 사회자가 직접 묶어 쓴 결정이 있으면 그것을 쓰고 같은 것을 또 만들지 않는다.
  const written = normalizeFinal({
    kind: 'discuss',
    brief,
    issues,
    participants: PEOPLE,
    raw: {
      plainSummary: '저장 시점은 직접 정하셔야 합니다.',
      actionItems: [{ text: 'A로 구현한다', issueId: 'I1' }, { text: 'X도 준비한다', issueId: 'I2' }],
      userDecisions: [
        {
          issueId: 'I2, I3, I4',
          question: '저장 시점을 무엇으로 할까요?',
          options: [
            { label: 'X', supporters: ['p1'], reason: '단순하다' },
            { label: 'Y', supporters: ['p2'], reason: '안전하다' },
            { label: 'Z', supporters: ['p3'], reason: '빠르다' },
          ],
        },
      ],
    },
  });
  assert.equal(written.final.userDecisions.length, 1);
  assert.equal(written.final.userDecisions[0].question, '저장 시점을 무엇으로 할까요?');
  assert.equal(written.final.userDecisions[0].issueId, 'I2, I3, I4', '묶은 쟁점 번호를 모두 남긴다');
  assert.deepEqual(written.final.actionItems, [{ text: 'A로 구현한다', issueId: 'I1' }]);
  assert.ok(written.notes.some((note) => note.includes("'지지 다수' 쟁점을 근거로 대지 않은 할 일 1건")));
});

test('자유 회의 교착: 고른 사람이 스스로 거둔 제안과, 답이 이미 있는 질문은 되돌리지 않는다', () => {
  const dropped = (id: string, picker: string, patch: Partial<CouncilIssue> = {}) =>
    issue(id, { status: 'dropped', raisedBy: [picker], pickedBy: [picker], questionIndex: 1, askWhom: [], ...patch });

  const withdrawn = [
    dropped('I1', 'p1', { stances: [stance('p2', 1, 'disagree'), stance('p1', 2, 'withdraw')] }),
    dropped('I2', 'p2'),
    dropped('I3', 'p3'),
  ];
  assert.deepEqual(escalateDeadlock(withdrawn).map((item) => item.id), ['I2', 'I3']);
  assert.deepEqual(withdrawn.map((item) => item.status), ['dropped', 'needs_user', 'needs_user']);

  const answered = [dropped('I1', 'p1'), dropped('I2', 'p2'), issue('I3', { status: 'confirmed', pickedBy: ['p3'], questionIndex: 1 })];
  assert.deepEqual(escalateDeadlock(answered), [], '같은 질문에 다수의 지지를 얻은 제안이 있으면 기각은 기각이다');

  const alone = [dropped('I1', 'p1'), dropped('I2', 'p2', { questionIndex: 2 })];
  assert.deepEqual(escalateDeadlock(alone), [], '한 질문에 기각된 제안이 하나뿐이면 갈린 것이 아니다');

  const uneven = [
    dropped('I1', 'p1', { raisedBy: ['p1', 'p2'], pickedBy: ['p1', 'p2'] }),
    dropped('I2', 'p3', { raisedBy: ['p3', 'p4'], pickedBy: ['p3', 'p4'] }),
    dropped('I3', 'p5'),
  ];
  assert.deepEqual(escalateDeadlock(uneven).map((item) => item.id), ['I1', 'I2'], '가장 많이 고른 제안들만 올린다');

  const legacy = [issue('I1', { status: 'dropped' }), issue('I2', { status: 'dropped' })];
  assert.deepEqual(escalateDeadlock(legacy), [], '고른 사람 기록이 없는 회의(문서 검토)는 건드리지 않는다');
});

test('자유 회의 결론: 차선은 할 일의 근거가 되지 못하고, 사회자가 비운 결정 사항은 고른 사람 수와 함께 채운다', () => {
  const issues = [
    issue('I1', { title: 'A', status: 'confirmed', raisedBy: ['p1', 'p2', 'p3'], pickedBy: ['p1', 'p2'], questionIndex: 1 }),
    issue('I2', { title: 'B', status: 'minor', raisedBy: ['p1', 'p3'], pickedBy: [], questionIndex: 1 }),
  ];
  const { final, notes } = normalizeFinal({
    kind: 'discuss',
    issues,
    participants: PEOPLE,
    raw: {
      plainSummary: 'A로 갑니다.',
      decisions: [{ text: 'B도 채택한다', issueId: 'I2' }],
      actionItems: [{ text: 'A를 구현한다', issueId: 'I1' }, { text: 'B를 구현한다', issueId: 'I2' }],
    },
  });
  assert.deepEqual(final.actionItems, [{ text: 'A를 구현한다', issueId: 'I1' }]);
  assert.deepEqual(final.decisions, ['A (고른 참석자 2명)'], '차선을 근거로 댄 결정은 받지 않고, 지지 다수 제안으로 채운다');
  assert.ok(notes.some((note) => note.includes('할 일 1건')));
  assert.ok(notes.some((note) => note.includes("'지지 다수' 쟁점을 근거로 대지 않은 결정 사항 1건")));
});

test('참석자 번호: 사회자가 글에 적은 p1 · p2는 이름으로 바꾸고, 다른 낱말의 일부는 건드리지 않는다', () => {
  // 앞의 세 문장은 실제 회의에서 사회자가 쓴 것이다. 읽는 사람은 p3가 누구인지 알 수 없다.
  const cases: Array<[string, string]> = [
    ['세 참석자(p1, p2, p3)가 모두 A안을 골랐습니다.', '세 참석자(Claude Code, AGY, Codex)가 모두 A안을 골랐습니다.'],
    ['알림이 필요하다고 p3가 총평에서 제시했습니다.', '알림이 필요하다고 Codex가 총평에서 제시했습니다.'],
    ['p1은 받아들일 수 있다고만 했고, p2와 p3는 반대했습니다.', 'Claude Code는 받아들일 수 있다고만 했고, AGY와 Codex는 반대했습니다.'],
    // 번호(피원)와 이름은 끝소리가 달라 조사도 함께 맞춘다. 낱말 안에 붙은 것('이라는')은 조사만 그대로 둔다.
    ['p1이 낸 제안을 p1과 p2가 봤고 p1으로 정했습니다.', 'Claude Code가 낸 제안을 Claude Code와 AGY가 봤고 Claude Code로 정했습니다.'],
    ['p1의 의견은 p1만 압니다. p1을 따릅니다. p1이라는 이름.', 'Claude Code의 의견은 Claude Code만 압니다. Claude Code를 따릅니다. Claude Code이라는 이름.'],
    // 번호와 이름을 함께 적으면 이름 하나만 남긴다.
    ['p3(Codex)가 골랐고 Claude Code (p1)는 반대했습니다.', 'Codex가 골랐고 Claude Code는 반대했습니다.'],
  ];
  for (const [written, expected] of cases) assert.equal(nameParticipants(written, PEOPLE), expected);

  for (const kept of ['의견 p1-f2를 근거로 합니다.', 'P1 우선순위 버그', 'step1과 xp2, p2p 연결', 'p9는 없는 참석자입니다.', 'p10과 p1_old', '']) {
    assert.equal(nameParticipants(kept, PEOPLE), kept);
  }
  assert.equal(nameParticipants('p2가 골랐고 p2를 따릅니다.', [{ id: 'p2', label: '검토자 갑' }]), '검토자 갑이 골랐고 검토자 갑을 따릅니다.');
  assert.equal(nameParticipants('p1은 반대', []), 'p1은 반대', '참석자를 모르면 그대로 둔다');
});

test('참석자 번호: 쟁점 정리와 결론에 저장되는 사회자의 글에는 번호가 남지 않는다', () => {
  const findings = [finding('p1-F1', '저장 위치'), finding('p2-F1', '저장 위치 누락')];
  const built = ledger(
    {
      plainSummary: 'p1과 p2가 같은 곳을 짚었습니다.',
      issues: [{ title: 'p2가 짚은 저장 위치', summary: 'p1(Claude Code)도 같은 내용입니다.', findingIds: ['p1-F1', 'p2-F1'], category: 'confirmed', reason: 'p1, p2 두 명' }],
    },
    findings,
    { participants: PEOPLE }
  );
  assert.equal(built.plainSummary, 'Claude Code와 AGY가 같은 곳을 짚었습니다.');
  assert.deepEqual(
    [built.issues[0].title, built.issues[0].summary, built.issues[0].reason],
    ['AGY가 짚은 저장 위치', 'Claude Code도 같은 내용입니다.', 'Claude Code, AGY 두 명']
  );
  assert.deepEqual(built.issues[0].findingIds, ['p1-F1', 'p2-F1'], '의견 번호는 글이 아니라 근거를 잇는 값이라 그대로다');

  const { final } = normalizeFinal({
    kind: 'review',
    issues: finalLedger(),
    participants: PEOPLE,
    raw: {
      plainSummary: 'p1과 p3가 확인했습니다.',
      decisions: [{ text: 'p2의 지적대로 고친다', issueId: 'I1' }],
      actionItems: [{ text: 'p3가 말한 위치를 적는다', issueId: 'I1', doneWhen: 'p1이 다시 본다' }],
      userDecisions: [
        {
          issueId: 'I5',
          question: 'p3의 제안대로 할까요?',
          options: [
            { label: 'p3 안', supporters: ['p3'], reason: 'p3가 총평에서 제시' },
            { label: '지금대로', supporters: ['p1'], reason: 'p1은 충분하다고 봄' },
          ],
          recommendation: 'p3 쪽을 권합니다.',
        },
      ],
    },
  });
  assert.equal(final.plainSummary, 'Claude Code와 Codex가 확인했습니다.');
  assert.deepEqual(final.decisions, ['AGY의 지적대로 고친다']);
  assert.deepEqual(final.actionItems[0], { text: 'Codex가 말한 위치를 적는다', issueId: 'I1', doneWhen: 'Claude Code가 다시 본다' });
  assert.deepEqual(final.userDecisions[0], {
    issueId: 'I5',
    question: 'Codex의 제안대로 할까요?',
    options: [
      { label: 'Codex 안', supporters: ['p3'], reason: 'Codex가 총평에서 제시' },
      { label: '지금대로', supporters: ['p1'], reason: 'Claude Code는 충분하다고 봄' },
    ],
    recommendation: 'Codex 쪽을 권합니다.',
  });
});
