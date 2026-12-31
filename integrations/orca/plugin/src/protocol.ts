// 패널과 워커의 약속. CLI의 `show --json` 가운데 화면에 쓰는 부분만 적는다.
// 원본 모양은 AICouncil 저장소의 shared/types.ts(CouncilFile)이고, 그쪽 version이 오르면 여기도 함께 고친다.
// 플러그인은 폴더째 복사되어 설치되므로 바깥 파일을 import하지 않는다.

/** Orca는 처음 보는 오류 code를 뭉뚱그릴 수 있어, 실패도 던지지 않고 값으로 돌려준다. */
export type FailureReason = 'cli_missing' | 'node_missing' | 'failed'
export type Failure = { ok: false; reason: FailureReason; message: string }
export type Result<T> = ({ ok: true } & T) | Failure

export type Project = { path: string; name: string }

/**
 * 지금 보고 있는 화면에서 알아낸 것. 봇 대화처럼 프로젝트와 이어지지 않은 화면에서는 project가 없고,
 * 그때는 사용자가 choices에서 고른다.
 */
export type Place = {
  /** 보고 있는 화면의 이름표. 패널이 "이 화면에서 고른 프로젝트"를 기억할 때 쓴다. */
  key: string
  project?: Project
  /** project가 없는 까닭. 고르는 화면에 그대로 보여 준다. */
  reason?: string
  /** 이 컴퓨터에 있어 회의를 열 수 있는 프로젝트들. */
  choices: Project[]
}

export type CouncilKind = 'review' | 'discuss'

/** 자리마다 실제로 쓰는 모델과 추론 강도. 회의 도구가 사람이 읽는 글로 만들어 준다. */
export type LineupSummary = {
  presetLabel: string
  effortLabel: string
  seats: { name: string; text: string }[]
  /** 위 내용을 한 줄로 */
  text: string
  /** 고른 대로 맞추지 못한 것(그 모델이 받지 않는 강도 등) */
  notes: string[]
}

/** 회의를 시작하기 전에 사용자가 고를 수 있는 것. 회의 도구의 `council lineup` 답에서 화면에 쓰는 부분이다. */
export type LineupOptions = {
  /** 이 회의의 자리: 참석하는 도구마다 하나 + 사회자 */
  seats: { seat: string; agentId: string; name: string }[]
  presets: { id: string; label: string; description: string; text: string }[]
  efforts: { id: string; label: string; description: string }[]
  /** 도구(agentId)마다 고를 수 있는 모델. "자리마다 직접"을 골랐을 때 쓴다. */
  models: Record<string, { id: string; label: string }[]>
  /** 조합에 들어 있는 모델을 바꾸는 설정 파일 */
  configPath: string
  /** 고른 것을 함께 보냈을 때만 온다: 그 선택이 자리마다 무엇이 되는지 */
  resolved?: LineupSummary
}

/** 사용자가 고른 모델 조합 · 추론 강도. seats는 "자리마다 직접"에서 자리 → 모델. */
export type LineupChoice = { lineup: string; effort: string; seats: Record<string, string> }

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
  /** 예전에 빌드한 회의 도구로 연 회의에는 없다. */
  lineup?: LineupSummary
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
    'project.current': { output: Result<Place> }
    'council.list': { input: { project: string }; output: Result<{ councils: CouncilListItem[] }> }
    'council.show': { input: SessionInput; output: Result<{ detail: CouncilDetail }> }
    /** council.json들의 수정 시각. 회의 내용을 다시 읽을지 싸게 판단하는 데 쓴다. */
    'council.stamps': { input: { files: string[] }; output: { stamps: (number | null)[] } }
    /** choice가 null이면 고를 수 있는 것만, 있으면 그 선택이 자리마다 무엇이 되는지도 돌려준다(회의는 열지 않는다). */
    'council.lineup': { input: { choice: LineupChoice | null }; output: Result<{ options: LineupOptions }> }
    'council.start': {
      input: { project: string; kind: CouncilKind; agenda: string; files: string[]; choice: LineupChoice }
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
