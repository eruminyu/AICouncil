import type { AgentId, AgentModelsMap, CouncilLineup } from '../../../shared/types.js';
import { setAdapterForTesting, setModelCatalogForTesting } from '../../adapters/registry.js';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from '../../adapters/types.js';
import { createEmptyUsage } from '../../usage/tracker.js';
import {
  BRIEF_SCHEMA,
  FINAL_SCHEMA,
  PROPOSAL_SCHEMA,
  RAISER_SCHEMA,
  REVIEW_SCHEMA,
  TRIAGE_SCHEMA,
  VERIFY_SCHEMA,
} from '../councilPrompts.js';

// 테스트와 화면 미리보기용 가짜 참석자.
// 실제 CLI 대신 정해 둔 답을 돌려줘서, 사용량 없이 회의의 흐름 · 규칙 · 산출물을 처음부터 끝까지 돌려 볼 수 있다.

export type FakeStep = 'brief' | 'review' | 'triage' | 'verify' | 'raiser' | 'final' | 'repair';

export interface FakeCall {
  agentId: AgentId;
  step: FakeStep;
  request: AgentRunRequest;
}

/**
 * 한 번의 호출에 대한 답.
 *  - 객체: 형식에 맞는 JSON 답
 *  - 문자열: 형식을 지키지 않은 글(형식 복구 경로를 타게 된다)
 *  - Error: 호출 실패(한도 초과 · 설치 문제 등)
 *  - 함수: 요청 내용을 보고 위 셋 중 하나를 정한다
 */
export type FakeReply = Record<string, unknown> | string | Error | ((call: FakeCall) => FakeReply | Promise<FakeReply>);

export type FakeScript = Partial<Record<AgentId, Partial<Record<FakeStep, FakeReply>>>>;

const ALL: AgentId[] = ['claude', 'agy', 'codex'];

function stepOf(request: AgentRunRequest): FakeStep {
  if (request.systemPrompt.startsWith('직전에 쓴 답을')) return 'repair';
  switch (request.jsonSchema) {
    case BRIEF_SCHEMA:
      return 'brief';
    case REVIEW_SCHEMA:
    case PROPOSAL_SCHEMA:
      return 'review';
    case TRIAGE_SCHEMA:
      return 'triage';
    case VERIFY_SCHEMA:
      return 'verify';
    case RAISER_SCHEMA:
      return 'raiser';
    case FINAL_SCHEMA:
      return 'final';
    default:
      throw new Error('가짜 참석자가 알아보지 못하는 요청입니다.');
  }
}

/** 문답 지시문에 실린 쟁점 카드에서 제목 → 쟁점 번호를 찾는다. 번호는 엔진이 붙이므로 대본에는 제목으로 적는다. */
export function issueIdsByTitle(prompt: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of prompt.matchAll(/^### (I\d+)(?: \([^)]*\))? (.+)$/gm)) map.set(match[2].trim(), match[1]);
  // 결론 지시문의 쟁점 목록 줄: "- I1 [확인됨] (심각도) 제목"
  for (const match of prompt.matchAll(/^- (I\d+) \[[^\]]*\](?: \([^)]*\))? (.+)$/gm)) map.set(match[2].trim(), match[1]);
  return map;
}

/** 제목으로 적은 답을 실제 쟁점 번호로 바꿔 replies를 만든다. 이번 호출에 묻지 않은 쟁점은 뺀다. */
export function repliesByTitle(
  answers: Record<string, { stance: string; reason?: string; amendment?: string }>
): (call: FakeCall) => Record<string, unknown> {
  return (call) => {
    const ids = issueIdsByTitle(call.request.prompt);
    return {
      replies: Object.entries(answers)
        .filter(([title]) => ids.has(title))
        .map(([title, answer]) => ({
          issueId: ids.get(title),
          stance: answer.stance,
          reason: answer.reason ?? '확인했습니다.',
          amendment: answer.amendment ?? '',
        })),
    };
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    // 실제 어댑터와 같은 문구로 실패시켜, 엔진의 중단 처리가 같은 길을 타게 한다.
    const abort = () => reject(new Error('사용자에 의해 실행이 중단되었습니다.'));
    if (signal?.aborted) {
      abort();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface FakeAgents {
  calls: FakeCall[];
  /** 지금까지의 호출을 "claude:brief" 같은 꼴로. 순서가 아니라 구성을 비교할 때는 정렬해서 쓴다. */
  trace: () => string[];
  restore: () => void;
}

export function installFakeAgents(script: FakeScript, options: { delayMs?: number } = {}): FakeAgents {
  const calls: FakeCall[] = [];
  const restores = ALL.map((agentId) => {
    const adapter: AgentAdapter = {
      id: agentId,
      // 설치 여부 검사를 통과하도록, 이 컴퓨터에 반드시 있는 실행 파일 이름을 댄다.
      binaryName: 'node',
      async run(request: AgentRunRequest): Promise<AgentRunResult> {
        const started = Date.now();
        const call: FakeCall = { agentId, step: stepOf(request), request };
        calls.push(call);
        await wait(options.delayMs ?? 1, request.signal);

        let reply: FakeReply | undefined = script[agentId]?.[call.step];
        while (typeof reply === 'function') reply = await reply(call);
        if (reply === undefined) throw new Error(`가짜 답이 준비되지 않았습니다: ${agentId} / ${call.step}`);
        if (reply instanceof Error) throw reply;

        const usage = { ...createEmptyUsage(agentId, `fake-${agentId}`, false), inputTokens: 80, outputTokens: 20, totalTokens: 100 };
        return typeof reply === 'string'
          ? { text: reply, model: usage.model, usage, durationMs: Date.now() - started }
          : { text: JSON.stringify(reply), structuredJson: reply, model: usage.model, usage, durationMs: Date.now() - started };
      },
    };
    return setAdapterForTesting(agentId, adapter);
  });
  // 모델 목록도 가짜로 바꾼다. 진짜 목록은 이 컴퓨터에 깔린 도구를 실행해서 받기 때문이다.
  restores.push(setModelCatalogForTesting(DEMO_MODEL_CATALOG));

  return {
    calls,
    trace: () => calls.map((call) => `${call.agentId}:${call.step}`),
    restore: () => restores.forEach((restore) => restore()),
  };
}

// ── 모델 목록과 조합 ──────────────────────────────────────────────────────────

const FIVE = ['low', 'medium', 'high', 'xhigh', 'max'];
const agyModel = (base: string, title: string, level: string) => ({
  id: `${base}-${level}`,
  label: `${title} (${level[0].toUpperCase()}${level.slice(1)}) (${base}-${level})`,
  efforts: FIVE,
});

/**
 * 가짜 모델 목록. 실제 도구들의 모양을 본떴다: AGY는 강도가 이름에 붙고 모델마다 있는 강도가 다르며(Carbon은 xhigh 없음),
 * Codex는 모델마다 받는 강도가 다르다.
 */
export const DEMO_MODEL_CATALOG: AgentModelsMap = {
  claude: [
    { id: 'opus', label: 'Opus 최신 별칭 (opus)', efforts: FIVE },
    { id: 'haiku', label: 'Haiku 최신 별칭 (haiku)', efforts: FIVE },
  ],
  agy: [
    ...['low', 'medium', 'high', 'xhigh'].map((level) => agyModel('gemini-helium', 'Gemini Helium', level)),
    ...['low', 'medium', 'high', 'xhigh'].map((level) => agyModel('gemini-4-neon', 'Gemini Neon', level)),
    ...['low', 'medium', 'high'].map((level) => agyModel('gemini-4-carbon', 'Gemini Carbon', level)),
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon) (gemini-pro-orchestrator)', efforts: FIVE },
  ],
  codex: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol (gpt-6.2-sol)', efforts: [...FIVE, 'ultra'] },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna (gpt-6-luna)', efforts: ['low', 'medium', 'high'] },
  ],
};

/**
 * 엔진을 직접 부르는 테스트가 쓰는 조합. 세 도구와 사회자 자리를 모두 채워 두어 참석자를 어떻게 골라도 맞는다.
 * (가짜 참석자는 모델을 가리지 않는다. 고른 값이 그대로 전달되는지는 따로 확인한다.)
 */
export const DEMO_LINEUP: CouncilLineup = {
  preset: 'config',
  presetLabel: '설정값 그대로',
  effort: 'config',
  effortLabel: '설정값 그대로',
  agents: {
    claude: { model: '', effort: 'medium' },
    agy: { model: '', effort: '' },
    codex: { model: '', effort: '' },
  },
  moderator: { model: '', effort: 'medium' },
  notes: [],
};

// ── 기본 대본 ────────────────────────────────────────────────────────────────
// "저장 기능 계획서 검토" 한 편. 확인됨 · 사소 · 기각 · 사용자 결정 · 반대가 남은 확인됨이 모두 나오도록 짰다.
// 참석자는 기본 배정(p1 = claude, p2 = agy, p3 = codex), 사회자는 claude.

export const DEMO_AGENDA = 'docs/save-plan.md 가 지금 구현 상태와 맞는지 확인해 줘.';

export const DEMO_PLAN_DOC = [
  '# 저장 기능 계획',
  '',
  '1. 저장 버튼을 누르면 현재 상태를 save.json 으로 쓴다.',
  '2. 저장 중에는 버튼을 비활성화한다.',
  '3. 불러오기는 다음 버전에서 다룬다.',
  '',
  '완료 기준: 저장한 파일을 다시 열어 값이 같은지 확인한다.',
].join('\n');

export function demoReviewScript(): FakeScript {
  return {
    claude: {
      brief: {
        plainSummary: '저장 기능 계획서가 실제 코드와 맞는지 점검합니다. 새로 설계하지 않고, 어긋난 곳만 찾습니다.',
        goal: 'docs/save-plan.md 가 지금 구현 상태와 맞는지 확인한다.',
        inScope: ['docs/save-plan.md 의 1~3번 항목', '저장 버튼의 동작'],
        outOfScope: ['불러오기 기능 설계', '저장 파일 형식 변경'],
        questions: ['계획서의 항목이 코드와 어긋난 곳이 있는가?', '이대로 진행해도 되는가?'],
        doneWhen: '두 질문에 답이 나오면 끝낸다.',
        missingInfo: [],
        glossary: [{ term: '직렬화', plain: '프로그램 안의 값을 파일로 쓸 수 있는 글자로 바꾸는 일' }],
      },
      review: {
        overall: '실패했을 때의 처리가 빠져 있습니다.',
        findings: [
          {
            title: '저장 실패 시 복구 절차 없음',
            detail: '쓰는 도중 실패하면 save.json 이 반만 쓰인 채 남습니다. 계획서에는 이 경우가 없습니다.',
            evidence: 'docs/save-plan.md 1번 항목 — "현재 상태를 save.json 으로 쓴다"',
            suggestion: '임시 파일에 쓴 뒤 이름을 바꾸는 순서를 계획서에 적는다.',
            severity: 'major',
          },
          {
            title: '용어가 두 가지로 쓰임',
            detail: '"저장"과 "세이브"가 섞여 있습니다.',
            evidence: 'docs/save-plan.md 제목과 2번 항목',
            suggestion: '"저장"으로 통일한다.',
            severity: 'minor',
          },
        ],
      },
      triage: {
        plainSummary:
          '참석자 세 명이 계획서를 봤고, 두 명이 "저장이 실패했을 때의 처리가 없다"는 같은 문제를 짚었습니다. 한 명만 짚은 두 가지는 다른 참석자에게 맞는지 확인받습니다.',
        issues: [
          {
            title: '저장 실패 시 복구 절차 없음',
            summary: '저장 도중 실패하면 파일이 망가진 채 남는데, 계획서에 대비가 없습니다.',
            findingIds: ['p1-F1', 'p2-F1'],
            category: 'confirmed',
            question: '',
            suggestion: '임시 파일에 쓴 뒤 이름을 바꾸는 순서를 계획서에 넣는다.',
            reason: '두 참석자가 같은 문제를 지적했습니다.',
          },
          {
            title: '용어가 두 가지로 쓰임',
            summary: '"저장"과 "세이브"가 섞여 있습니다.',
            findingIds: ['p1-F2'],
            category: 'minor',
            question: '',
            suggestion: '"저장"으로 통일한다.',
            reason: '표기 문제라 확인 없이 받아들여도 됩니다.',
          },
          {
            title: '저장 속도 목표 없음',
            summary: '저장이 얼마나 빨라야 하는지 기준이 없습니다.',
            findingIds: ['p2-F2'],
            category: 'check',
            question: '계획서에 저장 속도 기준이 정말 없고, 이 계획에 꼭 필요한 항목입니까?',
            suggestion: '저장 1회에 걸리는 시간 상한을 적는다.',
            reason: '한 참석자만 지적했습니다.',
          },
          {
            title: '완료 기준이 자동 검사가 아님',
            summary: '완료 기준이 사람이 직접 열어 보는 방식이라 매번 확인하기 어렵습니다.',
            findingIds: ['p3-F1'],
            category: 'check',
            question: '완료 기준을 자동 검사로 바꿔야 진행할 수 있습니까?',
            suggestion: '저장 후 다시 읽어 비교하는 자동 검사를 완료 기준에 넣는다.',
            reason: '한 참석자만 지적했습니다.',
          },
          {
            title: '버튼 비활성화 조건이 모호함',
            summary: '"저장 중"이 언제 끝나는지 적혀 있지 않습니다.',
            findingIds: ['p3-F2'],
            category: 'check',
            question: '2번 항목만으로 버튼을 언제 다시 켜는지 알 수 있습니까?',
            suggestion: '저장이 끝나거나 실패하면 다시 켠다고 적는다.',
            reason: '한 참석자만 지적했습니다.',
          },
          {
            // 참석자가 내지 않은 쟁점. 규칙이 걸러 내야 한다.
            title: '불러오기 기능도 함께 설계해야 함',
            summary: '저장과 불러오기를 같이 설계하는 편이 낫습니다.',
            findingIds: [],
            category: 'confirmed',
            question: '',
            suggestion: '불러오기 설계를 추가한다.',
            reason: '사회자 의견',
          },
        ],
        glossary: [{ term: '임시 파일', plain: '진짜 파일을 건드리기 전에 먼저 써 보는 연습용 파일' }],
      },
      verify: repliesByTitle({
        '저장 속도 목표 없음': { stance: 'disagree', reason: '이 계획은 동작 순서만 다룹니다. 속도 기준은 범위 밖입니다.' },
        '완료 기준이 자동 검사가 아님': { stance: 'disagree', reason: '수동 확인으로도 이번 단계는 진행할 수 있습니다.' },
        '버튼 비활성화 조건이 모호함': { stance: 'agree', reason: '2번 항목에 끝나는 시점이 없습니다.' },
      }),
      final: (call) => {
        const ids = issueIdsByTitle(call.request.prompt);
        return {
          plainSummary:
            '계획서는 큰 틀에서 코드와 맞지만, 저장이 실패했을 때의 처리가 빠져 있어 고쳐야 합니다. 완료 기준을 자동 검사로 바꿀지는 의견이 갈려 직접 정하셔야 합니다.',
          answers: [
            { question: '계획서의 항목이 코드와 어긋난 곳이 있는가?', answer: '있습니다. 저장 실패 처리와 버튼을 다시 켜는 시점이 빠져 있습니다.', confidence: 'high' },
            { question: '이대로 진행해도 되는가?', answer: '실패 처리를 계획서에 넣은 뒤 진행하는 것이 좋습니다.', confidence: 'medium' },
          ],
          decisions: [
            { text: '저장은 임시 파일에 쓴 뒤 이름을 바꾸는 순서로 한다.', issueId: ids.get('저장 실패 시 복구 절차 없음') ?? '' },
            // 회의에서 정하지 않은 것. 규칙이 걸러 내야 한다.
            { text: '다음 버전에서 저장 파일 형식을 바꾼다.', issueId: '' },
          ],
          actionItems: [
            {
              text: '계획서 1번 항목에 임시 파일 → 이름 바꾸기 순서를 적는다.',
              issueId: ids.get('저장 실패 시 복구 절차 없음') ?? '',
              doneWhen: '1번 항목에 실패했을 때 원래 파일이 남는다고 적혀 있다.',
            },
            {
              // 기각된 쟁점을 근거로 한 할 일. 규칙이 걸러 내야 한다.
              text: '저장 속도 상한을 계획서에 추가한다.',
              issueId: ids.get('저장 속도 목표 없음') ?? '',
              doneWhen: '속도 기준이 적혀 있다.',
            },
            {
              // 쟁점 목록에 없는 새 할 일. 규칙이 걸러 내야 한다.
              text: '불러오기 기능의 상세 설계를 시작한다.',
              issueId: '',
              doneWhen: '설계 문서가 있다.',
            },
          ],
          userDecisions: [],
          glossary: [],
        };
      },
    },
    agy: {
      review: {
        overall: '실패 처리와 속도 기준이 없습니다.',
        findings: [
          {
            title: '쓰기 실패 대비 없음',
            detail: '디스크가 가득 차거나 프로그램이 꺼지면 저장 파일이 깨집니다.',
            evidence: 'docs/save-plan.md 1번 항목에 실패했을 때의 설명이 없음',
            suggestion: '실패하면 이전 파일을 그대로 두도록 한다.',
            severity: 'major',
          },
          {
            title: '저장 속도 목표 없음',
            detail: '저장이 얼마나 걸려도 되는지 기준이 없습니다.',
            evidence: 'docs/save-plan.md 전체를 봤지만 시간 기준이 없음',
            suggestion: '저장 1회 상한 시간을 적는다.',
            severity: 'major',
          },
        ],
      },
      // "완료 기준" 쟁점은 직접 확인하지 못했다고 보고 답에서 뺀다(답하지 않은 쟁점은 찬반 어느 쪽에도 세지 않는다).
      verify: repliesByTitle({
        '버튼 비활성화 조건이 모호함': { stance: 'disagree', reason: '"저장 중"이라는 말로 충분히 알 수 있습니다.' },
      }),
    },
    codex: {
      review: {
        overall: '완료 기준과 버튼 조건을 더 분명히 해야 합니다.',
        findings: [
          {
            title: '완료 기준이 자동 검사가 아님',
            detail: '"다시 열어 값이 같은지 확인한다"는 사람이 직접 해야 합니다.',
            evidence: 'docs/save-plan.md 완료 기준 줄',
            suggestion: '저장 후 다시 읽어 비교하는 자동 검사를 넣는다.',
            severity: 'blocker',
          },
          {
            title: '버튼 비활성화 조건이 모호함',
            detail: '저장이 실패했을 때 버튼이 다시 켜지는지 알 수 없습니다.',
            evidence: 'docs/save-plan.md 2번 항목',
            suggestion: '끝나거나 실패하면 다시 켠다고 적는다.',
            severity: 'major',
          },
        ],
      },
      verify: repliesByTitle({
        '저장 속도 목표 없음': { stance: 'disagree', reason: '계획서의 목적과 관계없습니다.' },
      }),
      raiser: repliesByTitle({
        '완료 기준이 자동 검사가 아님': { stance: 'maintain', reason: '수동 확인은 다음 수정 때 빠질 가능성이 큽니다.' },
        '버튼 비활성화 조건이 모호함': { stance: 'maintain', reason: '실패했을 때의 동작이 적혀 있지 않습니다.' },
      }),
    },
  };
}
