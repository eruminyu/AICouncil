import type {
  AgentId,
  CouncilCheckpoint,
  CouncilEffortLevel,
  CouncilIssue,
  CouncilIssueStatus,
  CouncilKind,
  CouncilParticipant,
  CouncilPhase,
  CouncilPosition,
  CouncilSeverity,
  CouncilStance,
  CouncilState,
} from './types.js';

// 앱 화면 · HTML 보고서 · 명령줄 출력이 같은 낱말을 쓰도록 한곳에 모아 둔다.
// 표시 낱말이 입구마다 달라지면 사용자가 같은 상태를 다른 것으로 읽게 된다.

export const COUNCIL_KIND_LABEL: Record<CouncilKind, string> = {
  review: '문서 검토',
  discuss: '자유 회의',
};

export const COUNCIL_KIND_HINT: Record<CouncilKind, string> = {
  review: '이미 있는 문서 · 계획 · 태스크 목록이 맞는지 점검합니다. 새 설계를 쓰지 않습니다.',
  discuss: '아이디어를 내거나 선택지를 비교합니다. 각자 제안을 내고 서로의 제안에 찬반을 답합니다.',
};

export const COUNCIL_PHASE_LABEL: Record<CouncilPhase, string> = {
  idle: '시작 전',
  briefing: '목적서 작성 중',
  awaiting_brief: '목적서 확인 대기',
  reviewing: '각자 검토 중',
  triaging: '쟁점 정리 중',
  discussing: '짧은 문답 중',
  concluding: '결론 작성 중',
  done: '완료',
  error: '오류',
  aborted: '중단됨',
};

// 화면과 보고서 상단에 그리는 다섯 단계. 진행 단계(phase)를 이 다섯 칸 중 하나로 옮겨 보여 준다.
export const COUNCIL_STEPS: Array<{ key: string; label: string; who: string }> = [
  { key: 'brief', label: '목적서', who: '사회자' },
  { key: 'review', label: '각자 검토', who: '참석자 전원' },
  { key: 'triage', label: '쟁점 정리', who: '사회자' },
  { key: 'discuss', label: '짧은 문답', who: '지목된 참석자' },
  { key: 'conclude', label: '결론', who: '사회자' },
];

/** 지금 진행 중인 단계의 칸 번호(0~4). 끝났으면 5, 시작 전이면 -1. */
export function councilStepIndex(phase: CouncilPhase): number {
  switch (phase) {
    case 'briefing':
    case 'awaiting_brief':
      return 0;
    case 'reviewing':
      return 1;
    case 'triaging':
      return 2;
    case 'discussing':
      return 3;
    case 'concluding':
      return 4;
    case 'done':
      return 5;
    default:
      return -1;
  }
}

export function isCouncilActivePhase(phase: CouncilPhase): boolean {
  return (
    phase === 'briefing' ||
    phase === 'reviewing' ||
    phase === 'triaging' ||
    phase === 'discussing' ||
    phase === 'concluding'
  );
}

export const COUNCIL_STATUS_LABEL: Record<CouncilIssueStatus, string> = {
  confirmed: '확인됨',
  checking: '확인 필요',
  needs_user: '결정 필요',
  dropped: '기각',
  parked: '보류',
  minor: '경미',
  unchecked: '미확인',
};

export const COUNCIL_STATUS_HINT: Record<CouncilIssueStatus, string> = {
  confirmed: '서로 다른 참석자 2명 이상이 같은 결론을 냈습니다.',
  checking: '한 참석자만 지적해서, 다른 참석자의 확인을 기다립니다.',
  needs_user: '참석자 의견이 갈렸습니다. 양쪽 입장을 보고 직접 정해 주셔야 합니다.',
  dropped: '확인 과정에서 근거가 부족해 철회되었거나 다수가 반대했습니다.',
  parked: '이번 회의 범위 밖이라 다루지 않고 적어만 두었습니다.',
  minor: '사소한 지적이라 따로 확인하지 않고 받아들였습니다.',
  unchecked: '확인할 수 있는 쟁점 수나 참석자가 모자라 다른 참석자의 확인을 받지 못했습니다.',
};

// 자유 회의의 항목은 "문제"가 아니라 "제안"이라, 같은 상태라도 읽는 말이 달라야 한다
// (제안에 붙은 '확인됨'은 무엇이 확인됐다는 것인지 알 수 없다). 상태 자체와 색 분류는 두 회의가 같이 쓴다.
const DISCUSS_STATUS_LABEL: Partial<Record<CouncilIssueStatus, string>> = {
  confirmed: '지지 다수',
  checking: '의견 듣는 중',
  minor: '차선',
};

const DISCUSS_STATUS_HINT: Partial<Record<CouncilIssueStatus, string>> = {
  confirmed: '지지한 참석자(고름 · 받아들일 수 있음 · 찬성)가 반대한 참석자보다 많습니다. 누가 골랐는지는 표의 오른쪽 칸에 있습니다.',
  checking: '아직 입장을 밝히지 않은 참석자의 찬반을 기다립니다.',
  needs_user:
    '찬성과 반대가 같은 수이거나, 참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없습니다. 양쪽 입장을 보고 직접 정해 주셔야 합니다.',
  dropped: '지지한 참석자가 없거나, 지지하던 쪽이 거두었거나, 반대가 더 많았습니다.',
  minor: '고른 참석자는 없지만 받아들일 수 있다는 의견이 있는 제안입니다. 결론에는 넣지 않고 적어만 둡니다.',
  unchecked: '물어볼 수 있는 제안 수나 참석자가 모자라 다른 참석자의 찬반을 듣지 못했습니다.',
};

export function councilStatusLabels(kind: CouncilKind): Record<CouncilIssueStatus, string> {
  return kind === 'discuss' ? { ...COUNCIL_STATUS_LABEL, ...DISCUSS_STATUS_LABEL } : COUNCIL_STATUS_LABEL;
}

export function councilStatusHints(kind: CouncilKind): Record<CouncilIssueStatus, string> {
  return kind === 'discuss' ? { ...COUNCIL_STATUS_HINT, ...DISCUSS_STATUS_HINT } : COUNCIL_STATUS_HINT;
}

export const COUNCIL_POSITION_LABEL: Record<CouncilPosition, string> = {
  recommend: '고름',
  acceptable: '받아들일 수 있음',
  against: '권하지 않음',
};

export const COUNCIL_POSITION_HINT: Record<CouncilPosition, string> = {
  recommend: '그 질문에 대한 참석자 자신의 선택입니다. 질문마다 하나만 고릅니다.',
  acceptable: '고르지는 않았지만 채택되어도 괜찮다고 한 것입니다.',
  against: '채택하지 말자고 한 것입니다.',
};

/**
 * 자유 회의의 제안 하나를 두고 처음 의견을 낼 때 누가 어떤 입장이었는지. 입장을 받지 않은 회의(문서 검토,
 * 이 기능이 생기기 전의 자유 회의)는 null을 돌려주므로, 부르는 쪽은 예전처럼 raisedBy만 보여 주면 된다.
 */
export function councilSupportParts(
  issue: Pick<CouncilIssue, 'raisedBy' | 'pickedBy' | 'opposedBy'>
): Array<{ position: CouncilPosition; label: string; ids: string[] }> | null {
  if (!issue.pickedBy) return null;
  const picked = issue.pickedBy;
  return [
    { position: 'recommend' as const, ids: picked },
    { position: 'acceptable' as const, ids: issue.raisedBy.filter((id) => !picked.includes(id)) },
    { position: 'against' as const, ids: issue.opposedBy ?? [] },
  ]
    .filter((part) => part.ids.length > 0)
    .map((part) => ({ ...part, label: COUNCIL_POSITION_LABEL[part.position] }));
}

/**
 * 짧은 문답에서 새로 나온 입장(1회차의 동의 · 수정 제안 · 반대, 2회차의 철회). 처음부터 권하지 않는다고 한 사람은
 * councilSupportParts에 이미 있으므로 뺀다. 처음 입장만 적으면 문답 끝에 '지지 다수'가 된 제안이
 * "한 명이 골랐는데 왜 다수인가"로 읽힌다.
 */
export function councilReplyParts(
  issue: Pick<CouncilIssue, 'stances' | 'opposedBy'>
): Array<{ stance: CouncilStance['stance']; label: string; ids: string[] }> {
  const seeded = new Set(issue.opposedBy ?? []);
  // 같은 사람이 같은 회차에 두 번 답했으면 마지막 것만 센다(판정 규칙과 같은 기준).
  const latest = new Map<string, CouncilStance>();
  for (const stance of issue.stances) latest.set(`${stance.round}:${stance.participantId}`, stance);
  const said = [...latest.values()].filter((s) =>
    s.round === 1 ? !seeded.has(s.participantId) && s.stance !== 'maintain' && s.stance !== 'withdraw' : s.stance === 'withdraw'
  );
  return (['agree', 'amend', 'disagree', 'withdraw'] as const)
    .map((stance) => ({
      stance,
      label: `문답 ${COUNCIL_STANCE_LABEL[stance]}`,
      ids: said.filter((s) => s.stance === stance).map((s) => s.participantId),
    }))
    .filter((part) => part.ids.length > 0);
}

/** 표 아래 "표시 읽는 법"에 싣는, 문답 입장의 뜻. */
export const COUNCIL_REPLY_HINT = '짧은 문답에서 다른 참석자가 답한 찬반입니다. 철회는 지지하던 참석자가 반대 근거를 보고 지지를 거둔 것입니다.';

// 보고서와 화면에서 상태를 색으로 구분할 때 쓰는 분류. 색 값은 각 화면이 정한다.
export const COUNCIL_STATUS_TONE: Record<CouncilIssueStatus, 'ok' | 'info' | 'warn' | 'bad' | 'idle'> = {
  confirmed: 'ok',
  checking: 'info',
  needs_user: 'warn',
  dropped: 'bad',
  parked: 'idle',
  minor: 'idle',
  unchecked: 'idle',
};

export const COUNCIL_SEVERITY_LABEL: Record<CouncilSeverity, string> = {
  blocker: '막힘',
  major: '중요',
  minor: '사소',
};

export const COUNCIL_SEVERITY_HINT: Record<CouncilSeverity, string> = {
  blocker: '이대로 진행하면 실패하거나 크게 다시 해야 합니다.',
  major: '고쳐야 하지만 진행은 할 수 있습니다.',
  minor: '고치면 좋지만 급하지 않습니다.',
};

export const COUNCIL_STANCE_LABEL: Record<CouncilStance['stance'], string> = {
  agree: '동의',
  disagree: '반대',
  amend: '수정 제안',
  withdraw: '철회',
  maintain: '유지',
};

export const COUNCIL_CONFIDENCE_LABEL: Record<'high' | 'medium' | 'low', string> = {
  high: '확신 높음',
  medium: '확신 보통',
  low: '확신 낮음',
};

export const COUNCIL_AGENT_LABEL: Record<AgentId, string> = {
  claude: 'Claude Code',
  agy: 'AGY',
  codex: 'Codex',
};

// ── 모델 조합과 추론 강도 ──

// 낮은 것부터 높은 것 순서. 고른 강도를 받지 않는 모델은 이 순서에서 가장 가까운 낮은 값으로 맞춘다.
export const COUNCIL_EFFORT_LEVELS: CouncilEffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export const COUNCIL_EFFORT_LABEL: Record<CouncilEffortLevel, string> = {
  low: '낮음',
  medium: '보통',
  high: '높음',
  xhigh: '매우 높음',
  max: '최대',
};

export const COUNCIL_EFFORT_HINT: Record<CouncilEffortLevel, string> = {
  low: '빠르고 사용량이 적습니다. 간단한 확인에 맞습니다.',
  medium: '속도와 깊이의 균형입니다.',
  high: '더 오래 생각합니다. 시간과 사용량이 늘어납니다.',
  xhigh: '아주 오래 생각합니다. 시간과 사용량이 크게 늘어납니다.',
  max: '도구가 허용하는 가장 깊은 강도입니다. 가장 느리고 사용량이 가장 많습니다.',
};

// 조합 · 강도 자리에 쓰는 특별한 이름. 설정에 저장하는 조합은 이 이름을 쓸 수 없다.
export const COUNCIL_LINEUP_CONFIG = 'config';
export const COUNCIL_LINEUP_CUSTOM = 'custom';
export const COUNCIL_LINEUP_CONFIG_LABEL = '설정값 그대로';
export const COUNCIL_LINEUP_CUSTOM_LABEL = '자리마다 직접';

// AGY의 모델 이름 끝에 붙는 추론 강도(gemini-helium-low). 이름에 강도가 들어 있으면 따로 적지 않는다.
const EFFORT_IN_MODEL_NAME = /-(low|medium|high|xhigh|max)$/i;

/** 자리 하나의 모델 · 추론 강도를 사람이 읽는 글로 쓴다. 빈 값은 그 도구의 기본값이다. */
export function councilSeatText(seat: { model?: string; effort?: string } | undefined): string {
  const model = seat?.model?.trim() ?? '';
  const effort = seat?.effort?.trim() ?? '';
  if (model && EFFORT_IN_MODEL_NAME.test(model)) return model;
  return `${model || '기본 모델'} · ${effort || '기본 강도'}`;
}

/**
 * 회의에 확정된 자리별 모델 · 추론 강도. 화면 · 문서 · 명령줄이 같은 글로 보여 주도록 한곳에서 만든다.
 * 시작할 때 고른 기록(lineup)이 아니라 지금 참석자 · 사회자에 적힌 값을 읽는다. 사회자가 도중에 바뀌면 바뀐 쪽이 보여야 한다.
 */
export function councilLineupSeats(
  council: Pick<CouncilState, 'lineup' | 'participants' | 'moderator'>
): Array<{ name: string; text: string }> {
  if (!council.lineup) return [];
  const rows: Array<{ name: string; text: string }> = [];
  const seen = new Set<AgentId>();
  for (const p of council.participants) {
    if (seen.has(p.agentId)) continue;
    seen.add(p.agentId);
    rows.push({
      name: COUNCIL_AGENT_LABEL[p.agentId] ?? p.agentId,
      text: councilSeatText({ model: p.modelOverride, effort: p.effortOverride }),
    });
  }
  rows.push({
    name: `사회자(${COUNCIL_AGENT_LABEL[council.moderator.agentId] ?? council.moderator.agentId})`,
    text: councilSeatText({ model: council.moderator.modelOverride, effort: council.moderator.effortOverride }),
  });
  return rows;
}

/** 위 내용을 한 줄로. 예: "Claude Code haiku · low / AGY gemini-helium-low / 사회자(Claude Code) haiku · low" */
export function councilLineupText(council: Pick<CouncilState, 'lineup' | 'participants' | 'moderator'>): string {
  return councilLineupSeats(council)
    .map((row) => `${row.name} ${row.text}`)
    .join(' / ');
}

export const COUNCIL_PARTICIPANT_STATUS_LABEL: Record<CouncilParticipant['status'], string> = {
  pending: '대기',
  working: '진행 중',
  done: '완료',
  failed: '실패',
};

export const COUNCIL_PARTICIPANT_STATUS_TONE: Record<
  CouncilParticipant['status'],
  'ok' | 'info' | 'bad' | 'idle'
> = {
  pending: 'idle',
  working: 'info',
  done: 'ok',
  failed: 'bad',
};

export const COUNCIL_CHECKPOINT_LABEL: Record<CouncilCheckpoint, string> = {
  plan: '초기 플랜',
  midpoint: '중간 요약',
  final: '최종 요약',
};

// 검토와 자유 회의는 같은 자료 구조를 쓰고 칸의 이름만 다르다.
export const COUNCIL_FIELD_LABEL: Record<
  CouncilKind,
  {
    item: string;
    items: string;
    detail: string;
    evidence: string;
    suggestion: string;
    /** 쟁점 표에서 "누가"를 적는 칸의 제목. 자유 회의는 입장별로 갈라 적어서 이름이 다르다. */
    stand: string;
    actions: string;
    noActions: string;
  }
> = {
  review: {
    item: '지적',
    items: '쟁점',
    detail: '문제',
    evidence: '근거',
    suggestion: '수정 제안',
    stand: '지적한 참석자',
    actions: '반영할 수정 목록',
    noActions: '반영할 수정이 없습니다.',
  },
  discuss: {
    item: '제안',
    items: '안건',
    detail: '내용',
    evidence: '장점',
    suggestion: '우려',
    stand: '참석자 입장',
    actions: '할 일',
    noActions: '회의에서 정해진 할 일이 없습니다.',
  },
};

// 도구 자체가 쓰는 용어. AI가 낸 용어 풀이와 합쳐 보고서 맨 아래에 싣는다.
export const COUNCIL_BUILTIN_GLOSSARY: Array<{ term: string; plain: string }> = [
  { term: '사회자', plain: '회의를 진행하는 별도의 AI. 검토 의견을 내지 않고 범위를 지키고 쟁점을 정리합니다.' },
  { term: '목적서', plain: '회의를 시작하기 전에 무엇을 어디까지 다룰지 적은 한 장짜리 문서.' },
  { term: '쟁점', plain: '참석자가 낸 지적이나 제안을 겹치는 것끼리 합쳐 한 줄로 정리한 항목.' },
  { term: '교차 확인', plain: '한 참석자의 지적이 맞는지 다른 참석자가 따로 확인하는 것.' },
  { term: '보류', plain: '회의 범위 밖이라 지금은 다루지 않고 적어만 두는 것.' },
];

// 자유 회의에서만 나오는 낱말. 문서 검토 보고서에 실으면 본문에 없는 낱말을 풀이하게 된다.
const DISCUSS_GLOSSARY: Array<{ term: string; plain: string }> = [
  { term: '고름', plain: '참석자가 한 질문에 대한 자기 답으로 고른 제안. 질문마다 하나만 고릅니다.' },
  { term: '차선', plain: '아무도 고르지는 않았지만 받아들일 수 있다는 의견이 있는 제안. 결론에는 넣지 않습니다.' },
];

export function councilBuiltinGlossary(kind: CouncilKind): Array<{ term: string; plain: string }> {
  return kind === 'discuss' ? [...COUNCIL_BUILTIN_GLOSSARY, ...DISCUSS_GLOSSARY] : COUNCIL_BUILTIN_GLOSSARY;
}
