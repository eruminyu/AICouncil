import type {
  CouncilBrief,
  CouncilFinding,
  CouncilIssue,
  CouncilKind,
  CouncilLimits,
  CouncilParticipant,
} from '../../shared/types.js';
import {
  COUNCIL_POSITION_LABEL,
  COUNCIL_SEVERITY_LABEL,
  COUNCIL_STANCE_LABEL,
  councilStatusLabels,
  councilSupportParts,
} from '../../shared/councilLabels.js';
import type { ContextSnippet } from './prompts.js';

// 회의 각 단계의 지시문과 답 형식.
//
// 예전 토론은 "지금까지의 대화 전문"을 매번 다시 넣어서 회차가 늘수록 주제가 불어났다.
// 여기서는 어떤 호출에도 대화 전문을 넣지 않는다. 목적서와, 그 단계에 필요한 쟁점 카드만 준다.
// 답도 자유 서술이 아니라 정해진 칸(JSON)으로만 받아서, 길게 쓰거나 새 주제를 꺼낼 자리를 없앴다.

export interface PromptPair {
  systemPrompt: string;
  prompt: string;
  schema: Record<string, unknown>;
}

// ── 답 형식 ──────────────────────────────────────────────────────────────────
// Codex의 --output-schema는 모든 속성이 required이고 additionalProperties가 false인 스키마만 받는다.
// 세 CLI에 같은 스키마를 쓰려고 선택 항목도 "빈 문자열 허용"으로 표현한다.

const STR = { type: 'string' };
const STR_LIST = { type: 'array', items: STR };

function obj(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function listOf(item: Record<string, unknown>): Record<string, unknown> {
  return { type: 'array', items: item };
}

const GLOSSARY = listOf(obj({ term: STR, plain: STR }));

export const BRIEF_SCHEMA = obj({
  plainSummary: STR,
  goal: STR,
  inScope: STR_LIST,
  outOfScope: STR_LIST,
  questions: STR_LIST,
  doneWhen: STR,
  missingInfo: STR_LIST,
  glossary: GLOSSARY,
});

export const REVIEW_SCHEMA = obj({
  overall: STR,
  findings: listOf(
    obj({
      title: STR,
      detail: STR,
      evidence: STR,
      suggestion: STR,
      severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
    })
  ),
});

export const PROPOSAL_SCHEMA = obj({
  overall: STR,
  findings: listOf(
    obj({
      question: { type: 'integer' },
      title: STR,
      detail: STR,
      evidence: STR,
      suggestion: STR,
      stance: { type: 'string', enum: ['recommend', 'acceptable', 'against'] },
    })
  ),
});

export const TRIAGE_SCHEMA = obj({
  plainSummary: STR,
  issues: listOf(
    obj({
      title: STR,
      summary: STR,
      findingIds: STR_LIST,
      category: { type: 'string', enum: ['confirmed', 'check', 'minor', 'parked'] },
      question: STR,
      suggestion: STR,
      reason: STR,
    })
  ),
  glossary: GLOSSARY,
});

function replySchema(stances: string[]): Record<string, unknown> {
  return obj({
    replies: listOf(obj({ issueId: STR, stance: { type: 'string', enum: stances }, reason: STR, amendment: STR })),
  });
}

export const VERIFY_SCHEMA = replySchema(['agree', 'disagree', 'amend']);
export const RAISER_SCHEMA = replySchema(['withdraw', 'maintain', 'amend']);

export const FINAL_SCHEMA = obj({
  plainSummary: STR,
  answers: listOf(obj({ question: STR, answer: STR, confidence: { type: 'string', enum: ['high', 'medium', 'low'] } })),
  decisions: listOf(obj({ text: STR, issueId: STR })),
  actionItems: listOf(obj({ text: STR, issueId: STR, doneWhen: STR })),
  userDecisions: listOf(
    obj({
      issueId: STR,
      question: STR,
      options: listOf(obj({ label: STR, supporters: STR_LIST, reason: STR })),
      recommendation: STR,
    })
  ),
  glossary: GLOSSARY,
});

// ── 공통 문구 ────────────────────────────────────────────────────────────────

const COMMON_RULES = [
  '공통 규칙:',
  '- 이 일은 정해진 절차의 한 단계입니다. 진행 순서와 종료는 프로그램이 정하므로, 이번 단계에서 요청한 것만 합니다.',
  '- 프로젝트의 파일을 고치거나 새로 만들지 않습니다.',
  '- 요청받지 않은 새 설계, 새 계획, 범위 확대를 하지 않습니다.',
  '- 확인하지 못한 것을 사실처럼 쓰지 않습니다. 모르면 모른다고 씁니다.',
  '- 모든 문장은 한국어로, 짧고 쉬운 말로 씁니다.',
  '- 답은 아래에 지정한 JSON 객체 하나만 출력합니다. JSON 앞뒤에 설명, 인사, 코드 블록 표시를 붙이지 않습니다.',
].join('\n');

const KIND_LINE: Record<CouncilKind, string> = {
  review:
    '회의 종류: 문서 검토 — 이미 있는 문서 · 계획 · 목록이 맞는지 점검하는 회의입니다. 새 설계를 쓰거나 문서를 다시 쓰는 회의가 아닙니다.',
  discuss:
    '회의 종류: 자유 회의 — 안건에 대한 제안을 내고 선택지를 비교하는 회의입니다. 구현을 시작하거나 상세 설계를 쓰는 회의가 아닙니다.',
};

function bullets(items: string[], empty: string): string {
  return items.length > 0 ? items.map((item) => `- ${item}`).join('\n') : `- ${empty}`;
}

function formatBrief(brief: CouncilBrief): string {
  const lines = [
    '[목적서 — 사용자가 확인한 회의 범위]',
    `목적: ${brief.goal}`,
    '다루는 것:',
    bullets(brief.inScope, '(따로 적지 않음 — 안건에 적힌 내용만)'),
    '다루지 않는 것:',
    bullets(brief.outOfScope, '(따로 적지 않음)'),
    '답해야 할 질문:',
    brief.questions.map((q, i) => `Q${i + 1}. ${q}`).join('\n'),
  ];
  if (brief.doneWhen) lines.push(`끝나는 기준: ${brief.doneWhen}`);
  if (brief.missingInfo.length > 0) {
    lines.push('아직 확인되지 않은 정보 (추측으로 채우지 말 것):', bullets(brief.missingInfo, ''));
  }
  if (brief.userNote?.trim()) lines.push(`사용자 메모: ${brief.userNote.trim()}`);
  return lines.join('\n');
}

function formatDocuments(projectPath: string, pinned: ContextSnippet[], unreadable: string[]): string {
  const lines = [`[프로젝트 폴더] ${projectPath}`];
  if (pinned.length === 0 && unreadable.length === 0) {
    lines.push('[대상 문서] 따로 지정되지 않았습니다.');
    return lines.join('\n');
  }
  lines.push('[대상 문서]');
  for (const file of pinned) {
    lines.push(
      `--- 문서: ${file.path}${file.truncated ? ' (길어서 앞부분만 실었습니다. 나머지는 파일을 직접 읽으세요)' : ''} ---`,
      file.content,
      `--- 문서 끝: ${file.path} ---`
    );
  }
  if (unreadable.length > 0) {
    lines.push(`본문에 싣지 못한 문서(직접 읽으세요): ${unreadable.join(', ')}`);
  }
  return lines.join('\n');
}

function participantLine(p: CouncilParticipant): string {
  return `${p.id} = ${p.label}`;
}

// ── 1단계: 목적서 (사회자) ───────────────────────────────────────────────────

export function buildBriefPrompt(params: {
  kind: CouncilKind;
  agenda: string;
  projectPath: string;
  pinned: ContextSnippet[];
  unreadable: string[];
  previous?: CouncilBrief;
  userNote?: string;
}): PromptPair {
  const { kind, agenda, projectPath, pinned, unreadable, previous, userNote } = params;

  const systemPrompt = [
    '당신은 이 회의의 사회자입니다. 검토 의견을 내는 사람이 아니라, 회의가 사용자가 원한 범위를 벗어나지 않게 지키는 사람입니다.',
    '지금 할 일은 회의를 시작하기 전에 무엇을 어디까지 다룰지 적는 "목적서"를 쓰는 것입니다.',
    '',
    COMMON_RULES,
  ].join('\n');

  const parts = [
    KIND_LINE[kind],
    '',
    '[사용자 안건 — 원문 그대로]',
    '<<<',
    agenda.trim(),
    '>>>',
    '',
    formatDocuments(projectPath, pinned, unreadable),
  ];

  if (previous) {
    parts.push(
      '',
      '[직전에 쓴 목적서]',
      JSON.stringify(
        {
          goal: previous.goal,
          inScope: previous.inScope,
          outOfScope: previous.outOfScope,
          questions: previous.questions,
          doneWhen: previous.doneWhen,
          missingInfo: previous.missingInfo,
        },
        null,
        1
      ),
      '',
      '[사용자의 수정 요청]',
      (userNote ?? '').trim() || '(내용 없음)',
      '',
      '수정 요청을 반영해 목적서를 다시 씁니다. 요청하지 않은 부분은 그대로 둡니다.'
    );
  }

  parts.push(
    '',
    '[쓸 내용]',
    '- plainSummary: 이 회의에서 무엇을 하려는지 2~3문장. 개발 용어를 모르는 사람도 이해할 수 있게.',
    '- goal: 회의의 목적 한 문장. 사용자가 쓴 동사를 그대로 지킵니다("확인해 봐"는 확인, "골라 줘"는 선택). 사용자가 요청하지 않은 일(다시 설계, 새 계획 세우기, 구현)로 바꾸지 않습니다.',
    '- inScope: 다루는 것. 최대 6개, 각 한 줄. 대상 문서의 경로나 주제를 구체적으로 적습니다.',
    '- outOfScope: 다루지 않는 것. 최대 6개. 이 안건에서 옆길로 새기 쉬운 주제를 미리 적어 둡니다.',
    ...(kind === 'review'
      ? ['- questions: 회의가 끝났을 때 답이 나와 있어야 하는 질문. 1~5개. 예/아니오나 한 문장으로 답할 수 있게 씁니다.']
      : [
          '- questions: 이 회의에서 정해야 하는 것. 1~3개. 참석자가 질문마다 제안 하나를 고르므로, 질문 하나하나가 "무엇을 고를 것인가"로 답할 수 있는 서로 독립된 물음이어야 합니다.',
          '  정할 것이 하나면 질문도 하나만 씁니다. 고른 것의 이유 · 장단점 · 난이도를 묻는 물음은 따로 만들지 않습니다(참석자가 제안의 장점과 우려에 적습니다).',
          '  사용자가 준 판단 기준(예: "구현이 간단해야 한다")은 질문으로 쪼개지 않고 goal이나 inScope에 적습니다.',
        ]),
    '- doneWhen: 무엇이 나오면 회의를 끝내는지 한 문장.',
    '- missingInfo: 안건과 문서만으로는 알 수 없어 사용자에게 확인이 필요한 것. 없으면 빈 배열. 추측으로 채우지 말고 여기에 적습니다.',
    '- glossary: 위에 쓴 전문용어나 이 프로젝트에서만 쓰는 낱말의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.',
    '',
    '[주의]',
    '- 안건이 짧거나 모호해도 범위를 넓게 잡지 않습니다. 가장 좁은 뜻으로 읽습니다.',
    '- 대상 문서가 지정되지 않았으면, 안건과 직접 관련된 문서만 프로젝트 폴더에서 찾아 inScope에 경로로 적습니다. 찾지 못하면 missingInfo에 적습니다.',
    '- 문서 내용을 검토하거나 평가하지 않습니다. 그것은 다음 단계 참석자의 일입니다.'
  );

  return { systemPrompt, prompt: parts.join('\n'), schema: BRIEF_SCHEMA };
}

// ── 2단계: 각자 검토 (참석자) ────────────────────────────────────────────────

export function buildReviewPrompt(params: {
  kind: CouncilKind;
  brief: CouncilBrief;
  participant: CouncilParticipant;
  projectPath: string;
  pinned: ContextSnippet[];
  unreadable: string[];
  limits: CouncilLimits;
}): PromptPair {
  const { kind, brief, participant, projectPath, pinned, unreadable, limits } = params;
  const max = limits.maxFindingsPerParticipant;

  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다. 다른 참석자와 상의하지 않고 혼자 한 번만 의견을 냅니다. 다른 참석자의 의견은 볼 수 없습니다.`,
    '',
    COMMON_RULES,
  ].join('\n');

  const head = [
    KIND_LINE[kind],
    '',
    formatBrief(brief),
    '',
    `[맡은 관점] ${participant.lens}`,
    '이 관점을 먼저 보되, 관점 밖이라도 진행을 막을 만큼 큰 문제를 보면 적습니다.',
    '',
    formatDocuments(projectPath, pinned, unreadable),
    '',
  ];

  const task =
    kind === 'review'
      ? [
          '[할 일] 대상이 목적서의 질문에 비추어 맞는지 점검하고, 문제가 되는 점만 적습니다.',
          `- findings: 최대 ${max}개. 중요한 것부터.`,
          '  - title: 한 줄 제목',
          '  - detail: 무엇이 왜 문제인지 2~3문장',
          '  - evidence: 근거 위치. 파일 경로와 줄 번호, 또는 문서의 해당 구절을 그대로 인용합니다. 직접 확인한 것만 적습니다. "빠져 있다"는 지적이면 어디를 찾아봤는지 적습니다.',
          '  - suggestion: 어떻게 고치면 되는지 한두 문장',
          '  - severity: blocker(이대로 가면 실패하거나 크게 다시 해야 함) / major(고쳐야 하지만 진행은 가능) / minor(고치면 좋음)',
          '- overall: 한 줄 총평. 문제가 없으면 "문제 없음"이라고 분명히 씁니다.',
          '',
          '[규칙]',
          '- 문제가 없으면 findings를 빈 배열로 둡니다. 개수를 채우려고 지적을 만들지 않습니다.',
          '- 목적서의 "다루지 않는 것"에 해당하는 내용은 적지 않습니다.',
          '- 취향, 문체, "이렇게 하면 더 좋을 수도 있다" 수준의 의견은 적지 않습니다.',
          '- 대안 설계나 새 구조를 제안하지 않습니다. 문서를 다시 써 주지 않습니다.',
          '- 근거를 확인하려고 파일을 읽을 수 있습니다. 목적서 범위 밖은 살펴보지 않습니다.',
          '- 대상 문서가 본문에 실려 있지 않으면 "다루는 것"에 적힌 경로의 파일을 직접 읽습니다.',
        ]
      : [
          '[할 일] 목적서의 질문마다 당신의 답(제안)을 냅니다.',
          `- findings: 제안 최대 ${max}개.`,
          '  - question: 이 제안이 답하는 질문의 번호. 목적서 "답해야 할 질문"의 Q 뒤 숫자입니다(Q2면 2).',
          '  - title: 제안의 이름 (한 줄). 안건이나 문서에 선택지 이름이 이미 있으면 그 이름을 그대로 씁니다.',
          '  - detail: 무엇을 어떻게 하자는 것인지 2~3문장',
          '  - evidence: 이 제안의 장점과 근거. 확인한 사실 위주로 적습니다.',
          '  - suggestion: 이 제안의 우려, 위험, 드는 비용. 스스로 아는 약점을 솔직하게 적습니다. 권하지 않는 제안이면 그 이유를 여기에 적습니다.',
          '  - stance: 이 제안에 대한 당신의 입장',
          '      recommend — 그 질문에 대한 당신의 선택',
          '      acceptable — 고르지는 않았지만 채택되어도 괜찮음',
          '      against — 권하지 않음',
          '- overall: 당신의 입장을 한 줄로.',
          '',
          '[규칙]',
          '- 질문마다 recommend는 정확히 하나만 냅니다. 고른 것이 누구의 선택인지 머릿수로 세기 때문입니다.',
          '- 고르지 않은 선택지는 꼭 짚어야 할 것만 acceptable이나 against로 적습니다. 전부 적을 필요는 없습니다.',
          '- 한 선택지에 대한 입장은 그 선택지가 답이 되는 질문의 번호 아래에 적습니다. 다른 질문 아래에 옮겨 적지 않습니다.',
          '- 정보가 모자라 고를 수 없는 질문은 recommend 없이 두고, overall에 무엇이 모자란지 씁니다.',
          '- 다른 참석자가 무엇을 고를지 짐작해서 맞추지 않습니다. 당신의 판단을 그대로 적습니다.',
          '- 거의 같은 제안을 여러 개로 나누지 않습니다. 정말 다른 선택지만 따로 적습니다.',
          '- 목적서의 "다루지 않는 것"에 해당하는 제안은 내지 않습니다.',
          '- 상세 설계나 구현 계획을 쓰지 않습니다. 선택지를 고를 수 있을 만큼만 적습니다.',
          '- 근거를 확인하려고 파일을 읽을 수 있습니다. 목적서 범위 밖은 살펴보지 않습니다.',
        ];

  return {
    systemPrompt,
    prompt: [...head, ...task].join('\n'),
    schema: kind === 'review' ? REVIEW_SCHEMA : PROPOSAL_SCHEMA,
  };
}

// ── 3단계: 쟁점 정리 (사회자) ────────────────────────────────────────────────

function fieldNames(kind: CouncilKind): { item: string; detail: string; evidence: string; suggestion: string } {
  return kind === 'review'
    ? { item: '지적', detail: '문제', evidence: '근거', suggestion: '수정 제안' }
    : { item: '제안', detail: '내용', evidence: '장점', suggestion: '우려' };
}

/** 자유 회의의 제안 앞에 붙이는 꼬리표: 어느 질문의 답이고 낸 사람의 입장이 무엇인지. */
function proposalTag(finding: CouncilFinding): string {
  const parts = [
    finding.questionIndex ? `Q${finding.questionIndex}` : '',
    finding.position ? COUNCIL_POSITION_LABEL[finding.position] : '',
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join(' · ')})` : '';
}

function formatFinding(kind: CouncilKind, finding: CouncilFinding): string {
  const names = fieldNames(kind);
  const lines = [
    kind === 'review'
      ? `- [${finding.id}] (${COUNCIL_SEVERITY_LABEL[finding.severity]}) ${finding.title}`
      : `- [${finding.id}]${proposalTag(finding)} ${finding.title}`,
    `  ${names.detail}: ${finding.detail}`,
  ];
  if (finding.evidence) lines.push(`  ${names.evidence}: ${finding.evidence}`);
  if (finding.suggestion) lines.push(`  ${names.suggestion}: ${finding.suggestion}`);
  return lines.join('\n');
}

export function buildTriagePrompt(params: {
  kind: CouncilKind;
  brief: CouncilBrief;
  participants: CouncilParticipant[];
  findings: CouncilFinding[];
  summaries: Record<string, string>;
}): PromptPair {
  const { kind, brief, participants, findings, summaries } = params;
  const names = fieldNames(kind);

  const systemPrompt = [
    `당신은 이 회의의 사회자입니다. 참석자들이 각자 낸 ${names.item}을 정리해 "쟁점 목록"을 만듭니다.`,
    '당신의 의견이나 새 쟁점을 보태지 않습니다. 정리만 합니다. 파일을 읽을 필요가 없습니다.',
    '',
    COMMON_RULES,
  ].join('\n');

  const parts = [KIND_LINE[kind], '', formatBrief(brief), '', `[참석자별 ${names.item}]`];
  for (const p of participants) {
    const mine = findings.filter((f) => f.participantId === p.id);
    if (p.status !== 'done') {
      parts.push(`## ${participantLine(p)} — 의견을 내지 못함`);
      continue;
    }
    parts.push(`## ${participantLine(p)} — 총평: ${summaries[p.id] || '(없음)'}`);
    parts.push(mine.length > 0 ? mine.map((f) => formatFinding(kind, f)).join('\n') : `(낸 ${names.item} 없음)`);
  }

  parts.push('', '[할 일]');
  if (kind === 'review') {
    parts.push(`1. 같은 내용을 가리키는 ${names.item}을 하나의 쟁점으로 합칩니다. 서로 다른 참석자가 같은 것을 말했다면 반드시 합칩니다.`);
  } else {
    parts.push(
      '1. 같은 선택지를 가리키는 제안을 하나의 쟁점으로 합칩니다. 입장이 서로 달라도(한 참석자는 고르고 다른 참석자는 권하지 않아도) 같은 선택지면 반드시 합칩니다.',
      '   누가 지지하고 누가 반대하는지는 프로그램이 제안에 적힌 입장으로 셉니다. 당신은 묶기만 합니다.',
      '   서로 다른 질문(Q)에 대한 제안은 합치지 않습니다.'
    );
  }
  parts.push('2. 쟁점마다 category를 고릅니다.');
  if (kind === 'review') {
    parts.push(
      '   - confirmed: 서로 다른 참석자 2명 이상이 같은 문제를 지적함',
      '   - check: 한 참석자만 지적했고, 맞는지 다른 참석자가 확인해야 함',
      '   - minor: 오탈자나 표기처럼 사소해서 확인 없이 받아들여도 됨',
      '   - parked: 목적서의 "다루지 않는 것"에 해당하거나 회의 목적과 관계없음',
      '3. check 쟁점에는 question을 씁니다. 확인하는 사람이 파일을 직접 보고 "맞다 / 아니다"로 답할 수 있는 구체적인 질문 한 문장입니다. 그 밖의 쟁점은 빈 문자열로 둡니다.'
    );
  } else {
    parts.push(
      '   - parked: 목적서의 "다루지 않는 것"에 해당하거나 회의 목적과 관계없음',
      '   - check: 그 밖의 모든 제안 (이 회의에서는 confirmed와 minor를 쓰지 않습니다)',
      '3. check 쟁점에는 question을 씁니다. "…하는 데 찬성합니까?"처럼 찬반으로 답할 수 있는 한 문장입니다. parked 쟁점은 빈 문자열로 둡니다.'
    );
  }
  if (kind === 'review') {
    parts.push(
      `4. 쟁점마다 title(한 줄), summary(1~2문장, 쉬운 말), suggestion(합친 ${names.suggestion} 한 문장), reason(이 분류를 고른 이유 한 문장), findingIds(합친 ${names.item}의 번호, 예: "p1-F2")를 씁니다.`
    );
  } else {
    parts.push(
      `4. 쟁점마다 title, summary(1~2문장, 쉬운 말), suggestion(합친 ${names.suggestion} 한 문장), reason, findingIds(합친 ${names.item}의 번호, 예: "p1-F2")를 씁니다.`,
      '   - title: 선택지 자체의 이름만 한 줄로 씁니다(예: "다음 입력 때 다시 시도"). 참석자가 쓴 이름을 살리고, 질문 번호, 입장(고름 · 권하지 않음), "여부" 같은 말을 붙이지 않습니다.',
      '     같은 선택지가 여러 질문에 나오면 질문마다 따로 쟁점을 만들되 이름은 똑같이 씁니다.',
      '   - reason: parked일 때만 그렇게 본 이유를 한 문장으로 씁니다. 그 밖에는 빈 문자열로 둡니다.'
    );
  }
  parts.push(
    kind === 'review'
      ? '5. plainSummary: 지금까지 나온 내용을 개발 용어를 모르는 사람도 이해할 수 있게 2~3문장으로 씁니다.'
      : '5. plainSummary: 어떤 제안들이 나왔는지를 개발 용어를 모르는 사람도 이해할 수 있게 2~3문장으로 씁니다. 몇 명이 골랐는지, 어느 쪽이 우세한지는 쓰지 않습니다(프로그램이 세어서 덧붙입니다).',
    '6. glossary: 위에 쓴 전문용어의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.',
    '',
    '[규칙]',
    `- 모든 ${names.item}은 정확히 하나의 쟁점에 들어가야 합니다. 빠뜨리지도, 두 번 넣지도 않습니다.`,
    `- ${names.item}에 없는 새 쟁점을 만들지 않습니다.`,
    `- ${names.item}의 내용을 바꾸거나 부풀리지 않습니다.`,
    `- 글에서 참석자를 가리킬 때는 번호(p1)가 아니라 이름(예: ${participants[0]?.label ?? '참석자 이름'})을 씁니다. 읽는 사람은 번호를 모릅니다.`,
    `- 낸 ${names.item}이 하나도 없으면 issues를 빈 배열로 두고 plainSummary에 그렇게 씁니다.`
  );

  return { systemPrompt, prompt: parts.join('\n'), schema: TRIAGE_SCHEMA };
}

// ── 4단계: 짧은 문답 (참석자) ────────────────────────────────────────────────

function formatIssueCard(kind: CouncilKind, issue: CouncilIssue, findings: CouncilFinding[], participants: CouncilParticipant[]): string {
  const names = fieldNames(kind);
  const label = (id: string) => participants.find((p) => p.id === id)?.label ?? id;
  const lines = [
    `### ${issue.id}${kind === 'review' ? ` (${COUNCIL_SEVERITY_LABEL[issue.severity]})` : ''} ${issue.title}`,
    `- 요약: ${issue.summary}`,
    supportLine(kind, issue, label),
  ];
  for (const finding of findings.filter((f) => issue.findingIds.includes(f.id))) {
    // 자유 회의에서는 같은 제안에 지지와 반대가 함께 묶이므로, 누구의 어떤 입장에서 나온 말인지 밝혀야 한다.
    const who = kind === 'discuss' ? `[${label(finding.participantId)}${finding.position ? ` · ${COUNCIL_POSITION_LABEL[finding.position]}` : ''}] ` : '';
    lines.push(`- ${who}${names.detail}: ${finding.detail}`);
    if (finding.evidence) lines.push(`- ${who}${names.evidence}: ${finding.evidence}`);
    if (finding.suggestion) lines.push(`- ${who}${names.suggestion}: ${finding.suggestion}`);
  }
  if (issue.question) lines.push(`- 질문: ${issue.question}`);
  return lines.join('\n');
}

/** 쟁점을 누가 냈는지 한 줄로. 자유 회의는 고른 사람 · 받아들일 수 있다는 사람 · 권하지 않는 사람을 갈라 적는다. */
function supportLine(kind: CouncilKind, issue: CouncilIssue, name: (id: string) => string): string {
  const parts = kind === 'discuss' ? councilSupportParts(issue) : null;
  if (parts) return `- ${parts.map((part) => `${part.label}: ${part.ids.map(name).join(', ')}`).join(' / ') || '입장을 밝힌 참석자 없음'}`;
  return `- ${kind === 'review' ? '지적한' : '지지한'} 참석자: ${issue.raisedBy.map(name).join(', ')}`;
}

function briefForReplies(brief: CouncilBrief): string {
  return [
    `[회의 목적] ${brief.goal}`,
    '[다루지 않는 것]',
    bullets(brief.outOfScope, '(따로 적지 않음)'),
  ].join('\n');
}

export function buildVerifyPrompt(params: {
  kind: CouncilKind;
  brief: CouncilBrief;
  participant: CouncilParticipant;
  participants: CouncilParticipant[];
  issues: CouncilIssue[];
  findings: CouncilFinding[];
  projectPath: string;
  limits: CouncilLimits;
  /** 자유 회의: 이 참석자가 앞서 고른 제안의 이름. 다른 제안에 답할 때 자기 선택과 견주게 한다. */
  myPicks?: string[];
}): PromptPair {
  const { kind, brief, participant, participants, issues, findings, projectPath, limits } = params;
  const myPicks = params.myPicks ?? [];

  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다.`,
    kind === 'review'
      ? '지금은 다른 참석자가 낸 지적이 맞는지 확인하는 차례입니다. 새 지적을 내는 차례가 아닙니다.'
      : '지금은 당신이 아직 입장을 밝히지 않은 제안에 찬반을 답하는 차례입니다. 새 제안을 내는 차례가 아닙니다.',
    '',
    COMMON_RULES,
  ].join('\n');

  const parts = [
    briefForReplies(brief),
    `[프로젝트 폴더] ${projectPath}`,
    ...(kind === 'discuss' && myPicks.length > 0 ? ['', '[당신이 앞서 고른 제안]', bullets(myPicks, '')] : []),
    '',
    `[답할 쟁점 ${issues.length}건]`,
    issues.map((issue) => formatIssueCard(kind, issue, findings, participants)).join('\n\n'),
    '',
    '[할 일] 쟁점마다 replies에 답을 하나씩 넣습니다. issueId에는 쟁점 번호(예: "I3")를 씁니다.',
  ];
  if (kind === 'review') {
    parts.push(
      '- agree: 근거 위치를 직접 확인했고 지적이 맞음',
      '- disagree: 지적이 틀림. reason에 왜 틀렸는지 근거 위치와 함께 씁니다.',
      '- amend: 방향은 맞지만 내용이나 수정 제안을 고쳐야 함. amendment에 고친 내용을 씁니다.'
    );
  } else {
    parts.push(
      '- agree: 이 제안을 채택하는 데 찬성',
      '- disagree: 채택에 반대. reason에 가장 큰 이유를 씁니다.',
      '- amend: 조건을 붙이거나 고치면 찬성. amendment에 고칠 내용을 씁니다.'
    );
  }
  parts.push(
    '',
    '[규칙]',
    `- reason은 ${limits.maxReplyChars}자 이내로, 핵심만 씁니다. amendment는 필요할 때만 쓰고 아니면 빈 문자열로 둡니다.`,
    ...(kind === 'review'
      ? ['- 직접 확인하지 못한 쟁점은 replies에서 뺍니다. 짐작으로 동의하거나 반대하지 않습니다.']
      : [
          '- 당신이 고른 제안과 함께 채택할 수 없는(둘 중 하나만 골라야 하는) 제안이라면, 당신의 선택을 이 제안으로 바꿀 때에만 agree로 답합니다. 당신의 선택이 여전히 낫다고 보면 disagree입니다.',
          '- 당신이 고른 제안과 함께 채택해도 되는 제안은 그 제안만 보고 답합니다.',
          '- "내가 고른 것을 먼저 하고 이 제안은 그다음에"라는 뜻이면 amend가 아니라 disagree입니다. amend는 이 제안을 그 질문의 답으로 받아들이되 고칠 점이 있을 때만 씁니다.',
          '- 판단할 근거가 없는 쟁점은 replies에서 뺍니다.',
        ]),
    '- 상대의 체면이나 다수 의견을 고려해 답을 바꾸지 않습니다. 근거만 봅니다.',
    '- 여기에 없는 새 쟁점을 꺼내지 않습니다.'
  );

  return { systemPrompt, prompt: parts.join('\n'), schema: VERIFY_SCHEMA };
}

export function buildRaiserPrompt(params: {
  kind: CouncilKind;
  brief: CouncilBrief;
  participant: CouncilParticipant;
  participants: CouncilParticipant[];
  issues: CouncilIssue[];
  findings: CouncilFinding[];
  projectPath: string;
  limits: CouncilLimits;
}): PromptPair {
  const { kind, brief, participant, participants, issues, findings, projectPath, limits } = params;
  const label = (id: string) => participants.find((p) => p.id === id)?.label ?? id;
  const mineWord = kind === 'review' ? '지적' : '지지';

  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다.`,
    kind === 'review'
      ? '당신이 낸 지적에 다른 참석자가 반대했습니다. 반대 근거를 직접 확인하고 입장을 한 번만 정합니다. 이 답으로 문답은 끝납니다.'
      : '당신이 지지한 제안에 다른 참석자가 반대했습니다. 반대 근거를 직접 확인하고 입장을 한 번만 정합니다. 이 답으로 문답은 끝납니다.',
    '',
    COMMON_RULES,
  ].join('\n');

  const cards = issues.map((issue) => {
    const replies = issue.stances
      .filter((s) => s.round === 1)
      .map(
        (s) =>
          `- ${label(s.participantId)}의 답: ${COUNCIL_STANCE_LABEL[s.stance]} — ${s.reason || '(이유 없음)'}${s.amendment ? ` / 고친 내용: ${s.amendment}` : ''}`
      );
    return [formatIssueCard(kind, issue, findings, participants), ...replies].join('\n');
  });

  const parts = [
    briefForReplies(brief),
    `[프로젝트 폴더] ${projectPath}`,
    '',
    `[다시 볼 쟁점 ${issues.length}건]`,
    cards.join('\n\n'),
    '',
    '[할 일] 쟁점마다 replies에 답을 하나씩 넣습니다. issueId에는 쟁점 번호(예: "I3")를 씁니다.',
    `- withdraw: 반대 의견이 맞아서 ${mineWord}${kind === 'review' ? '을' : '를'} 거둠`,
    `- maintain: ${mineWord}${kind === 'review' ? '을' : '를'} 그대로 유지함. reason에 반대 의견이 왜 틀렸는지 근거와 함께 씁니다.`,
    kind === 'review'
      ? '- amend: 지적을 고쳐서 유지함. amendment에 고친 내용을 씁니다.'
      : '- amend: 반대 의견을 받아들여 제안을 고친 형태로 지지함. amendment에 고친 내용을 씁니다.',
    '',
    '[규칙]',
    `- reason은 ${limits.maxReplyChars}자 이내로, 핵심만 씁니다. amendment는 필요할 때만 쓰고 아니면 빈 문자열로 둡니다.`,
    '- 체면 때문에 유지하지 않습니다. 근거가 약하면 거둡니다.',
    '- 여기에 없는 새 쟁점을 꺼내지 않습니다.',
  ];

  return { systemPrompt, prompt: parts.join('\n'), schema: RAISER_SCHEMA };
}

// ── 5단계: 결론 (사회자) ─────────────────────────────────────────────────────

export function buildFinalPrompt(params: {
  kind: CouncilKind;
  brief: CouncilBrief;
  participants: CouncilParticipant[];
  issues: CouncilIssue[];
  summaries: Record<string, string>;
}): PromptPair {
  const { kind, brief, participants, issues, summaries } = params;
  const label = (id: string) => participants.find((p) => p.id === id)?.label ?? id;
  const names = fieldNames(kind);
  const statusLabel = councilStatusLabels(kind);

  const systemPrompt = [
    '당신은 이 회의의 사회자입니다. 회의 결과를 정리해 결론을 씁니다.',
    '새 의견을 보태지 않고, 아래 쟁점 목록에 있는 것만 씁니다. 쟁점의 상태는 이미 정해졌으니 바꾸지 않습니다. 파일을 읽을 필요가 없습니다.',
    '',
    COMMON_RULES,
  ].join('\n');

  const ledger = issues.map((issue) => {
    const tag =
      kind === 'review'
        ? ` (${COUNCIL_SEVERITY_LABEL[issue.severity]})`
        : issue.questionIndex
          ? ` (Q${issue.questionIndex}의 답)`
          : '';
    const lines = [`- ${issue.id} [${statusLabel[issue.status]}]${tag} ${issue.title}`, `  요약: ${issue.summary}`];
    if (issue.suggestion) lines.push(`  ${names.suggestion}: ${issue.suggestion}`);
    lines.push(` ${supportLine(kind, issue, (id) => `${id}(${label(id)})`).slice(1)}`);
    for (const s of issue.stances) {
      lines.push(
        `  ${s.participantId}(${label(s.participantId)}) ${COUNCIL_STANCE_LABEL[s.stance]}: ${s.reason || '(이유 없음)'}${s.amendment ? ` / 고친 내용: ${s.amendment}` : ''}`
      );
    }
    if (issue.resolution) lines.push(`  정리: ${issue.resolution}`);
    if (issue.reason) lines.push(`  분류 이유: ${issue.reason}`);
    return lines.join('\n');
  });

  const parts = [
    KIND_LINE[kind],
    '',
    formatBrief(brief),
    '',
    '[참석자]',
    participants
      .map((p) =>
        p.status === 'done'
          ? `- ${participantLine(p)} — 총평: ${summaries[p.id] || '(없음)'}`
          : `- ${participantLine(p)} — 의견을 내지 못함`
      )
      .join('\n'),
    '',
    '[쟁점 목록 — 상태가 정해진 결과]',
    ledger.length > 0 ? ledger.join('\n') : `(쟁점 없음 — 참석자들이 낸 ${names.item}이 없습니다)`,
    '',
    '[쓸 내용]',
    kind === 'review'
      ? '- plainSummary: 회의 결론을 개발 용어를 모르는 사람도 이해할 수 있게 3~4문장으로 씁니다. 무엇이 확인됐고, 무엇을 고쳐야 하고, 무엇을 사용자가 정해야 하는지.'
      : '- plainSummary: 회의 결론을 개발 용어를 모르는 사람도 이해할 수 있게 3~4문장으로 씁니다. 어떤 제안을 몇 명이 골랐고, 다르게 고른 참석자가 누구이며 왜 그랬는지, 무엇을 사용자가 정해야 하는지.',
    kind === 'review'
      ? '- answers: 목적서의 질문마다 순서대로 하나씩. question은 질문을 그대로, answer는 한두 문장, confidence는 high / medium / low 중 하나(근거가 확인된 정도).'
      : '- answers: 목적서의 질문마다 순서대로 하나씩. question은 질문을 그대로, answer는 한두 문장으로 쓰되 몇 명이 무엇을 골랐는지 숫자를 넣습니다. confidence는 high / medium / low 중 하나(참석자들의 선택이 모인 정도).',
    `- decisions: 회의에서 확정된 것. "${statusLabel.confirmed}" 쟁점에서만 씁니다. text는 무엇이 확정됐는지 한 문장, issueId는 근거가 되는 쟁점 번호(예: "I2").`,
    kind === 'review'
      ? `- actionItems: 반영할 수정 목록. "${statusLabel.confirmed}" 또는 "${statusLabel.minor}" 쟁점만. text는 무엇을 어떻게 고칠지 한 문장, issueId는 해당 쟁점 번호(예: "I2"), doneWhen은 다 고쳤는지 확인하는 방법 한 문장.`
      : `- actionItems: 회의 결과로 실제 해야 할 일. "${statusLabel.confirmed}" 쟁점만. text는 무엇을 할지 한 문장, issueId는 해당 쟁점 번호(예: "I2"), doneWhen은 다 했는지 확인하는 방법 한 문장. 할 일이 분명하지 않으면 빈 배열로 둡니다.`,
    kind === 'review'
      ? `- userDecisions: "${statusLabel.needs_user}" 쟁점마다 하나씩. question은 정해야 할 것, options는 선택지마다 label · supporters(그쪽을 지지한 참석자 id, 예: "p1") · reason(그쪽의 핵심 근거 한 문장), recommendation은 한쪽 근거가 분명히 더 강할 때만 한 문장으로 쓰고 아니면 빈 문자열.`
      : `- userDecisions: "${statusLabel.needs_user}" 쟁점을 빠짐없이 다룹니다. 같은 질문에서 갈린 제안들은 하나로 묶어 options에 제안마다 하나씩 넣고, issueId에 묶은 쟁점 번호를 모두 적습니다(예: "I1, I2"). question은 정해야 할 것, options는 선택지마다 label · supporters(그쪽을 고른 참석자 id, 예: "p1") · reason(그쪽의 핵심 근거 한 문장), recommendation은 한쪽 근거가 분명히 더 강할 때만 한 문장으로 쓰고 아니면 빈 문자열.`,
    '- glossary: 위에 쓴 전문용어의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.',
    '',
    '[규칙]',
    kind === 'review'
      ? `- "${statusLabel.dropped}", "${statusLabel.parked}", "${statusLabel.unchecked}" 쟁점으로 수정 목록을 만들지 않습니다.`
      : `- "${statusLabel.dropped}", "${statusLabel.parked}", "${statusLabel.unchecked}", "${statusLabel.minor}" 쟁점으로 할 일이나 확정 사항을 만들지 않습니다.`,
    ...(kind === 'discuss'
      ? [
          '- 참석자가 고른 것을 다르게 옮기지 않습니다. 쟁점 목록의 "고름"에 이름이 없는 참석자를 그 제안을 고른 사람으로 쓰지 않습니다.',
          '- 소수 쪽의 선택을 "사실상 같은 의견"처럼 흐리지 않습니다. 누가 무엇을 왜 골랐는지 한 문장으로 남깁니다.',
          `- 같은 질문에 "${statusLabel.confirmed}" 제안이 둘 이상이고 함께 채택할 수 없다면, 고른 참석자가 더 많은 쪽을 답으로 쓰고 다른 쪽은 받아들일 수 있는 대안으로만 적습니다. 고른 수가 같으면 userDecisions에 올립니다.`,
        ]
      : []),
    '- 사용자가 정해야 한다고 plainSummary나 answers에 썼다면, 같은 내용을 반드시 userDecisions에도 넣습니다(선택지 2개 이상).',
    '- userDecisions의 question은 options 가운데 하나를 고르면 그대로 답이 되는 물음으로 씁니다. options에는 실제로 고를 수 있는 것만 넣습니다.',
    '- 쟁점 목록에 없는 새 할 일이나 다음 단계 계획을 만들지 않습니다.',
    `- 글에서 참석자를 가리킬 때는 번호(p1)가 아니라 이름(예: ${participants[0]?.label ?? '참석자 이름'})을 씁니다. 읽는 사람은 번호를 모릅니다. 번호는 supporters 칸에만 씁니다.`,
    kind === 'review'
      ? '- 쟁점이 없으면 문제가 없었다고 그대로 씁니다. 내용을 지어내지 않습니다.'
      : '- 쟁점이 없으면 나온 제안이 없었다고 그대로 씁니다. 내용을 지어내지 않습니다.',
    '- 해당하는 것이 없는 목록은 빈 배열로 둡니다.',
  ];

  return { systemPrompt, prompt: parts.join('\n'), schema: FINAL_SCHEMA };
}

// ── 형식 복구 ────────────────────────────────────────────────────────────────

/** 답이 JSON으로 읽히지 않았을 때, 같은 내용을 형식만 맞춰 다시 내게 한다(내용을 새로 만들지 않게). */
export function buildRepairPrompt(previousText: string, schema: Record<string, unknown>): PromptPair {
  return {
    systemPrompt: [
      '직전에 쓴 답을 지정된 JSON 형식으로 옮기는 일입니다.',
      '내용을 새로 만들거나 고치지 않습니다. 파일을 읽지 않습니다.',
      'JSON 객체 하나만 출력합니다. 앞뒤에 설명이나 코드 블록 표시를 붙이지 않습니다.',
    ].join('\n'),
    prompt: [
      '[직전 답]',
      '<<<',
      previousText.slice(0, 24_000),
      '>>>',
      '',
      '[맞춰야 할 JSON 형식 (JSON Schema)]',
      JSON.stringify(schema),
      '',
      '위 답의 내용을 이 형식의 JSON 객체 하나로 옮겨 출력하세요. 해당하는 내용이 없는 칸은 빈 문자열이나 빈 배열로 둡니다.',
    ].join('\n'),
    schema,
  };
}
