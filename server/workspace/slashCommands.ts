import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SlashCommandDef } from '../../shared/types.js';

export const BUILTIN_SLASH_COMMANDS: SlashCommandDef[] = [
  // ── Workflow Slash Commands (work identically across Claude / AGY / Codex) ──
  {
    command: '/plan',
    label: '설계 · 계획 우선',
    description: '코드를 수정하기 전에 아키텍처, 변경 파일 목록, 엣지케이스와 실행 계획을 먼저 수립합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[기획/작업 주제]',
    promptTemplate:
      '[워크플로우 지시: /plan — 설계·계획 우선 모드]\n실제 파일 수정 전에 ① 현재 구조 분석 ② 변경할 파일 및 인터페이스 설계 ③ 리스크·엣지케이스 ④ 단계별 구현 계획을 명확히 정리하세요.',
  },
  {
    command: '/boost',
    label: '울트라 부스트 심층 분석',
    description: '1회성 Ultra Boost를 켜고 최고 추론 강도로 다각도 검증과 깊은 분석을 수행합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[고난도 작업 지시]',
    ultraBoost: true,
    promptTemplate:
      '[워크플로우 지시: /boost — 심층 추론 & 엄격 검증]\n단순 초안이 아니라 숨은 가정, 엣지케이스, 대안 비교, 자가 검증까지 최고 수준으로 파고들어 결과를 제시하세요.',
  },
  {
    command: '/review',
    label: '코드 · Diff 비판적 리뷰',
    description: '최근 변경 사항과 코드를 버그·보안·회귀·성능 관점에서 레드팀 수준으로 검수합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[리뷰 대상/초점]',
    promptTemplate:
      '[워크플로우 지시: /review — 코드·변경점 집중 리뷰]\n프로젝트의 최근 변경 사항과 핵심 코드를 근거 기반으로 검수하고, [치명적 버그 / 엣지케이스 / 설계 개선점 / 구체적 수정안] 순서로 정리하세요.',
  },
  {
    command: '/grill',
    label: '요구사항 · 설계 인터뷰',
    description: '구현 전 애매한 요구사항과 결정이 필요한 설계 포인트를 핵심 질문으로 뽑아냅니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[검토할 기능/안건]',
    promptTemplate:
      '[워크플로우 지시: /grill — 설계 쟁점 인터뷰]\n바로 코드를 작성하지 말고, 구현 전 반드시 확정해야 할 모호한 요구사항·설계 트레이드오프·예외 조건을 우선순위별 질문과 추천안 형태로 정리해 주세요.',
  },
  {
    command: '/goal',
    label: '목표 완주 실행',
    description: '구현부터 빌드·테스트 검증까지 중간에 멈추지 않고 완료 기준을 충족하도록 끝까지 수행합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[완료 목표]',
    promptTemplate:
      '[워크플로우 지시: /goal — 완료 기준 완주]\n요청된 목표가 실제로 동작하고 빌드·테스트·타입체크 등 검증을 통과할 때까지 끝까지 완주한 뒤, 검증 결과와 잔여 이슈를 보고하세요.',
  },
  {
    command: '/fix',
    label: '버그 원인 추적 · 최소 수정',
    description: '증상의 근본 원인을 먼저 특정한 뒤 최소 범위로 수정하고 재현/회귀를 검증합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[버그 증상/에러]',
    promptTemplate:
      '[워크플로우 지시: /fix — 근본 원인 추적 & 최소 수정]\n추측으로 고치지 말고 실제 코드·로그에서 근본 원인을 먼저 특정한 뒤, 부작용이 없는 최소 범위로 수정하고 검증 결과를 보고하세요.',
  },
  {
    command: '/refactor',
    label: '동작 보존 리팩토링',
    description: '외부 동작을 유지하면서 중복 제거, 모듈 분리, 가독성·타입 안정성을 개선합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[대상 파일/모듈]',
    promptTemplate:
      '[워크플로우 지시: /refactor — 동작 보존 리팩토링]\n기존 기능과 계약을 깨지 않도록 주의하면서 구조 단순화·중복 제거·타입 정리를 수행하고 빌드/테스트로 무결성을 검증하세요.',
  },
  {
    command: '/handoff',
    label: 'HANDOFF.md 압축 정리',
    description: '현재까지의 작업 맥락을 핵심만 남도록 압축해 다음 담당자가 바로 이어받게 정리합니다.',
    category: 'workflow',
    source: 'builtin',
    argHint: '[강조할 사항]',
    modes: ['relay'],
    promptTemplate:
      '[워크플로우 지시: /handoff — 컨텍스트 압축 정리]\n새로운 대형 구현을 시작하지 말고, 현재까지의 완료 사항·실제 변경 파일·남은 리스크·다음 담당자의 즉시 실행 체크리스트만 간결하게 압축해 HANDOFF.md용 [인수인계 요약]으로 정리하세요.',
  },

  // ── Built-in In-Page Shell Commands ──
  {
    command: '/ps',
    label: 'PowerShell 실행',
    description: '하단 PowerShell 콘솔을 열고 명령어를 즉시 실행합니다 (인자 없으면 콘솔 열기).',
    category: 'shell',
    source: 'builtin',
    argHint: '[PowerShell 명령어]',
  },
  {
    command: '/cmd',
    label: 'CMD (명령 프롬프트) 실행',
    description: '하단 CMD 콘솔을 열고 명령어를 즉시 실행합니다 (인자 없으면 콘솔 열기).',
    category: 'shell',
    source: 'builtin',
    argHint: '[CMD 명령어]',
  },
  {
    command: '/shell',
    label: '쉘 콘솔 열기 / 실행',
    description: '현재 OS 기본 쉘(Windows PowerShell / Linux bash) 콘솔을 열거나 명령을 실행합니다.',
    category: 'shell',
    source: 'builtin',
    argHint: '[명령어]',
  },

  // ── Built-in UI Actions ──
  {
    command: '/next',
    label: '다음 담당자 1턴 실행',
    description: '현재 차례 에이전트를 1턴 실행합니다 (뒤에 지시를 적으면 PM 지시로 전달).',
    category: 'action',
    source: 'builtin',
    argHint: '[추가 지시]',
    modes: ['relay'],
  },
  {
    command: '/cycle',
    label: '전체 파이프라인 1사이클 실행',
    description: '활성화된 모든 에이전트를 순서대로 1바퀴 자동 릴레이합니다.',
    category: 'action',
    source: 'builtin',
    argHint: '[추가 지시]',
    modes: ['relay'],
  },
  {
    command: '/note',
    label: 'PM 메모만 남기기',
    description: '에이전트를 실행하지 않고 단톡방과 HANDOFF.md에 사용자 지시만 기록합니다.',
    category: 'action',
    source: 'builtin',
    argHint: '<메모 내용>',
    modes: ['relay'],
  },
  {
    command: '/usage',
    label: '모델별 실시간 사용량 보기',
    description: '오늘/주간/누적 모델별 토큰·호출 수·비용 및 실시간 사용량 대시보드를 엽니다.',
    category: 'action',
    source: 'builtin',
  },
  {
    command: '/settings',
    label: '에이전트 · 모델 설정 열기',
    description: 'Claude / AGY / Codex 모델 및 추론 강도(Effort) 설정 모달을 엽니다.',
    category: 'action',
    source: 'builtin',
  },
];

interface DiscoveredSkillEntry {
  def: SlashCommandDef;
  filePath: string;
}

function parseFrontmatter(raw: string): {
  name?: string;
  description?: string;
  body: string;
} {
  const normalized = raw.replace(/^\uFEFF/, '');
  if (!normalized.startsWith('---')) {
    return { body: normalized.trim() };
  }
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { body: normalized.trim() };
  }
  const yamlBlock = match[1];
  const body = match[2].trim();
  let name: string | undefined;
  let description: string | undefined;

  for (const line of yamlBlock.split(/\r?\n/)) {
    const nm = line.match(/^name\s*:\s*(.+)$/);
    if (nm) {
      name = nm[1].trim().replace(/^['"]|['"]$/g, '');
      continue;
    }
    const dm = line.match(/^description\s*:\s*(.+)$/);
    if (dm) {
      description = dm[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return { name, description, body };
}

function extractFallbackDescription(body: string, fallback: string): string {
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('```') || trimmed.startsWith('<!--')) continue;
    const clean = trimmed.replace(/^#+\s*/, '').trim();
    if (clean.length > 0) {
      return clean.length > 110 ? `${clean.slice(0, 107)}...` : clean;
    }
  }
  return fallback;
}

function sanitizeCmdSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[^a-z0-9가-힣._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function scanMarkdownCommandDir(
  dirPath: string,
  source: string,
  out: Map<string, DiscoveredSkillEntry>
): Promise<void> {
  if (!fsSync.existsSync(dirPath)) return;
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    const filePath = path.join(dirPath, entry.name);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const { name, description, body } = parseFrontmatter(raw);
      const slug = sanitizeCmdSlug(name || entry.name.replace(/\.md$/i, ''));
      if (!slug) continue;
      const command = `/${slug}`;
      if (out.has(command)) continue;
      const trimmedBody = body.length > 10_000 ? `${body.slice(0, 10_000)}\n...(이하 생략)...` : body;
      out.set(command, {
        filePath,
        def: {
          command,
          label: name || slug,
          description: description || extractFallbackDescription(body, `${source} 커스텀 명령어`),
          category: 'skill',
          source,
          argHint: '[추가 지시]',
          promptTemplate: `[커스텀 명령어 / 스킬: ${command} (${source})]\n아래 지침을 준수하여 작업을 수행하세요:\n\n${trimmedBody}`,
        },
      });
    } catch {
      // skip unreadable file
    }
  }
}

async function scanSkillsDir(
  dirPath: string,
  source: string,
  out: Map<string, DiscoveredSkillEntry>
): Promise<void> {
  if (!fsSync.existsSync(dirPath)) return;
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillMd = path.join(dirPath, entry.name, 'SKILL.md');
    if (!fsSync.existsSync(skillMd)) continue;
    try {
      const raw = await fs.readFile(skillMd, 'utf8');
      const { name, description, body } = parseFrontmatter(raw);
      const slug = sanitizeCmdSlug(name || entry.name);
      if (!slug) continue;
      const command = `/${slug}`;
      if (out.has(command)) continue;
      const trimmedBody = body.length > 10_000 ? `${body.slice(0, 10_000)}\n...(이하 생략)...` : body;
      out.set(command, {
        filePath: skillMd,
        def: {
          command,
          label: name || entry.name,
          description: description || extractFallbackDescription(body, `${source} 스킬`),
          category: 'skill',
          source,
          argHint: '[추가 지시]',
          promptTemplate: `[스킬 실행: ${command} (${source})]\n아래 SKILL.md 지침을 준수하여 작업을 수행하세요:\n\n${trimmedBody}`,
        },
      });
    } catch {
      // skip unreadable skill
    }
  }
}

export async function listSlashCommands(projectPath?: string): Promise<SlashCommandDef[]> {
  const discovered = new Map<string, DiscoveredSkillEntry>();
  const builtinNames = new Set(BUILTIN_SLASH_COMMANDS.map((c) => c.command));
  const home = os.homedir();

  // 1. Project-local custom commands & skills (highest priority)
  if (projectPath?.trim()) {
    const root = path.resolve(projectPath.trim());
    await scanMarkdownCommandDir(path.join(root, '.claude', 'commands'), '프로젝트 .claude', discovered);
    await scanMarkdownCommandDir(path.join(root, '.agent', 'workflows'), '프로젝트 .agent', discovered);
    await scanSkillsDir(path.join(root, '.claude', 'skills'), '프로젝트 스킬', discovered);
    await scanSkillsDir(path.join(root, '.agents', 'skills'), '프로젝트 스킬', discovered);
  }

  // 2. User-global Claude / Antigravity / Codex commands & skills
  await scanMarkdownCommandDir(path.join(home, '.claude', 'commands'), '전역 Claude', discovered);
  await scanSkillsDir(path.join(home, '.claude', 'skills'), '전역 Claude', discovered);
  await scanSkillsDir(path.join(home, '.gemini', 'antigravity', 'skills'), '전역 AGY', discovered);
  await scanSkillsDir(path.join(home, '.codex', 'skills'), '전역 Codex', discovered);

  const customList: SlashCommandDef[] = [];
  for (const [cmd, entry] of discovered.entries()) {
    if (!builtinNames.has(cmd)) {
      customList.push(entry.def);
    }
  }
  customList.sort((a, b) => a.command.localeCompare(b.command));

  return [...BUILTIN_SLASH_COMMANDS, ...customList];
}
