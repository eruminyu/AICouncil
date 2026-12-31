/// <reference types="node" />
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { childEnv, failure, locateCli, runCli } from './cli'
import type {
  CouncilBrief,
  CouncilDetail,
  CouncilIssue,
  CouncilListItem,
  LineupChoice,
  LineupOptions,
  Place,
  Project,
  Result
} from './protocol'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const READ_TIMEOUT_MS = 25_000
// CLI는 백그라운드 실행이 떴는지 최대 60초까지 확인한다. 그보다 먼저 끊으면 시작된 회의를 실패로 알리게 된다.
const RUN_TIMEOUT_MS = 90_000

type ListAnswer = {
  // 예전에 빌드한 회의 도구는 뒤의 두 칸을 싣지 않는다.
  councils: (Omit<CouncilListItem, 'running' | 'councilJson'> & {
    report: string
    running?: boolean
    councilJson?: string
  })[]
}
type ShowAnswer = Pick<CouncilDetail, 'status' | 'updatedAt' | 'stepIndex' | 'labels'> & {
  council: {
    participants: CouncilDetail['participants']
    brief?: CouncilBrief
    midSummary?: CouncilDetail['midSummary']
    issues: CouncilIssue[]
    final?: CouncilDetail['final']
  }
}

// 회의 도구가 주는 모델에는 그 모델이 받는 강도 목록도 있지만 화면에서는 쓰지 않는다.
type LineupAnswer = Omit<LineupOptions, 'models'> & {
  models: Record<string, { id: string; label: string; efforts?: string[] }[]>
}

/** 고른 조합 · 강도 · 자리별 모델을 회의 도구의 인자로 바꾼다. 미리 보기와 시작이 같은 인자를 써야 본 것과 도는 것이 같다. */
function choiceArgs(choice: LineupChoice): string[] {
  return [
    '--lineup',
    choice.lineup,
    '--effort',
    choice.effort,
    ...Object.entries(choice.seats).flatMap(([seat, model]) => ['--seat', `${seat}=${model}`])
  ]
}

type Workspace = { id: string; name: string; project?: string | null; path: string; hostId: string | null }
type Focus = { workspaceId?: string; displayName: string } | null

/** Windows는 같은 폴더를 `C:\a` 로도 `c:/a/` 로도 적는다. 비교할 때만 한 모양으로 맞춘다. */
function fold(path: string): string {
  const plain = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? plain.toLowerCase() : plain
}

// 회의 도구는 이 컴퓨터의 폴더만 다룬다. 원격 경로를 그대로 넘기면 엉뚱한 폴더를 가리킬 수 있다.
const isLocal = (item: Workspace) => item.hostId === null || item.hostId === 'local'

function toProject(item: Workspace, all: Workspace[]): Project {
  if (!item.project || item.project === item.name) return { path: item.path, name: item.name }
  // 한 폴더를 여러 작업 공간이 함께 쓰면(프로젝트 폴더 하나에 대화 여러 개) 어느 것의 이름도 그 폴더를 대표하지 못한다.
  const shared = all.filter((other) => fold(other.path) === fold(item.path)).length > 1
  return { path: item.path, name: shared ? item.project : `${item.project} · ${item.name}` }
}

/**
 * 보고 있는 화면에 해당하는 목록의 줄을 찾는다. Git 워크트리는 화면이 알려 주는 id(`<저장소>::<폴더>`)와
 * 목록의 id(`identity:…`)가 서로 달라, id가 같은 줄이 없으면 id에 든 폴더로 한 번 더 찾는다.
 */
function focusedWorkspace(focus: Focus, all: Workspace[]): Workspace | undefined {
  const id = focus?.workspaceId
  if (!id) return undefined
  const exact = all.find((item) => item.id === id)
  if (exact) return exact
  const folder = id.split('::')[1]
  if (!folder) return undefined
  const there = all.filter((item) => fold(item.path) === fold(folder))
  return there.find((item) => item.name === focus.displayName) ?? there[0]
}

function localProjects(all: Workspace[]): Project[] {
  const seen = new Set<string>()
  const projects: Project[] = []
  for (const item of all) {
    const key = fold(item.path)
    if (!isLocal(item) || seen.has(key)) continue
    seen.add(key)
    projects.push(toProject(item, all))
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name))
}

async function currentPlace(orca: OrcaWorkerApi): Promise<Result<Place>> {
  const focus = await orca.host.call('workspace.readContext')
  const { workspaces } = await orca.host.call('workspace.list')
  const key = focus?.workspaceId ?? 'none'
  const choices = localProjects(workspaces)
  const focused = focusedWorkspace(focus, workspaces)
  if (focused && isLocal(focused)) return { ok: true, key, project: toProject(focused, workspaces), choices }
  // 봇 대화 같은 화면은 목록에 없고, Orca가 그 화면의 폴더도 알려 주지 않는다. 짐작하지 않고 사용자가 고르게 한다.
  const reason = focused
    ? '지금 보고 있는 프로젝트는 다른 컴퓨터에 있습니다. 회의는 이 컴퓨터에 있는 프로젝트에서만 열 수 있습니다.'
    : '지금 보고 있는 화면이 어느 프로젝트의 것인지 Orca가 알려 주지 않습니다(봇 대화 등).'
  return { ok: true, key, reason, choices }
}

/** 여러 줄 글은 명령줄 인자로 넘기면 줄바꿈 · 따옴표가 깨질 수 있어 임시 파일로 넘긴다. */
async function withTextFile<T>(text: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ai-council-'))
  try {
    const file = join(dir, 'text.md')
    await writeFile(file, text, 'utf8')
    return await use(file)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Orca의 openExternal은 웹 주소만 받으므로, 보고서 파일은 운영체제의 기본 앱으로 연다. */
function openFile(file: string): Promise<Result<{}>> {
  // 경로를 명령 문장에 끼워 넣지 않고 환경 변수로 건네, 제목에 든 어떤 글자도 명령이 되지 않게 한다.
  const [command, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Invoke-Item -LiteralPath $env:AI_COUNCIL_REPORT"]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [file]]
  return new Promise((done) => {
    execFile(
      command as string,
      args as string[],
      { env: { ...childEnv(), AI_COUNCIL_REPORT: file }, windowsHide: true, timeout: READ_TIMEOUT_MS },
      (error) => done(error ? failure('failed', `보고서를 열지 못했습니다. 파일 위치: ${file}`) : { ok: true })
    )
  })
}

export default function activate(orca: OrcaWorkerApi): void {
  async function council<T>(args: string[], timeoutMs = READ_TIMEOUT_MS): Promise<Result<T>> {
    const setting = await orca.settings.get('cliPath')
    const located = locateCli({
      setting: typeof setting === 'string' ? setting : '',
      pluginRoot: PLUGIN_ROOT,
      pathEnv: process.env.PATH ?? ''
    })
    return located.ok ? runCli<T>(located.cli, args, timeoutMs) : located
  }

  const target = (input: { project: string; sessionId: string }) => [
    '--project',
    input.project,
    '--session',
    input.sessionId
  ]

  orca.panels.handle('project.current', () => currentPlace(orca))

  orca.panels.handle('council.list', async ({ project }): Promise<Result<{ councils: CouncilListItem[] }>> => {
    const answer = await council<ListAnswer>(['list', '--project', project])
    if (!answer.ok) return answer
    return {
      ok: true,
      councils: answer.councils.map(({ report, ...item }) => ({
        ...item,
        // 진행 여부를 모르면 "멈춤"으로 본다. 반대로 보면 죽은 회의를 끝없이 지켜보게 된다.
        running: item.running === true,
        councilJson: item.councilJson ?? join(dirname(report), 'council.json')
      }))
    }
  })

  orca.panels.handle('council.show', async (input): Promise<Result<{ detail: CouncilDetail }>> => {
    const answer = await council<ShowAnswer>(['show', ...target(input)])
    if (!answer.ok) return answer
    const { status, updatedAt, stepIndex, labels } = answer
    // 의견 원문과 진행 기록까지 넘기면 패널 전송 한도(1MB)에 닿을 수 있어 화면에 쓰는 것만 고른다.
    const { participants, brief, midSummary, issues, final } = answer.council
    return {
      ok: true,
      // 아직 없는 단계의 내용은 칸째로 뺀다. Orca는 undefined가 든 답을 통째로 거절한다.
      detail: {
        status,
        updatedAt,
        stepIndex,
        labels,
        participants,
        issues,
        ...(brief && { brief }),
        ...(midSummary && { midSummary }),
        ...(final && { final })
      }
    }
  })

  orca.panels.handle('council.stamps', async ({ files }) => ({
    stamps: await Promise.all(
      files.map((file) =>
        // 패널이 어떤 경로를 보내든 회의 파일의 수정 시각만 알려 준다.
        basename(file) === 'council.json'
          ? stat(file).then(
              (info) => info.mtimeMs,
              () => null
            )
          : null
      )
    )
  }))

  orca.panels.handle('council.lineup', async ({ choice }): Promise<Result<{ options: LineupOptions }>> => {
    // 한글이 든 답이라, 터미널 설정과 상관없이 읽히도록 ASCII로 받는다.
    const answer = await council<LineupAnswer>(['lineup', '--ascii', ...(choice ? choiceArgs(choice) : [])])
    if (!answer.ok) return answer
    const { seats, presets, efforts, models, configPath, resolved } = answer
    return {
      ok: true,
      options: {
        seats,
        presets,
        efforts: efforts.map(({ id, label, description }) => ({ id, label, description })),
        models: Object.fromEntries(
          Object.entries(models).map(([agentId, list]) => [agentId, list.map(({ id, label }) => ({ id, label }))])
        ),
        configPath,
        // 아직 고르지 않았을 때는 칸째로 뺀다. Orca는 undefined가 든 답을 통째로 거절한다.
        ...(resolved && { resolved })
      }
    }
  })

  orca.panels.handle('council.start', ({ project, kind, agenda, files, choice }) =>
    withTextFile(agenda, (agendaFile) =>
      council<{ sessionId: string }>(
        [
          'start',
          '--project',
          project,
          '--kind',
          kind,
          '--agenda-file',
          agendaFile,
          ...files.flatMap((file) => ['--file', file]),
          // 모델 조합과 추론 강도는 회의마다 사용자가 화면에서 고른 것만 넘긴다. 없으면 회의 도구가 시작을 거부한다.
          ...choiceArgs(choice),
          '--detach'
        ],
        RUN_TIMEOUT_MS
      )
    )
  )

  orca.panels.handle('council.continue', (input) =>
    council<{}>(['continue', ...target(input), '--detach'], RUN_TIMEOUT_MS)
  )

  orca.panels.handle('council.revise', ({ note, ...input }) =>
    withTextFile(note, (noteFile) =>
      council<{}>(['revise', ...target(input), '--note-file', noteFile, '--detach'], RUN_TIMEOUT_MS)
    )
  )

  orca.panels.handle('council.abort', (input) =>
    council<{}>(['abort', ...target(input)], RUN_TIMEOUT_MS)
  )

  orca.panels.handle('council.exportTasks', (input) =>
    council<{ taskCount: number; tasksFile: string }>(['export-tasks', ...target(input)])
  )

  orca.panels.handle('council.openReport', async (input) => {
    const answer = await council<{ file: string }>(['report', ...target(input)])
    return answer.ok ? openFile(answer.file) : answer
  })
}
