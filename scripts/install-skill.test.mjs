// 스킬 설치 스크립트의 약속을 지키는지 본다.
// 진짜 홈 폴더를 건드리지 않도록, 매번 임시 폴더를 "홈"과 "저장소"로 삼는다.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { SKILL_NAME, TEMPLATE_PATH, installSkill, renderSkill, uninstallSkill } from './install-skill.mjs';

const MARKER = '.installed-by-aicouncil.json';
const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');

/** 임시 홈과, 빌드가 끝난 것처럼 보이는 임시 저장소를 만든다. */
function sandbox(t, agentDirs = ['.claude', '.codex', '.gemini/config']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-skill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo with space');
  for (const dir of agentDirs) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.mkdirSync(path.join(repo, 'dist', 'server', 'server'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'dist', 'server', 'server', 'cli.js'), '// 가짜 도구\n');
  const at = (...parts) => path.join(home, ...parts);
  const install = (extra = {}) => installSkill({ home, repoRoot: repo, ...extra });
  return { home, repo, at, install, shared: at('.agents', 'skills', SKILL_NAME) };
}

const isLink = (target) => fs.lstatSync(target).isSymbolicLink();
const read = (target) => fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8');
const agentOf = (result, id) => result.agents.find((agent) => agent.id === id);

test('스킬 원본: 설치 전에도 읽을 수 있고, 스스로 설치하는 방법을 담고 있다', () => {
  assert.match(template, /^---\nname: ai-council\ndescription: /, '이름과 설명이 맨 위에 있어야 에이전트가 스킬로 알아본다');
  assert.ok(template.includes('git clone https://github.com/eruminyu/AICouncil.git'), '저장소를 받는 명령');
  assert.ok(template.includes('npm run setup'), '설치 명령');
  assert.ok(template.includes('<!-- aicouncil:setup:start -->') && template.includes('<!-- aicouncil:setup:end -->'));
  // 명령은 모두 같은 꼴로 시작해야 설치할 때 한 번에 채워진다.
  const commands = template.split('\n').filter((line) => /dist\/server\/server\/cli\.js/.test(line));
  assert.ok(commands.length >= 10);
  for (const line of commands) assert.ok(line.includes('node "<AICouncil 폴더>/dist/server/server/cli.js"'), line);
});

test('스킬 글 만들기: 설치 안내 블록을 떼고 경로 자리를 모두 채운다', () => {
  const body = renderSkill(template, 'C:\\Users\\someone\\My $Tools\\AICouncil');
  assert.ok(!body.includes('aicouncil:setup'), '설치 안내 블록이 남으면 안 된다');
  assert.ok(!body.includes('먼저 확인 — 이 컴퓨터에 설치되어 있는가'));
  assert.ok(!body.includes('<AICouncil 폴더>'), '채우지 못한 자리가 남으면 안 된다');
  // 경로에 든 `$` 가 치환 기호로 읽히면 안 된다.
  assert.ok(body.includes('node "C:/Users/someone/My $Tools/AICouncil/dist/server/server/cli.js" council start'));
  assert.match(body, /^---\nname: ai-council\n/);
  // 설치된 판에도 다시 받는 방법은 남아 있어야 한다(저장소가 사라졌을 때).
  assert.ok(body.includes('git clone https://github.com/eruminyu/AICouncil.git'));
  assert.ok(body.includes('## 명령'));
});

test('설치: 공용 폴더에 한 벌을 두고, 에이전트가 읽는 곳마다 연결을 건다', (t) => {
  const box = sandbox(t);
  const result = box.install();

  assert.equal(result.ok, true);
  assert.equal(result.skill.changed, true);
  const body = read(box.shared);
  assert.ok(!body.includes('<AICouncil 폴더>'));
  assert.ok(body.includes(`node "${box.repo.replace(/\\/g, '/')}/dist/server/server/cli.js"`));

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
  const marker = JSON.parse(fs.readFileSync(path.join(box.shared, MARKER), 'utf8'));
  assert.equal(marker.placements.length, 2);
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
  fs.mkdirSync(strayDir, { recursive: true });
  fs.writeFileSync(path.join(strayDir, 'SKILL.md'), template);
  // 공용 폴더에도 다른 설치 도구가 원본을 놓고 갔다
  fs.mkdirSync(box.shared, { recursive: true });
  fs.writeFileSync(path.join(box.shared, 'SKILL.md'), template);

  const result = box.install();

  assert.ok(!read(box.shared).includes('<AICouncil 폴더>'));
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
  assert.equal(read(box.shared), foreign);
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
  assert.ok(read(box.at('.claude', 'skills', SKILL_NAME)).includes(`${moved.replace(/\\/g, '/')}/dist/server/server/cli.js`));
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
});

test('설치: 빌드되지 않은 저장소에서는 무엇을 해야 하는지 알려 주고 멈춘다', (t) => {
  const box = sandbox(t);
  fs.rmSync(path.join(box.repo, 'dist'), { recursive: true });
  assert.throws(() => box.install(), /npm run setup/);
  assert.ok(!fs.existsSync(box.at('.agents')));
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

  // 다시 지워도 탈이 없다.
  assert.deepEqual(uninstallSkill({ home: box.home }).removed, []);
});
