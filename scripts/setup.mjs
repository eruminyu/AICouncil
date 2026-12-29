#!/usr/bin/env node
// 저장소를 받은 뒤 한 번에 쓸 수 있는 상태로 만든다: 의존성 → 빌드 → 스킬 설치 → 점검.
// 스킬만 쓸 사람은 --skill-only 로 앞의 두 단계를 건너뛴다. 묶어 둔 회의 도구(skills/ai-council/scripts/aicouncil.mjs)를
// 스킬 폴더에 복사하는 것이 전부라서 몇 초면 끝나고, 받은 저장소가 없어져도 스킬은 계속 동작한다.
//
// 사람보다 에이전트가 돌리는 경우를 먼저 생각했다("이 저장소 받아서 설치해 줘"). 그래서
//  - 이 파일은 Node 기본 기능만 쓴다. 의존성을 받기 전에 실행되기 때문이다.
//  - 다시 돌려도 안전하다. 끝난 단계는 건너뛰거나 같은 결과를 낸다.
//  - 마지막에 무엇이 됐고 무엇이 모자란지를 한 덩어리로 알려 준다. 에이전트가 그대로 사용자에게 전할 수 있게.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CLI_PATH, REPO_ROOT, describeInstall, installSkill, optionsFromArgs, printJson, slash, uninstallSkill } from './install-skill.mjs';

const MIN_NODE_MAJOR = 20;
// 묶은 회의 도구가 설정을 두는 홈 아래 폴더 이름(server/config.ts 의 STANDALONE_DATA_DIR_NAME 과 같아야 한다. 테스트가 맞춰 본다).
const STANDALONE_DATA_DIR = '.aicouncil';
const OWN_FLAGS = ['--skip-deps', '--skip-build'];

function usage() {
  return [
    'AICouncil 설치 — 의존성 설치, 빌드, AI 회의 스킬 설치, 점검을 한 번에 합니다.',
    '',
    '사용법',
    '  npm run setup                     (이 저장소 폴더에서)',
    '  npm run setup -- [선택 항목]',
    '  node scripts/setup.mjs --json     (결과를 JSON으로 받을 때는 node로 직접 실행)',
    '',
    '선택 항목',
    '  --skill-only         스킬만 설치합니다. 의존성 설치와 빌드 없이, 묶어 둔 회의 도구를 스킬 폴더에 복사합니다.',
    '                       몇 초면 끝나고 받은 저장소 없이도 동작합니다. 화면이 있는 앱과 Orca 사이드바 패널에는 전체 설치가 필요합니다.',
    '  --skip-deps          의존성 설치를 건너뜁니다.',
    '  --skip-build         빌드를 건너뜁니다.',
    '  --agents <목록>      스킬을 맞춰 놓을 에이전트. auto(기본) | all | none | claude,codex,agy',
    '  --also <폴더>        다른 에이전트의 스킬 폴더에도 놓습니다(여러 번 쓸 수 있음).',
    '  --copy               연결 대신 복사본을 둡니다.',
    '  --force              같은 이름의 남의 스킬이 있어도 덮어씁니다.',
    '  --dry-run            무엇을 할지만 보여 줍니다.',
    '  --json               결과를 JSON 한 덩어리로 출력합니다(진행 상황은 표준 오류로).',
    '  --uninstall          놓았던 스킬과 연결만 지웁니다(받은 저장소와 의존성은 그대로 둡니다).',
  ].join('\n');
}

class StepError extends Error {
  constructor(step, message) {
    super(message);
    this.step = step;
  }
}

/**
 * 의존성을 다시 받아야 하는지. npm은 설치를 마치면 node_modules/.package-lock.json 을 남기므로,
 * 저장소의 잠금 파일이 그보다 새것이면(저장소를 새로 받아 왔으면) 다시 받는다.
 */
function depsState() {
  if (!fs.existsSync(path.join(REPO_ROOT, 'node_modules'))) return 'missing';
  const installed = path.join(REPO_ROOT, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(installed)) return 'stale';
  try {
    return fs.statSync(path.join(REPO_ROOT, 'package-lock.json')).mtimeMs > fs.statSync(installed).mtimeMs ? 'stale' : 'fresh';
  } catch {
    return 'fresh';
  }
}

function main(argv) {
  const own = new Set(argv.filter((arg) => OWN_FLAGS.includes(arg)));
  const options = optionsFromArgs(argv.filter((arg) => !OWN_FLAGS.includes(arg)));
  if (options.help) {
    console.log(usage());
    return 0;
  }
  const { json, dryRun, skillOnly } = options;
  // --json 이면 표준 출력에는 결과 JSON만 나가야 하므로, 진행 상황과 npm의 출력은 표준 오류로 돌린다.
  const note = (text) => (json ? process.stderr : process.stdout).write(`${text}\n`);
  const run = (step, command) => {
    note(`\n▶ ${step}: ${command}`);
    if (dryRun) return;
    const result = spawnSync(command, { cwd: REPO_ROOT, shell: true, stdio: json ? ['ignore', 2, 2] : 'inherit' });
    if (result.status !== 0) {
      throw new StepError(step, `"${command}" 이 실패했습니다(상태 코드 ${result.status ?? '없음'}). 위에 나온 오류를 확인해 주세요.`);
    }
  };

  if (options.uninstall) {
    const result = uninstallSkill(options);
    if (json) printJson(result);
    else {
      for (const item of result.removed) note(`지웠습니다: ${item}`);
      for (const item of result.kept) note(`건드리지 않았습니다(AICouncil이 놓은 것이 아님): ${item}`);
      if (result.removed.length === 0 && result.kept.length === 0) note('설치된 스킬이 없습니다.');
      note(`받아 둔 저장소(${slash(REPO_ROOT)})는 그대로 있습니다. 필요 없으면 폴더를 직접 지우세요.`);
      if (result.mode === 'skill-only') {
        note(`회의 설정이 든 폴더(${slash(path.join(path.resolve(options.home ?? os.homedir()), STANDALONE_DATA_DIR))})도 그대로 있습니다.`);
      }
    }
    return 0;
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (major < MIN_NODE_MAJOR) {
    throw new StepError('node', `Node.js ${MIN_NODE_MAJOR} 이상이 필요합니다(지금: ${process.version}). https://nodejs.org 에서 새 버전을 설치한 뒤 다시 실행해 주세요.`);
  }

  const steps = {};

  // 1. 의존성
  const state = depsState();
  if (skillOnly) {
    // 묶어 둔 회의 도구는 Node 기본 기능만 쓴다. 받을 의존성도 빌드할 것도 없다.
    steps.deps = 'not-needed';
    note('▶ 의존성 · 빌드: 스킬만 설치하므로 건너뜁니다.');
  } else if (own.has('--skip-deps')) steps.deps = 'skipped';
  else if (state === 'fresh') {
    steps.deps = 'up-to-date';
    note('▶ 의존성: 이미 최신입니다.');
  } else {
    // 언제나 잠금 파일 그대로 받는다(npm ci). npm install 은 잠금 파일을 고쳐 쓸 수 있어서,
    // 받아 온 저장소에 손댄 흔적이 남고 다음에 새 판을 받을 때(git pull) 충돌이 난다.
    run('의존성 설치', 'npm ci --no-audit --no-fund');
    steps.deps = state === 'missing' ? 'installed' : 'updated';
  }

  // 2. 빌드
  if (skillOnly) steps.build = 'not-needed';
  else if (own.has('--skip-build')) steps.build = 'skipped';
  else {
    run('빌드', 'npm run build');
    steps.build = 'built';
  }

  // 3. 스킬
  let skill = null;
  if (!skillOnly && dryRun && !fs.existsSync(CLI_PATH)) {
    note('▶ 스킬 설치: 빌드가 끝난 뒤에 합니다(미리 보기에서는 건너뜁니다).');
  } else {
    note('\n▶ 스킬 설치');
    skill = installSkill(options);
    for (const line of describeInstall(skill).slice(0, -1)) note(line);
  }

  // 4. 점검 — 처음 실행이면 여기서 설정 파일이 만들어지고, 이 컴퓨터에 설치된 AI 도구만 켜진다.
  // 스킬만 설치했으면 방금 스킬 폴더에 놓은 도구로 점검한다. 사용자가 실제로 쓰게 될 파일이 도는지를 봐야 하기 때문이다.
  const cliPath = skillOnly ? (skill?.cli ?? null) : CLI_PATH;
  let doctor = null;
  if (!dryRun && cliPath && fs.existsSync(cliPath)) {
    const env = { ...process.env };
    if (skillOnly && options.home) {
      // 시험용으로 홈을 바꿔 준 경우다. 묶은 도구는 설정을 홈 폴더 아래에 두므로, 점검이 진짜 홈에 설정을 만들지 않게 같은 홈을 보게 한다.
      const fakeHome = path.resolve(options.home);
      env.HOME = fakeHome;
      env.USERPROFILE = fakeHome;
      delete env.AICOUNCIL_DATA_DIR;
    }
    const out = spawnSync(process.execPath, [cliPath, 'doctor', '--json'], { cwd: skillOnly ? path.dirname(cliPath) : REPO_ROOT, encoding: 'utf8', env });
    try {
      doctor = JSON.parse(out.stdout);
    } catch {
      doctor = null;
    }
  }

  const tools = (doctor?.agents ?? []).map((agent) => ({
    id: agent.id,
    name: agent.name,
    usable: Boolean(agent.installed && agent.enabled),
    reason: !agent.installed ? '설치되지 않음' : !agent.enabled ? '설정에서 꺼져 있음' : '',
  }));
  const usable = tools.filter((tool) => tool.usable);
  const ready = doctor?.ok === true;
  const command = cliPath ? `node "${slash(cliPath)}"` : null;
  const configPath = doctor?.configPath ? slash(doctor.configPath) : null;

  const next = [];
  if (dryRun) next.push('미리 보기였습니다. 실제로 설치하려면 --dry-run 을 빼고 다시 실행하세요.');
  else if (skillOnly && !doctor) {
    next.push(`회의 도구가 실행되지 않았습니다. ${command} doctor 를 직접 실행해 오류를 확인해 주세요.`);
  } else if (ready) {
    next.push('에이전트에서 새 대화를 열고 "회의 열어 줘"처럼 말하면 됩니다. 스킬은 새로 여는 대화부터 읽힙니다.');
    next.push('Codex처럼 스킬을 이름으로만 보여 주는 에이전트에서는 "ai-council 스킬로 회의 열어 줘"처럼 이름을 넣으면 확실합니다.');
  } else {
    next.push(
      `회의를 열려면 AI 명령줄 도구(Claude Code · AGY · Codex)가 2개 이상 설치되고 로그인되어 있어야 합니다. 지금 쓸 수 있는 것: ${
        usable.length > 0 ? usable.map((tool) => tool.name).join(', ') : '없음'
      }.`
    );
    next.push(`도구를 설치 · 로그인한 뒤 ${command} doctor 로 다시 확인하세요.`);
  }
  if (skillOnly && !dryRun) {
    if (configPath) next.push(`참석자 · 모델 · 사회자 같은 회의 설정은 ${configPath} 에 있습니다(화면 없이 쓰는 방식이라 이 파일을 직접 고칩니다).`);
    // 개발 중인 저장소에서 돌렸을 수도 있으므로 "지우세요"라고 하지 않는다.
    next.push(`스킬은 이 폴더(${slash(REPO_ROOT)}) 없이도 동작합니다. 설치하려고 임시로 받은 폴더라면 지워도 됩니다.`);
  }

  const summary = {
    ok: true,
    ready,
    dryRun,
    // repo: 이 저장소에서 빌드한 도구를 쓴다 · skill-only: 스킬 폴더에 복사한 도구를 쓴다(이 저장소가 없어도 된다)
    mode: skillOnly ? 'skill-only' : 'repo',
    home: slash(REPO_ROOT),
    command,
    steps,
    skill,
    aiTools: tools,
    // 회의 안에서 사회를 보는 AI. 설정의 기본값을 쓸 수 없으면 첫 참석자가 맡으므로, 실제로 맡을 쪽을 알려 준다.
    moderator: doctor?.moderatorActual ?? null,
    configPath,
    next,
  };

  if (json) {
    printJson(summary);
    return 0;
  }
  note('\n── 설치 요약 ──');
  if (skillOnly) {
    if (skill) note(`스킬 폴더: ${skill.skill.path}`);
  } else note(`AICouncil 폴더: ${summary.home}`);
  if (command) note(`회의 도구: ${command}`);
  if (tools.length > 0) {
    note(`AI 도구: ${tools.map((tool) => `${tool.usable ? '✓' : '✗'} ${tool.name}${tool.reason ? `(${tool.reason})` : ''}`).join(' · ')}`);
  }
  const moderatorName = tools.find((tool) => tool.id === summary.moderator)?.name;
  if (ready && moderatorName) note(`회의 안의 사회자: ${moderatorName} (설정에서 바꿀 수 있습니다)`);
  note(dryRun ? '' : ready ? '회의를 열 수 있습니다.' : '스킬은 놓였지만 아직 회의를 열 수 없습니다.');
  for (const line of next) note(`→ ${line}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  const step = err instanceof StepError ? err.step : undefined;
  if (process.argv.includes('--json')) printJson({ ok: false, step, error: message });
  else console.error(`\n설치를 끝내지 못했습니다${step ? ` (${step})` : ''}: ${message}`);
  process.exitCode = 1;
}
