import type { AgentId, DebateTurn, RolePreset, SessionState, TaskItem } from '../../shared/types.js';

export interface ContextSnippet {
  path: string;
  content: string;
  truncated: boolean;
}

export function formatContextBlock(
  projectPath: string,
  pinned: ContextSnippet[]
): string {
  const lines: string[] = [
    `[프로젝트 루트]: ${projectPath}`,
    '※ 주의: 현재 턴에서는 원본 프로젝트 파일을 절대 수정하지 마세요(읽기/검토 전용).',
  ];

  if (pinned.length > 0) {
    lines.push('', '[참고 기준 문서 (Pinned Context)]');
    for (const file of pinned) {
      lines.push(
        `\n--- FILE: ${file.path}${file.truncated ? ' (일부 생략됨)' : ''} ---`,
        file.content,
        `--- END FILE: ${file.path} ---`
      );
    }
  }
  return lines.join('\n');
}

export function formatHistoryBlock(turns: DebateTurn[]): string {
  if (turns.length === 0) return '(이전 토론 기록 없음 — 첫 번째 제안입니다.)';
  return turns
    .filter((t) => t.status === 'done' && t.content.trim())
    .map((t) => {
      const who = t.agentId ? `${t.roleLabel} (${t.agentId})` : t.roleLabel;
      return `### [Round ${t.round}] ${who}\n${t.content}`;
    })
    .join('\n\n---\n\n');
}

export function buildDebateTurnPrompt(params: {
  session: SessionState;
  preset: RolePreset;
  slot: 'A' | 'B' | 'C';
  round: number;
  pinned: ContextSnippet[];
  userSteering?: string;
}): { systemPrompt: string; prompt: string } {
  const { session, preset, slot, round, pinned, userSteering } = params;

  const isProposer = slot === 'A';
  const systemPrompt = isProposer
    ? preset.proposerPrompt
    : slot === 'B'
      ? preset.criticPrompt
      : [
          preset.criticPrompt,
          '',
          '추가 지침: 당신은 제3의 독립 리뷰어(On-Demand 3rd Opinion)입니다.',
          '앞선 두 에이전트(A, B)가 둘 다 놓친 맹점이나 합의의 허점을 중심으로 간결하고 날카롭게 보강 의견을 제시하세요.',
        ].join('\n');

  const instruction = isProposer
    ? round === 1
      ? '안건과 참고 문서를 바탕으로 1차 구체 설계/기획 초안을 마크다운으로 작성하세요.'
      : '직전 비평가의 반박과 사용자 코멘트를 반영해 개선된 수정안을 제시하고, 아직 의견이 갈리는 핵심 쟁점(Open Questions)을 맨 아래에 짧게 정리하세요.'
    : slot === 'B'
      ? '직전 초안/수정안을 레드팀 관점으로 비판 검토하세요. 단순 칭찬이나 원론적 동의를 피하고, 지정된 4개 관점으로 구체적인 반박과 실행 가능한 대안을 제시하세요.'
      : '지금까지의 A·B 토론 전체를 제3자 시각에서 점검하고, 두 에이전트가 공통으로 빠진 맹점·숨은 리스크·최종 결정 권고안을 제시하세요.';

  const parts: string[] = [
    formatContextBlock(session.projectPath, pinned),
    '',
    `[안건 (Agenda)]\n${session.agenda}`,
    '',
    `[지금까지의 토론 기록]\n${formatHistoryBlock(session.turns)}`,
  ];

  if (userSteering?.trim()) {
    parts.push('', `[사용자의 중간 개입 / 방향 지시]\n${userSteering.trim()}`);
  }

  parts.push('', `[이번 턴 지시 — Round ${round}]\n${instruction}`);
  return { systemPrompt, prompt: parts.join('\n') };
}

export function buildFinalizeSpecPrompt(
  session: SessionState,
  pinned: ContextSnippet[]
): { systemPrompt: string; prompt: string } {
  const systemPrompt = [
    '당신은 여러 AI 에이전트의 토론 결과를 실제 제작(구현·문서화)에 바로 투입할 수 있는 정밀 기획서와 태스크 체크리스트로 정리하는 편집장입니다.',
    '반드시 아래의 두 XML 태그 블록만 정확히 출력하세요: <SPEC_MD>...</SPEC_MD> 와 <TASKS_MD>...</TASKS_MD>.',
    'TASKS_MD의 각 항목은 반드시 `- [ ] [T1] 태스크 제목 | 완료기준: 구체적 검증 기준` 형식으로 3~8개의 독립적이고 완료 판정이 명확한 단위로 쪼개세요.',
  ].join('\n');

  const prompt = [
    formatContextBlock(session.projectPath, pinned),
    '',
    `[원본 안건]\n${session.agenda}`,
    '',
    `[전체 토론 기록]\n${formatHistoryBlock(session.turns)}`,
    '',
    '[요청]',
    '위 토론에서 합의된 최종 방향과 사용자 개입 지시를 모두 반영해 아래 두 문서를 작성하세요.',
    '',
    '<SPEC_MD>',
    '# (제목)',
    '## 1. 목표 및 배경',
    '## 2. 확정 설계 / 규칙',
    '## 3. 제약사항 및 비범위 (Out of Scope)',
    '## 4. 미결 사항 (있다면)',
    '</SPEC_MD>',
    '',
    '<TASKS_MD>',
    '# Tasks',
    '- [ ] [T1] ... | 완료기준: ...',
    '- [ ] [T2] ... | 완료기준: ...',
    '</TASKS_MD>',
  ].join('\n');

  return { systemPrompt, prompt };
}

export function buildWorkerPrompt(params: {
  session: SessionState;
  preset: RolePreset;
  task: TaskItem;
  pinned: ContextSnippet[];
  revisionHint?: string;
}): { systemPrompt: string; prompt: string } {
  const { session, preset, task, pinned, revisionHint } = params;

  const systemPrompt = [
    preset.workerPrompt,
    '',
    '중요 작업 규칙:',
    '- 오직 이번 단일 태스크(1개)의 범위와 완료 기준만 구현하세요. 다음 태스크를 미리 구현하지 마세요.',
    '- `.ai-council/` 폴더 내부 파일은 직접 수정하지 마세요.',
    '- 작업 완료 후 변경한 파일 목록과 핵심 변경 요약을 간결하게 보고하세요.',
  ].join('\n');

  const parts: string[] = [
    `[프로젝트 루트]: ${session.projectPath}`,
    '',
    `[기준 기획서 (SPEC.md)]\n${session.specMarkdown || session.agenda}`,
    '',
    `[전체 태스크 현황 (TASKS.md)]\n${session.tasksMarkdown}`,
    '',
    `[이번에 완료해야 할 단일 태스크]`,
    `- ID: ${task.id}`,
    `- 제목: ${task.title}`,
    `- 완료 기준: ${task.doneCriteria || 'SPEC.md와 정합성을 유지하며 동작/문서 완성'}`,
  ];

  if (pinned.length > 0) {
    parts.push('', '[참고 파일 요약 목록]', ...pinned.map((p) => `- ${p.path}`));
  }

  if (revisionHint?.trim()) {
    parts.push(
      '',
      '[직전 리뷰어의 수정 요청 (반드시 모두 해결하세요)]',
      revisionHint.trim()
    );
  }

  parts.push('', '지금 바로 이 태스크 1개를 프로젝트 폴더에 구현/작성하세요.');
  return { systemPrompt, prompt: parts.join('\n') };
}

export const REVIEW_VERDICT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['PASS', 'MINOR_FIX', 'BLOCKER'],
    },
    summary: { type: 'string' },
    spec_alignment: {
      type: 'string',
      enum: ['ALIGNED', 'PARTIAL', 'DRIFT'],
    },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['critical', 'major', 'minor'] },
          file: { type: 'string' },
          problem: { type: 'string' },
          fix_hint: { type: 'string' },
        },
        required: ['severity', 'file', 'problem', 'fix_hint'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdict', 'summary', 'spec_alignment', 'issues'],
  additionalProperties: false,
};

export function buildReviewerPrompt(params: {
  session: SessionState;
  preset: RolePreset;
  task: TaskItem;
  workerAgent: AgentId;
  workerSummary: string;
  diffText: string;
  verifyCommand?: string;
  verifyExitCode?: number;
  verifyOutput?: string;
}): { systemPrompt: string; prompt: string } {
  const {
    session,
    preset,
    task,
    workerAgent,
    workerSummary,
    diffText,
    verifyCommand,
    verifyExitCode,
    verifyOutput,
  } = params;

  const systemPrompt = [
    preset.reviewerPrompt,
    '',
    '절대 원칙:',
    '- 당신은 읽기 전용(Read-Only) 리뷰어입니다. 어떤 파일도 수정하지 마세요.',
    '- 판정 기준:',
    '  - PASS: 완료 기준과 SPEC을 충족하며 치명적 결함이 없음.',
    '  - MINOR_FIX: 방향은 맞으나 구체적 수정 1~2회로 해결 가능한 버그/누락/엣지케이스 존재.',
    '  - BLOCKER: SPEC 정면 위반, 구조적 결함, 요구사항 모호성 등 사용자 결정이 반드시 필요한 문제.',
    '- 반드시 지정된 JSON 스키마에 맞는 순수 JSON 객체만 출력하세요.',
  ].join('\n');

  const clippedDiff =
    diffText.length > 50_000
      ? diffText.slice(0, 50_000) + '\n\n... (diff 일부 생략됨)'
      : diffText || '(변경된 파일이 감지되지 않았습니다!)';

  const parts: string[] = [
    `[기준 기획서 (SPEC.md)]\n${session.specMarkdown || session.agenda}`,
    '',
    `[검수 대상 태스크]`,
    `- ID: ${task.id}`,
    `- 제목: ${task.title}`,
    `- 완료 기준: ${task.doneCriteria || 'SPEC.md 충족'}`,
    '',
    `[Worker (${workerAgent}) 작업 보고]\n${workerSummary || '(보고 없음)'}`,
  ];

  if (verifyCommand) {
    parts.push(
      '',
      `[자동 검증 커맨드 결과]`,
      `- 명령: ${verifyCommand}`,
      `- Exit Code: ${verifyExitCode ?? 'N/A'}`,
      '```',
      (verifyOutput || '(출력 없음)').slice(0, 8000),
      '```'
    );
  }

  parts.push(
    '',
    `[이번 태스크에서 실제 변경된 Diff]`,
    '```diff',
    clippedDiff,
    '```',
    '',
    '위 Diff와 검증 결과를 원본 SPEC 및 태스크 완료 기준과 대조해 JSON 형식으로 엄격하게 판정하세요.'
  );

  return { systemPrompt, prompt: parts.join('\n') };
}
