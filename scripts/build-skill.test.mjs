// 스킬 폴더에 넣어 둔 회의 도구(scripts/build-skill.mjs 가 묶은 파일)가 약속을 지키는지 본다.
//  - 커밋해 둔 파일이 지금 소스와 같은가. 소스만 고치고 다시 묶지 않으면 낡은 도구가 배포된다.
//  - 스킬 폴더만 복사된 곳에서 혼자 도는가. 받는 사람에게는 저장소도 node_modules 도 없다.
// 회의의 동작 자체는 server/cli.test.ts 가 같은 소스로 본다. 여기서는 묶음이라서 달라지는 것만 본다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { BUNDLE_PATH, bundleSkillCli, readCommittedBundle } from './build-skill.mjs';

const SKILL_SOURCE = path.dirname(path.dirname(BUNDLE_PATH));

/** 폴더 안의 파일을 `/` 로 이은 상대 경로로 늘어놓는다. */
function listFiles(dir, prefix = '') {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]))
    .sort();
}

test('묶음: 커밋해 둔 파일이 지금 소스와 같고, Node 기본 기능만 불러온다', async () => {
  const committed = readCommittedBundle();
  assert.ok(committed, `${BUNDLE_PATH} 이 없습니다. "npm run build:skill" 로 만들어 주세요.`);
  const fresh = await bundleSkillCli();
  // 통째로 비교하면 다를 때 수십만 자가 쏟아진다. 같은지만 본다.
  assert.ok(
    committed === fresh.text,
    '회의 도구의 소스(server/ · shared/)를 고친 뒤 다시 묶지 않았습니다. "npm run build:skill" 을 실행하고 결과를 함께 커밋해 주세요.'
  );
  // 스킬 폴더에는 node_modules 가 없다. 바깥 패키지를 하나라도 불러오면 받는 사람의 컴퓨터에서 시작도 못 한다.
  assert.ok(fresh.imports.length > 0);
  for (const name of fresh.imports) assert.ok(isBuiltin(name), `묶음이 Node 기본 기능이 아닌 모듈을 불러옵니다: ${name}`);
});

test('스킬 폴더: 글과 회의 도구, 두 파일이 전부다', () => {
  // 폴더를 통째로 복사해 가는 설치 도구가 많다. 시험용 파일이나 설정이 섞여 있으면 그대로 퍼진다.
  assert.deepEqual(listFiles(SKILL_SOURCE), ['SKILL.md', 'scripts/aicouncil.mjs']);
});

test('묶음: 스킬 폴더만 복사된 곳에서 돌고, 설정은 홈 폴더 아래에 둔다', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-bundle-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // 빈칸과 한글이 든 경로에서도 되는지 함께 본다.
  const skillDir = path.join(root, '에이전트 폴더', 'skills', 'ai-council');
  fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
  for (const file of ['SKILL.md', path.join('scripts', 'aicouncil.mjs')]) fs.copyFileSync(path.join(SKILL_SOURCE, file), path.join(skillDir, file));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);

  const cli = path.join(skillDir, 'scripts', 'aicouncil.mjs');
  const run = (args, extraEnv = {}) => {
    // 진짜 홈 폴더에 설정을 만들지 않도록 홈을 임시 폴더로 돌린다.
    const env = { ...process.env, HOME: home, USERPROFILE: home, ORCA_CHAT_SCRATCH_DIR: '', ...extraEnv };
    if (!('AICOUNCIL_DATA_DIR' in extraEnv)) delete env.AICOUNCIL_DATA_DIR;
    return spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env, windowsHide: true, timeout: 60_000 });
  };

  const help = run(['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /council start/);

  // 상태 코드는 이 컴퓨터에 AI 도구가 몇 개 있느냐에 따라 0 또는 1이다. 여기서 보는 것은 도구가 돌았는가다.
  const doctor = run(['doctor', '--json']);
  const info = JSON.parse(doctor.stdout);
  assert.equal(typeof info.ok, 'boolean');
  assert.equal(info.agents.length, 3);
  // 저장소가 없는 곳이므로 설정을 저장소 폴더에 둘 수 없다. 스킬 폴더에 두면 스킬을 새로 받을 때 지워진다.
  const configPath = path.join(home, '.aicouncil', 'config.json');
  assert.equal(path.resolve(info.configPath), configPath);
  assert.ok(fs.existsSync(configPath), '처음 점검할 때 설정 파일이 만들어진다');
  assert.deepEqual(listFiles(skillDir), ['SKILL.md', 'scripts/aicouncil.mjs'], '스킬 폴더에는 아무것도 새로 생기지 않아야 한다');

  // 화면이 있는 앱과 같은 설정을 쓰게 하거나 시험용 설정을 쓸 때는 환경 변수로 자리를 바꾼다.
  const custom = path.join(root, 'custom data');
  const moved = JSON.parse(run(['doctor', '--json'], { AICOUNCIL_DATA_DIR: custom }).stdout);
  assert.equal(path.resolve(moved.configPath), path.join(custom, 'config.json'));

  // 프로젝트의 회의 기록을 다루는 명령도 돈다.
  const list = run(['council', 'list', '--project', root, '--json']);
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(JSON.parse(list.stdout).councils, []);
  // 실패도 JSON과 상태 코드로 알려 준다(에이전트는 이 둘에 기대어 움직인다). 없는 회의를 찾는 것은 '명령을 잘못 씀'(2)이다.
  const missing = run(['council', 'status', '--session', '20260101-000000_council-0000', '--project', root, '--json']);
  assert.equal(missing.status, 2, missing.stderr);
  assert.equal(JSON.parse(missing.stdout).ok, false);
});
