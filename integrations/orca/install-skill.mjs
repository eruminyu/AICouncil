#!/usr/bin/env node
// AI 회의 스킬을 이 컴퓨터의 에이전트 스킬 폴더에 놓는다.
//
// 스킬 문서에는 회의 도구(cli.js)의 절대 경로가 들어가야 해서, 저장소의 원본을 그대로 복사하지 않고
// 이 저장소가 놓인 위치로 채워서 쓴다. 저장소를 옮겼으면 다시 실행하면 된다.
//
// 남의 것을 건드리지 않는 것이 이 스크립트의 첫째 규칙이다.
//  - 같은 이름의 스킬 폴더가 이미 있는데 우리가 만든 표식이 없으면 덮어쓰지 않는다.
//  - 지울 때는 우리가 쓴 파일과 우리가 건 연결만 지운다. 폴더를 통째로 지우지 않는다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_NAME = 'ai-council';
const MARKER = '.installed-by-aicouncil.json';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const templatePath = path.join(here, 'skill', SKILL_NAME, 'SKILL.md');
const cliPath = path.join(repoRoot, 'dist', 'server', 'server', 'cli.js');

function usage() {
  return [
    'AI 회의 스킬 설치',
    '',
    '사용법',
    '  node integrations/orca/install-skill.mjs [--dry-run] [--force]',
    '  node integrations/orca/install-skill.mjs --uninstall [--dry-run]',
    '',
    '선택 항목',
    '  --dry-run                  무엇을 할지만 보여 주고 아무것도 쓰지 않습니다.',
    '  --force                    같은 이름의 스킬이 이미 있어도 덮어씁니다(이 스크립트가 만든 것이 아닐 때).',
    '  --uninstall                이 스크립트가 놓은 스킬과 연결을 지웁니다.',
    '  --skills-dir <폴더>        스킬을 둘 곳. 기본: ~/.agents/skills',
    '  --claude-skills-dir <폴더> Claude Code가 스킬을 읽는 곳. 기본: ~/.claude/skills (없으면 연결을 만들지 않습니다)',
    '  --no-claude-link           Claude Code 쪽 연결을 만들지 않습니다.',
  ].join('\n');
}

function parseArgs(argv) {
  const flags = new Set();
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skills-dir' || arg === '--claude-skills-dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 뒤에 폴더가 필요합니다.`);
      values[arg.slice(2)] = value;
      i += 1;
    } else if (['--dry-run', '--force', '--uninstall', '--no-claude-link', '--help', '-h'].includes(arg)) {
      flags.add(arg);
    } else {
      throw new Error(`알 수 없는 항목입니다: ${arg}`);
    }
  }
  return { flags, values };
}

const slash = (value) => value.replace(/\\/g, '/');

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

/** 연결이 어디를 가리키는지. 읽지 못하면 null. */
function linkTarget(link) {
  try {
    return path.resolve(path.dirname(link), fs.readlinkSync(link));
  } catch {
    return null;
  }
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

function main() {
  const { flags, values } = parseArgs(process.argv.slice(2));
  if (flags.has('--help') || flags.has('-h')) {
    console.log(usage());
    return 0;
  }
  const dryRun = flags.has('--dry-run');
  const skillsDir = path.resolve(values['skills-dir'] ?? path.join(os.homedir(), '.agents', 'skills'));
  const claudeSkillsDir = path.resolve(values['claude-skills-dir'] ?? path.join(os.homedir(), '.claude', 'skills'));
  const targetDir = path.join(skillsDir, SKILL_NAME);
  const targetFile = path.join(targetDir, 'SKILL.md');
  const markerFile = path.join(targetDir, MARKER);
  const claudeLink = path.join(claudeSkillsDir, SKILL_NAME);
  const say = (text) => console.log(`${dryRun ? '[미리 보기] ' : ''}${text}`);
  const ours = fs.existsSync(markerFile);

  if (flags.has('--uninstall')) {
    if (kindOf(claudeLink) === 'link' && sameLocation(linkTarget(claudeLink) ?? '', targetDir)) {
      say(`연결을 지웁니다: ${claudeLink}`);
      if (!dryRun) removeLink(claudeLink);
    } else if (kindOf(claudeLink) !== 'none') {
      say(`건드리지 않습니다(이 스크립트가 만든 연결이 아님): ${claudeLink}`);
    }
    if (!ours) {
      say(kindOf(targetDir) === 'none' ? '설치된 스킬이 없습니다.' : `건드리지 않습니다(이 스크립트가 만든 스킬이 아님): ${targetDir}`);
      return 0;
    }
    say(`스킬을 지웁니다: ${targetDir}`);
    if (!dryRun) {
      for (const file of [targetFile, markerFile]) fs.rmSync(file, { force: true });
      try {
        fs.rmdirSync(targetDir);
      } catch {
        say(`폴더에 다른 파일이 남아 있어 폴더는 두었습니다: ${targetDir}`);
      }
    }
    return 0;
  }

  if (!fs.existsSync(cliPath)) {
    console.error(`회의 도구가 아직 빌드되지 않았습니다: ${cliPath}\n${repoRoot} 에서 "npm run build" 를 먼저 실행해 주세요.`);
    return 1;
  }
  if (kindOf(targetDir) !== 'none' && !ours && !flags.has('--force')) {
    console.error(
      `같은 이름의 스킬이 이미 있고 이 스크립트가 만든 것이 아닙니다: ${targetDir}\n내용을 확인한 뒤 덮어써도 되면 --force 를 붙여 다시 실행해 주세요.`
    );
    return 1;
  }

  const cli = `node "${slash(cliPath)}"`;
  const body = fs
    .readFileSync(templatePath, 'utf8')
    .replace(/\r\n/g, '\n')
    .replaceAll('{{AICOUNCIL_CLI}}', cli)
    .replaceAll('{{AICOUNCIL_HOME}}', slash(repoRoot));
  const leftover = body.match(/\{\{[A-Z_]+\}\}/);
  if (leftover) throw new Error(`스킬 원본에 채우지 못한 칸이 있습니다: ${leftover[0]}`);

  say(`스킬을 씁니다: ${targetFile}`);
  say(`  회의 도구: ${cli}`);
  if (!dryRun) {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetFile, body, 'utf8');
    fs.writeFileSync(markerFile, `${JSON.stringify({ source: slash(repoRoot), cli: slash(cliPath), installedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
  }

  // Claude Code는 ~/.claude/skills 만 읽는다. 복사본을 두면 저장소를 옮긴 뒤 한쪽만 낡으므로 연결로 건다.
  if (flags.has('--no-claude-link')) {
    say('Claude Code 쪽 연결은 만들지 않습니다(--no-claude-link).');
  } else if (kindOf(claudeSkillsDir) === 'none') {
    say(`Claude Code 스킬 폴더가 없어 연결을 만들지 않습니다: ${claudeSkillsDir}`);
  } else if (sameLocation(claudeSkillsDir, skillsDir)) {
    say('스킬 폴더와 Claude Code 스킬 폴더가 같은 곳이라 연결이 필요 없습니다.');
  } else {
    const existing = kindOf(claudeLink);
    if (existing === 'none') {
      say(`연결을 만듭니다: ${claudeLink} → ${targetDir}`);
      // Windows에서 정션은 관리자 권한이나 개발자 모드 없이 만들 수 있다. 다른 OS에서는 이 값이 무시되고 보통의 연결이 된다.
      if (!dryRun) fs.symlinkSync(targetDir, claudeLink, 'junction');
    } else if (existing === 'link' && sameLocation(linkTarget(claudeLink) ?? '', targetDir)) {
      say(`연결이 이미 있습니다: ${claudeLink}`);
    } else {
      say(`같은 이름이 이미 있어 연결을 만들지 않았습니다(직접 확인해 주세요): ${claudeLink}`);
    }
  }

  say('끝났습니다. 새로 여는 대화부터 "회의 열어 줘"처럼 말하면 이 스킬이 쓰입니다.');
  return 0;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
