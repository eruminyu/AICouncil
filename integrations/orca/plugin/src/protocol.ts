// 패널과 워커의 약속. CLI의 `show --json` 가운데 화면에 쓰는 부분만 적는다.
// 원본 모양은 AICouncil 저장소의 shared/types.ts(CouncilFile)이고, 그쪽 version이 오르면 여기도 함께 고친다.
// 플러그인은 폴더째 복사되어 설치되므로 바깥 파일을 import하지 않는다.

/** Orca는 처음 보는 오류 code를 뭉뚱그릴 수 있어, 실패도 던지지 않고 값으로 돌려준다. */
export type FailureReason =
  | 'no_workspace'
  | 'remote_workspace'
  | 'cli_missing'
  | 'node_missing'
  | 'failed'
export type Failure = { ok: false; reason: FailureReason; message: string }
export type Result<T> = ({ ok: true } & T) | Failure

export type Project = { path: string; name: string }

export type CouncilKind = 'review' | 'discuss'

export type CouncilListItem = {
  sessionId: string
  title: string
  kindLabel: string
  phase: string
  phaseLabel: string
  updatedAt: string
  userDecisions: number
  running: boolean
  councilJson: string
}

export type CouncilStatus = {
  sessionId: string
  title: string
  kindLabel: string
  phase: string
  phaseLabel: string
  running: boolean
  waitingFor: 'brief' | 'run' | null
  message: string
  error?: string
  nextActions: string[]
  stats: { calls: number; durationMs: number }
  paths: { councilJson: string }
}

export type CouncilBrief = {
  plainSummary: string
  goal: string
  inScope: string[]
  outOfScope: string[]
  questions: string[]
  missingInfo: string[]
}

export type CouncilIssue = {
  id: string
  title: string
  severity: string
  status: string
  /** 아래 셋은 자유 회의의 제안에만 온다: 지지한 사람(고른 사람 포함) · 고른 사람 · 권하지 않은 사람. */
  raisedBy?: string[]
  pickedBy?: string[]
  opposedBy?: string[]
  /** 짧은 문답의 기록. 패널은 누가 어느 쪽으로 답했는지만 쓴다. */
  stances?: { participantId: string; round: number; stance: string }[]
}

export type CouncilUserDecision = {
  question: string
  options: { label: string; supporters: string[]; reason: string }[]
  recommendation?: string
}

export type CouncilDetail = {
  status: CouncilStatus
  updatedAt: string
  /** 0~4 진행 단계, 5 완료, -1 오류 · 중단 */
  stepIndex: number
  labels: {
    steps: { key: string; label: string; who: string }[]
    status: Record<string, string>
    statusHint: Record<string, string>
    statusTone: Record<string, string>
    severity: Record<string, string>
    // 예전에 빌드한 회의 도구는 아래 물음표 칸을 싣지 않는다.
    position?: Record<string, string>
    stance?: Record<string, string>
    field: { items: string; actions?: string }
  }
  participants: { id: string; label: string }[]
  brief?: CouncilBrief
  midSummary?: { plainSummary: string }
  issues: CouncilIssue[]
  final?: {
    plainSummary: string
    actionItems: { text: string; doneWhen?: string }[]
    userDecisions: CouncilUserDecision[]
  }
}

type SessionInput = { project: string; sessionId: string }

declare module 'orca' {
  interface PluginRequests {
    'project.current': { output: Result<{ project: Project }> }
    'council.list': { input: { project: string }; output: Result<{ councils: CouncilListItem[] }> }
    'council.show': { input: SessionInput; output: Result<{ detail: CouncilDetail }> }
    /** council.json들의 수정 시각. 회의 내용을 다시 읽을지 싸게 판단하는 데 쓴다. */
    'council.stamps': { input: { files: string[] }; output: { stamps: (number | null)[] } }
    'council.start': {
      input: { project: string; kind: CouncilKind; agenda: string; files: string[] }
      output: Result<{ sessionId: string }>
    }
    'council.continue': { input: SessionInput; output: Result<{}> }
    'council.revise': { input: SessionInput & { note: string }; output: Result<{}> }
    'council.abort': { input: SessionInput; output: Result<{}> }
    'council.exportTasks': {
      input: SessionInput
      output: Result<{ taskCount: number; tasksFile: string }>
    }
    'council.openReport': { input: SessionInput; output: Result<{}> }
  }
}
