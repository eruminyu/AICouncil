#!/usr/bin/env node
// AI 회의 스킬을 이 컴퓨터의 에이전트들이 읽는 곳에 놓는다.
//
// 원본(skills/ai-council/)은 폴더만 복사해 가도 쓸 수 있게 되어 있다. 회의 도구를 파일 하나로 묶은 것
// (scripts/aicouncil.mjs)이 함께 들어 있고, 글에는 경로 자리에 `<스킬 폴더>` 라고만 적혀 있다.
// 이 스크립트는 그 자리를 실제 경로로 채워 준다. 에이전트가 "이 글이 있는 폴더"를 스스로 알아내지 않아도 되게 하려는 것이다.
// 놓는 방식은 둘이다.
//  - 저장소 방식(기본): 이 저장소에서 빌드한 회의 도구(dist/)를 가리킨다. 화면이 있는 앱과 같은 설정(data/)을 쓴다.
//    저장소를 옮겼으면 다시 실행해야 한다.
//  - 스킬만(--skill-only): 묶은 회의 도구를 스킬 폴더에 복사하고 그것을 가리킨다. 의존성 설치도 빌드도 필요 없고,
//    받은 저장소는 지워도 된다. 설정은 홈 폴더의 .aicouncil 에 둔다.
//
// 에이전트마다 스킬을 읽는 곳이 달라서, 스킬은 공용 폴더에 한 벌만 두고 나머지는 그 폴더로 가는 연결을 건다.
// 복사본을 여러 벌 두면 저장소를 옮기거나 고친 뒤 한쪽만 낡기 때문이다(연결을 만들 수 없을 때만 복사한다).
//  - 공용        ~/.agents/skills          Codex와 최신 Antigravity CLI가 직접 읽는다
//  - Claude Code ~/.claude/skills          여기만 읽는다
//  - Antigravity ~/.gemini/config/skills   앱 · IDE · 예전 CLI는 여기만 읽는다
//
// 남의 것을 건드리지 않는 것이 이 스크립트의 첫째 규칙이다.
//  - 같은 이름의 스킬이 이미 있는데 우리 것이라는 근거가 없으면 덮어쓰지 않는다.
//  - 지울 때는 우리가 쓴 파일과 우리가 건 연결만 지운다. 폴더를 통째로 지우지 않는다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_NAME = 'ai-council';
const SKILL_FILE = 'SKILL.md';
const MARKER = '.installed-by-aicouncil.json';
const SETUP_BLOCK_START = '<!-- aicouncil:setup:start -->';
const SETUP_BLOCK = /<!-- aicouncil:setup:start -->[\s\S]*?<!-- aicouncil:setup:end -->\n*/;
const SKILL_DIR_TOKEN = '<스킬 폴더>';
const BUNDLE_DIR = 'scripts';
const BUNDLE_FILE = 'aicouncil.mjs';
// 원본에서 회의 도구를 가리키는 자리. 설치할 때 이 글자 전체를 실제 파일 경로로 바꾼다.
const CLI_TOKEN = `${SKILL_DIR_TOKEN}/${BUNDLE_DIR}/${BUNDLE_FILE}`;
const AGENT_IDS = ['claude', 'codex', 'agy'];

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..');
export const TEMPLATE_PATH = path.join(REPO_ROOT, 'skills', SKILL_NAME, SKILL_FILE);
export const CLI_PATH = path.join(REPO_ROOT, 'dist', 'server', 'server', 'cli.js');
/** 저장소에 커밋해 둔, 묶은 회의 도구. scripts/build-skill.mjs 가 만든다. */
export const BUNDLE_PATH = path.join(REPO_ROOT, 'skills', SKILL_NAME, BUNDLE_DIR, BUNDLE_FILE);

export const slash = (value) => value.replace(/\\/g, '/');

function usage() {
  return [
    'AI 회의 스킬 설치',
    '',
    '사용법',
    '  node scripts/install-skill.mjs [선택 항목]',
    '  node scripts/install-skill.mjs --uninstall [--dry-run] [--json]',
    '',
    '선택 항목',
    '  --skill-only         묶은 회의 도구를 스킬 폴더에 복사해 그것만으로 돌게 합니다(의존성 설치 · 빌드 불필요, 받은 저장소는 지워도 됨).',
    '  --agents <목록>      스킬을 맞춰 놓을 에이전트. auto(기본: 이 컴퓨터에서 찾은 것) | all | none | claude,codex,agy',
    '  --also <폴더>        다른 에이전트의 스킬 폴더에도 놓습니다(여러 번 쓸 수 있음). 예: --also ~/.cursor/skills',
    '  --copy               연결 대신 복사본을 둡니다(연결을 따라가지 못하는 도구용).',
    '  --skills-dir <폴더>  스킬 원본을 둘 곳. 기본: ~/.agents/skills',
    '  --force              같은 이름의 남의 스킬이 있어도 덮어씁니다.',
    '  --dry-run            무엇을 할지만 보여 주고 아무것도 쓰지 않습니다.',
    '  --json               결과를 JSON 한 덩어리로 출력합니다.',
    '  --uninstall          이 스크립트가 놓은 스킬과 연결을 지웁니다.',
  ].join('\n');
}

function parseArgs(argv) {
  const flags = new Set();
  const values = {};
  const also = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['--agents', '--also', '--skills-dir', '--home'].includes(arg)) {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 뒤에 값이 필요합니다.`);
      if (arg === '--also') also.push(value);
      else values[arg.slice(2)] = value;
      i += 1;
    } else if (['--copy', '--dry-run', '--force', '--json', '--uninstall', '--skill-only', '--help', '-h'].includes(arg)) {
      flags.add(arg);
    } else {
      throw new Error(`알 수 없는 항목입니다: ${arg}`);
    }
  }
  return { flags, values, also };
}

/** 명령줄 인자를 설치 함수가 받는 모양으로 바꾼다. setup.mjs 도 같은 인자를 넘겨받아 쓴다. */
export function optionsFromArgs(argv) {
  const { flags, values, also } = parseArgs(argv);
  return {
    help: flags.has('--help') || flags.has('-h'),
    uninstall: flags.has('--uninstall'),
    json: flags.has('--json'),
    dryRun: flags.has('--dry-run'),
    force: flags.has('--force'),
    copy: flags.has('--copy'),
    skillOnly: flags.has('--skill-only'),
    agents: values.agents,
    also,
    skillsDir: values['skills-dir'],
    home: values.home,
  };
}

// ── 파일 시스템 도우미 ───────────────────────────────────────────────────────

/** 경로가 가리키는 것이 무엇인지. 연결(심볼릭 링크 · 정션)은 따라가지 않고 연결 자체를 본다. */
function kindOf(target) {
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) return 'link';
    return stat.isDirectory() ? 'dir' : 'file';
  } catch (err) {
    if (err.code === 'ENOENT') return 'none';
    throw err;
  }
}

function sameLocation(a, b) {
  const norm = (value) => {
    const resolved = path.resolve(value).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

/** 연결을 모두 따라간 진짜 위치. 아직 없는 경로면 그대로 돌려준다. */
function realLocation(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** 연결이 어디를 가리키는지. 읽지 못하면 null. */
function linkTarget(link) {
  try {
    return path.resolve(path.dirname(link), fs.readlinkSync(link));
  } catch {
    return null;
  }
}

/** 이 연결이 그 폴더를 가리키는지. */
function pointsTo(link, dir) {
  const target = linkTarget(link);
  return target !== null && sameLocation(target, dir);
}

/** 연결만 지운다. 연결이 가리키는 폴더의 내용은 건드리지 않는다. */
function removeLink(link) {
  try {
    fs.unlinkSync(link);
  } catch (err) {
    // Windows의 정션은 unlink 대신 rmdir로 지워야 하는 경우가 있다. rmdir은 연결만 지우고, 진짜 폴더면 비어 있지 않아 실패한다.
    if (err.code !== 'EPERM' && err.code !== 'EISDIR') throw err;
    fs.rmdirSync(link);
  }
}

function expandHome(value, home) {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  return value;
}

function readMarker(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 이 폴더의 스킬이 우리 것인지. 근거는 둘 중 하나다.
 *  - 이 스크립트가 남긴 표식 파일이 있다.
 *  - 설치 전 원본 그대로다(안내 블록이 남아 있다) — 스킬 폴더만 복사해 가는 설치 도구가 놓고 간 경우.
 */
function isOurs(dir) {
  if (readMarker(dir)) return true;
  try {
    return fs.readFileSync(path.join(dir, SKILL_FILE), 'utf8').includes(SETUP_BLOCK_START);
  } catch {
    return false;
  }
}

/** 스킬 폴더에 복사해 둔 회의 도구를 지운다. scripts 폴더는 비었을 때만 지운다. */
function removeBundle(dir) {
  fs.rmSync(path.join(dir, BUNDLE_DIR, BUNDLE_FILE), { force: true });
  try {
    fs.rmdirSync(path.join(dir, BUNDLE_DIR));
  } catch {
    // 다른 파일이 남아 있거나 폴더가 없다.
  }
}

/** 우리가 쓴 파일만 지우고, 폴더는 비었을 때만 지운다. 폴더가 사라졌으면 true. */
function removeOurFiles(dir) {
  for (const file of [SKILL_FILE, MARKER]) fs.rmSync(path.join(dir, file), { force: true });
  removeBundle(dir);
  try {
    fs.rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
}

// ── 스킬 글 만들기 ───────────────────────────────────────────────────────────

/** 원본에서 "명령의 경로" 안내 블록을 떼고, 회의 도구를 가리키는 자리를 실제 파일 경로로 채운다. */
export function renderSkill(template, cliPath = CLI_PATH) {
  const cli = slash(cliPath);
  // 바꿀 글을 함수로 넘긴다 — 문자열로 넘기면 경로에 든 `$` 가 치환 기호로 읽힌다.
  const body = template.replace(/\r\n/g, '\n').replace(SETUP_BLOCK, '').replaceAll(CLI_TOKEN, () => cli);
  if (body.includes('aicouncil:setup:')) throw new Error('스킬 원본의 안내 블록이 짝이 맞지 않습니다.');
  // 블록 밖에 다른 모양의 자리가 남아 있으면 설치된 글에 채워지지 않은 경로가 섞인다.
  if (body.includes(SKILL_DIR_TOKEN)) throw new Error(`스킬 원본에 채우지 못한 경로 자리(${SKILL_DIR_TOKEN})가 남아 있습니다.`);
  return body;
}

// ── 에이전트별로 스킬을 읽는 곳 ──────────────────────────────────────────────

/**
 * link: 그 에이전트가 읽는 폴더. 없으면(null) 공용 폴더를 직접 읽는다는 뜻이다.
 * adopt: 그 에이전트가 읽는 다른 폴더들. 새로 만들지는 않고, 우리 스킬이 이미 놓여 있을 때만 최신으로 맞춘다
 *        (설치 전 원본이 남아 있으면 에이전트가 낡은 쪽을 읽을 수 있어서다).
 */
function agentTable(home, { explicitHome }) {
  const has = (...parts) => kindOf(path.join(home, ...parts)) !== 'none';
  const gemini = path.join(home, '.gemini');
  // 시험용으로 홈을 바꿔 준 경우에는 진짜 환경 변수가 섞이지 않게 한다.
  const codexHome = (!explicitHome && process.env.CODEX_HOME) || path.join(home, '.codex');
  return [
    {
      id: 'claude',
      label: 'Claude Code',
      detected: has('.claude'),
      link: path.join(home, '.claude', 'skills'),
      adopt: [],
    },
    {
      id: 'codex',
      label: 'Codex',
      detected: has('.codex') || kindOf(codexHome) !== 'none',
      link: null,
      adopt: [path.join(codexHome, 'skills')],
    },
    {
      id: 'agy',
      label: 'Antigravity (AGY)',
      // ~/.gemini 만 있으면 Gemini CLI만 쓰는 사람일 수 있다. Antigravity가 만든 폴더가 있을 때만 그렇게 본다.
      detected: ['config', 'antigravity', 'antigravity-cli', 'antigravity-ide'].some((dir) => has('.gemini', dir)),
      link: path.join(gemini, 'config', 'skills'),
      adopt: [path.join(gemini, 'skills'), path.join(gemini, 'antigravity-cli', 'skills'), path.join(gemini, 'antigravity', 'skills')],
    },
  ];
}

function pickAgents(table, wanted) {
  const value = (wanted ?? 'auto').trim().toLowerCase();
  if (value === 'auto') return new Set(table.filter((agent) => agent.detected).map((agent) => agent.id));
  if (value === 'all') return new Set(AGENT_IDS);
  if (value === 'none') return new Set();
  const ids = value.split(',').map((item) => item.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !AGENT_IDS.includes(id));
  if (unknown.length > 0) throw new Error(`--agents 에 모르는 이름이 있습니다: ${unknown.join(', ')} (쓸 수 있는 값: auto, all, none, ${AGENT_IDS.join(', ')})`);
  return new Set(ids);
}

// ── 설치 ─────────────────────────────────────────────────────────────────────

function resolveContext(options) {
  const explicitHome = Boolean(options.home);
  const home = path.resolve(options.home ?? os.homedir());
  const sharedDir = path.join(home, '.agents', 'skills');
  const skillsDir = path.resolve(expandHome(options.skillsDir ?? sharedDir, home));
  return {
    home,
    explicitHome,
    sharedDir,
    skillsDir,
    targetDir: path.join(skillsDir, SKILL_NAME),
    table: agentTable(home, { explicitHome }),
    also: (options.also ?? []).map((dir) => path.resolve(expandHome(dir, home))),
  };
}

/**
 * 한 에이전트의 스킬 폴더(root)에 우리 스킬이 보이게 한다.
 * 돌려주는 how: link(연결) · copy(복사본) · same(공용 폴더와 같은 곳) · foreign(남의 것이라 두었음) · absent(할 일 없음)
 */
function placeAt(root, ctx, run) {
  const { targetDir, body, markerBase, dryRun, force, copy, onlyIfPresent } = run;
  const place = path.join(root, SKILL_NAME);
  // 스킬 폴더 자체가 공용 폴더로 가는 연결인 사람도 있다. 그때 여기를 손대면 방금 쓴 원본을 지우게 된다.
  if (sameLocation(realLocation(root), realLocation(ctx.skillsDir))) return { path: place, how: 'same', changed: false };

  const kind = kindOf(place);
  if (kind === 'none' && onlyIfPresent) return { path: place, how: 'absent', changed: false };

  if (kind === 'link') {
    const toOurs = pointsTo(place, targetDir);
    if (toOurs && !copy) return { path: place, how: 'link', changed: false };
    if (!toOurs && !isOurs(place) && !force) return { path: place, how: 'foreign', changed: false };
    if (!dryRun) removeLink(place);
  } else if (kind === 'dir') {
    if (!isOurs(place) && !force) return { path: place, how: 'foreign', changed: false };
    if (!dryRun && !removeOurFiles(place)) {
      // 폴더에 다른 파일이 남아 있어 연결로 바꿀 수 없다. 그 자리에 최신 글을 써 둔다.
      writeCopy(place, body, markerBase, targetDir);
      return { path: place, how: 'copy', changed: true };
    }
  } else if (kind === 'file') {
    return { path: place, how: 'foreign', changed: false };
  }

  if (dryRun) return { path: place, how: copy ? 'copy' : 'link', changed: true };

  fs.mkdirSync(root, { recursive: true });
  if (!copy) {
    try {
      // Windows에서 정션은 관리자 권한이나 개발자 모드 없이 만들 수 있다. 다른 OS에서는 이 값이 무시되고 보통의 연결이 된다.
      fs.symlinkSync(targetDir, place, 'junction');
      if (fs.existsSync(path.join(place, SKILL_FILE))) return { path: place, how: 'link', changed: true };
      removeLink(place);
    } catch {
      // 연결을 만들 수 없는 파일 시스템이다. 아래에서 복사본으로 대신한다.
    }
  }
  writeCopy(place, body, markerBase, targetDir);
  return { path: place, how: 'copy', changed: true };
}

function writeCopy(place, body, markerBase, targetDir) {
  fs.mkdirSync(place, { recursive: true });
  fs.writeFileSync(path.join(place, SKILL_FILE), body, 'utf8');
  fs.writeFileSync(path.join(place, MARKER), `${JSON.stringify({ ...markerBase, copyOf: slash(targetDir) }, null, 2)}\n`, 'utf8');
}

const HOW_TEXT = {
  link: '연결했습니다',
  copy: '복사본을 두었습니다',
  same: '공용 폴더와 같은 곳입니다',
};

/** 스킬을 설치한다. 아무것도 출력하지 않고 결과만 돌려준다. */
export function installSkill(options = {}) {
  const ctx = resolveContext(options);
  const { home, targetDir, skillsDir, sharedDir, table } = ctx;
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const skillOnly = Boolean(options.skillOnly);
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const templatePath = options.templatePath ?? TEMPLATE_PATH;
  const bundleSource = options.bundlePath ?? path.join(repoRoot, 'skills', SKILL_NAME, BUNDLE_DIR, BUNDLE_FILE);
  const installedBundle = path.join(targetDir, BUNDLE_DIR, BUNDLE_FILE);
  // 스킬만 설치할 때는 스킬 폴더에 복사한 묶음을, 아니면 이 저장소에서 빌드한 도구를 가리킨다.
  const cliPath = skillOnly ? installedBundle : path.join(repoRoot, 'dist', 'server', 'server', 'cli.js');
  const warnings = [];

  if (skillOnly) {
    if (!fs.existsSync(bundleSource)) {
      throw new Error(`묶은 회의 도구가 없습니다: ${bundleSource}\n저장소를 다시 받아 주세요. 소스를 고치는 중이라면 "npm run build:skill" 로 다시 만듭니다.`);
    }
  } else if (!fs.existsSync(cliPath)) {
    throw new Error(
      `회의 도구가 아직 빌드되지 않았습니다: ${cliPath}\n${repoRoot} 에서 "npm run setup"(또는 "npm run build")을 먼저 실행해 주세요. 빌드 없이 스킬만 쓰려면 --skill-only 를 붙입니다.`
    );
  }
  const wanted = pickAgents(table, options.agents);

  const existing = kindOf(targetDir);
  // 원본 폴더에 대고 설치하면 경로가 채워진 글이 원본을 덮어쓴다.
  // (자리가 연결이면 아래에서 연결을 떼고 진짜 폴더를 새로 만들므로 원본에 쓰이지 않는다.)
  if (existing !== 'link' && sameLocation(realLocation(targetDir), realLocation(path.dirname(templatePath)))) {
    throw new Error(`스킬 원본이 있는 폴더에는 설치할 수 없습니다: ${targetDir}\n--skills-dir 에 다른 폴더를 적어 주세요.`);
  }
  if (existing !== 'none' && !isOurs(targetDir) && !force) {
    throw new Error(`같은 이름의 스킬이 이미 있고 AICouncil이 놓은 것이 아닙니다: ${targetDir}\n내용을 확인한 뒤 덮어써도 되면 --force 를 붙여 다시 실행해 주세요.`);
  }

  const mode = skillOnly ? 'skill-only' : 'repo';
  // 방식이 바뀌면 회의 설정을 읽는 곳도 바뀐다. 모르고 지나가면 "모델 설정이 왜 달라졌지"가 된다.
  // (표식에 방식이 적혀 있지 않으면 이 구분이 생기기 전에 설치한 것이고, 그때는 저장소 방식뿐이었다.)
  const prior = readMarker(targetDir);
  const priorMode = prior ? (prior.mode ?? 'repo') : null;
  if (priorMode && priorMode !== mode) {
    warnings.push(
      skillOnly
        ? `설치 방식이 바뀌었습니다(저장소 방식 → 스킬만). 회의 설정은 이제 저장소의 data 폴더가 아니라 홈 폴더의 .aicouncil 에서 읽습니다.`
        : `설치 방식이 바뀌었습니다(스킬만 → 저장소 방식). 회의 설정은 이제 홈 폴더의 .aicouncil 이 아니라 저장소의 data 폴더에서 읽습니다.`
    );
  }
  const body = renderSkill(fs.readFileSync(templatePath, 'utf8'), cliPath);
  const markerBase = { source: slash(repoRoot), cli: slash(cliPath), mode, installedAt: new Date().toISOString() };
  const run = { targetDir, body, markerBase, dryRun, force, copy: Boolean(options.copy) };

  let previous = null;
  try {
    previous = fs.readFileSync(path.join(targetDir, SKILL_FILE), 'utf8');
  } catch {
    // 처음 설치
  }
  let bundleChanged = false;
  let bundle = null;
  if (skillOnly) {
    bundle = fs.readFileSync(bundleSource);
    try {
      bundleChanged = !fs.readFileSync(installedBundle).equals(bundle);
    } catch {
      bundleChanged = true;
    }
  }
  if (!dryRun) {
    // 공용 폴더의 자리가 다른 곳으로 가는 연결이면(다른 설치 도구가 걸어 둔 것) 떼고 진짜 폴더로 만든다.
    if (existing === 'link') removeLink(targetDir);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, SKILL_FILE), body, 'utf8');
    if (bundle) {
      fs.mkdirSync(path.dirname(installedBundle), { recursive: true });
      fs.writeFileSync(installedBundle, bundle);
    } else {
      // 스킬만 설치했던 자리라면 복사해 둔 회의 도구가 남아 있다. 이제 글이 가리키는 곳이 아니므로 낡은 채로 두지 않는다.
      removeBundle(targetDir);
    }
  }

  // 공용 폴더가 기본 위치일 때만 "직접 읽는다"고 말할 수 있다.
  const shared = sameLocation(skillsDir, sharedDir);
  const placements = [];
  const agents = table.map((agent) => {
    const base = { id: agent.id, label: agent.label, detected: agent.detected };
    if (!wanted.has(agent.id)) {
      return { ...base, status: 'skipped', how: null, path: null, note: agent.detected ? '요청에서 빠졌습니다(--agents).' : '이 컴퓨터에서 찾지 못했습니다.' };
    }
    const notes = [];
    let blocked = false;
    let how = null;
    let where = null;

    if (agent.link) {
      const placed = placeAt(agent.link, ctx, run);
      where = placed.path;
      if (placed.how === 'foreign') {
        blocked = true;
        notes.push(`같은 이름의 다른 스킬이 있어 그대로 두었습니다: ${placed.path} (덮어쓰려면 --force)`);
      } else {
        how = placed.how;
        notes.push(`${HOW_TEXT[placed.how]}: ${placed.path}`);
        if (placed.how !== 'same') placements.push({ agent: agent.id, path: slash(placed.path), how: placed.how });
      }
    } else if (shared) {
      how = 'native';
      where = targetDir;
      notes.push('공용 스킬 폴더를 직접 읽습니다.');
    } else {
      blocked = true;
      notes.push(`공용 폴더(${sharedDir})가 아닌 곳에 설치해서 직접 읽지 못합니다. --skills-dir 를 빼고 다시 설치해 주세요.`);
    }

    for (const root of agent.adopt) {
      const placed = placeAt(root, ctx, { ...run, onlyIfPresent: true });
      if (placed.how === 'absent' || placed.how === 'same') continue;
      if (placed.how === 'foreign') {
        warnings.push(`${agent.label}: 같은 이름의 다른 스킬이 있습니다 — ${placed.path}. 이쪽이 먼저 읽힐 수 있습니다.`);
      } else {
        placements.push({ agent: agent.id, path: slash(placed.path), how: placed.how });
        if (placed.changed) notes.push(`예전에 놓인 사본을 최신으로 맞췄습니다: ${placed.path}`);
      }
    }

    return { ...base, status: blocked ? 'blocked' : 'ready', how, path: where ? slash(where) : null, note: notes.join(' ') };
  });

  const also = ctx.also.map((root) => {
    const placed = placeAt(root, ctx, run);
    if (placed.how === 'foreign') {
      warnings.push(`같은 이름의 다른 스킬이 있어 그대로 두었습니다: ${placed.path} (덮어쓰려면 --force)`);
      return { path: slash(placed.path), status: 'blocked', how: null };
    }
    if (placed.how !== 'same') placements.push({ agent: 'other', path: slash(placed.path), how: placed.how });
    return { path: slash(placed.path), status: 'ready', how: placed.how };
  });

  if (!dryRun) {
    fs.writeFileSync(path.join(targetDir, MARKER), `${JSON.stringify({ ...markerBase, placements }, null, 2)}\n`, 'utf8');
  }

  return {
    ok: true,
    action: 'install',
    dryRun,
    home: slash(home),
    mode,
    source: slash(repoRoot),
    cli: slash(cliPath),
    command: `node "${slash(cliPath)}"`,
    skill: { name: SKILL_NAME, path: slash(targetDir), changed: previous !== body || bundleChanged },
    agents,
    also,
    warnings,
  };
}

// ── 지우기 ───────────────────────────────────────────────────────────────────

/** 이 스크립트가 놓은 스킬과 연결을 지운다. */
export function uninstallSkill(options = {}) {
  const ctx = resolveContext(options);
  const { targetDir, table } = ctx;
  const dryRun = Boolean(options.dryRun);
  const marker = readMarker(targetDir);
  const removed = [];
  const kept = [];

  // 지난번에 어디에 놓았는지는 표식에 적혀 있다. 표식이 낡았을 수 있으니 지금 아는 자리도 함께 본다.
  const roots = new Set([
    ...table.flatMap((agent) => [agent.link, ...agent.adopt]).filter(Boolean),
    ...ctx.also,
    ...(marker?.placements ?? []).map((item) => path.dirname(path.resolve(item.path))),
  ]);

  for (const root of roots) {
    if (sameLocation(realLocation(root), realLocation(ctx.skillsDir))) continue;
    const place = path.join(root, SKILL_NAME);
    const kind = kindOf(place);
    if (kind === 'none') continue;
    const copyOf = kind === 'dir' ? readMarker(place)?.copyOf : null;
    if (kind === 'link' && pointsTo(place, targetDir)) {
      if (!dryRun) removeLink(place);
      removed.push(slash(place));
    } else if (copyOf && sameLocation(copyOf, targetDir)) {
      if (!dryRun) removeOurFiles(place);
      removed.push(slash(place));
    } else {
      kept.push(slash(place));
    }
  }

  if (kindOf(targetDir) !== 'none') {
    if (marker) {
      if (!dryRun) removeOurFiles(targetDir);
      removed.push(slash(targetDir));
    } else {
      kept.push(slash(targetDir));
    }
  }

  return { ok: true, action: 'uninstall', dryRun, mode: marker?.mode ?? null, removed, kept };
}

// ── 출력 ─────────────────────────────────────────────────────────────────────

/** JSON은 한글을 \uXXXX 로 내보낸다. 코드 페이지가 UTF-8이 아닌 창에서 받아도 깨지지 않게(회의 도구의 --json 과 같은 이유). */
export function printJson(value) {
  const text = JSON.stringify(value, null, 2).replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  process.stdout.write(`${text}\n`);
}

export function describeInstall(result) {
  const pre = result.dryRun ? '[미리 보기] ' : '';
  const lines = [
    `${pre}스킬을 놓았습니다: ${result.skill.path}${result.skill.changed ? '' : ' (바뀐 것 없음)'}`,
    `${pre}  회의 도구: ${result.command}`,
  ];
  if (result.mode === 'skill-only') {
    lines.push(`${pre}  회의 도구를 스킬 폴더에 복사해 두었습니다. 이 스킬은 받은 저장소(${result.source}) 없이도 동작합니다.`);
  }
  for (const agent of result.agents) {
    const mark = agent.status === 'ready' ? '✓' : agent.status === 'blocked' ? '!' : '–';
    lines.push(`${pre}  ${mark} ${agent.label}: ${agent.note}`);
  }
  for (const item of result.also) {
    lines.push(`${pre}  ${item.status === 'ready' ? '✓' : '!'} ${item.path}${item.how ? ` (${HOW_TEXT[item.how] ?? item.how})` : ''}`);
  }
  for (const warning of result.warnings) lines.push(`${pre}주의: ${warning}`);
  if (result.agents.every((agent) => agent.status !== 'ready') && result.also.length === 0) {
    lines.push(`${pre}이 컴퓨터에서 아는 에이전트를 찾지 못했습니다. 쓰는 에이전트의 스킬 폴더를 --also <폴더> 로 알려 주세요.`);
  }
  lines.push(`${pre}새로 여는 대화부터 "회의 열어 줘"처럼 말하면 이 스킬이 쓰입니다.`);
  return lines;
}

function describeUninstall(result) {
  const pre = result.dryRun ? '[미리 보기] ' : '';
  const lines = result.removed.map((item) => `${pre}지웠습니다: ${item}`);
  for (const item of result.kept) lines.push(`${pre}건드리지 않았습니다(AICouncil이 놓은 것이 아님): ${item}`);
  if (lines.length === 0) lines.push(`${pre}설치된 스킬이 없습니다.`);
  return lines;
}

function main(argv) {
  const options = optionsFromArgs(argv);
  if (options.help) {
    console.log(usage());
    return 0;
  }
  if (options.uninstall) {
    const result = uninstallSkill(options);
    if (options.json) printJson(result);
    else console.log(describeUninstall(result).join('\n'));
    return 0;
  }
  const result = installSkill(options);
  if (options.json) printJson(result);
  else console.log(describeInstall(result).join('\n'));
  return 0;
}

// 다른 스크립트가 불러다 쓸 때는 아무것도 실행하지 않는다.
if (process.argv[1] && sameLocation(realLocation(process.argv[1]), realLocation(fileURLToPath(import.meta.url)))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (process.argv.includes('--json')) printJson({ ok: false, error: message });
    else console.error(message);
    process.exitCode = 1;
  }
}
