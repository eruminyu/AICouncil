import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEMO_AGENDA, DEMO_PLAN_DOC } from './engine/testing/fakeAgents.js';
import { ensureCouncilRoot } from './workspace/files.js';

// 명령줄 도구를 실제 프로세스로 띄워 확인한다. 스킬 · 봇 · Orca 패널이 모두 이 도구의 출력(JSON · 종료 코드)에
// 기대어 움직이고, 백그라운드 실행 · 대기 · 중단은 프로세스가 여럿이어야만 드러나는 동작이기 때문이다.
// AI 도구는 부르지 않는다(engine/testing/preloadFakes.ts가 가짜 참석자를 끼워 넣는다).

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'server', 'cli.ts');
const NODE_OPTIONS = [
  path.join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
  path.join(REPO, 'server', 'engine', 'testing', 'preloadFakes.ts'),
]
  .map((file) => `--import ${pathToFileURL(file).href}`)
  .join(' ');

const SANDBOX = fsSync.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-test-'));
const DATA = path.join(SANDBOX, 'data');
fsSync.mkdirSync(DATA, { recursive: true });
fsSync.writeFileSync(
  path.join(DATA, 'config.json'),
  JSON.stringify({ agents: { claude: { enabled: true }, agy: { enabled: true }, codex: { enabled: true } } }),
  'utf8'
);

after(async () => {
  // 떼어 낸 실행 프로세스가 마지막 파일을 쓰는 중일 수 있어 몇 번 다시 시도한다.
  await fs.rm(SANDBOX, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
  // 명령마다 모양이 달라 여기서는 풀어 둔다. 각 테스트가 필요한 칸만 확인한다.
  json: any;
}

function cli(args: string[], env: Record<string, string> = {}): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      {
        cwd: SANDBOX,
        // 이 테스트를 Orca 대화 안에서 돌려도 결과가 같도록 대화 폴더 값은 기본으로 비운다.
        env: { ...process.env, NODE_OPTIONS, AICOUNCIL_DATA_DIR: DATA, ORCA_CHAT_SCRATCH_DIR: '', ...env },
        windowsHide: true,
        timeout: 120_000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
        let json: unknown = null;
        try {
          json = JSON.parse(stdout);
        } catch {
          // --json 없이 부른 명령은 사람이 읽는 글을 낸다.
        }
        resolve({ code, stdout, stderr, json });
      }
    );
  });
}

/**
 * 끝나기 전에 무엇을 출력했는지 봐야 하는 명령(--hold)을 띄운다.
 * first: 표준 출력에 JSON 한 덩어리가 다 나온 순간의 값(끝내 나오지 않으면 null).
 */
function cliHeld(args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: SANDBOX,
    env: { ...process.env, NODE_OPTIONS, AICOUNCIL_DATA_DIR: DATA, ORCA_CHAT_SCRATCH_DIR: '', ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let running = true;
  let announce: (json: any) => void = () => {};
  const first = new Promise<any>((resolve) => {
    announce = resolve;
  });
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
    try {
      announce(JSON.parse(stdout));
    } catch {
      // 아직 다 나오지 않았다.
    }
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => {
      running = false;
      announce(null);
      resolve(code);
    })
  );
  return { child, first, exited, isRunning: () => running, output: () => ({ stdout, stderr }) };
}

let projectSeq = 0;

async function makeProject(): Promise<string> {
  projectSeq += 1;
  // 빈칸 · 괄호 · 한글이 든 폴더에서도 되는지 함께 본다.
  const dir = path.join(SANDBOX, `프로젝트 (${projectSeq})`);
  await fs.mkdir(path.join(dir, 'docs'), { recursive: true });
  await fs.writeFile(path.join(dir, 'docs', 'save-plan.md'), DEMO_PLAN_DOC, 'utf8');
  return dir;
}

const exists = (target: string) =>
  fs.access(target).then(
    () => true,
    () => false
  );

// 회의를 시작하려면 모델 조합과 추론 강도를 반드시 적어야 한다. 흐름만 보는 테스트는 설정값 그대로를 고른다.
const LINEUP = ['--lineup', 'config', '--effort', 'config'];

test('명령줄: 시작 → 목적서 확인 → 다시 쓰기 → 승인 → 결론, 그리고 결과물을 꺼내는 명령들', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  // 메모장이 붙이는 BOM이 안건에 섞여 들어가지 않는지도 본다.
  const agendaFile = path.join(SANDBOX, 'agenda.md');
  await fs.writeFile(agendaFile, `\uFEFF${DEMO_AGENDA}\n`, 'utf8');

  const started = await cli(['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda-file', agendaFile, '--file', 'docs/save-plan.md', '--title', '저장 계획 검토', '--json']);
  assert.equal(started.code, 0, started.stderr);
  const id: string = started.json.sessionId;
  assert.match(id, /^\d{8}-\d{6}_council-[0-9a-f]{4}$/, '명령줄로 만든 세션 이름은 영문 · 숫자뿐이다');
  assert.equal(await fs.readFile(path.join(project, '.ai-council', '.gitignore'), 'utf8'), '*\n', '회의 기록이 프로젝트의 Git에 섞이지 않게 한다');
  assert.equal(started.json.phase, 'awaiting_brief');
  assert.equal(started.json.waitingFor, 'brief');
  assert.equal(started.json.running, false);
  assert.equal(
    started.json.lineup.text,
    '모델 조합 설정값 그대로 · 추론 강도 설정값 그대로 — Claude Code 기본 모델 · medium / AGY 기본 모델 · 기본 강도 / Codex 기본 모델 · 기본 강도 / 사회자(Claude Code) 기본 모델 · medium',
    '어떤 모델 · 추론 강도로 도는지 시작한 쪽이 사용자에게 그대로 전할 수 있게 한 줄로 준다'
  );
  assert.deepEqual(started.json.nextActions, ['continue', 'revise', 'report', 'abort']);
  assert.match(started.stdout, /^[\x00-\x7e]*$/, 'JSON 출력에는 터미널 설정에 따라 깨질 수 있는 글자가 없다');
  assert.match(started.stderr, /^· \[/m, '진행 기록은 결과(stdout)와 섞이지 않게 stderr로 낸다');
  const target = [...at, '--session', id];

  const [status, revised] = await Promise.all([
    cli(['council', 'status', ...at, '--session', id.slice(0, -2), '--json']),
    cli(['council', 'revise', ...target, '--note', '버튼 동작은 빼 주세요', '--json']),
  ]);
  assert.equal(status.json.sessionId, id, '세션 이름은 겹치지 않는 앞부분만 적어도 된다');
  assert.equal(revised.code, 0, revised.stderr);
  assert.equal(revised.json.phase, 'awaiting_brief', '다시 쓴 목적서도 확인을 받는다');

  const briefFile = path.join(SANDBOX, 'brief.json');
  await fs.writeFile(briefFile, JSON.stringify({ outOfScope: ['불러오기 기능 설계', '성능 최적화'] }), 'utf8');
  const done = await cli(['council', 'continue', ...target, '--brief-file', briefFile, '--note', '속도 얘기는 빼 주세요.', '--json']);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.phase, 'done');
  assert.equal(done.json.running, false);
  assert.equal(done.json.waitingFor, null);
  assert.equal(done.json.userDecisions, 1);
  assert.equal(done.json.actionItems, 2);
  assert.deepEqual(
    { confirmed: done.json.counts.confirmed, needs_user: done.json.counts.needs_user, dropped: done.json.counts.dropped, minor: done.json.counts.minor },
    { confirmed: 2, needs_user: 1, dropped: 1, minor: 1 }
  );
  assert.equal(done.json.stats.calls, 11, '목적서 2번(다시 쓰기 포함) + 검토 3 + 정리 1 + 확인 3 + 되묻기 1 + 결론 1');
  assert.deepEqual(done.json.nextActions, ['report', 'export-tasks']);
  for (const key of ['plan', 'midpoint', 'final']) {
    assert.ok(await exists(done.json.paths.checkpoints[key]), `${key} 사본`);
  }

  const scratch = path.join(SANDBOX, 'scratch');
  await fs.mkdir(scratch);
  const [show, human, exported, report, plan, noScratch, embed, list] = await Promise.all([
    cli(['council', 'show', ...target, '--json']),
    cli(['council', 'show', ...target]),
    cli(['council', 'export-tasks', ...target, '--json']),
    cli(['council', 'report', ...target, '--json']),
    cli(['council', 'report', ...target, '--checkpoint', 'plan', '--json']),
    cli(['council', 'report', ...target, '--variant', 'embed', '--json']),
    cli(['council', 'report', ...target, '--variant', 'embed', '--json'], { ORCA_CHAT_SCRATCH_DIR: scratch }),
    cli(['council', 'list', ...at, '--json']),
  ]);

  assert.equal(show.json.agenda, DEMO_AGENDA);
  assert.deepEqual(show.json.pinnedFiles, ['docs/save-plan.md']);
  assert.deepEqual(show.json.council.brief.outOfScope, ['불러오기 기능 설계', '성능 최적화']);
  assert.equal(show.json.council.brief.userNote, '속도 얘기는 빼 주세요.');
  assert.equal(show.json.stepIndex, 5);
  assert.equal(show.json.labels.status.needs_user, '결정 필요');
  assert.equal(show.json.labels.kind.review, '문서 검토');
  assert.match(human.stdout, /직접 정하셔야 할 것/, '--json 없이 부르면 요약 문서를 그대로 보여 준다');

  // 진행 담당(스킬 · 봇)은 확인 지점마다 전체가 아니라 그 지점의 내용만 읽는다.
  const [briefPart, midPart, finalPart, badPart] = await Promise.all([
    cli(['council', 'show', ...target, '--part', 'brief']),
    cli(['council', 'show', ...target, '--part', 'midpoint', '--json']),
    cli(['council', 'show', ...target, '--part', 'final', '--json']),
    cli(['council', 'show', ...target, '--part', 'everything', '--json']),
  ]);
  // 끝난 뒤에 중간 요약을 다시 꺼내도 그 시점의 모습이어야 한다(아직 확인하던 쟁점이 '확인됨'으로 바뀌어 보이면 안 된다).
  const midEmbed = await cli(['council', 'report', ...target, '--variant', 'embed', '--checkpoint', 'midpoint', '--json'], {
    ORCA_CHAT_SCRATCH_DIR: scratch,
  });
  assert.equal(midEmbed.code, 0, midEmbed.stderr);
  const midHtml = await fs.readFile(midEmbed.json.file, 'utf8');
  assert.equal(midHtml, await fs.readFile(done.json.paths.checkpoints.midpoint.replace(/\.html$/, '.embed.html'), 'utf8'));
  assert.ok(midHtml.includes(`>${show.json.labels.status.checking}<`), '중간 요약 시점에는 확인하는 중인 쟁점이 있었다');
  assert.equal(done.json.counts.checking, 0);

  const asciiPart = await cli(['council', 'show', ...target, '--part', 'final', '--ascii']);
  assert.match(finalPart.stdout, /[가-힣]/, '읽고 옮겨 적는 출력이라 한글 그대로 낸다');
  assert.doesNotMatch(asciiPart.stdout, /[^\x00-\x7e]/, '터미널에서 한글이 깨질 때를 위한 길');
  assert.deepEqual(asciiPart.json, finalPart.json);
  const people = ['Claude Code', 'AGY', 'Codex'];
  assert.deepEqual(briefPart.json.brief.outOfScope, ['불러오기 기능 설계', '성능 최적화'], '--json을 빼도 JSON으로 나온다');
  assert.deepEqual([briefPart.json.part, briefPart.json.ready, briefPart.json.phase], ['brief', true, 'done']);
  assert.deepEqual(briefPart.json.participants.map((p: any) => p.name), people);
  assert.equal(midPart.json.midSummary.plainSummary, show.json.council.midSummary.plainSummary);
  assert.deepEqual(
    midPart.json.issues.map((item: any) => [item.id, item.status]),
    show.json.council.issues.map((item: any) => [item.id, show.json.labels.status[item.status]]),
    '상태는 화면에 쓰는 낱말로 준다'
  );
  assert.equal(finalPart.json.final.plainSummary, show.json.council.final.plainSummary);
  assert.equal(finalPart.json.final.userDecisions.length, 1);
  const supporters = finalPart.json.final.userDecisions[0].options.flatMap((option: any) => option.supporters);
  assert.ok(supporters.length > 0 && supporters.every((name: string) => people.includes(name)), `지지한 참석자는 번호가 아니라 이름으로: ${supporters}`);
  assert.equal(finalPart.json.stats.calls, 11);
  for (const part of [briefPart, midPart, finalPart]) {
    assert.equal(part.json.council, undefined);
    assert.equal(part.json.labels, undefined);
    assert.ok(part.stdout.length < show.stdout.length / 3, '전체 출력보다 훨씬 작아야 한다');
  }
  assert.equal(badPart.code, 2);
  assert.match(badPart.json.error, /--part 는 brief, midpoint, final 중 하나/);

  assert.equal(exported.json.taskCount, 2);
  assert.match(await fs.readFile(exported.json.tasksFile, 'utf8'), /^- \[ \] \[T2\] /m);

  assert.equal(report.json.file, done.json.paths.report);
  assert.equal(plan.json.file, done.json.paths.checkpoints.plan);
  assert.equal(noScratch.code, 2, '대화에 끼워 넣을 보고서는 저장할 곳이 있어야 한다');
  assert.equal(embed.code, 0, embed.stderr);
  assert.equal(path.dirname(embed.json.file), scratch);
  assert.match(embed.json.directive, /^::orca-visual\{file="council-done-[0-9a-f]{6}\.html" title="[^"{}]+"\}$/);
  assert.ok(embed.json.bytes < 512 * 1024);
  assert.ok(await exists(embed.json.file));

  assert.deepEqual(
    list.json.councils.map((item: any) => [item.sessionId, item.phase, item.running, item.userDecisions]),
    [[id, 'done', false, 1]]
  );
  assert.equal(list.json.councils[0].councilJson, done.json.paths.councilJson);
});

test('명령줄: 잘못 부르면 이유와 종료 코드로 알리고, 열리지 못한 회의는 목록에 남기지 않는다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  const start = ['council', 'start', ...at, ...LINEUP, '--kind', 'review'];

  const [noAgenda, outside, lonely, missing, unknown, noProject] = await Promise.all([
    cli([...start, '--json']),
    cli([...start, '--agenda', '검토', '--file', '../밖에 있는 파일.md', '--json']),
    cli([...start, '--agenda', '검토', '--file', 'docs/save-plan.md', '--participants', 'claude', '--json']),
    cli(['council', 'status', ...at, '--session', 'nope', '--json']),
    cli(['council', 'frob', ...at]),
    cli(['council', 'list', '--project', path.join(SANDBOX, '없는 폴더'), '--json']),
  ]);

  assert.equal(noAgenda.code, 2);
  assert.equal(noAgenda.json.usage, true);
  assert.equal(outside.code, 2);
  assert.match(outside.json.error, /밖에 있는 파일/);
  assert.equal(lonely.code, 1);
  assert.match(lonely.json.error, /2명 이상/);
  assert.equal(missing.code, 2);
  assert.deepEqual([missing.json.ok, missing.json.usage], [false, true]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /알 수 없는 명령/);
  assert.equal(unknown.stdout, '');
  assert.equal(noProject.code, 2);

  // 모델 조합과 추론 강도는 회의마다 사용자가 정한다. 없으면 시작하지 않고, 부른 쪽이 사용자에게 물어야 한다고 알린다.
  const bare = ['council', 'start', ...at, '--kind', 'review', '--agenda', '검토', '--file', 'docs/save-plan.md'];
  const [noLineup, noEffort, human, badPreset, badEffort, badSeat, otherSeat, customMissing] = await Promise.all([
    cli([...bare, '--json']),
    cli([...bare, '--lineup', 'light', '--auto-approve', '--json']),
    cli(bare),
    cli([...bare, '--lineup', 'turbo', '--effort', 'high', '--json']),
    cli([...bare, '--lineup', 'light', '--effort', 'extreme', '--json']),
    cli([...bare, '--lineup', 'light', '--effort', 'high', '--seat', 'codex', '--json']),
    cli([...bare, '--lineup', 'light', '--effort', 'high', '--participants', 'claude,agy', '--seat', 'codex=gpt-6.2-sol', '--json']),
    cli([...bare, '--lineup', 'custom', '--effort', 'high', '--seat', 'claude=opus', '--json']),
  ]);
  assert.deepEqual([noLineup.code, noLineup.json.ok, noLineup.json.needsLineup, noLineup.json.missing], [2, false, true, ['lineup', 'effort']]);
  assert.match(noLineup.json.error, /모델 조합과 추론 강도를 정해야 회의를 시작할 수 있습니다.*사용자에게 물은 뒤 --lineup <조합> --effort <강도> 를 붙여/);
  assert.deepEqual([noEffort.code, noEffort.json.needsLineup, noEffort.json.missing], [2, true, ['effort']], '하나만 골라도, 확인 없이 끝까지 가라고 해도 시작하지 않는다');
  assert.equal(human.code, 2);
  assert.match(human.stderr, /오류: 모델 조합과 추론 강도를 정해야/);
  for (const [result, pattern] of [
    [badPreset, /모델 조합을 찾지 못했습니다: turbo\. 고를 수 있는 이름: config, light, deep, custom/],
    [badEffort, /알 수 없는 추론 강도입니다: extreme/],
    [badSeat, /--seat 는 "자리=모델" 또는 "자리=모델@강도" 꼴로/],
    [otherSeat, /"codex" 자리는 이 회의에 없습니다/],
    [customMissing, /자리마다 직접 고를 때는 모든 자리의 모델이 필요합니다\. 빠진 자리: agy\(AGY\), codex\(Codex\), moderator/],
  ] as const) {
    assert.equal(result.code, 2, result.stdout);
    assert.match(result.json.error, pattern);
    assert.equal(result.json.needsLineup, undefined, '이름을 틀리게 적은 것은 사용자에게 다시 물을 일이 아니다');
  }

  const list = await cli(['council', 'list', ...at, '--json']);
  assert.deepEqual(list.json.councils, [], '모델을 정하지 않았거나 참석자가 모자라 열리지 못한 회의의 빈 세션은 남기지 않는다');
  const emptyList = await cli(['council', 'list', ...at]);
  assert.match(emptyList.stdout, /아직 회의가 없습니다/);
});

test('명령줄: 모델 조합 · 추론 강도의 선택지를 내고, 고른 대로 회의를 시작한다', async () => {
  const project = await makeProject();
  const at = ['--project', project];

  const [options, ascii, human, preview, half] = await Promise.all([
    cli(['council', 'lineup', '--json']),
    cli(['council', 'lineup', '--json', '--ascii']),
    cli(['council', 'lineup']),
    cli(['council', 'lineup', '--participants', 'agy,codex', '--moderator', 'codex', '--lineup', 'light', '--effort', 'xhigh', '--json']),
    cli(['council', 'lineup', '--lineup', 'light', '--json']),
  ]);

  assert.equal(options.code, 0, options.stderr);
  assert.deepEqual([options.json.ok, options.json.mustAsk], [true, true]);
  assert.deepEqual(Object.keys(options.json.ask), ['lineup', 'effort'], '사용자에게 물을 두 가지');
  assert.deepEqual(options.json.presets.map((preset: any) => preset.id), ['config', 'light', 'deep', 'custom']);
  assert.deepEqual(options.json.efforts.map((effort: any) => effort.id), ['low', 'medium', 'high', 'xhigh', 'max', 'config']);
  assert.deepEqual(options.json.seats.map((seat: any) => seat.seat), ['claude', 'agy', 'codex', 'moderator']);
  assert.equal(options.json.presets[1].text, 'Claude Code haiku · AGY gemini-helium · Codex gpt-6-luna · 사회자(Claude Code) haiku');
  assert.equal(options.json.configPath, path.join(DATA, 'config.json'), '조합에 들어갈 모델을 바꿀 설정 파일의 위치');
  assert.equal(options.json.resolved, undefined);
  assert.match(options.stdout, /가볍게/, '사용자에게 옮겨 물을 내용이라 한글 그대로 낸다');
  assert.match(ascii.stdout, /^[\x00-\x7e]*$/);
  assert.deepEqual(ascii.json, options.json);
  assert.match(human.stdout, /① 모델 조합 \(--lineup\)[\s\S]*light +가볍게[\s\S]*② 추론 강도 \(--effort\)/);

  // 미리 보기: 시작하지 않고, 고른 것이 자리마다 무엇이 되는지와 맞추지 못한 것을 알려 준다.
  assert.equal(preview.code, 0, preview.stderr);
  assert.deepEqual(preview.json.seats.map((seat: any) => seat.name), ['AGY', 'Codex', '사회자(Codex)']);
  assert.equal(
    preview.json.resolved.text,
    '모델 조합 가볍게 · 추론 강도 매우 높음 — AGY gemini-helium-xhigh / Codex gpt-6-luna · high / 사회자(Codex) gpt-6-luna · high'
  );
  assert.equal(preview.json.resolved.notes.length, 2, '참석자 Codex와 사회자 Codex 두 자리 모두 xhigh를 받지 않는다');
  assert.match(preview.json.resolved.notes[0], /Codex: gpt-6-luna 모델은 xhigh 강도를 받지 않아 가장 가까운 high 강도를 씁니다/);
  assert.equal(half.code, 2);
  assert.match(half.json.error, /미리 보려면 --lineup 과 --effort 를 함께/);

  const started = await cli([
    'council', 'start', ...at, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md',
    '--lineup', 'deep', '--effort', 'low', '--seat', 'claude=default', '--seat', 'moderator=haiku@max', '--seat', 'codex=@high', '--json',
  ]);
  assert.equal(started.code, 0, started.stderr);
  assert.deepEqual([started.json.lineup.preset, started.json.lineup.presetLabel, started.json.lineup.effort, started.json.lineup.effortLabel], ['deep', '깊게', 'low', '낮음']);
  assert.deepEqual(started.json.lineup.seats, [
    { name: 'Claude Code', text: '기본 모델 · low' },
    { name: 'AGY', text: 'gemini-4-neon-low' },
    { name: 'Codex', text: 'gpt-6.2-sol · high' },
    { name: '사회자(Claude Code)', text: 'haiku · max' },
  ]);
  assert.deepEqual(started.json.lineup.notes, []);
  assert.match(started.stderr, /모델 조합 깊게 · 추론 강도 낮음 — Claude Code 기본 모델 · low \/ AGY gemini-4-neon-low/, '진행 기록의 첫 줄에 남는다');

  const target = [...at, '--session', started.json.sessionId];
  const [show, briefPart, status] = await Promise.all([
    cli(['council', 'show', ...target, '--json']),
    cli(['council', 'show', ...target, '--part', 'brief', '--json']),
    cli(['council', 'status', ...target]),
  ]);
  assert.deepEqual(
    show.json.council.participants.map((p: any) => [p.agentId, p.modelOverride, p.effortOverride]),
    [['claude', '', 'low'], ['agy', 'gemini-4-neon-low', 'low'], ['codex', 'gpt-6.2-sol', 'high']]
  );
  assert.deepEqual(show.json.council.moderator, { agentId: 'claude', modelOverride: 'haiku', effortOverride: 'max' });
  assert.equal(briefPart.json.lineup.text, started.json.lineup.text, '목적서를 보여 줄 때 어떤 모델로 도는지 함께 전할 수 있다');
  assert.match(status.stdout, /모델: 모델 조합 깊게 · 추론 강도 낮음/);
});

test('명령줄: 백그라운드 실행은 바로 돌아오고, 다른 프로세스에서 기다릴 수 있다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  // 호출 하나를 1.5초로 늘려, 시작 명령이 돌아온 뒤에도 회의가 한동안 진행 중이게 한다.
  const started = await cli(
    ['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md', '--auto-approve', '--detach', '--json'],
    { AICOUNCIL_FAKE_DELAY_MS: '1500' }
  );
  assert.equal(started.code, 0, started.stderr);
  assert.equal(started.json.running, true, '회의가 끝나기 전에 돌아온다');
  assert.equal(started.json.waitingFor, 'run');
  assert.deepEqual(started.json.nextActions, ['wait', 'status', 'report', 'abort']);
  const target = [...at, '--session', started.json.sessionId];

  const [busy, list] = await Promise.all([cli(['council', 'continue', ...target, '--json']), cli(['council', 'list', ...at, '--json'])]);
  assert.equal(busy.code, 1);
  assert.equal(busy.json.busy, true, '다른 프로세스가 돌리는 회의를 또 돌릴 수 없다');
  assert.equal(list.json.councils[0].running, true);

  const mid = await cli(['council', 'wait', ...target, '--until', 'midpoint', '--timeout-sec', '90', '--json']);
  assert.equal(mid.code, 0, mid.stderr);
  assert.ok(await exists(mid.json.paths.checkpoints.midpoint), '중간 요약이 나오면 돌아온다');

  const done = await cli(['council', 'wait', ...target, '--timeout-sec', '90', '--json']);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.phase, 'done');
  assert.equal(done.json.running, false);
  assert.equal(done.json.stats.calls, 10);

  const log = await fs.readFile(done.json.paths.runLog, 'utf8');
  assert.match(log, /start 시작 — 세션/);
  assert.match(log, /멈춤 — 단계: 완료/);
  assert.ok(!(await exists(path.join(done.json.paths.sessionDir, 'run.lock'))), '끝나면 실행 잠금을 푼다');
  const leftovers = (await fs.readdir(done.json.paths.sessionDir)).filter((name) => name.startsWith('.cli-run-'));
  assert.deepEqual(leftovers, [], '실행 정보를 넘기는 임시 파일은 남기지 않는다');
});

test('명령줄: 백그라운드로 다시 쓰기 · 승인을 시킨 직후에 기다려도 옛 단계로 돌아오지 않는다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  // 스킬 · 봇은 "시작됨" 응답을 받자마자 wait를 부른다. 그 순간 상태가 아직 '확인 대기'로 읽히면
  // wait가 곧장 돌아와 옛 목적서를 새것처럼 보여 주거나, 중간 요약이 나오기도 전에 다음으로 넘어가게 된다.
  const slow = { AICOUNCIL_FAKE_DELAY_MS: '700' };
  const state = (result: CliResult) => [result.json.phase, result.json.running, result.json.waitingFor];

  const started = await cli(
    ['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md', '--detach', '--json'],
    slow
  );
  assert.equal(started.code, 0, started.stderr);
  const target = [...at, '--session', started.json.sessionId];
  const gate = await cli(['council', 'wait', ...target, '--until', 'brief', '--timeout-sec', '60', '--json']);
  assert.deepEqual(state(gate), ['awaiting_brief', false, 'brief']);
  assert.equal(gate.json.stats.calls, 1);

  const revising = await cli(['council', 'revise', ...target, '--note', '버튼 동작은 빼 주세요', '--detach', '--json'], slow);
  assert.equal(revising.code, 0, revising.stderr);
  assert.deepEqual(state(revising), ['briefing', true, 'run'], '다시 쓰기를 시킨 응답부터 "작성 중"이다');
  const gateAgain = await cli(['council', 'wait', ...target, '--until', 'brief', '--timeout-sec', '60', '--json']);
  assert.deepEqual(state(gateAgain), ['awaiting_brief', false, 'brief']);
  assert.equal(gateAgain.json.stats.calls, 2, '다시 쓴 목적서가 나온 뒤에야 돌아온다');

  const approved = await cli(['council', 'continue', ...target, '--detach', '--json'], slow);
  assert.equal(approved.code, 0, approved.stderr);
  assert.deepEqual(state(approved), ['reviewing', true, 'run'], '승인한 응답부터 "검토 중"이다');
  const mid = await cli(['council', 'wait', ...target, '--until', 'midpoint', '--timeout-sec', '60', '--json']);
  assert.equal(mid.code, 0, mid.stderr);
  assert.ok(await exists(mid.json.paths.checkpoints.midpoint), '중간 요약이 실제로 나온 뒤에 돌아온다');
  assert.ok(mid.json.stats.calls >= 6, '목적서 2번 + 각자 검토 3번 + 쟁점 정리 1번이 끝난 뒤다');

  const done = await cli(['council', 'wait', ...target, '--timeout-sec', '90', '--json']);
  assert.deepEqual(state(done), ['done', false, null]);

  // 이어받은 실행이 앞선 실행의 진행 기록을 다시 쏟아 내지 않는다.
  const log = await fs.readFile(done.json.paths.runLog, 'utf8');
  assert.equal(log.match(/사회자가 목적서를 쓰는 중입니다\./g)?.length, 1);
  assert.equal(log.match(/목적서를 승인했습니다\./g)?.length, 1);
});

test('명령줄: 기다리다 시간이 다 되면 코드 3으로 돌아오고, 다른 프로세스의 회의를 멈출 수 있다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  const started = await cli(
    ['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md', '--detach', '--json'],
    { AICOUNCIL_FAKE_DELAY_MS: '60000' }
  );
  assert.equal(started.code, 0, started.stderr);
  assert.equal(started.json.phase, 'briefing');
  const target = [...at, '--session', started.json.sessionId];

  const waited = await cli(['council', 'wait', ...target, '--until', 'brief', '--timeout-sec', '5', '--json']);
  assert.equal(waited.code, 3);
  assert.equal(waited.json.timedOut, true);
  assert.equal(waited.json.running, true, '시간이 다 돼도 회의는 계속 진행 중이다');

  const aborted = await cli(['council', 'abort', ...target, '--json']);
  assert.equal(aborted.code, 0, aborted.stderr);
  assert.equal(aborted.json.aborted, true);
  assert.equal(aborted.json.running, false, '멈춘 것을 확인하고 돌아온다');
  assert.equal(aborted.json.phase, 'aborted');
  assert.ok(!(await exists(path.join(aborted.json.paths.sessionDir, 'run.lock'))));

  const again = await cli(['council', 'abort', ...target, '--json']);
  assert.equal(again.json.aborted, false, '이미 멈춘 회의는 다시 멈출 것이 없다');
});

test('명령줄: --hold 는 결과를 먼저 내고, 회의가 멈출 때까지 끝나지 않고 남는다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  // 명령이 끝날 때 딸린 프로그램까지 끝내는 실행 도구에서는 떼어 놓은 프로세스가 살아남지 못한다.
  // 그런 곳에서는 이 명령 자체가 회의를 돌리며 남아 있어야 하고, 부른 쪽은 처음 결과만 읽고 wait로 넘어간다.
  const slow = { AICOUNCIL_FAKE_DELAY_MS: '1500' };
  const state = (json: any) => [json.phase, json.running, json.waitingFor];

  const start = cliHeld(
    ['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md', '--hold', '--json'],
    slow
  );
  const started = await start.first;
  assert.ok(started, start.output().stderr);
  assert.equal(start.isRunning(), true, '결과를 낸 뒤에도 명령은 끝나지 않는다');
  assert.deepEqual(state(started), ['briefing', true, 'run'], '--detach 와 같은 꼴의 결과를 준다');
  const target = [...at, '--session', started.sessionId];

  const gate = await cli(['council', 'wait', ...target, '--until', 'brief', '--timeout-sec', '60', '--json']);
  assert.deepEqual(state(gate.json), ['awaiting_brief', false, 'brief']);
  assert.equal(await start.exited, 0, '회의가 확인을 기다리며 멈추면 명령도 끝난다');
  assert.doesNotThrow(() => JSON.parse(start.output().stdout), '표준 출력에는 결과가 한 번만 나간다');
  assert.match(start.output().stderr, /이 명령은 여기서 끝납니다 — 단계: 목적서 확인 대기/);

  const resume = cliHeld(['council', 'continue', ...target, '--hold', '--json'], slow);
  const resumed = await resume.first;
  assert.ok(resumed, resume.output().stderr);
  assert.deepEqual(state(resumed), ['reviewing', true, 'run']);
  const done = await cli(['council', 'wait', ...target, '--timeout-sec', '90', '--json']);
  assert.deepEqual(state(done.json), ['done', false, null]);
  assert.equal(done.json.runnerLost, undefined);
  assert.equal(await resume.exited, 0);
});

test('명령줄: 회의를 돌리던 프로그램이 사라지면 runnerLost 로 알리고, 다시 띄울 명령을 알려 준다', async () => {
  const project = await makeProject();
  const at = ['--project', project];
  const stuck = { AICOUNCIL_FAKE_DELAY_MS: '60000' };
  const startArgs = ['council', 'start', ...at, ...LINEUP, '--kind', 'review', '--agenda', DEMO_AGENDA, '--file', 'docs/save-plan.md', '--json'];

  // 1. 목적서를 쓰는 도중에 사라짐 — 이어서 할 목적서가 없으므로 시작 명령을 다시 쳐야 한다.
  const early = cliHeld([...startArgs, '--hold'], stuck);
  const earlyStart = await early.first;
  assert.ok(earlyStart, early.output().stderr);
  early.child.kill();
  await early.exited;
  const earlyLost = await cli(['council', 'wait', ...at, '--session', earlyStart.sessionId, '--until', 'brief', '--timeout-sec', '30', '--json']);
  assert.equal(earlyLost.json.phase, 'error', '고장으로 오래 기다리게 두지 않고 바로 알린다');
  assert.equal(earlyLost.json.runnerLost, true);
  assert.match(earlyLost.json.hint, /--detach 대신 --hold/);
  assert.match(earlyLost.json.hint, /council start/);

  // 2. 승인한 뒤에 사라짐 — 같은 목적서로 이어서 진행하는 명령을 알려 주고, 그 명령으로 끝까지 간다.
  const started = await cli(startArgs);
  assert.equal(started.json.phase, 'awaiting_brief', started.stderr);
  const target = [...at, '--session', started.json.sessionId];
  const late = cliHeld(['council', 'continue', ...target, '--hold', '--json'], stuck);
  assert.ok(await late.first, late.output().stderr);
  late.child.kill();
  await late.exited;
  const lateLost = await cli(['council', 'status', ...target, '--json']);
  assert.equal(lateLost.json.runnerLost, true);
  assert.ok(lateLost.json.hint.includes(`council continue --session "${started.json.sessionId}" --hold`));
  assert.deepEqual(lateLost.json.nextActions, ['continue', 'report']);

  const retried = await cli(['council', 'continue', ...target, '--json']);
  assert.equal(retried.code, 0, retried.stderr);
  assert.equal(retried.json.phase, 'done');
  assert.equal(retried.json.runnerLost, undefined, '다시 돌려 끝난 회의에는 표시가 남지 않는다');
});

test('기록 폴더: 새로 만들 때만 Git에서 빼는 표시를 넣고, 이미 있던 폴더는 건드리지 않는다', async () => {
  const fresh = await makeProject();
  const root = await ensureCouncilRoot(fresh);
  assert.equal(root, path.join(fresh, '.ai-council'));
  assert.equal(await fs.readFile(path.join(root, '.gitignore'), 'utf8'), '*\n');
  await fs.writeFile(path.join(root, '.gitignore'), '# 사용자가 고친 내용\n', 'utf8');
  await ensureCouncilRoot(fresh);
  assert.equal(await fs.readFile(path.join(root, '.gitignore'), 'utf8'), '# 사용자가 고친 내용\n', '다시 불러도 덮어쓰지 않는다');

  // 기록을 Git으로 함께 관리하던 프로젝트일 수 있다.
  const existing = await makeProject();
  await fs.mkdir(path.join(existing, '.ai-council'));
  await ensureCouncilRoot(existing);
  assert.equal(await exists(path.join(existing, '.ai-council', '.gitignore')), false);
});
