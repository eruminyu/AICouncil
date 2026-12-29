// 테스트(*.test.tsx)와 화면 점검(panel.check.ts)이 함께 쓰는 표본. 실제 CLI가 낸 답을 줄인 것이다.
import type { CouncilDetail, CouncilListItem, Project } from './protocol'

export const PROJECT: Project = { path: 'C:/demo', name: '데모' }

const labels: CouncilDetail['labels'] = {
  steps: [
    { key: 'brief', label: '목적서', who: '사회자' },
    { key: 'review', label: '각자 검토', who: '참석자 전원' },
    { key: 'triage', label: '쟁점 정리', who: '사회자' },
    { key: 'discuss', label: '짧은 문답', who: '지목된 참석자' },
    { key: 'conclude', label: '결론', who: '사회자' }
  ],
  status: { confirmed: '확인됨', needs_user: '결정 필요', dropped: '기각' },
  statusHint: {
    confirmed: '서로 다른 참석자 2명 이상이 같은 결론을 냈습니다.',
    needs_user: '참석자 의견이 갈렸습니다.',
    dropped: '근거가 부족해 철회되었거나 다수가 반대했습니다.'
  },
  statusTone: { confirmed: 'ok', needs_user: 'warn', dropped: 'bad' },
  severity: { blocker: '막힘', major: '중요', minor: '사소' },
  field: { items: '쟁점' }
}

function listItem(sessionId: string, changes: Partial<CouncilListItem>): CouncilListItem {
  return {
    sessionId,
    title: '저장 계획 검토',
    kindLabel: '문서 검토',
    phase: 'done',
    phaseLabel: '완료',
    updatedAt: '2026-01-01T00:00:00.000Z',
    userDecisions: 0,
    running: false,
    councilJson: `C:/demo/.ai-council/sessions/${sessionId}/council.json`,
    ...changes
  }
}

export const LIST: CouncilListItem[] = [
  listItem('s-wait', {
    title: '저장 계획 검토 (확인 대기)',
    phase: 'awaiting_brief',
    phaseLabel: '목적서 확인 대기'
  }),
  listItem('s-done', { title: '저장 계획 검토 (끝난 회의)', userDecisions: 1 }),
  listItem('s-error', { title: '저장 계획 검토 (오류)', phase: 'error', phaseLabel: '오류' })
]

function make(item: CouncilListItem, changes: Partial<CouncilDetail['status']>): CouncilDetail {
  return {
    status: {
      sessionId: item.sessionId,
      title: item.title,
      kindLabel: item.kindLabel,
      phase: item.phase,
      phaseLabel: item.phaseLabel,
      running: false,
      waitingFor: null,
      message: '',
      nextActions: ['report'],
      stats: { calls: 1, durationMs: 39 },
      paths: { councilJson: item.councilJson },
      ...changes
    },
    updatedAt: item.updatedAt,
    stepIndex: 0,
    labels,
    participants: [
      { id: 'p1', label: 'Claude Code' },
      { id: 'p3', label: 'Codex' }
    ],
    brief: {
      plainSummary: '저장 기능 계획서가 실제 코드와 맞는지 점검합니다.',
      goal: '계획서가 지금 구현 상태와 맞는지 확인한다.',
      inScope: ['저장 버튼의 동작'],
      outOfScope: ['불러오기 기능 설계'],
      questions: ['이대로 진행해도 되는가?'],
      missingInfo: []
    },
    issues: []
  }
}

export const WAITING = make(LIST[0], {
  waitingFor: 'brief',
  message: '목적서를 확인해 주세요. 승인하면 참석자 검토를 시작합니다.',
  nextActions: ['continue', 'revise', 'report', 'abort']
})

export const RUNNING: CouncilDetail = {
  ...make(LIST[0], {
    phase: 'reviewing',
    phaseLabel: '각자 검토 중',
    running: true,
    waitingFor: 'run',
    message: '참석자 3명이 각자 검토하고 있습니다.',
    nextActions: ['wait', 'status', 'report', 'abort']
  }),
  stepIndex: 1
}

export const DONE: CouncilDetail = {
  ...make(LIST[1], {
    message: '회의가 끝났습니다. 직접 정하셔야 할 것이 1건 있습니다.',
    nextActions: ['report', 'export-tasks'],
    stats: { calls: 10, durationMs: 754_000 }
  }),
  stepIndex: 5,
  issues: [
    { id: 'I1', title: '완료 기준이 자동 검사가 아님', severity: 'blocker', status: 'needs_user' },
    { id: 'I2', title: '저장 실패 시 복구 절차 없음', severity: 'major', status: 'confirmed' },
    { id: 'I3', title: '저장 속도 목표 없음', severity: 'major', status: 'dropped' }
  ],
  final: {
    plainSummary: '계획서는 큰 틀에서 맞지만, 저장이 실패했을 때의 처리가 빠져 있습니다.',
    actionItems: [
      { text: '임시 파일에 쓴 뒤 이름을 바꾸는 순서를 적는다.', doneWhen: '실패해도 원래 파일이 남는다고 적혀 있다.' }
    ],
    userDecisions: [
      {
        question: '완료 기준을 지적대로 고칠까요?',
        options: [
          { label: '지적대로 고친다', supporters: ['p3'], reason: '수동 확인은 빠질 가능성이 큽니다.' },
          { label: '지금대로 둔다', supporters: ['p1'], reason: '수동 확인으로도 진행할 수 있습니다.' }
        ],
        recommendation: '지적대로 고치는 쪽을 권합니다.'
      }
    ]
  }
}

export const FAILED: CouncilDetail = {
  ...make(LIST[2], {
    message: '참석자가 모두 의견을 내지 못했습니다.',
    error: '참석자가 모두 의견을 내지 못했습니다. 사용 한도에 걸렸습니다.',
    nextActions: ['continue', 'report']
  }),
  stepIndex: -1
}
