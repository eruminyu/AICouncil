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

async function currentProject(orca: OrcaWorkerApi): Promise<Result<{ project: Project }>> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) {
    return failure('no_workspace', '열려 있는 프로젝트가 없습니다. 왼쪽 목록에서 프로젝트를 골라 주세요.')
  }
  const { workspaces } = await orca.host.call('workspace.list')
  const workspace = workspaces.find((item) => item.id === context.workspaceId)
  if (!workspace) return failure('no_workspace', '열려 있는 프로젝트의 폴더 위치를 알아내지 못했습니다.')
  // 회의 도구는 이 컴퓨터의 폴더만 다룬다. 원격 경로를 그대로 넘기면 엉뚱한 폴더를 가리킬 수 있다.
  if (workspace.hostId !== null && workspace.hostId !== 'local') {
    return failure('remote_workspace', '다른 컴퓨터에 있는 프로젝트입니다. 회의는 이 컴퓨터에 있는 프로젝트에서만 열 수 있습니다.')
  }
  return { ok: true, project: { path: workspace.path, name: workspace.name } }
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

  orca.panels.handle('project.current', () => currentProject(orca))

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

  orca.panels.handle('council.start', ({ project, kind, agenda, files }) =>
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
