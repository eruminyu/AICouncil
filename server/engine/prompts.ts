import type { AgentId, RolePreset, SessionState, TaskItem } from '../../shared/types.js';

export interface ContextSnippet {
  path: string;
  content: string;
  truncated: boolean;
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
