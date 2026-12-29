// 스킬 설치 스크립트의 약속을 지키는지 본다.
// 진짜 홈 폴더를 건드리지 않도록, 매번 임시 폴더를 "홈"과 "저장소"로 삼는다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { BUNDLE_PATH, REPO_ROOT, SKILL_NAME, TEMPLATE_PATH, installSkill, renderSkill, slash, uninstallSkill } from './install-skill.mjs';

const MARKER = '.installed-by-aicouncil.json';
const template = fs.readFileSync(TEMPLATE_PATH, 'utf8').replace(/\r\n/g, '\n');

/** 임시 홈과, 받아서 빌드까지 끝난 것처럼 보이는 임시 저장소를 만든다. */
function sandbox(t, agentDirs = ['.claude', '.codex', '.gemini/config']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-skill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo with space');
  for (const dir of agentDirs) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.mkdirSync(path.join(repo, 'dist', 'server', 'server'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'dist', 'server', 'server', 'cli.js'), '// 가짜 도구\n');
  // 저장소에 들어 있는 묶은 회의 도구. 스킬만 설치할 때 이 파일을 복사해 간다.
  const bundle = path.join(repo, 'skills', SKILL_NAME, 'scripts', 'aicouncil.mjs');
  fs.mkdirSync(path.dirname(bundle), { recursive: true });
  fs.writeFileSync(bundle, '// 가짜 묶음 1\n');
  const at = (...parts) => path.join(home, ...parts);
  const install = (extra = {}) => installSkill({ home, repoRoot: repo, ...extra });
  return { root, home, repo, bundle, at, install, shared: at('.agents', 'skills', SKILL_NAME) };
}

/** 폴더만 복사해 가는 설치 도구가 놓고 간 모습: 설치 전 원본 글과 묶은 회의 도구. */
function rawCopy(dir) {
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), template);
  fs.writeFileSync(path.join(dir, 'scripts', 'aicouncil.mjs'), '// 다른 도구가 복사해 온 묶음\n');
}

const isLink = (target) => fs.lstatSync(target).isSymbolicLink();
const read = (target) => fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8');
const readMarker = (target) => JSON.parse(fs.readFileSync(path.join(target, MARKER), 'utf8'));
const agentOf = (result, id) => result.agents.find((agent) => agent.id === id);

test('스킬 원본: 폴더만 복사해 가도 쓸 수 있게 되어 있다', () => {
  assert.match(template, /^---\nname: ai-council\ndescription: /, '이름과 설명이 맨 위에 있어야 에이전트가 스킬로 알아본다');
  assert.ok(template.includes('<!-- aicouncil:setup:start -->') && template.includes('<!-- aicouncil:setup:end -->'));
  // 회의 도구가 같은 폴더에 들어 있고, 글은 그 파일을 "이 글이 있는 폴더" 기준으로 가리킨다.
  assert.ok(fs.existsSync(BUNDLE_PATH), '묶은 회의 도구가 스킬 폴더에 있어야 한다');
  assert.ok(template.includes('이 `SKILL.md` 가 있는 폴더'), '경로 자리를 무엇으로 채우는지 알려 줘야 한다');
  // 명령은 모두 같은 꼴로 시작해야 설치할 때 한 번에 채워진다.
  const commands = template.split('\n').filter((line) => /aicouncil\.mjs" (council|doctor|--help|<명령>)/.test(line));
  assert.ok(commands.length >= 10);
  for (const line of commands) assert.ok(line.includes('node "<스킬 폴더>/scripts/aicouncil.mjs"'), line);
  // 받는 사람에게는 저장소가 없다. 저장소 안의 경로를 가리키면 안 된다.
  assert.ok(!template.includes('<AICouncil 폴더>') && !template.includes('dist/server'));
  // 스킬이 망가졌을 때 다시 받을 곳
  assert.ok(template.includes('https://github.com/eruminyu/AICouncil'));
});

test('스킬 글 만들기: 안내 블록을 떼고 회의 도구의 경로를 모두 채운다', () => {
  const body = renderSkill(template, 'C:\\Users\\someone\\My $Tools\\AICouncil\\dist\\server\\server\\cli.js');
  assert.ok(!body.includes('aicouncil:setup'), '안내 블록이 남으면 안 된다');
  assert.ok(!body.includes('먼저 확인 — 명령의 경로'));
  assert.ok(!body.includes('<스킬 폴더>'), '채우지 못한 자리가 남으면 안 된다');
  // 경로에 든 `$` 가 치환 기호로 읽히면 안 된다.
  assert.ok(body.includes('node "C:/Users/someone/My $Tools/AICouncil/dist/server/server/cli.js" council start'));
  assert.match(body, /^---\nname: ai-council\n/);
  // 설치된 판에도 다시 받을 곳은 남아 있어야 한다(스킬이 망가졌을 때).
  assert.ok(body.includes('https://github.com/eruminyu/AICouncil'));
  assert.ok(body.includes('## 명령'));
  // 체크아웃 설정에 따라 원본이 CRLF로 풀려 있어도 결과는 같다.
  assert.equal(renderSkill(template.replace(/\n/g, '\r\n'), 'C:\\Users\\someone\\My $Tools\\AICouncil\\dist\\server\\server\\cli.js'), body);
  // 원본에 다른 모양의 경로 자리가 생기면 설치된 글에 채워지지 않은 채 남는다. 그런 글은 내보내지 않는다.
  assert.throws(() => renderSkill(`${template}\n\`<스킬 폴더>/README.md\` 참고\n`, 'C:\\x\\cli.js'), /채우지 못한 경로 자리/);
});

test('설치: 공용 폴더에 한 벌을 두고, 에이전트가 읽는 곳마다 연결을 건다', (t) => {
  const box = sandbox(t);
  const result = box.install();

  assert.equal(result.ok, true);
  assert.equal(result.mode, 'repo');
  assert.equal(result.skill.changed, true);
  const body = read(box.shared);
  assert.ok(!body.includes('<스킬 폴더>'));
  assert.ok(body.includes(`node "${slash(box.repo)}/dist/server/server/cli.js"`));
  // 저장소에서 빌드한 도구를 가리키므로, 스킬 폴더에 도구를 따로 복사해 두지 않는다(두 벌이면 한쪽이 낡는다).
  assert.ok(!fs.existsSync(path.join(box.shared, 'scripts')));

  // Claude Code는 자기 폴더만 읽고, Antigravity의 앱 · IDE도 자기 폴더만 읽는다.
  for (const place of [box.at('.claude', 'skills', SKILL_NAME), box.at('.gemini', 'config', 'skills', SKILL_NAME)]) {
    assert.ok(isLink(place), `${place} 는 복사본이 아니라 연결이어야 한다`);
    assert.equal(read(place), body);
  }
  // Codex는 공용 폴더를 직접 읽으므로 자기 폴더에는 아무것도 만들지 않는다.
  assert.ok(!fs.existsSync(box.at('.codex', 'skills')));

  assert.deepEqual(
    result.agents.map((agent) => [agent.id, agent.status, agent.how]),
    [
      ['claude', 'ready', 'link'],
      ['codex', 'ready', 'native'],
      ['agy', 'ready', 'link'],
    ]
  );
  const marker = readMarker(box.shared);
  assert.equal(marker.placements.length, 2);
  assert.equal(marker.mode, 'repo');
});

test('설치: 이 컴퓨터에 없는 에이전트의 폴더는 만들지 않는다', (t) => {
  const box = sandbox(t, ['.codex']);
  const result = box.install();

  assert.ok(fs.existsSync(path.join(box.shared, 'SKILL.md')));
  assert.ok(!fs.existsSync(box.at('.claude')));
  assert.ok(!fs.existsSync(box.at('.gemini')));
  assert.equal(agentOf(result, 'claude').status, 'skipped');
  assert.equal(agentOf(result, 'codex').status, 'ready');
  assert.equal(agentOf(result, 'agy').status, 'skipped');

  // 이름을 대서 시키면 감지되지 않았어도 놓는다.
  const forced = box.install({ agents: 'claude' });
  assert.equal(agentOf(forced, 'claude').status, 'ready');
  assert.ok(isLink(box.at('.claude', 'skills', SKILL_NAME)));
  assert.equal(agentOf(forced, 'codex').status, 'skipped');
  assert.throws(() => box.install({ agents: 'claude,gpt' }), /모르는 이름/);
});

test('설치: Gemini CLI만 쓰는 사람(~/.gemini 만 있음)을 Antigravity로 보지 않는다', (t) => {
  const box = sandbox(t, ['.gemini']);
  const result = box.install();
  assert.equal(agentOf(result, 'agy').status, 'skipped');
  assert.ok(!fs.existsSync(box.at('.gemini', 'config')));
});

test('설치: 스킬 폴더만 복사해 간 설치 전 원본은 최신으로 바꿔 놓는다', (t) => {
  const box = sandbox(t);
  // Codex의 스킬 설치 기능이 저장소에서 스킬 폴더만 받아 온 상태
  const strayDir = box.at('.codex', 'skills', SKILL_NAME);
  rawCopy(strayDir);
  // 공용 폴더에도 다른 설치 도구가 원본을 놓고 갔다
  rawCopy(box.shared);

  const result = box.install();

  assert.ok(!read(box.shared).includes('<스킬 폴더>'));
  assert.ok(!fs.existsSync(path.join(box.shared, 'scripts')), '이제 글이 가리키지 않는 도구를 낡은 채로 남기지 않는다');
  assert.ok(isLink(strayDir), '낡은 사본이 남으면 에이전트가 그쪽을 읽을 수 있다');
  assert.equal(read(strayDir), read(box.shared));
  assert.match(agentOf(result, 'codex').note, /최신으로 맞췄습니다/);
});

test('설치: 같은 이름의 남의 스킬은 덮어쓰지 않는다', (t) => {
  const box = sandbox(t);
  const foreign = '---\nname: ai-council\ndescription: 다른 사람이 만든 스킬\n---\n';

  // 한 에이전트의 폴더에 남의 스킬이 있으면 그 에이전트만 막히고, 나머지는 설치된다.
  const claudePlace = box.at('.claude', 'skills', SKILL_NAME);
  fs.mkdirSync(claudePlace, { recursive: true });
  fs.writeFileSync(path.join(claudePlace, 'SKILL.md'), foreign);
  const result = box.install();
  assert.equal(agentOf(result, 'claude').status, 'blocked');
  assert.equal(read(claudePlace), foreign);
  assert.equal(agentOf(result, 'agy').status, 'ready');

  // --force 는 그 자리의 글을 우리 것으로 바꾼다.
  const forced = box.install({ force: true });
  assert.equal(agentOf(forced, 'claude').status, 'ready');
  assert.equal(read(claudePlace), read(box.shared));
});

test('설치: 공용 폴더에 남의 스킬이 있으면 멈춘다', (t) => {
  const box = sandbox(t);
  const foreign = '---\nname: ai-council\ndescription: 다른 사람이 만든 스킬\n---\n';
  fs.mkdirSync(box.shared, { recursive: true });
  fs.writeFileSync(path.join(box.shared, 'SKILL.md'), foreign);

  assert.throws(() => box.install(), /AICouncil이 놓은 것이 아닙니다/);
  assert.throws(() => box.install({ skillOnly: true }), /AICouncil이 놓은 것이 아닙니다/);
  assert.equal(read(box.shared), foreign);
  assert.ok(!fs.existsSync(path.join(box.shared, 'scripts')));
  assert.ok(!fs.existsSync(box.at('.claude', 'skills', SKILL_NAME)));

  box.install({ force: true });
  assert.ok(read(box.shared).includes('# AI 회의'));
});

test('설치: 다시 실행해도 같은 상태다', (t) => {
  const box = sandbox(t);
  box.install();
  const before = read(box.shared);
  const again = box.install();

  assert.equal(again.skill.changed, false);
  assert.deepEqual(again.warnings, []);
  assert.equal(read(box.shared), before);
  assert.ok(isLink(box.at('.claude', 'skills', SKILL_NAME)));
  assert.deepEqual(
    again.agents.map((agent) => agent.status),
    ['ready', 'ready', 'ready']
  );
});

test('설치: 저장소를 옮기고 다시 실행하면 새 위치로 바뀐다', (t) => {
  const box = sandbox(t);
  box.install();
  const moved = path.join(path.dirname(box.repo), 'moved');
  fs.renameSync(box.repo, moved);

  const result = installSkill({ home: box.home, repoRoot: moved });
  assert.equal(result.skill.changed, true);
  assert.ok(read(box.at('.claude', 'skills', SKILL_NAME)).includes(`${slash(moved)}/dist/server/server/cli.js`));
});

test('설치: --copy 는 연결 대신 복사본을 두고, 다음에 연결로 되돌릴 수 있다', (t) => {
  const box = sandbox(t);
  const claudePlace = box.at('.claude', 'skills', SKILL_NAME);

  const copied = box.install({ copy: true });
  assert.equal(agentOf(copied, 'claude').how, 'copy');
  assert.ok(!isLink(claudePlace));
  assert.equal(read(claudePlace), read(box.shared));
  assert.ok(fs.existsSync(path.join(claudePlace, MARKER)));

  const linked = box.install();
  assert.equal(agentOf(linked, 'claude').how, 'link');
  assert.ok(isLink(claudePlace));
});

test('설치: 스킬 폴더가 통째로 공용 폴더로 가는 연결이어도 원본을 지우지 않는다', (t) => {
  const box = sandbox(t);
  fs.mkdirSync(box.at('.agents', 'skills'), { recursive: true });
  fs.symlinkSync(box.at('.agents', 'skills'), box.at('.claude', 'skills'), 'junction');

  const result = box.install();
  assert.equal(agentOf(result, 'claude').status, 'ready');
  assert.equal(agentOf(result, 'claude').how, 'same');
  assert.ok(read(box.shared).includes('# AI 회의'));
  assert.ok(!isLink(box.shared));
});

test('설치: 다른 에이전트의 스킬 폴더(--also)에도 놓는다', (t) => {
  const box = sandbox(t, []);
  const result = installSkill({ home: box.home, repoRoot: box.repo, also: ['~/.cursor/skills'] });

  const place = box.at('.cursor', 'skills', SKILL_NAME);
  assert.ok(isLink(place));
  assert.equal(read(place), read(box.shared));
  assert.equal(result.also[0].status, 'ready');
});

test('설치: 미리 보기는 아무것도 쓰지 않는다', (t) => {
  const box = sandbox(t);
  const result = box.install({ dryRun: true });

  assert.equal(result.dryRun, true);
  assert.ok(!fs.existsSync(box.at('.agents')));
  assert.ok(!fs.existsSync(box.at('.claude', 'skills')));
  assert.equal(agentOf(result, 'claude').status, 'ready');

  const skillOnly = box.install({ dryRun: true, skillOnly: true });
  assert.equal(skillOnly.skill.changed, true);
  assert.ok(!fs.existsSync(box.at('.agents')));
});

test('설치: 빌드되지 않은 저장소에서는 무엇을 해야 하는지 알려 주고 멈춘다', (t) => {
  const box = sandbox(t);
  fs.rmSync(path.join(box.repo, 'dist'), { recursive: true });
  assert.throws(() => box.install(), /npm run setup/);
  assert.ok(!fs.existsSync(box.at('.agents')));
});

test('설치: 스킬 원본이 있는 폴더에 대고는 설치하지 않는다', (t) => {
  const box = sandbox(t);
  // 진짜 원본을 걸고 시험하지 않는다. 막는 장치가 고장 나면 원본이 덮어써지기 때문이다.
  const sourceSkills = path.join(box.root, 'source', 'skills');
  const sourceTemplate = path.join(sourceSkills, SKILL_NAME, 'SKILL.md');
  fs.mkdirSync(path.dirname(sourceTemplate), { recursive: true });
  fs.writeFileSync(sourceTemplate, template);

  assert.throws(() => box.install({ skillsDir: sourceSkills, templatePath: sourceTemplate }), /스킬 원본이 있는 폴더/);
  assert.equal(fs.readFileSync(sourceTemplate, 'utf8'), template);

  // 공용 폴더의 자리가 원본으로 가는 연결이면(개발하면서 걸어 둔 것) 연결만 떼고 진짜 폴더를 새로 만든다.
  fs.mkdirSync(path.dirname(box.shared), { recursive: true });
  fs.symlinkSync(path.dirname(sourceTemplate), box.shared, 'junction');
  box.install({ templatePath: sourceTemplate });
  assert.ok(!isLink(box.shared));
  assert.ok(!read(box.shared).includes('<스킬 폴더>'));
  assert.equal(fs.readFileSync(sourceTemplate, 'utf8'), template);
});

test('스킬만 설치: 회의 도구를 스킬 폴더에 복사하고, 빌드 없이 그 파일을 가리킨다', (t) => {
  const box = sandbox(t);
  // 의존성도 빌드도 없는, 막 받은 저장소
  fs.rmSync(path.join(box.repo, 'dist'), { recursive: true });

  const result = box.install({ skillOnly: true });

  const installed = path.join(box.shared, 'scripts', 'aicouncil.mjs');
  assert.equal(result.mode, 'skill-only');
  assert.equal(result.cli, slash(installed));
  assert.equal(result.skill.changed, true);
  assert.equal(fs.readFileSync(installed, 'utf8'), '// 가짜 묶음 1\n');
  const body = read(box.shared);
  assert.ok(body.includes(`node "${slash(installed)}" council start`));
  assert.ok(!body.includes('<스킬 폴더>'));
  // 받은 저장소가 없어져도 되려면, 놓인 것 어디에도 저장소 안을 가리키는 명령이 없어야 한다.
  assert.ok(!body.includes(slash(box.repo)));
  assert.equal(readMarker(box.shared).mode, 'skill-only');

  // 연결을 따라 들어가도 같은 글과 같은 도구가 보인다.
  for (const place of [box.at('.claude', 'skills', SKILL_NAME), box.at('.gemini', 'config', 'skills', SKILL_NAME)]) {
    assert.ok(isLink(place));
    assert.equal(read(place), body);
    assert.ok(fs.existsSync(path.join(place, 'scripts', 'aicouncil.mjs')));
  }

  // 다시 실행하면 바뀐 것이 없고, 저장소에 새 묶음이 들어오면(새 판을 받았으면) 복사본도 바뀐다.
  assert.equal(box.install({ skillOnly: true }).skill.changed, false);
  fs.writeFileSync(box.bundle, '// 가짜 묶음 2\n');
  assert.equal(box.install({ skillOnly: true }).skill.changed, true);
  assert.equal(fs.readFileSync(installed, 'utf8'), '// 가짜 묶음 2\n');
});

test('스킬만 설치: 묶은 회의 도구가 없으면 알려 주고 멈춘다', (t) => {
  const box = sandbox(t);
  fs.rmSync(box.bundle);
  assert.throws(() => box.install({ skillOnly: true }), /묶은 회의 도구가 없습니다/);
  assert.ok(!fs.existsSync(box.at('.agents')));
});

test('설치 방식을 바꾸면 알려 주고, 쓰지 않게 된 도구 복사본을 치운다', (t) => {
  const box = sandbox(t);
  const installedBundle = path.join(box.shared, 'scripts', 'aicouncil.mjs');

  assert.deepEqual(box.install({ skillOnly: true }).warnings, []);
  assert.ok(fs.existsSync(installedBundle));

  // 방식이 바뀌면 회의 설정을 읽는 곳도 바뀐다. 사용자가 모르고 지나가면 안 된다.
  const toRepo = box.install();
  assert.equal(toRepo.warnings.length, 1);
  assert.match(toRepo.warnings[0], /스킬만 → 저장소 방식/);
  assert.ok(!fs.existsSync(path.join(box.shared, 'scripts')));
  assert.ok(read(box.shared).includes(`${slash(box.repo)}/dist/server/server/cli.js`));

  // 방식이 적혀 있지 않은 표식은 이 구분이 생기기 전의 설치(저장소 방식)다.
  const markerPath = path.join(box.shared, MARKER);
  const { mode, ...old } = readMarker(box.shared);
  assert.equal(mode, 'repo');
  fs.writeFileSync(markerPath, JSON.stringify(old));
  const toSkillOnly = box.install({ skillOnly: true });
  assert.match(toSkillOnly.warnings[0], /저장소 방식 → 스킬만/);
  assert.ok(fs.existsSync(installedBundle));
  assert.deepEqual(box.install({ skillOnly: true }).warnings, []);
});

test('지우기: 우리가 놓은 것만 지우고 남의 것은 둔다', (t) => {
  const box = sandbox(t);
  box.install({ also: [box.at('.cursor', 'skills')] });
  // 설치 뒤에 사용자가 Antigravity 쪽 연결을 자기 스킬로 바꿔 놓았다
  const agyPlace = box.at('.gemini', 'config', 'skills', SKILL_NAME);
  fs.rmdirSync(agyPlace);
  fs.mkdirSync(agyPlace);
  fs.writeFileSync(path.join(agyPlace, 'SKILL.md'), '---\nname: ai-council\ndescription: 내 것\n---\n');
  // 같은 폴더의 다른 스킬
  const neighbor = box.at('.claude', 'skills', 'my-skill');
  fs.mkdirSync(neighbor);
  fs.writeFileSync(path.join(neighbor, 'SKILL.md'), '내 스킬');

  const result = uninstallSkill({ home: box.home });

  assert.ok(!fs.existsSync(box.shared));
  assert.ok(!fs.existsSync(box.at('.claude', 'skills', SKILL_NAME)));
  assert.ok(!fs.existsSync(box.at('.cursor', 'skills', SKILL_NAME)), '표식에 적어 둔 자리(--also)도 지운다');
  assert.ok(fs.existsSync(path.join(agyPlace, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(neighbor, 'SKILL.md')));
  assert.equal(result.removed.length, 3);
  assert.equal(result.kept.length, 1);
  assert.equal(result.mode, 'repo');

  // 다시 지워도 탈이 없다.
  assert.deepEqual(uninstallSkill({ home: box.home }).removed, []);
});

test('지우기: 스킬만 설치한 것은 복사해 둔 회의 도구까지 지우고, 사용자가 넣어 둔 파일은 둔다', (t) => {
  const box = sandbox(t);
  box.install({ skillOnly: true });

  const first = uninstallSkill({ home: box.home, dryRun: true });
  assert.equal(first.mode, 'skill-only');
  assert.ok(fs.existsSync(path.join(box.shared, 'scripts', 'aicouncil.mjs')), '미리 보기는 지우지 않는다');

  uninstallSkill({ home: box.home });
  assert.ok(!fs.existsSync(box.shared), '우리 파일뿐이었으면 폴더까지 사라진다');
  assert.ok(!fs.existsSync(box.at('.claude', 'skills', SKILL_NAME)));

  // 사용자가 스킬 폴더에 자기 파일을 넣어 두었으면 그 파일과 폴더는 남긴다.
  box.install({ skillOnly: true });
  const mine = path.join(box.shared, 'scripts', 'my-notes.txt');
  fs.writeFileSync(mine, '내 메모');
  uninstallSkill({ home: box.home });
  assert.ok(fs.existsSync(mine));
  assert.ok(!fs.existsSync(path.join(box.shared, 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(box.shared, 'scripts', 'aicouncil.mjs')));
});

// ── 한 번에 설치하는 스크립트(setup.mjs)의 스킬만 설치 ──────────────────────
// 받는 사람이 실제로 실행하는 명령을, 저장소에 들어 있는 진짜 묶음으로 돌려 본다. 의존성 설치도 빌드도 AI 호출도 없다.

test('한 번에 설치 --skill-only: 의존성 · 빌드 없이 스킬을 놓고, 놓인 도구로 점검한다', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-setup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const setup = (...args) =>
    spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'setup.mjs'), '--home', home, ...args], {
      // 저장소 밖에서 실행해도(임시 폴더에 받아 놓고 경로로 부르는 경우) 되어야 한다.
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ORCA_CHAT_SCRATCH_DIR: '' },
      windowsHide: true,
      timeout: 60_000,
    });

  const preview = setup('--skill-only', '--dry-run', '--json');
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).dryRun, true);
  assert.ok(!fs.existsSync(path.join(home, '.agents')), '미리 보기는 아무것도 쓰지 않는다');
  assert.ok(!fs.existsSync(path.join(home, '.aicouncil')), '미리 보기는 설정 파일도 만들지 않는다');

  const done = setup('--skill-only', '--json');
  assert.equal(done.status, 0, done.stderr);
  const summary = JSON.parse(done.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.mode, 'skill-only');
  assert.deepEqual(summary.steps, { deps: 'not-needed', build: 'not-needed' });

  const skillDir = path.join(home, '.agents', 'skills', SKILL_NAME);
  const installed = path.join(skillDir, 'scripts', 'aicouncil.mjs');
  assert.equal(summary.command, `node "${slash(installed)}"`);
  assert.ok(fs.readFileSync(installed).equals(fs.readFileSync(BUNDLE_PATH)), '저장소에 든 묶음이 그대로 복사된다');
  assert.ok(isLink(path.join(home, '.claude', 'skills', SKILL_NAME)));
  assert.ok(!read(skillDir).includes(slash(REPO_ROOT)), '놓인 글이 받은 저장소를 가리키면 저장소를 지울 수 없다');

  // 점검은 방금 놓은 도구가 했고(그래서 AI 도구 목록이 채워져 있다), 설정은 홈 폴더 아래에 생겼다.
  assert.equal(summary.aiTools.length, 3);
  assert.equal(typeof summary.ready, 'boolean');
  const dataDir = path.join(home, '.aicouncil');
  assert.equal(path.resolve(summary.configPath), path.join(dataDir, 'config.json'));
  assert.ok(fs.existsSync(path.join(dataDir, 'config.json')));
  assert.ok(summary.next.some((line) => line.includes(slash(REPO_ROOT)) && line.includes('없이도 동작합니다')));

  // 지울 때는 스킬만 지우고, 회의 설정이 든 폴더는 어디에 남았는지 알려 준다.
  const removed = setup('--uninstall');
  assert.equal(removed.status, 0, removed.stderr);
  assert.ok(!fs.existsSync(skillDir));
  assert.ok(fs.existsSync(path.join(dataDir, 'config.json')));
  assert.ok(removed.stdout.includes(slash(dataDir)), removed.stdout);
});
