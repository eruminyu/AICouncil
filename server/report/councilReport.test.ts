import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  CouncilBrief,
  CouncilFinal,
  CouncilFinding,
  CouncilIssue,
  CouncilState,
} from '../../shared/types.js';
import { COUNCIL_BUILTIN_GLOSSARY, COUNCIL_STATUS_LABEL } from '../../shared/councilLabels.js';
import { renderCouncilMarkdown, renderCouncilReport, type CouncilReportInput } from './councilReport.js';

const AT = '2026-12-29T05:00:00.000Z';

function brief(over: Partial<CouncilBrief> = {}): CouncilBrief {
  return {
    plainSummary: '저장 기능 계획을 점검합니다.',
    goal: '계획에 빠진 것이 없는지 본다.',
    inScope: ['저장 순서'],
    outOfScope: ['화면 디자인'],
    questions: ['이대로 만들어도 되는가?'],
    doneWhen: '질문에 모두 답하면 끝난다.',
    missingInfo: [],
    glossary: [],
    approved: false,
    ...over,
  };
}

function finding(over: Partial<CouncilFinding> = {}): CouncilFinding {
  return {
    id: 'p1-F1',
    participantId: 'p1',
    title: '되돌리기 없음',
    detail: '실패하면 복구할 수 없다.',
    evidence: 'docs/plan.md 12행',
    suggestion: '백업을 먼저 만든다.',
    severity: 'major',
    ...over,
  };
}

function issue(over: Partial<CouncilIssue> = {}): CouncilIssue {
  return {
    id: 'I1',
    title: '되돌리기 없음',
    summary: '실패했을 때 되돌릴 방법이 없다.',
    severity: 'major',
    status: 'confirmed',
    raisedBy: ['p1'],
    findingIds: ['p1-F1'],
    askWhom: ['p2'],
    stances: [],
    ...over,
  };
}

function final(over: Partial<CouncilFinal> = {}): CouncilFinal {
  return {
    plainSummary: '두 가지만 고치면 됩니다.',
    answers: [{ question: '이대로 만들어도 되는가?', answer: '고친 뒤에 가능하다.', confidence: 'high' }],
    decisions: ['백업을 먼저 만든다.'],
    actionItems: [{ text: '백업 단계를 추가한다.', issueId: 'I1', doneWhen: '복구 시험을 통과한다.' }],
    userDecisions: [
      { question: '보관 기간은?', options: [{ label: '7일', supporters: ['p1'], reason: '용량이 적다.' }], recommendation: '7일' },
    ],
    parked: ['화면 색상'],
    glossary: [],
    ...over,
  };
}

function council(over: Partial<CouncilState> = {}): CouncilState {
  return {
    version: 1,
    kind: 'review',
    phase: 'awaiting_brief',
    moderator: { agentId: 'claude' },
    participants: [
      { id: 'p1', agentId: 'claude', label: '참석자 하나', lens: '빠진 것', status: 'done' },
      { id: 'p2', agentId: 'codex', label: '참석자 둘', lens: '위험', status: 'done' },
    ],
    limits: {
      maxFindingsPerParticipant: 6,
      maxDiscussIssues: 5,
      maxExchangesPerIssue: 2,
      maxReplyChars: 500,
      reviewTimeoutSec: 600,
      shortTimeoutSec: 180,
      moderatorTimeoutSec: 300,
    },
    autoApproveBrief: false,
    findings: [],
    participantSummaries: {},
    issues: [],
    log: [],
    stats: { calls: 3, totalTokens: 12345, costUsd: 0, durationMs: 65000 },
    checkpoints: {},
    ...over,
  };
}

function input(state: CouncilState, over: Partial<CouncilReportInput> = {}): CouncilReportInput {
  return {
    sessionId: 's-1',
    title: '저장 계획 검토',
    agenda: '계획을 봐 주세요',
    projectPath: 'C:\\work\\demo',
    pinnedFiles: ['docs/plan.md'],
    council: state,
    ...over,
  };
}

const complete = (over: Partial<CouncilState> = {}) =>
  council({ phase: 'done', brief: brief({ approved: true }), findings: [finding()], issues: [issue()], final: final(), ...over });

const render = (state: CouncilState, opts: Parameters<typeof renderCouncilReport>[1] = {}) =>
  renderCouncilReport(input(state), { generatedAt: AT, ...opts });

const tipCount = (html: string, term: string) => html.split(`>${term}</span>`).length - 1;

test('목적서만 있으면 초기 플랜과 확인 요청만 보인다', () => {
  const html = render(council({ brief: brief({ missingInfo: ['대상 버전'] }) }));
  assert.match(html, /<h2>초기 플랜<\/h2>/);
  assert.match(html, /목적서를 확인해 주세요/);
  assert.match(html, /확인이 필요한 정보/);
  assert.doesNotMatch(html, /최종 요약/);
  assert.doesNotMatch(html, /중간 요약/);
});

test('회의를 시작할 때 고른 모델 조합과 추론 강도를 문서 머리와 참석자 표에 적는다', () => {
  const picked = council({
    brief: brief(),
    moderator: { agentId: 'claude', modelOverride: 'opus', effortOverride: 'max' },
    participants: [
      { id: 'p1', agentId: 'claude', label: '참석자 하나', lens: '빠진 것', status: 'done', modelOverride: '', effortOverride: 'low' },
      { id: 'p2', agentId: 'agy', label: '참석자 둘', lens: '위험', status: 'done', modelOverride: 'gemini-helium-low', effortOverride: 'low' },
    ],
    lineup: {
      preset: 'light',
      presetLabel: '가볍게',
      effort: 'low',
      effortLabel: '낮음',
      agents: { claude: { model: '', effort: 'low' }, agy: { model: 'gemini-helium-low', effort: 'low' } },
      moderator: { model: 'opus', effort: 'max' },
      notes: ['Codex: <b>gpt-6-luna</b> 모델은 xhigh 강도를 받지 않아 가장 가까운 high 강도를 씁니다.'],
    },
  });
  const line = '모델 조합 가볍게 · 추론 강도 낮음 — Claude Code 기본 모델 · low / AGY gemini-helium-low / 사회자(Claude Code) opus · max';

  for (const variant of ['standalone', 'embed'] as const) {
    const html = render(picked, { variant });
    assert.ok(html.indexOf(line) > 0 && html.indexOf(line) < html.indexOf('<main>'), `${variant}: 문서를 열자마자 보이는 자리에 있다`);
    assert.match(html, /모델 조합 <b>가볍게<\/b> · 추론 강도 <b>낮음<\/b>/);
    // 빈 값은 "그 도구의 기본 모델"을 고른 것이므로 빈칸으로 두지 않는다.
    assert.match(html, /<td>Claude Code · 기본 모델 · low<\/td>/);
    assert.match(html, /<td>AGY · gemini-helium-low<\/td>/, '강도가 이름에 든 모델은 강도를 두 번 적지 않는다');
    assert.match(html, /<td>Claude Code · opus · max<\/td><td>회의 진행과 정리<\/td>/);
    assert.match(html, /<h3>고른 대로 맞추지 못한 것<\/h3><ul><li>Codex: &lt;b&gt;gpt-6-luna&lt;\/b&gt; 모델은 xhigh 강도를 받지 않아/);
  }

  const markdown = renderCouncilMarkdown(input(picked));
  assert.ok(markdown.includes(`- 모델: ${line}`));
  assert.match(markdown, /^- 알림: Codex: &lt;b>gpt-6-luna&lt;\/b> 모델은 xhigh 강도를 받지 않아/m);

  // 이 기록이 생기기 전의 회의는 전처럼 따로 정한 값만 적고, 없는 내용을 지어내지 않는다.
  const old = render(council({ brief: brief(), moderator: { agentId: 'claude', modelOverride: 'opus' } }));
  assert.doesNotMatch(old, /모델 조합|기본 모델|고른 대로 맞추지 못한 것/);
  assert.match(old, /<td>Claude Code · opus<\/td><td>회의 진행과 정리<\/td>/);
  assert.match(old, /<td>Codex<\/td>/);
  assert.doesNotMatch(renderCouncilMarkdown(input(council({ brief: brief() }))), /^- 모델:/m);
});

test('AI가 쓴 글의 태그와 속성 탈출이 그대로 나오지 않는다', () => {
  const evil = `<script>alert(1)</script>"onmouseover='x' </style><img src=x>`;
  const state = complete({
    phase: 'error',
    error: evil,
    brief: brief({ plainSummary: `핵심어 ${evil} \`${evil}\``, goal: evil, userNote: evil, glossary: [{ term: '핵심어', plain: evil }] }),
    participants: [{ id: 'p1', agentId: 'claude', label: evil, lens: evil, status: 'failed', error: evil, modelOverride: evil }],
    participantSummaries: { p1: evil },
    findings: [finding({ title: evil, detail: evil, evidence: evil, suggestion: evil })],
    issues: [
      issue({
        id: evil,
        title: evil,
        summary: evil,
        question: evil,
        resolution: evil,
        reason: evil,
        stances: [{ participantId: evil, round: 1, stance: 'amend', reason: evil, amendment: evil, createdAt: AT }],
      }),
    ],
    final: final({
      decisions: [evil],
      userDecisions: [{ question: evil, options: [{ label: evil, supporters: [evil], reason: evil }], recommendation: evil }],
      glossary: [{ term: evil, plain: evil }],
    }),
  });
  const hostile = input(state, { title: evil, agenda: evil, sessionId: evil, projectPath: evil, pinnedFiles: [evil] });
  for (const variant of ['standalone', 'embed'] as const) {
    const html = renderCouncilReport(hostile, { variant, generatedAt: evil });
    assert.doesNotMatch(html, /<script|<img/i);
    assert.doesNotMatch(html, /"onmouseover/);
    assert.equal(html.split('</style>').length - 1, 1);
    // 이스케이프된 글을 지우고 남은 태그 안에 이벤트 속성이 없어야 한다.
    assert.doesNotMatch(html, /<[^>]*\son[a-z]+=/i);
    assert.match(html, /data-tip="&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;onmouseover=&#39;x&#39;/);
  }
});

test('용어는 구역마다 처음 한 번만, 긴 용어부터 풀이한다', () => {
  const html = render(
    council({
      brief: brief({
        plainSummary: '세이브 슬롯과 세이브 슬롯, 그리고 세이브. 다시 세이브.',
        glossary: [
          { term: '세이브', plain: '저장' },
          { term: '세이브 슬롯', plain: '저장 "칸" & 자리' },
        ],
      }),
    }),
  );
  assert.equal(tipCount(html, '세이브 슬롯'), 1);
  assert.equal(tipCount(html, '세이브'), 1);
  assert.match(html, /data-tip="저장 &quot;칸&quot; &amp; 자리">세이브 슬롯<\/span>과 세이브 슬롯, 그리고 <span/);
});

test('코드 · 파일 경로 · 다른 낱말 속에서는 용어를 건드리지 않는다', () => {
  const html = render(
    council({
      brief: brief({
        plainSummary: '`API` 와 src/API/index.ts 와 docs/API.md 와 rapid 다음의 api를 본다. Node.js로 만든다.',
        glossary: [
          { term: 'API', plain: '프로그램끼리 부르는 약속' },
          { term: 'Node.js', plain: '자바스크립트 실행기' },
        ],
      }),
    }),
  );
  assert.match(html, /<code>API<\/code> 와 src\/API\/index\.ts 와 docs\/API\.md 와 rapid 다음의 <span class="term"[^>]*>api<\/span>를/);
  assert.equal(tipCount(html, 'Node.js'), 1);
});

test('용어 풀이 목록은 용어를 한 번만 싣고 AI의 풀이를 우선한다', () => {
  const html = render(council({ brief: brief({ glossary: [{ term: '사회자', plain: '진행을 맡은 AI입니다' }] }) }));
  assert.equal(html.split('<dt>사회자</dt>').length - 1, 1);
  assert.match(html, /<dt>사회자<\/dt><dd>진행을 맡은 AI입니다<\/dd>/);
  const builtin = COUNCIL_BUILTIN_GLOSSARY.find((entry) => entry.term === '사회자');
  assert.ok(builtin && !html.includes(builtin.plain));
});

test('upTo는 그 단계까지만 그리고, 지난 시점이면 사본임을 알린다', () => {
  const plan = render(complete(), { upTo: 'plan' });
  assert.match(plan, /<h2>초기 플랜<\/h2>/);
  assert.match(plan, /시점의 사본입니다/);
  assert.doesNotMatch(plan, /중간 요약|최종 요약|되돌리기 없음/);
  const mid = render(complete(), { upTo: 'midpoint' });
  assert.match(mid, /<h2>중간 요약<\/h2>/);
  assert.match(mid, /<details class="past">/);
  assert.doesNotMatch(mid, /최종 요약/);
});

test('가장 최근 구역이 맨 위에 펼쳐지고 앞 구역은 접힌다', () => {
  const html = render(complete());
  const at = (text: string) => html.indexOf(text);
  assert.ok(at('<h2>최종 요약</h2>') > 0);
  assert.ok(at('<h2>최종 요약</h2>') < at('<summary class="sec">중간 요약'));
  assert.ok(at('<summary class="sec">중간 요약') < at('<summary class="sec">초기 플랜'));
});

test('embed와 standalone의 규칙이 다르다', () => {
  const embed = render(complete(), { variant: 'embed', autoRefreshSec: 5 });
  assert.doesNotMatch(embed, /http-equiv/);
  assert.match(embed, /var\(--background/);
  assert.doesNotMatch(embed, /\d+v(?:h|min|max)\b|:root|margin: 0 auto/);
  for (const [, rule] of embed.matchAll(/(?:^|\n)(?:html, )?body \{([^}]*)\}/g)) {
    assert.doesNotMatch(rule, /max-width|padding|margin: (?!0;)/);
  }
  // Orca 토큰은 읽기만 하고 다시 정의하지 않는다.
  assert.doesNotMatch(embed, /[\s;{]--(?!r-)[a-z-]+\s*:/);

  const standalone = render(complete(), { autoRefreshSec: 5 });
  assert.match(standalone, /<meta http-equiv="refresh" content="5">/);
  assert.match(standalone, /5초마다 새로고침/);
  assert.match(standalone, /prefers-color-scheme: dark/);
  assert.doesNotMatch(render(complete()), /http-equiv="refresh"/);
});

test('자유 회의에서는 칸 이름이 제안 · 장점 · 우려로 바뀐다', () => {
  const html = render(complete({ kind: 'discuss' }));
  assert.match(html, /원래 제안/);
  assert.match(html, /<dt>장점<\/dt>/);
  assert.match(html, /<dt>우려<\/dt>/);
  assert.match(html, /<th scope="col">질문<\/th><th scope="col">상태<\/th><th scope="col">참석자 입장<\/th>/);
  assert.match(html, /<h3>할 일<\/h3>/);
  assert.doesNotMatch(html, /<dt>근거<\/dt>|지적한 참석자|중요도|반영할 수정/);
});

test('자유 회의는 제안마다 누가 고르고 누가 권하지 않았는지를 갈라 적고, 상태를 회의의 낱말로 읽는다', () => {
  const state = complete({
    kind: 'discuss',
    brief: brief({ approved: true, questions: ['언제 저장할까?', '어디에 저장할까?'] }),
    findings: [
      finding({ id: 'p1-F1', title: '타이머 저장', position: 'recommend', questionIndex: 1 }),
      finding({ id: 'p2-F1', participantId: 'p2', title: '타이머 저장', position: 'against', questionIndex: 1, suggestion: '입력 중에 끊긴다.' }),
    ],
    issues: [
      issue({
        id: 'I1',
        title: '타이머 저장',
        status: 'confirmed',
        raisedBy: ['p1'],
        pickedBy: ['p1'],
        opposedBy: ['p2'],
        questionIndex: 1,
        findingIds: ['p1-F1', 'p2-F1'],
        askWhom: [],
        // 처음부터 권하지 않는다고 한 것을 옮긴 반대와, 지지를 유지한다는 답은 표의 칸에 다시 적지 않는다.
        stances: [
          { participantId: 'p2', round: 1, stance: 'disagree', reason: '입력 중에 끊긴다.', createdAt: AT },
          { participantId: 'p1', round: 2, stance: 'maintain', reason: '줄일 수 있다.', createdAt: AT },
        ],
      }),
      issue({ id: 'I2', title: '변경 감지 저장', status: 'minor', raisedBy: ['p1', 'p2'], pickedBy: [], opposedBy: [], questionIndex: 1, findingIds: [], askWhom: [] }),
      issue({ id: 'I3', title: '수동 저장', status: 'dropped', raisedBy: [], pickedBy: [], opposedBy: ['p1', 'p2'], questionIndex: 1, findingIds: [], askWhom: [] }),
      issue({ id: 'I4', title: '클라우드 저장', status: 'needs_user', raisedBy: ['p2'], pickedBy: ['p2'], opposedBy: [], findingIds: [], askWhom: [] }),
      issue({
        id: 'I5',
        title: '닫을 때 저장',
        status: 'dropped',
        raisedBy: ['p2'],
        pickedBy: ['p2'],
        opposedBy: [],
        questionIndex: 2,
        findingIds: [],
        question: '닫을 때 저장하는 데 찬성합니까?',
        askWhom: ['p1'],
        stances: [
          { participantId: 'p1', round: 1, stance: 'agree', reason: '처음 답', createdAt: AT },
          { participantId: 'p1', round: 1, stance: 'disagree', reason: '고쳐 쓴 답', createdAt: AT },
          { participantId: 'p2', round: 2, stance: 'withdraw', reason: '맞는 지적이다.', createdAt: AT },
        ],
      }),
    ],
    final: final({ actionItems: [] }),
  });
  const html = render(state);
  // 같은 제안에 지지와 반대가 함께 묶이므로, 이름만 나열하면 반대한 사람도 지지한 것처럼 읽힌다.
  assert.match(
    html,
    /<td>질문 1<\/td><td><span class="chip ok">지지 다수<\/span> <span class="chip warn">반대 의견 있음<\/span><\/td><td><div><span class="note">고름<\/span> 참석자 하나<\/div><div><span class="note">권하지 않음<\/span> 참석자 둘<\/div><\/td>/
  );
  assert.match(html, /<span class="chip idle">차선<\/span><\/td><td><div><span class="note">받아들일 수 있음<\/span> 참석자 하나, 참석자 둘<\/div><\/td>/);
  assert.match(html, /<span class="chip bad">기각<\/span><\/td><td><div><span class="note">권하지 않음<\/span> 참석자 하나, 참석자 둘<\/div><\/td>/);
  assert.match(html, /<td><span class="note">—<\/span><\/td><td><span class="chip warn">결정 필요<\/span>/, '어느 질문의 답인지 모르는 제안은 빈칸으로 둔다');
  assert.match(html, /<span class="note">참석자 둘 · 권하지 않음<\/span>/, '원래 제안에도 낸 사람의 입장을 적는다');
  // 문답에서 나온 찬반도 같은 칸에 적는다. 처음 입장만 보이면 문답 끝에 결과가 갈린 까닭이 보이지 않는다.
  assert.match(
    html,
    /<td>질문 2<\/td><td><span class="chip bad">기각<\/span><\/td><td><div><span class="note">고름<\/span> 참석자 둘<\/div><div><span class="note">문답 반대<\/span> 참석자 하나<\/div><div><span class="note">문답 철회<\/span> 참석자 둘<\/div><\/td>/,
    '같은 사람이 같은 회차에 두 번 답했으면 마지막 답만 적는다'
  );
  assert.match(html, /<dt><span class="chip idle">문답 …<\/span><\/dt><dd>짧은 문답에서 다른 참석자가 답한 찬반입니다/);
  assert.match(html, /<h4>참석자에게 물은 질문<\/h4>/);
  // 표시 읽는 법: 상태는 자유 회의의 뜻으로, 입장은 실제로 나온 것만.
  assert.match(html, /<dt><span class="chip idle">차선<\/span><\/dt><dd>고른 참석자는 없지만/);
  assert.match(html, /<dt><span class="chip idle">고름<\/span><\/dt><dd>그 질문에 대한 참석자 자신의 선택입니다/);
  assert.match(html, /<dt><span class="chip idle">권하지 않음<\/span><\/dt>/);
  assert.match(html, /회의에서 정해진 할 일이 없습니다\./);
  assert.doesNotMatch(html, /확인됨|경미|중요도|서로 다른 참석자 2명 이상이 같은 결론/);
  // 도구 용어 풀이에 자유 회의의 낱말이 실린다. 문서 검토 보고서에는 싣지 않는다.
  assert.match(html, /참석자가 한 질문에 대한 자기 답으로 고른 제안/);
  assert.doesNotMatch(render(complete()), /참석자가 한 질문에 대한 자기 답으로 고른 제안|아무도 고르지는 않았지만/);

  const md = renderCouncilMarkdown(input(state));
  assert.match(md, /\| 번호 \| 안건 \| 질문 \| 상태 \| 참석자 입장 \|/);
  assert.match(md, /\| I1 \| 타이머 저장 \| 질문 1 \| 지지 다수 \(반대 의견 있음\) \| 고름: 참석자 하나 \/ 권하지 않음: 참석자 둘 \|/);
  assert.match(md, /\| I2 \| 변경 감지 저장 \| 질문 1 \| 차선 \| 받아들일 수 있음: 참석자 하나, 참석자 둘 \|/);
  assert.match(md, /\| I4 \| 클라우드 저장 \| — \| 결정 필요 \| 고름: 참석자 둘 \|/);
  assert.match(md, /\| I5 \| 닫을 때 저장 \| 질문 2 \| 기각 \| 고름: 참석자 둘 \/ 문답 반대: 참석자 하나 \/ 문답 철회: 참석자 둘 \|/);
});

test('확인됨이어도 반대가 있으면 표시한다', () => {
  const stance = { participantId: 'p2', round: 1, reason: '다르게 본다', createdAt: AT };
  assert.match(render(complete({ issues: [issue({ stances: [{ ...stance, stance: 'disagree' }] })] })), /반대 의견 있음/);
  assert.doesNotMatch(render(complete({ issues: [issue({ stances: [{ ...stance, stance: 'agree' }] })] })), /반대 의견 있음/);
});

test('쟁점 0건은 검토를 마친 참석자가 있을 때만 좋은 소식이다', () => {
  const midSummary = { plainSummary: '정리했습니다.', glossary: [] };
  assert.match(render(council({ phase: 'concluding', midSummary })), /지적된 문제가 없습니다/);
  const failed = council({ phase: 'concluding', midSummary });
  failed.participants = failed.participants.map((p) => ({ ...p, status: 'failed', error: '시간 초과' }));
  const html = render(failed);
  assert.doesNotMatch(html, /지적된 문제가 없습니다/);
  assert.match(html, /시간 초과/);
});

test('빈 상태와 오류로 끝난 상태도 읽을 수 있다', () => {
  const empty = render(council({ phase: 'idle', participants: [] }));
  assert.match(empty, /시작 전/);
  assert.match(empty, /계획을 봐 주세요/);
  const broken = render(
    council({
      phase: 'error',
      error: '사회자 응답 없음',
      brief: brief({ approved: true }),
      log: [{ time: AT, phase: 'triaging', kind: 'info', text: '' }],
    }),
  );
  assert.match(broken, /사회자 응답 없음/);
  assert.match(broken, /<li class="stop"><b>3\. 쟁점 정리/);
  for (const html of [empty, broken]) assert.doesNotMatch(html, /undefined|NaN|\[object/);
});

test('환산 비용은 0보다 클 때만 보인다', () => {
  assert.doesNotMatch(render(complete()), /환산 비용/);
  assert.match(
    render(complete({ stats: { calls: 1, totalTokens: 1, costUsd: 1.234, durationMs: 0 } })),
    /CLI가 보고한 환산 비용 약 \$1\.23/,
  );
});

test('마크다운에는 HTML 태그가 없고 상태 낱말이 들어 있다', () => {
  const text = renderCouncilMarkdown(
    input(
      complete({
        issues: [issue({ title: '<b>굵게</b> | 칸\n# 제목', status: 'needs_user' })],
        final: final({ plainSummary: '<script>alert(1)</script>\n# 가짜 제목' }),
      }),
    ),
  );
  assert.doesNotMatch(text, /<\/?[a-z]/i);
  assert.match(text, new RegExp(COUNCIL_STATUS_LABEL.needs_user));
  assert.match(text, /\\\| 칸 # 제목 \|/);
  assert.match(text, /- \[ \] 백업 단계를 추가한다\./);
  assert.match(text, /> # 가짜 제목/);
  assert.match(text, /지지: 참석자 하나/);
  assert.doesNotMatch(renderCouncilMarkdown(input(council({ phase: 'idle' }))), /undefined/);
});

test('같은 시각이면 결과가 같고 입력을 바꾸지 않는다', () => {
  const data = input(complete());
  const before = JSON.stringify(data);
  assert.equal(renderCouncilReport(data, { generatedAt: AT }), renderCouncilReport(data, { generatedAt: AT }));
  assert.equal(JSON.stringify(data), before);
});

test('큰 입력도 embed는 512KB 미만이고 부록부터 줄인다', () => {
  const long = '가나다라 "마바사" '.repeat(400);
  const findings = Array.from({ length: 120 }, (_, i) => finding({ id: `F${i}`, detail: long, evidence: long }));
  const issues = findings.map((f, i) => issue({ id: `I${i}`, title: `쟁점 제목 ${i}`, findingIds: [f.id] }));
  const html = render(complete({ findings, issues }), { variant: 'embed' });
  assert.ok(Buffer.byteLength(html) < 512 * 1024);
  assert.match(html, /일부를 줄였습니다/);
  assert.match(html, /쟁점 제목 119/);
  assert.doesNotMatch(render(complete({ findings, issues })), /일부를 줄였습니다/);

  // 부록이 아닌 본문만으로 한도를 넘는 최악의 경우
  const everything = complete({
    issues: issues.map((i) => ({ ...i, summary: long, resolution: long, reason: long, question: long })),
    brief: brief({ plainSummary: long.repeat(20), inScope: Array(500).fill(long) }),
    final: final({ plainSummary: long.repeat(20), decisions: Array(500).fill(long) }),
  });
  assert.ok(Buffer.byteLength(render(everything, { variant: 'embed' })) < 512 * 1024);
});
