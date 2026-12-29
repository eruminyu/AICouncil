import { defineCheck } from 'orca/testing'
import type { CouncilDetail, CouncilListItem, Failure } from './protocol'
import { DONE, FAILED, LIST, PROJECT, RUNNING, WAITING } from './sample'

// 화면 점검이 실제 회의 도구를 부르지 않도록 워커에 닿는 요청을 모두 표본으로 바꾼다.
function scene(councils: CouncilListItem[], failure?: Failure) {
  return {
    requests: {
      'project.current': () => ({ ok: true as const, key: 'demo', project: PROJECT, choices: [PROJECT] }),
      'council.list': () => failure ?? { ok: true as const, councils },
      'council.show': ({ sessionId }: { sessionId: string }) => ({
        ok: true as const,
        detail: [WAITING, DONE, FAILED].find((item) => item.status.sessionId === sessionId) as CouncilDetail
      }),
      'council.stamps': ({ files }: { files: string[] }) => ({ stamps: files.map(() => 1) })
    }
  }
}

export default defineCheck({
  list: scene(LIST),
  running: scene([{ ...LIST[0], ...RUNNING.status, running: true }]),
  empty: scene([]),
  'cli-missing': scene([], {
    ok: false,
    reason: 'cli_missing',
    message: '회의를 돌리는 도구(AICouncil)를 찾지 못했습니다.'
  }),
  // 봇 대화처럼 프로젝트와 이어지지 않은 화면: 고를 프로젝트를 보여 준다.
  'pick-project': {
    requests: {
      'project.current': () => ({
        ok: true as const,
        key: 'folder:bot',
        reason: '지금 보고 있는 화면이 어느 프로젝트의 것인지 Orca가 알려 주지 않습니다(봇 대화 등).',
        choices: [PROJECT, { path: 'C:/work/other', name: '다른 프로젝트 · main' }]
      })
    }
  },
  'no-workspace': {}
})
