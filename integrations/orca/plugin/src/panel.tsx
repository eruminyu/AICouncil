import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Collapsible,
  EmptyState,
  Heading,
  KeyValue,
  List,
  ListItem,
  on,
  plugin,
  RadioGroup,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  settings,
  Spinner,
  Stack,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import type {
  CouncilBrief,
  CouncilDetail,
  CouncilKind,
  CouncilListItem,
  CouncilUserDecision,
  Failure,
  LineupChoice,
  LineupOptions,
  LineupSummary,
  Place,
  Project,
  Result
} from './protocol'

const POLL_MS = 3_000
// 실행하던 프로세스가 갑자기 죽으면 파일이 더 바뀌지 않는다. 가끔은 바뀌지 않았어도 다시 물어본다.
const FULL_CHECK_EVERY = 10
// 시작 · 이어하기 · 중단은 확인까지 1분 넘게 걸릴 수 있다. 기본 30초면 성공한 일을 실패로 보여 준다.
const ACTION_TIMEOUT = { timeoutMs: 120_000 }
// 화면마다 고른 프로젝트를 기억한다. 끝없이 쌓이지 않게 오래된 것부터 버린다.
const MAX_PICKS = 50

type Screen = { name: 'list' } | { name: 'new' } | { name: 'detail'; sessionId: string }

const project = atom<Project | null>(null)
/** Orca가 알려 준 지금 화면. 프로젝트와 이어지지 않은 화면이면 여기서 고를 프로젝트를 보여 준다. */
const place = atom<Place | null>(null)
/** 화면의 이름표 → 그 화면에서 고른 프로젝트 폴더. 봇 대화로 돌아올 때마다 다시 묻지 않으려고 남겨 둔다. */
const picks = atom<Record<string, string>>('picked-projects', {}, { persist: 'plugin' })
/** 지금 프로젝트가 Orca를 따라간 것이 아니라 사용자가 고른 것인지. 고른 것일 때만 바꿀 수 있게 한다. */
const picked = atom(false)
const choosing = atom(false)
const screen = atom<Screen>({ name: 'list' })
const councils = atom<CouncilListItem[] | null>(null)
const detail = atom<CouncilDetail | null>(null)
/** 화면을 그릴 수 없게 한 실패. 버튼을 눌러 생긴 실패(actionError)와 달리 내용 대신 보여 준다. */
const loadError = atom<Failure | null>(null)
const actionError = atom<string | null>(null)
const notice = atom<string | null>(null)
const busy = atom<string | null>(null)
const revising = atom(false)
const reviseNote = atom('')

const newKind = atom<CouncilKind>('review')
// 다른 사이드바 탭을 누르면 패널이 닫힌다. 길게 적던 안건이 그때 사라지지 않게 남겨 둔다.
const newAgenda = atom('new-agenda', '', { persist: 'plugin' })
const newFiles = atom('new-files', '', { persist: 'plugin' })

// 모델 조합과 추론 강도는 회의마다 사용자가 고른다. 지난번 값을 채워 두면 고르지 않은 채 시작하게 되므로
// 안건과 달리 남겨 두지 않고, 새 회의 화면을 열 때마다 비운다.
const CUSTOM_LINEUP = 'custom'
const lineupOptions = atom<LineupOptions | null>(null)
const lineupError = atom<string | null>(null)
const newLineup = atom('')
const newEffort = atom('')
/** "자리마다 직접"에서 자리 → 고른 모델 */
const newSeats = atom<Record<string, string>>({})
/** 지금 고른 것이 자리마다 무엇이 되는지. 이것이 화면에 보인 뒤에만 회의를 시작할 수 있다. */
const lineupPreview = atom<LineupSummary | null>(null)
const previewing = atom(false)

let visible: () => boolean = () => true
let timer: ReturnType<typeof setTimeout> | undefined
let stamps = ''
let ticks = 0
// 프로젝트나 화면이 바뀐 뒤 늦게 도착한 답이 새 화면을 덮지 않게 한다.
let generation = 0
// Orca의 화면을 빠르게 옮겨 다니면 먼저 물은 답이 나중에 올 수 있다. 가장 나중에 물은 답만 쓴다.
let following = 0
let reloadWanted = false
// 고른 것을 바꾸는 사이에 늦게 도착한 미리 보기가 지금 고른 것의 것처럼 보이지 않게 한다.
let lineupTurn = 0

const needsUser = (item: CouncilListItem) =>
  item.phase === 'awaiting_brief' || (item.phase === 'done' && item.userDecisions > 0)

function toFailure(error: unknown): Failure {
  return {
    ok: false,
    reason: 'failed',
    message: `Orca에서 답을 받지 못했습니다: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** 지금 화면에서 진행 중인 회의의 파일. 비어 있으면 지켜볼 것이 없다. */
function watchedFiles(): string[] {
  const now = read(screen)
  if (now.name === 'detail') {
    const status = read(detail)?.status
    return status?.running ? [status.paths.councilJson] : []
  }
  if (now.name === 'new') return []
  return (read(councils) ?? []).filter((item) => item.running).map((item) => item.councilJson)
}

function stopWatching(): void {
  clearTimeout(timer)
  timer = undefined
}

function watch(): void {
  stopWatching()
  if (watchedFiles().length > 0) timer = setTimeout(() => void poll(), POLL_MS)
}

async function poll(): Promise<void> {
  const started = generation
  if (visible()) {
    ticks += 1
    const next = await readStamps()
    if (started !== generation) return
    if (next !== stamps || ticks % FULL_CHECK_EVERY === 0) {
      await load()
      return
    }
  }
  watch()
}

async function readStamps(): Promise<string> {
  const files = watchedFiles()
  if (files.length === 0) return ''
  return plugin.request('council.stamps', { files }).then(
    (answer) => answer.stamps.join(),
    () => stamps
  )
}

/** 지금 화면에 필요한 것을 다시 읽는다. */
async function load(): Promise<void> {
  const where = read(project)
  const now = read(screen)
  if (!where || now.name === 'new') return
  stopWatching()
  const started = ++generation
  let failed: Failure | null = null
  if (now.name === 'detail') {
    const answer = await plugin
      .request('council.show', { project: where.path, sessionId: now.sessionId })
      .catch(toFailure)
    if (started !== generation) return
    if (answer.ok) set(detail, answer.detail)
    else failed = answer
  } else {
    const answer = await plugin.request('council.list', { project: where.path }).catch(toFailure)
    if (started !== generation) return
    if (answer.ok) set(councils, answer.councils)
    else failed = answer
  }
  set(loadError, failed)
  if (failed) return
  stamps = await readStamps()
  if (started === generation) watch()
}

async function go(next: Screen): Promise<void> {
  generation += 1
  stopWatching()
  set(screen, next)
  set(choosing, false)
  set(detail, null)
  set(loadError, null)
  set(actionError, null)
  set(notice, null)
  set(revising, false)
  set(reviseNote, '')
  if (next.name === 'new') await loadLineup()
  else {
    lineupTurn += 1
    await load()
  }
}

/** 다 골랐으면 그 선택을, 아직이면 null을 돌려준다. "자리마다 직접"은 모든 자리의 모델을 골라야 다 고른 것이다. */
function currentChoice(): LineupChoice | null {
  const options = read(lineupOptions)
  const lineup = read(newLineup)
  const effort = read(newEffort)
  if (!options || !lineup || !effort) return null
  if (lineup !== CUSTOM_LINEUP) return { lineup, effort, seats: {} }
  const seats = read(newSeats)
  if (options.seats.some((item) => !seats[item.seat])) return null
  return { lineup, effort, seats: Object.fromEntries(options.seats.map((item) => [item.seat, seats[item.seat]])) }
}

/** 고를 수 있는 모델 조합 · 추론 강도를 불러온다. 새 회의 화면을 열 때마다 처음부터 다시 고르게 한다. */
async function loadLineup(): Promise<void> {
  const turn = ++lineupTurn
  set(lineupOptions, null)
  set(lineupError, null)
  set(lineupPreview, null)
  set(previewing, false)
  set(newLineup, '')
  set(newEffort, '')
  set(newSeats, {})
  const answer = await plugin.request('council.lineup', { choice: null }).catch(toFailure)
  if (turn !== lineupTurn) return
  if (answer.ok) set(lineupOptions, answer.options)
  else set(lineupError, answer.message)
}

/** 고른 것이 바뀔 때마다, 그 선택이 자리마다 어떤 모델 · 강도가 되는지 회의 도구에 물어 보여 준다. */
async function previewLineup(): Promise<void> {
  const turn = ++lineupTurn
  set(lineupPreview, null)
  set(lineupError, null)
  const choice = currentChoice()
  set(previewing, choice !== null)
  if (!choice) return
  const answer = await plugin.request('council.lineup', { choice }).catch(toFailure)
  if (turn !== lineupTurn) return
  set(previewing, false)
  if (answer.ok) set(lineupPreview, answer.options.resolved ?? null)
  else set(lineupError, answer.message)
}

function showProject(next: Project | null, failure: Failure | null = null): void {
  generation += 1
  stopWatching()
  set(project, next)
  set(councils, null)
  set(choosing, false)
  set(loadError, failure)
}

/** Orca에서 보고 있는 프로젝트를 다시 확인한다. 같은 프로젝트면 보던 화면을 그대로 둔다. */
async function followWorkspace(force = false): Promise<void> {
  const turn = ++following
  reloadWanted ||= force
  const answer = await plugin.request('project.current').catch(toFailure)
  if (turn !== following) return
  const reload = reloadWanted
  reloadWanted = false
  if (!answer.ok) {
    showProject(null, answer)
    return
  }
  set(place, answer)
  // 프로젝트와 이어지지 않은 화면(봇 대화 등)에서는 전에 이 화면에서 골라 둔 프로젝트를 쓴다.
  const remembered = read(picks)[answer.key]
  const next = answer.project ?? answer.choices.find((item) => item.path === remembered)
  if (!next) {
    showProject(null)
    return
  }
  set(picked, !answer.project)
  if (read(project)?.path !== next.path) {
    showProject(next)
    await go({ name: 'list' })
  } else if (reload) {
    await load()
  }
}

/** 이 화면에서 볼 프로젝트를 고른다. 같은 화면으로 돌아오면 다시 묻지 않도록 화면별로 기억한다. */
async function pickProject(next: Project): Promise<void> {
  const key = read(place)?.key
  if (key === undefined) return
  update(picks, (previous) => {
    // 다시 고른 화면은 맨 뒤로 옮겨, 오래 안 쓴 화면부터 지워지게 한다.
    const others = Object.entries(previous).filter(([name]) => name !== key)
    return Object.fromEntries([...others.slice(1 - MAX_PICKS), [key, next.path]])
  })
  set(picked, true)
  if (read(project)?.path === next.path) {
    set(choosing, false)
    return
  }
  showProject(next)
  await go({ name: 'list' })
}

/** 버튼 하나의 일을 처리한다. 두 번 눌러 회의가 두 번 열리지 않도록 끝날 때까지 버튼을 잠근다. */
async function act<T>(
  label: string,
  request: () => Promise<Result<T>>,
  done?: (answer: { ok: true } & T) => void | Promise<void>
): Promise<void> {
  if (read(busy)) return
  const where = read(project)?.path
  set(busy, label)
  set(actionError, null)
  set(notice, null)
  const answer = await request().catch(toFailure)
  set(busy, null)
  // 기다리는 동안 다른 프로젝트로 옮겨 갔으면 그 화면에 이 결과를 섞지 않는다.
  if (read(project)?.path !== where) return
  if (answer.ok) await done?.(answer)
  else set(actionError, answer.message)
}

export function setup(ctx: PanelContext): void {
  visible = () => read(ctx.visible)
  ctx.signal.addEventListener('abort', stopWatching)
  // 구독하자마자 지금 상태로 한 번 불리므로 첫 화면도 여기서 시작된다.
  ctx.subscriptions.push(on('workspace.changed', () => void followWorkspace()))
  ctx.subscriptions.push(settings.onDidChange(() => void followWorkspace(true)))
  void followWorkspace()
}

function startCouncil(): Promise<void> | undefined {
  const where = read(project)
  const agenda = read(newAgenda).trim()
  const choice = currentChoice()
  // 버튼이 잠겨 있어도 한 번 더 막는다. 고른 것의 미리 보기를 사용자가 본 뒤에만 시작한다.
  if (!where || !agenda || !choice || !read(lineupPreview)) return
  const files = read(newFiles)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return act(
    '회의를 시작하는 중',
    () =>
      plugin.request(
        'council.start',
        { project: where.path, kind: read(newKind), agenda, files, choice },
        ACTION_TIMEOUT
      ),
    ({ sessionId }) => {
      set(newAgenda, '')
      set(newFiles, '')
      return go({ name: 'detail', sessionId })
    }
  )
}

function ProjectPicker({ where }: { where: Place }) {
  const now = read(project)
  const why = where.reason ?? '다른 프로젝트의 회의를 볼 수 있습니다.'
  if (where.choices.length === 0) {
    return (
      <EmptyState
        title="회의를 볼 프로젝트가 없습니다"
        description={`${why} Orca 왼쪽 목록에 이 컴퓨터의 프로젝트를 먼저 열어 주세요.`}
        icon="folder"
      />
    )
  }
  return (
    <Stack gap="sm">
      <Heading level={2}>어느 프로젝트의 회의를 볼까요?</Heading>
      <Text muted size="sm">
        {why} 한 번 고르면 이 화면에서는 계속 그 프로젝트를 보여 줍니다.
      </Text>
      <List label="프로젝트 목록">
        {where.choices.map((item) => (
          <ListItem
            key={item.path}
            title={item.name}
            description={item.path}
            icon="folder"
            current={item.path === now?.path}
            onPress={() => pickProject(item)}
          />
        ))}
      </List>
      {now && (
        <Button variant="ghost" onPress={() => set(choosing, false)}>
          취소
        </Button>
      )}
    </Stack>
  )
}

function LoadFailure({ failure }: { failure: Failure }) {
  return (
    <Stack gap="sm">
      <Callout
        tone="danger"
        title={failure.reason === 'cli_missing' ? '회의 도구를 찾지 못했습니다' : '불러오지 못했습니다'}
      >
        <Text>{failure.message}</Text>
      </Callout>
      {failure.reason === 'cli_missing' && (
        <Card title="이렇게 해 주세요">
          <Stack gap="xs">
            <Text>1. Orca 설정 → Plugins(플러그인) → AI 회의를 엽니다.</Text>
            <Text>
              2. "회의 도구 위치"에 AICouncil 폴더 안의 dist/server/server/cli.js 파일 전체 경로를 적습니다.
            </Text>
            <Text>3. 그 파일이 없으면 AICouncil 폴더에서 npm run build 를 먼저 실행합니다.</Text>
          </Stack>
        </Card>
      )}
      <Button icon="refresh" variant="outline" onPress={() => followWorkspace(true)}>
        다시 시도
      </Button>
    </Stack>
  )
}

function CouncilList() {
  const items = read(councils)
  if (!items) return <Spinner label="회의 목록을 불러오는 중" />
  if (items.length === 0) {
    return (
      <EmptyState
        title="아직 회의가 없습니다"
        description="새 회의를 누르고 무엇을 의논할지 적어 주세요."
        icon="bot"
      />
    )
  }
  return (
    <List label="회의 목록">
      {items.map((item) => (
        <ListItem
          key={item.sessionId}
          title={item.title}
          icon={needsUser(item) ? 'bell' : undefined}
          onPress={() => go({ name: 'detail', sessionId: item.sessionId })}
        >
          <Row gap="xs" wrap>
            {needsUser(item) && (
              <Badge tone="warning">
                {item.phase === 'done' ? `내 차례 · 정할 것 ${item.userDecisions}건` : '내 차례'}
              </Badge>
            )}
            <Badge tone={item.running ? 'accent' : item.phase === 'error' ? 'danger' : 'neutral'}>
              {item.phaseLabel}
            </Badge>
            <Text muted size="xs">
              {item.kindLabel} · <RelativeTime at={Date.parse(item.updatedAt)} />
            </Text>
          </Row>
        </ListItem>
      ))}
    </List>
  )
}

/** 고른 것(또는 열린 회의)이 자리마다 어떤 모델 · 추론 강도인지, 그리고 고른 대로 맞추지 못한 것. */
function LineupSeats({ lineup }: { lineup: LineupSummary }) {
  return (
    <Stack gap="sm">
      <KeyValue
        label="자리마다 쓰는 모델과 추론 강도"
        items={[
          { label: '모델 조합', value: lineup.presetLabel },
          { label: '추론 강도', value: lineup.effortLabel },
          ...lineup.seats.map((seat) => ({ label: seat.name, value: seat.text }))
        ]}
      />
      {lineup.notes.length > 0 && (
        <Callout tone="warning" title="고른 대로 맞추지 못한 것">
          <Stack gap="xs">
            {lineup.notes.map((note, index) => (
              <Text key={index}>{note}</Text>
            ))}
          </Stack>
        </Callout>
      )}
    </Stack>
  )
}

function LineupPicker({ working }: { working: boolean }) {
  const options = read(lineupOptions)
  const error = read(lineupError)
  if (!options) {
    if (!error) return <Spinner label="고를 수 있는 모델을 불러오는 중" />
    return (
      <Stack gap="sm">
        <Callout tone="danger" title="고를 수 있는 모델을 불러오지 못했습니다">
          <Text>{error}</Text>
        </Callout>
        <Button icon="refresh" variant="outline" onPress={() => loadLineup()}>
          다시 불러오기
        </Button>
      </Stack>
    )
  }
  const preset = read(newLineup)
  const effort = read(newEffort)
  const seats = read(newSeats)
  const resolved = read(lineupPreview)
  const effortHint = options.efforts.find((item) => item.id === effort)?.description
  return (
    <Stack gap="md">
      <RadioGroup
        label="모델 조합 (회의마다 직접 고릅니다)"
        // 아무것도 골라 두지 않는다. 고르지 않으면 시작할 수 없다.
        {...(preset ? { value: preset } : {})}
        disabled={working}
        onChange={(value) => {
          set(newLineup, value)
          return previewLineup()
        }}
        options={options.presets.map((item) => ({
          value: item.id,
          label: item.label,
          description: item.text || item.description
        }))}
      />
      {preset === CUSTOM_LINEUP &&
        options.seats.map((seat) => (
          <Select
            key={seat.seat}
            label={`${seat.name}의 모델`}
            placeholder="모델을 골라 주세요"
            {...(seats[seat.seat] ? { value: seats[seat.seat] } : {})}
            disabled={working}
            options={(options.models[seat.agentId] ?? []).map((model) => ({ value: model.id, label: model.label }))}
            onChange={(value) => {
              update(newSeats, (previous) => ({ ...previous, [seat.seat]: value }))
              return previewLineup()
            }}
          />
        ))}
      <Select
        label="추론 강도 (회의마다 직접 고릅니다)"
        placeholder="추론 강도를 골라 주세요"
        {...(effort ? { value: effort } : {})}
        disabled={working}
        options={options.efforts.map((item) => ({ value: item.id, label: `${item.label} (${item.id})` }))}
        onChange={(value) => {
          set(newEffort, value)
          return previewLineup()
        }}
      />
      {effortHint && (
        <Text muted size="xs">
          {effortHint}
        </Text>
      )}
      {read(previewing) && <Spinner label="고른 모델을 확인하는 중" />}
      {error && (
        <Stack gap="sm">
          <Callout tone="danger" title="이 선택으로는 시작할 수 없습니다">
            <Text>{error}</Text>
          </Callout>
          <Button icon="refresh" variant="outline" disabled={working} onPress={() => previewLineup()}>
            다시 확인
          </Button>
        </Stack>
      )}
      {resolved && (
        <Card title="이렇게 시작합니다">
          <LineupSeats lineup={resolved} />
        </Card>
      )}
      <Text muted size="xs">
        조합에 들어 있는 모델은 설정 파일의 council.lineups 에서 바꿉니다: {options.configPath}
      </Text>
    </Stack>
  )
}

function NewCouncil() {
  const review = read(newKind) === 'review'
  const working = read(busy) !== null
  const ready = read(lineupPreview) !== null
  return (
    <Stack gap="md">
      <Heading level={2}>새 회의</Heading>
      <RadioGroup
        label="회의 종류"
        value={read(newKind)}
        disabled={working}
        onChange={(value) => set(newKind, value === 'discuss' ? 'discuss' : 'review')}
        options={[
          { value: 'review', label: '문서 검토', description: '문서에서 틀린 것, 빠진 것, 어긋난 것을 찾습니다.' },
          { value: 'discuss', label: '자유 회의', description: '질문에 대한 의견을 모으고 갈리는 점을 정리합니다.' }
        ]}
      />
      <Textarea
        label="안건"
        placeholder={review ? '무엇을 확인하고 싶은지 적어 주세요.' : '무엇을 의논하고 싶은지 적어 주세요.'}
        rows={5}
        value={read(newAgenda)}
        disabled={working}
        onChange={(value) => set(newAgenda, value)}
      />
      <Textarea
        label={review ? '검토할 파일' : '참고할 파일(없어도 됩니다)'}
        placeholder={'한 줄에 하나씩, 프로젝트 폴더 기준 경로\n예: docs/plan.md'}
        rows={3}
        value={read(newFiles)}
        disabled={working}
        onChange={(value) => set(newFiles, value)}
      />
      <LineupPicker working={working} />
      <Text muted size="xs">
        {ready
          ? '시작하면 위에 적힌 모델로 AI를 불러 사용량이 쓰입니다. 먼저 사회자가 목적서를 씁니다.'
          : '모델 조합과 추론 강도를 고르면 시작할 수 있습니다.'}
      </Text>
      <Row gap="xs">
        <Button icon="play" disabled={working || !read(newAgenda).trim() || !ready} onPress={startCouncil}>
          회의 시작
        </Button>
        <Button variant="ghost" disabled={working} onPress={() => go({ name: 'list' })}>
          취소
        </Button>
      </Row>
    </Stack>
  )
}

function Lines({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <Stack gap="xs">
      <Text weight="semibold">{title}</Text>
      {items.map((item, index) => (
        <Text key={index}>• {item}</Text>
      ))}
    </Stack>
  )
}

function Steps({ data }: { data: CouncilDetail }) {
  return (
    <Row gap="xs" wrap>
      {data.labels.steps.map((step, index) => {
        const done = index < data.stepIndex
        const current = index === data.stepIndex
        return (
          <Badge key={step.key} tone={done ? 'success' : current ? 'accent' : 'neutral'}>
            {`${index + 1}. ${step.label}${done ? ' ✓' : current ? ' · 지금' : ''}`}
          </Badge>
        )
      })}
    </Row>
  )
}

function StatusMessage({ status, decisions }: { status: CouncilDetail['status']; decisions: number }) {
  if (status.error) {
    return (
      <Callout tone="danger" title="회의가 멈췄습니다">
        <Text>{status.error}</Text>
      </Callout>
    )
  }
  if (status.waitingFor === 'brief' || decisions > 0) {
    return (
      <Callout tone="warning" title="내 차례입니다">
        <Text>{status.message}</Text>
      </Callout>
    )
  }
  if (status.running) return <Spinner label={status.message || status.phaseLabel} />
  return status.message ? <Text muted>{status.message}</Text> : null
}

function Actions({ status }: { status: CouncilDetail['status'] }) {
  const can = (action: string) => status.nextActions.includes(action)
  const working = read(busy) !== null
  const input = { project: read(project)?.path ?? '', sessionId: status.sessionId }
  const reload = () => {
    set(revising, false)
    set(reviseNote, '')
    return load()
  }
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap>
        {can('continue') && (
          <Button
            icon="play"
            disabled={working}
            onPress={() =>
              act(
                '회의를 이어 가는 중',
                () => plugin.request('council.continue', input, ACTION_TIMEOUT),
                reload
              )
            }
          >
            {status.waitingFor === 'brief' ? '목적서 승인하고 진행' : '같은 목적서로 다시 진행'}
          </Button>
        )}
        {can('revise') && !read(revising) && (
          <Button variant="outline" icon="edit" disabled={working} onPress={() => set(revising, true)}>
            목적서 다시 쓰게 하기
          </Button>
        )}
        {can('report') && (
          <Button
            variant="outline"
            icon="open-external"
            disabled={working}
            onPress={() => act('보고서를 여는 중', () => plugin.request('council.openReport', input))}
          >
            보고서 열기
          </Button>
        )}
        {can('export-tasks') && (
          <Button
            variant="outline"
            icon="download"
            disabled={working}
            onPress={() =>
              act(
                'TASKS로 내보내는 중',
                () => plugin.request('council.exportTasks', input),
                ({ taskCount, tasksFile }) =>
                  set(notice, `${taskCount}건을 TASKS로 내보냈습니다: ${tasksFile}`)
              )
            }
          >
            TASKS로 내보내기
          </Button>
        )}
        {can('abort') && (
          <Button
            variant="outline"
            tone="danger"
            icon="stop"
            disabled={working}
            onPress={() =>
              act(
                '회의를 멈추는 중',
                () => plugin.request('council.abort', input, ACTION_TIMEOUT),
                reload
              )
            }
          >
            중단
          </Button>
        )}
      </Row>
      {can('revise') && read(revising) && (
        <Stack gap="xs">
          <Textarea
            label="무엇을 고치면 될까요?"
            placeholder="예: 저장 기능만 다루고 불러오기는 빼 주세요."
            rows={3}
            value={read(reviseNote)}
            disabled={working}
            onChange={(value) => set(reviseNote, value)}
          />
          <Row gap="xs">
            <Button
              disabled={working || !read(reviseNote).trim()}
              onPress={() => {
                const note = read(reviseNote).trim()
                return act(
                  '목적서를 다시 부탁하는 중',
                  () => plugin.request('council.revise', { ...input, note }, ACTION_TIMEOUT),
                  reload
                )
              }}
            >
              다시 쓰기 부탁
            </Button>
            <Button variant="ghost" disabled={working} onPress={() => set(revising, false)}>
              취소
            </Button>
          </Row>
        </Stack>
      )}
    </Stack>
  )
}

function Decision({ item, names }: { item: CouncilUserDecision; names: Map<string, string> }) {
  return (
    <Box border="warning" radius="md" padding="sm" gap="sm">
      <Text weight="semibold">{item.question}</Text>
      {item.options.map((option, index) => (
        <Stack key={index} gap="xs">
          <Text weight="medium">
            {index + 1}) {option.label}
          </Text>
          <Text muted size="sm">
            {option.supporters.length > 0
              ? `지지: ${option.supporters.map((id) => names.get(id) ?? id).join(', ')}`
              : '지지한 참석자 없음'}
            {option.reason ? ` — ${option.reason}` : ''}
          </Text>
        </Stack>
      ))}
      {item.recommendation && <Text>권고: {item.recommendation}</Text>}
    </Box>
  )
}

function Brief({ brief, open }: { brief: CouncilBrief; open: boolean }) {
  return (
    <Collapsible title="목적서" defaultOpen={open}>
      <Stack gap="sm">
        <Lines title="목적" items={[brief.goal]} />
        <Lines title="다루는 것" items={brief.inScope} />
        <Lines title="다루지 않는 것" items={brief.outOfScope} />
        <Lines title="답해야 할 질문" items={brief.questions} />
        <Lines title="사회자가 더 알고 싶어 하는 것" items={brief.missingInfo} />
      </Stack>
    </Collapsible>
  )
}

const STATUS_TONES = {
  ok: 'success',
  info: 'accent',
  warn: 'warning',
  bad: 'danger',
  idle: 'neutral'
} as const

/**
 * 자유 회의의 제안을 누가 고르고, 받아들일 수 있다고 하고, 권하지 않았는지 한 줄로 적는다.
 * 그런 구분이 없는 회의(문서 검토)면 null이다.
 */
function standOf(
  issue: CouncilDetail['issues'][number],
  words: Record<string, string> | undefined,
  replyWords: Record<string, string> | undefined,
  names: Map<string, string>
): string | null {
  const picked = issue.pickedBy
  if (!Array.isArray(picked)) return null
  // 문답에서 나온 찬반도 함께 적는다. 처음 입장만 보이면 문답 끝에 다수가 된 까닭이 보이지 않는다.
  // 처음부터 권하지 않는다고 한 사람의 반대는 위 칸에 이미 있으므로 빼고, 같은 회차의 답은 마지막 것만 센다.
  const opposed = issue.opposedBy ?? []
  const latest = new Map<string, { participantId: string; round: number; stance: string }>()
  for (const item of issue.stances ?? []) latest.set(`${item.round}:${item.participantId}`, item)
  const replied = (stance: string, round: number): string[] =>
    [...latest.values()]
      .filter((item) => item.stance === stance && item.round === round)
      .map((item) => item.participantId)
      .filter((id) => round !== 1 || !opposed.includes(id))
  const groups: [string, string[]][] = [
    [words?.recommend ?? '고름', picked],
    [words?.acceptable ?? '받아들일 수 있음', (issue.raisedBy ?? []).filter((id) => !picked.includes(id))],
    [words?.against ?? '권하지 않음', opposed],
    [`문답 ${replyWords?.agree ?? '동의'}`, replied('agree', 1)],
    [`문답 ${replyWords?.amend ?? '수정 제안'}`, replied('amend', 1)],
    [`문답 ${replyWords?.disagree ?? '반대'}`, replied('disagree', 1)],
    [`문답 ${replyWords?.withdraw ?? '철회'}`, replied('withdraw', 2)]
  ]
  return groups
    .filter(([, ids]) => ids.length > 0)
    .map(([word, ids]) => `${word}: ${ids.map((id) => names.get(id) ?? id).join(', ')}`)
    .join(' · ')
}

function Issues({ data }: { data: CouncilDetail }) {
  const { labels, issues } = data
  if (issues.length === 0) return null
  // 상태 낱말의 뜻은 쟁점마다 되풀이하지 않고, 나온 것만 모아 아래에 한 번 적는다.
  const used = [...new Set(issues.map((issue) => issue.status))]
  const names = new Map(data.participants.map((item) => [item.id, item.label]))
  return (
    <Collapsible title={`${labels.field.items} ${issues.length}건`} defaultOpen>
      <Stack gap="sm">
        {issues.map((issue) => {
          const stand = standOf(issue, labels.position, labels.stance, names)
          return (
            <Stack key={issue.id} gap="xs">
              <Text>{issue.title}</Text>
              <Row gap="xs" wrap>
                <Badge tone={STATUS_TONES[labels.statusTone[issue.status] as keyof typeof STATUS_TONES]}>
                  {labels.status[issue.status] ?? issue.status}
                </Badge>
                {/* 자유 회의의 제안에는 중요도가 없어, 그 자리에 뜻 없는 "중요"가 붙지 않게 한다. */}
                {stand === null && <Badge>{labels.severity[issue.severity] ?? issue.severity}</Badge>}
              </Row>
              {stand && (
                <Text muted size="xs">
                  {stand}
                </Text>
              )}
            </Stack>
          )
        })}
        {used.map((status) => (
          <Text key={status} muted size="xs">
            {labels.status[status] ?? status}: {labels.statusHint[status] ?? ''}
          </Text>
        ))}
      </Stack>
    </Collapsible>
  )
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 1) return '1초 미만'
  if (seconds < 60) return `${seconds}초`
  return `${Math.floor(seconds / 60)}분 ${seconds % 60}초`
}

function CouncilView() {
  const data = read(detail)
  if (!data) return <Spinner label="회의 내용을 불러오는 중" />
  const { status, brief, final } = data
  const summary = final?.plainSummary || data.midSummary?.plainSummary || brief?.plainSummary
  const names = new Map(data.participants.map((item) => [item.id, item.label]))
  const decisions = final?.userDecisions ?? []
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Heading level={2}>{status.title}</Heading>
        <Text muted size="xs">
          {status.kindLabel} · {status.phaseLabel} · <RelativeTime at={Date.parse(data.updatedAt)} />
        </Text>
      </Stack>
      <Steps data={data} />
      <StatusMessage status={status} decisions={decisions.length} />
      <Actions status={status} />
      {summary && (
        <Card title="요약">
          <Text>{summary}</Text>
        </Card>
      )}
      {decisions.length > 0 && (
        <Stack gap="sm">
          <Heading level={3}>직접 정하셔야 할 것</Heading>
          {decisions.map((item, index) => (
            <Decision key={index} item={item} names={names} />
          ))}
        </Stack>
      )}
      {final && final.actionItems.length > 0 && (
        <Stack gap="sm">
          <Heading level={3}>{data.labels.field.actions ?? '반영할 수정'}</Heading>
          {final.actionItems.map((item, index) => (
            <Stack key={index} gap="xs">
              <Text>
                {index + 1}. {item.text}
              </Text>
              {item.doneWhen && (
                <Text muted size="sm">
                  끝난 것으로 보는 기준: {item.doneWhen}
                </Text>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      {brief && <Brief brief={brief} open={status.waitingFor === 'brief'} />}
      {status.lineup && (
        // 승인하면 이 모델과 강도로 끝까지 돈다. 승인을 기다릴 때는 펼쳐서 보여 준다.
        <Collapsible
          title={`모델 조합 ${status.lineup.presetLabel} · 추론 강도 ${status.lineup.effortLabel}`}
          defaultOpen={status.waitingFor === 'brief' || status.lineup.notes.length > 0}
        >
          <LineupSeats lineup={status.lineup} />
        </Collapsible>
      )}
      <Issues data={data} />
      <KeyValue
        label="회의에 든 것"
        items={[
          { label: 'AI 호출 수', value: `${status.stats.calls}번` },
          { label: '걸린 시간', value: duration(status.stats.durationMs) }
        ]}
      />
    </Stack>
  )
}

export default function Panel() {
  const now = read(screen)
  const where = read(project)
  const failed = read(loadError)
  const working = read(busy)
  const error = read(actionError)
  const message = read(notice)
  const seen = read(place)
  // 고를 프로젝트를 보여 줄 때: 사용자가 바꾸겠다고 했거나, 이 화면에서 아직 고른 적이 없을 때.
  const picking = seen !== null && (read(choosing) || (!where && !failed))
  return (
    <Stack gap="md">
      {where && !picking && (
        <Row justify="between">
          {now.name !== 'list' ? (
            <Button size="sm" variant="ghost" onPress={() => go({ name: 'list' })}>
              ← 회의 목록
            </Button>
          ) : read(picked) ? (
            <Button
              size="sm"
              variant="ghost"
              icon="folder"
              tooltip="다른 프로젝트 고르기"
              onPress={() => set(choosing, true)}
            >
              {where.name}
            </Button>
          ) : (
            <Text muted truncate>
              {where.name}
            </Text>
          )}
          <Row gap="xs">
            {now.name !== 'new' && (
              <Button size="sm" variant="ghost" icon="refresh" onPress={() => load()}>
                새로고침
              </Button>
            )}
            {now.name === 'list' && !failed && (
              <Button size="sm" icon="add" onPress={() => go({ name: 'new' })}>
                새 회의
              </Button>
            )}
          </Row>
        </Row>
      )}
      {working && <Spinner label={working} />}
      {error && (
        <Callout tone="danger" title="하지 못했습니다">
          <Text>{error}</Text>
        </Callout>
      )}
      {message && (
        <Callout tone="success" title="끝났습니다">
          <Text>{message}</Text>
        </Callout>
      )}
      {picking && seen ? (
        <ProjectPicker where={seen} />
      ) : failed ? (
        <LoadFailure failure={failed} />
      ) : !where ? (
        <Spinner label="프로젝트를 확인하는 중" />
      ) : now.name === 'new' ? (
        <NewCouncil />
      ) : now.name === 'detail' ? (
        <CouncilView />
      ) : (
        <CouncilList />
      )}
    </Stack>
  )
}
