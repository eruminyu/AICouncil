/// <reference types="node" />
// 패널 → 워커 → (가짜) CLI를 실제로 이어서 확인한다. 진짜 CLI를 부르면 사용자의 AI 사용량이 나간다.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, assert, mockHost, mount, mountWorker, test, type TestPanel } from 'orca/testing'
import { locateCli } from './cli'
import * as panelModule from './panel'
import type { CouncilDetail } from './protocol'
import { DONE, FAILED, LINEUP_OPTIONS, LINEUP_RESOLVED, LIST, RUNNING, WAITING } from './sample'
import * as workerModule from './worker'

const FAKE_CLI = `
const fs = require('node:fs'), path = require('node:path')
const args = process.argv.slice(2)
const texts = args.flatMap((arg, i) => /^--(agenda|note)-file$/.test(arg) ? [fs.readFileSync(args[i + 1], 'utf8')] : [])
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify({ args, texts }) + '\\n')
const answers = JSON.parse(fs.readFileSync(path.join(__dirname, 'answers.json'), 'utf8'))
const session = args[args.indexOf('--session') + 1]
// 고른 것을 함께 보낸 lineup은 미리 보기다. 고를 수 있는 것만 묻는 호출과 답이 다르다.
const command = args[1] === 'lineup' && args.includes('--lineup') ? 'lineup preview' : args[1]
const answer = answers[args[1] + ' ' + session] ?? answers[command] ?? { ok: false, error: 'unexpected: ' + args.join(' ') }
process.stdout.write(JSON.stringify(answer))
process.exitCode = answer.ok ? 0 : 1
`

let panel: TestPanel | undefined
const folders: string[] = []
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ai-council-test-'))
  folders.push(dir)
  return dir
}

/** CLI의 `show --json` 모양으로 되돌린다. 화면이 안 쓰는 항목이 섞여 와도 되는지도 함께 본다. */
function shown({ status, updatedAt, stepIndex, labels, ...council }: CouncilDetail) {
  return { ok: true, status, updatedAt, stepIndex, labels, council: { ...council, findings: [], log: [] } }
}

/** Orca가 알려 주는 것을 바꿔 볼 때 쓴다. 폴더는 열 때 정해지므로 함수로 받는다. */
type Where = {
  context?: (project: string) => unknown
  rows?: (project: string) => unknown[]
  /** 전에 화면마다 골라 둔 프로젝트. */
  picks?: (project: string) => Record<string, string>
}
const row = (id: string, project: string, name: string, path: string, hostId = 'local') => ({
  id,
  kind: 'worktree',
  name,
  project,
  path,
  branch: name,
  hostId
})
const botChat = (id: string) => () => ({ workspaceId: id, branch: '', displayName: '아티스트', terminals: [] })

async function open(answers: Record<string, unknown> = {}, cliPath?: string, where: Where = {}) {
  const dir = folder()
  // 괄호 · 빈칸 · 한글이 든 폴더 이름이 그대로 전달되는지 보기 위한 이름이다.
  const project = join(dir, '내 프로젝트 (1) & 둘')
  mkdirSync(project)
  const cli = join(dir, 'cli.js')
  writeFileSync(cli, FAKE_CLI)
  const setAnswers = (next: Record<string, unknown>) =>
    writeFileSync(
      join(dir, 'answers.json'),
      JSON.stringify({
        list: {
          ok: true,
          councils: LIST.map((item) => ({
            ...item,
            kind: 'review',
            report: join(project, item.sessionId, 'report.html')
          }))
        },
        'show s-wait': shown(WAITING),
        'show s-done': shown(DONE),
        'show s-error': shown(FAILED),
        lineup: LINEUP_OPTIONS,
        'lineup preview': { ...LINEUP_OPTIONS, resolved: LINEUP_RESOLVED },
        ...next
      })
    )
  setAnswers(answers)

  const results = {
    'workspace.readContext':
      where.context?.(project) ?? { workspaceId: 'w1', branch: 'main', displayName: '데모', terminals: [] },
    'workspace.list': {
      workspaces: where.rows?.(project) ?? [
        { id: 'w1', kind: 'folder', name: '데모', path: project, branch: null, hostId: 'local' }
      ],
      truncated: false
    }
  }
  const worker = await mountWorker(workerModule, {
    host: mockHost({ results, settings: { cliPath: cliPath ?? cli } })
  })
  const forward = (name: string) => (input: unknown) => worker.request(name as never, input as never)
  const names = [
    'project.current',
    'council.list',
    'council.show',
    'council.stamps',
    'council.lineup',
    'council.start',
    'council.continue',
    'council.revise',
    'council.abort',
    'council.exportTasks'
  ]
  const host = mockHost({
    results,
    requests: Object.fromEntries(names.map((name) => [name, forward(name)]))
  })
  const view = await mount(panelModule, {
    host,
    persisted: { plugin: { 'picked-projects': where.picks?.(project) ?? {} } }
  })
  panel = view
  const calls = (command: string): { args: string[]; texts: string[] }[] =>
    readFileSync(join(dir, 'calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((call) => call.args[1] === command)
  const sees = (text: string | RegExp) => assert.ok(view.find({ text }), `화면에 없음: ${text}`)
  const hides = (text: string | RegExp) => assert.equal(view.find({ text }), null, `화면에 있으면 안 됨: ${text}`)
  const clean = () => {
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    assert.deepEqual(worker.refusals, [])
  }
  return { view, worker, project, calls, sees, hides, clean, setAnswers }
}

test('회의 목록을 보여 주고 내 차례인 회의를 표시한다', async () => {
  const { view, sees, clean } = await open()
  for (const item of LIST) assert.ok(view.find({ role: 'button', text: new RegExp(item.title.replace(/[()]/g, '\\$&')) }))
  sees('목적서 확인 대기')
  sees('내 차례')
  sees('내 차례 · 정할 것 1건')
  assert.equal(view.findAll({ type: 'Badge', text: /^내 차례/ }).length, 2)
  clean()
})

test('확인 대기 회의에서 승인하면 continue를 부른다', async () => {
  const { view, project, calls, sees, hides, clean, setAnswers } = await open()
  await view.press({ role: 'button', text: /확인 대기\)/ })
  sees('목적서 승인하고 진행')
  sees('목적서 다시 쓰게 하기')
  sees('중단')
  hides('TASKS로 내보내기')
  sees(/불러오기 기능 설계/)

  const running = { ...RUNNING, status: { ...RUNNING.status, sessionId: 's-wait' } }
  setAnswers({ continue: { ok: true }, 'show s-wait': shown(running) })
  await view.press({ text: '목적서 승인하고 진행' })
  assert.deepEqual(calls('continue').map((call) => call.args), [
    ['council', 'continue', '--project', project, '--session', 's-wait', '--detach', '--json']
  ])
  hides('목적서 승인하고 진행')
  sees('2. 각자 검토 · 지금')
  clean()
})

test('목적서를 다시 쓰게 할 때 여러 줄 메모를 파일로 넘긴다', async () => {
  const { view, calls, clean } = await open({ revise: { ok: true } })
  await view.press({ role: 'button', text: /확인 대기\)/ })
  await view.press({ text: '목적서 다시 쓰게 하기' })
  await view.type({ label: '무엇을 고치면 될까요?' }, '저장만 다룬다.\n"불러오기"는 뺀다.')
  await view.press({ text: '다시 쓰기 부탁' })
  const [call] = calls('revise')
  assert.deepEqual(call.texts, ['저장만 다룬다.\n"불러오기"는 뺀다.'])
  assert.ok(call.args.includes('--detach'))
  assert.ok(!call.args.some((arg) => arg.includes('저장만')))
  clean()
})

const LINEUP_RADIO = { type: 'RadioGroup', label: /^모델 조합/ }
const EFFORT_SELECT = { type: 'Select', label: /^추론 강도/ }
// 고른 것이 자리마다 무엇이 되는지 보여 주는 상자. 이것이 보인 뒤에만 시작할 수 있다.
const PREVIEW_CARD = { type: 'Card', label: '이렇게 시작합니다' }

test('새 회의의 종류 · 안건 · 파일 · 고른 모델 조합과 추론 강도를 start 인자로 만든다', async () => {
  const { view, project, calls, sees, clean } = await open({ start: { ok: true, sessionId: 's-wait' } })
  await view.press({ text: '새 회의' })
  await view.type({ label: '안건' }, '계획서 확인\n둘째 줄')
  await view.type({ label: '검토할 파일' }, 'docs/plan.md\n\n docs/b c.md ')
  await view.select(LINEUP_RADIO, 'light')
  await view.select(EFFORT_SELECT, 'xhigh')
  await view.press({ text: '회의 시작' })
  const [call] = calls('start')
  const agendaAt = call.args.indexOf('--agenda-file')
  assert.deepEqual(call.args.filter((_, index) => index !== agendaAt + 1), [
    'council', 'start', '--project', project, '--kind', 'review', '--agenda-file',
    '--file', 'docs/plan.md', '--file', 'docs/b c.md', '--lineup', 'light', '--effort', 'xhigh', '--detach', '--json'
  ])
  assert.deepEqual(call.texts, ['계획서 확인\n둘째 줄'])
  sees('목적서 승인하고 진행')
  clean()
})

test('모델 조합과 추론 강도를 고르기 전에는 회의를 시작할 수 없고, 고른 결과를 먼저 보여 준다', async () => {
  const { view, calls, sees, hides, clean } = await open({ start: { ok: true, sessionId: 's-wait' } })
  const start = () => view.find({ type: 'Button', text: '회의 시작' })
  await view.press({ text: '새 회의' })
  await view.type({ label: '안건' }, '계획서 확인')

  // 아무것도 골라져 있지 않고, 안건을 적어도 시작 버튼은 잠겨 있다.
  assert.equal(view.valueOf(LINEUP_RADIO) || undefined, undefined)
  assert.equal(view.valueOf(EFFORT_SELECT) || undefined, undefined)
  assert.equal(start()?.disabled, true)
  sees('모델 조합과 추론 강도를 고르면 시작할 수 있습니다.')
  // 조합마다 이 회의의 자리에 어떤 모델이 앉는지를 함께 보여 준다.
  const shownPresets = view.find(LINEUP_RADIO)?.props.options as { value: string; description: string }[]
  assert.deepEqual(
    shownPresets.map((item) => [item.value, item.description]),
    [
      ['config', 'Claude Code 기본 모델 · Codex 기본 모델 · 사회자(Claude Code) 기본 모델'],
      ['light', 'Claude Code haiku · Codex gpt-6-luna · 사회자(Claude Code) haiku'],
      ['custom', '참석자와 사회자마다 모델을 따로 고릅니다.']
    ]
  )
  assert.deepEqual(calls('lineup').map((call) => call.args), [['council', 'lineup', '--ascii', '--json']])

  // 하나만 골라서는 시작할 수 없다.
  await view.select(LINEUP_RADIO, 'light')
  assert.equal(start()?.disabled, true)
  assert.equal(view.find(PREVIEW_CARD), null)
  assert.equal(calls('lineup').length, 1, '다 고르기 전에는 미리 보기를 묻지 않는다')

  // 둘 다 고르면 자리마다 무엇으로 도는지와 맞추지 못한 것을 보여 주고, 그때 시작할 수 있다.
  await view.select(EFFORT_SELECT, 'xhigh')
  assert.deepEqual(calls('lineup').at(-1)?.args, [
    'council', 'lineup', '--ascii', '--lineup', 'light', '--effort', 'xhigh', '--json'
  ])
  assert.ok(view.find(PREVIEW_CARD))
  assert.match(view.find({ type: 'KeyValue', label: '자리마다 쓰는 모델과 추론 강도' })?.text ?? '', /Codex gpt-6-luna · high/)
  assert.ok(view.find({ type: 'Callout', label: '고른 대로 맞추지 못한 것' }))
  sees(/가장 가까운 high 강도를 씁니다/)
  assert.equal(start()?.disabled, false)
  assert.equal(calls('start').length, 0, '고르기만 해서는 시작되지 않는다')

  await view.press({ text: '회의 시작' })
  assert.equal(calls('start').length, 1)

  // 다음 회의는 처음부터 다시 고른다. 지난번에 고른 값이 채워져 있지 않다.
  await view.press({ text: '← 회의 목록' })
  await view.press({ text: '새 회의' })
  await view.type({ label: '안건' }, '두 번째 안건')
  assert.equal(view.valueOf(LINEUP_RADIO) || undefined, undefined)
  assert.equal(view.valueOf(EFFORT_SELECT) || undefined, undefined)
  assert.equal(start()?.disabled, true)
  assert.equal(view.find(PREVIEW_CARD), null)
  clean()
})

test('자리마다 직접 고르면 모든 자리의 모델을 골라야 시작할 수 있고, 고른 모델을 --seat 로 넘긴다', async () => {
  const { view, calls, clean } = await open({ start: { ok: true, sessionId: 's-wait' } })
  const start = () => view.find({ type: 'Button', text: '회의 시작' })
  await view.press({ text: '새 회의' })
  await view.type({ label: '안건' }, '계획서 확인')
  const seatSelects = () => view.findAll({ type: 'Select', label: /의 모델$/ }).map((item) => item.label)
  assert.deepEqual(seatSelects(), [])
  await view.select(LINEUP_RADIO, 'custom')
  await view.select(EFFORT_SELECT, 'low')
  assert.deepEqual(seatSelects(), ['Claude Code의 모델', 'Codex의 모델', '사회자(Claude Code)의 모델'])
  assert.equal(start()?.disabled, true, '자리의 모델을 다 고르기 전에는 시작할 수 없다')
  assert.equal(calls('lineup').length, 1)

  await view.select({ type: 'Select', label: 'Claude Code의 모델' }, 'opus')
  await view.select({ type: 'Select', label: 'Codex의 모델' }, 'default')
  assert.equal(start()?.disabled, true)
  await view.select({ type: 'Select', label: '사회자(Claude Code)의 모델' }, 'opus')
  const seats = ['--seat', 'claude=opus', '--seat', 'codex=default', '--seat', 'moderator=opus']
  assert.deepEqual(calls('lineup').at(-1)?.args, [
    'council', 'lineup', '--ascii', '--lineup', 'custom', '--effort', 'low', ...seats, '--json'
  ])
  assert.equal(start()?.disabled, false)

  await view.press({ text: '회의 시작' })
  const [call] = calls('start')
  const at = call.args.indexOf('--lineup')
  assert.deepEqual(call.args.slice(at, at + 10), ['--lineup', 'custom', '--effort', 'low', ...seats])
  clean()
})

test('고를 수 있는 모델을 못 불러오거나 선택이 맞지 않으면 이유를 보여 주고 시작을 막는다', async () => {
  const { view, calls, sees, hides, clean, setAnswers } = await open({
    lineup: { ok: false, error: '참석자가 2명 이상이어야 하는데, 이 컴퓨터에 설치되어 있고 설정에서 켜진 AI 도구가 1개뿐입니다.' }
  })
  const start = () => view.find({ type: 'Button', text: '회의 시작' })
  await view.press({ text: '새 회의' })
  await view.type({ label: '안건' }, '계획서 확인')
  assert.ok(view.find({ type: 'Callout', label: '고를 수 있는 모델을 불러오지 못했습니다' }))
  sees(/AI 도구가 1개뿐입니다/)
  assert.equal(start()?.disabled, true)

  setAnswers({ 'lineup preview': { ok: false, error: '모델 조합을 찾지 못했습니다: light.' } })
  await view.press({ text: '다시 불러오기' })
  await view.select(LINEUP_RADIO, 'light')
  await view.select(EFFORT_SELECT, 'low')
  assert.ok(view.find({ type: 'Callout', label: '이 선택으로는 시작할 수 없습니다' }))
  sees('모델 조합을 찾지 못했습니다: light.')
  assert.equal(view.find(PREVIEW_CARD), null)
  assert.equal(start()?.disabled, true)
  assert.equal(calls('start').length, 0)
  clean()
})

test('열린 회의에서 어떤 모델과 추론 강도로 도는지 보여 준다', async () => {
  const waiting = { ...WAITING, status: { ...WAITING.status, lineup: LINEUP_RESOLVED } }
  const { view, sees, clean } = await open({ 'show s-wait': shown(waiting) })
  await view.press({ role: 'button', text: /확인 대기\)/ })
  // 승인을 기다릴 때는 펼쳐져 있다: 승인하면 이 모델로 끝까지 돈다.
  assert.ok(view.find({ type: 'Collapsible', label: '모델 조합 가볍게 · 추론 강도 매우 높음' }))
  assert.match(
    view.find({ type: 'KeyValue', label: '자리마다 쓰는 모델과 추론 강도' })?.text ?? '',
    /Claude Code haiku · xhigh Codex gpt-6-luna · high 사회자\(Claude Code\) haiku · xhigh/
  )
  sees(/가장 가까운 high 강도를 씁니다/)
  clean()
})

test('끝난 회의의 직접 정할 것과 수정 목록을 보여 주고 내보낸다', async () => {
  const { view, calls, sees, hides, clean } = await open({
    'export-tasks': { ok: true, taskCount: 1, tasksFile: 'C:/demo/TASKS.md' }
  })
  await view.press({ role: 'button', text: /끝난 회의/ })
  sees('직접 정하셔야 할 것')
  sees('완료 기준을 지적대로 고칠까요?')
  sees(/지적대로 고친다/)
  sees(/지지: Codex/)
  sees(/권고: 지적대로/)
  sees(/임시 파일에 쓴 뒤/)
  sees('결정 필요')
  sees('막힘')
  hides('중단')
  await view.press({ text: 'TASKS로 내보내기' })
  assert.equal(calls('export-tasks').length, 1)
  sees(/1건을 TASKS로 내보냈습니다/)
  clean()
})

test('자유 회의의 제안에는 중요도 대신 누가 골랐는지를 적는다', async () => {
  const discuss: CouncilDetail = {
    ...DONE,
    labels: {
      ...DONE.labels,
      status: { ...DONE.labels.status, confirmed: '지지 다수' },
      position: { recommend: '고름', acceptable: '받아들일 수 있음', against: '권하지 않음' },
      stance: { agree: '동의', disagree: '반대', amend: '수정 제안', withdraw: '철회', maintain: '유지' },
      field: { items: '안건', actions: '할 일' }
    },
    participants: [...DONE.participants, { id: 'p2', label: 'AGY' }],
    issues: [
      {
        id: 'I1',
        title: '변경 감지 저장',
        severity: 'major',
        status: 'confirmed',
        raisedBy: ['p3'],
        pickedBy: ['p3'],
        opposedBy: ['p1'],
        // p1의 반대는 처음부터 권하지 않는다고 한 것을 옮긴 기록이라 다시 적지 않는다.
        stances: [
          { participantId: 'p1', round: 1, stance: 'disagree' },
          { participantId: 'p2', round: 1, stance: 'agree' },
          { participantId: 'p3', round: 2, stance: 'maintain' }
        ]
      },
      {
        id: 'I2',
        title: '수동 저장 유지',
        severity: 'major',
        status: 'dropped',
        raisedBy: ['p1'],
        pickedBy: [],
        opposedBy: [],
        stances: [
          { participantId: 'p3', round: 1, stance: 'disagree' },
          { participantId: 'p1', round: 2, stance: 'withdraw' }
        ]
      }
    ]
  }
  const { view, sees, hides, clean } = await open({ 'show s-done': shown(discuss) })
  await view.press({ role: 'button', text: /끝난 회의/ })
  sees('지지 다수')
  sees('고름: Codex · 권하지 않음: Claude Code · 문답 동의: AGY')
  sees('받아들일 수 있음: Claude Code · 문답 반대: Codex · 문답 철회: Claude Code')
  sees('할 일')
  hides('중요')
  hides('반영할 수정')
  clean()
})

test('CLI를 못 찾으면 어디를 설정할지 알려 준다', async () => {
  const { view, sees, clean } = await open({}, 'C:/없는 곳/cli.js')
  assert.ok(view.find({ type: 'Callout', label: '회의 도구를 찾지 못했습니다' }))
  sees(/설정에 적힌 위치에 파일이 없습니다/)
  sees(/"회의 도구 위치"에/)
  clean()
})

test('CLI가 ok:false를 주면 그 이유를 보여 준다', async () => {
  const { view, sees, clean } = await open({ continue: { ok: false, error: '이미 진행 중인 회의입니다.', busy: true } })
  await view.press({ role: 'button', text: /확인 대기\)/ })
  await view.press({ text: '목적서 승인하고 진행' })
  sees('이미 진행 중인 회의입니다.')
  // 실패한 뒤에도 다시 누를 수 있어야 한다.
  sees('목적서 승인하고 진행')
  clean()
})

test('워크트리는 화면의 id와 목록의 id가 달라도 폴더로 찾아 따라간다', async () => {
  const { project, calls, sees, hides, clean } = await open({}, undefined, {
    // Orca는 워크트리를 화면에서는 `<저장소>::<폴더>`, 목록에서는 `identity:…` 로 부르고, 폴더의 빗금 방향도 다르게 적는다.
    context: (project) => ({
      workspaceId: `repo-1::${project.replace(/\\/g, '/')}`,
      branch: 'feat/a',
      displayName: 'feat/a',
      terminals: []
    }),
    rows: (project) => [
      row('identity:wt2:local:1', '데모', 'main', join(project, '..', 'main')),
      row('identity:wt2:local:2', '데모', 'feat/a', project)
    ]
  })
  sees('데모 · feat/a')
  hides('어느 프로젝트의 회의를 볼까요?')
  assert.deepEqual(calls('list').map((call) => call.args), [['council', 'list', '--project', project, '--json']])
  clean()
})

test('프로젝트와 이어지지 않은 화면에서는 고르게 하고, 고른 것을 그 화면에 기억한다', async () => {
  const { view, worker, project, calls, sees, hides, clean } = await open({}, undefined, {
    context: botChat('folder:bot-1'),
    rows: (project) => [
      row('identity:wt2:local:1', '데모', 'main', project),
      row('identity:wt2:local:2', '둘째', 'main', join(project, '..', 'second')),
      row('identity:wt2:local:3', '원격', 'main', '/srv/remote', 'ssh:box')
    ]
  })
  sees('어느 프로젝트의 회의를 볼까요?')
  sees(/Orca가 알려 주지 않습니다/)
  hides('새 회의')
  assert.equal(view.find({ type: 'ListItem', label: /원격/ }), null, '다른 컴퓨터의 프로젝트는 고를 수 없다')

  await view.press({ type: 'ListItem', label: '데모 · main' })
  sees('목적서 확인 대기')
  assert.deepEqual(calls('list').map((call) => call.args), [['council', 'list', '--project', project, '--json']])
  assert.deepEqual(view.persisted.plugin['picked-projects'], { 'folder:bot-1': project })

  // 고른 프로젝트는 이름을 눌러 바꿀 수 있고, 따라간 프로젝트는 바꿀 수 없다.
  await view.press({ type: 'Button', text: '데모 · main' })
  sees('어느 프로젝트의 회의를 볼까요?')
  await view.press({ text: '취소' })
  sees('새 회의')

  const second = join(project, '..', 'second')
  const focus = { workspaceId: `repo-2::${second}`, branch: 'main', displayName: 'main', terminals: [] }
  worker.host.respond('workspace.readContext', focus)
  await view.emit('workspace.changed', { context: focus })
  assert.equal(calls('list').at(-1)?.args[3], second)
  assert.equal(view.find({ type: 'Button', text: '둘째 · main' }), null)
  sees('둘째 · main')
  clean()
})

test('전에 고른 화면으로 돌아오면 다시 묻지 않고, 없어진 프로젝트면 다시 묻는다', async () => {
  const where: Where = {
    context: botChat('folder:bot-2'),
    rows: (project) => [row('identity:wt2:local:1', '데모', 'main', project)]
  }
  const back = await open({}, undefined, { ...where, picks: (project) => ({ 'folder:bot-2': project }) })
  back.hides('어느 프로젝트의 회의를 볼까요?')
  back.sees('목적서 확인 대기')
  back.clean()
  await back.view.unmount()

  const gone = await open({}, undefined, { ...where, picks: () => ({ 'folder:bot-2': 'C:/없어진 곳' }) })
  gone.sees('어느 프로젝트의 회의를 볼까요?')
  gone.clean()
})

test('다른 컴퓨터의 프로젝트를 보고 있으면 이 컴퓨터의 프로젝트를 고르게 한다', async () => {
  const { view, sees, clean } = await open({}, undefined, {
    context: () => ({ workspaceId: 'identity:wt2:ssh:9', branch: 'main', displayName: 'main', terminals: [] }),
    rows: (project) => [
      row('identity:wt2:ssh:9', '원격', 'main', '/srv/remote', 'ssh:box'),
      row('identity:wt2:local:1', '데모', 'main', project)
    ]
  })
  sees(/다른 컴퓨터에 있습니다/)
  assert.deepEqual(view.findAll({ type: 'ListItem' }).map((item) => item.label), ['데모 · main'])
  clean()
})

test('진행 중일 때만 지켜보고, 파일이 바뀌면 다시 읽는다', async (): Promise<void> => {
  const { view, project, calls, sees, setAnswers } = await open()
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  await wait(3_500)
  assert.equal(view.host.callsOf('plugin.request').length, 2, '진행 중인 회의가 없으면 묻지 않는다')

  const councilJson = join(project, 'council.json')
  writeFileSync(councilJson, '1')
  const status = { ...RUNNING.status, sessionId: 's-wait', paths: { councilJson } }
  setAnswers({ 'show s-wait': shown({ ...RUNNING, status }) })
  await view.press({ role: 'button', text: /확인 대기\)/ })
  await wait(3_500)
  assert.equal(calls('show').length, 1, '파일이 그대로면 회의 내용을 다시 읽지 않는다')

  setAnswers({ 'show s-wait': shown(WAITING) })
  writeFileSync(councilJson, '2')
  await wait(4_000)
  await view.settled()
  assert.equal(calls('show').length, 2)
  sees('목적서 승인하고 진행')
})

test('PATH의 실행 파일에서 진짜 cli.js를 찾는다', () => {
  const root = folder()
  const bin = join(root, 'bin')
  const built = join(root, 'dist', 'server', 'server')
  mkdirSync(bin)
  mkdirSync(built, { recursive: true })
  writeFileSync(join(bin, 'aicouncil.cmd'), '')
  const find = () => locateCli({ setting: '', pluginRoot: join(root, 'a', 'b', 'c', 'd'), pathEnv: `C:/none${delimiter}${bin}` })
  assert.equal(find().ok, false)
  writeFileSync(join(built, 'cli.js'), '')
  const found = find()
  assert.ok(found.ok && found.cli.endsWith('cli.js'))
  const quoted = locateCli({ setting: `"${join(built, 'cli.js')}"`, pluginRoot: root, pathEnv: '' })
  assert.ok(quoted.ok)
})
