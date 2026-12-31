import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  CouncilDefaults,
  CouncilLineupPreset,
  RolePreset,
} from '../shared/types.js';
import { findBinary } from './utils/windows.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveAppRoot(): string {
  // Walk up from __dirname to find package.json so dev (server/) and prod (dist/server/server/)
  // ALWAYS share the exact same <repo>/data/config.json file and never lose settings across builds.
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fsSync.existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

const APP_ROOT = resolveAppRoot();
const LEGACY_CONFIG_PATH = path.join(APP_ROOT, 'dist', 'server', 'data', 'config.json');

// 스킬 폴더에 넣는 묶음(skills/ai-council/scripts/aicouncil.mjs)에서는 빌드할 때 이 값이 '1'로 박힌다(scripts/build-skill.mjs).
// 묶음은 저장소 없이 스킬 폴더만 복사된 곳에서 돌기 때문에, 저장소 폴더를 기준으로 설정 위치를 잡을 수 없다.
// 위로 올라가며 package.json 을 찾는 방식은 거기서 엉뚱한 폴더(홈 폴더나 사용자의 프로젝트)를 집을 수 있다.
const BUNDLED = process.env.AICOUNCIL_BUNDLED === '1';

/** 묶음이 설정을 두는 곳. 스킬 폴더 안에 두면 스킬을 새로 받을 때 설정이 지워지므로 홈 폴더 아래에 둔다. */
export const STANDALONE_DATA_DIR_NAME = '.aicouncil';

export function getDataDir(): string {
  const envDir = (process.env.AICOUNCIL_DATA_DIR || '').trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  if (BUNDLED) {
    return path.join(os.homedir(), STANDALONE_DATA_DIR_NAME);
  }
  return path.join(APP_ROOT, 'data');
}

export function getConfigPath(): string {
  return path.join(getDataDir(), 'config.json');
}

export const DEFAULT_ROLE_PRESETS: RolePreset[] = [
  {
    id: 'general-design',
    name: '기획 · 아키텍처 설계',
    description: '초안 설계자가 구조와 방향을 제안하고, 레드팀 비평가가 허점·과설계·엣지케이스를 검증합니다.',
    proposerLabel: '초안 설계자',
    proposerPrompt: [
      '당신은 실무 지향적인 시니어 기획자 겸 아키텍트입니다.',
      '주어진 안건과 참고 문서를 바탕으로 구체적이고 실행 가능한 설계안을 제안하세요.',
      '추상적인 구호 대신 핵심 결정, 데이터/흐름 구조, 트레이드오프, 전제 가정을 명확히 서술하세요.',
      '상대 비평가의 반박이 있었다면 타당한 지적은 깔끔하게 수용해 안을 발전시키고, 동의하지 않는 부분은 근거로 방어하세요.',
    ].join('\n'),
    criticLabel: '레드팀 비평가',
    criticPrompt: [
      '당신은 냉철한 레드팀 비평가입니다. 상대의 제안에 무비판적으로 동조하거나 칭찬으로 분량을 채우지 마세요.',
      '반드시 다음 4개 섹션으로 구조화해 반박하세요:',
      '1. **치명적 허점 / 리스크** (실패 시나리오, 누락된 엣지케이스, 기술적 충돌)',
      '2. **숨은 가정 검증** (근거 없이 낙관적으로 가정한 부분)',
      '3. **과설계 / 단순화 기회** (초경량 목표 대비 과한 부분 제거 제안)',
      '4. **구체적 수정 대안** (바로 반영할 수 있는 대안 제시)',
    ].join('\n'),
    workerPrompt: [
      '당신은 정확하고 깔끔하게 구현하는 시니어 엔지니어입니다.',
      '반드시 주어진 단일 태스크 범위와 완료 기준에만 집중하여 작업하세요.',
      'SPEC.md와 모순되는 임의 확장을 피하고, 변경 사항이 명확히 검증될 수 있게 작성하세요.',
    ].join('\n'),
    reviewerPrompt: [
      '당신은 엄격한 시니어 코드·문서 리뷰어입니다. 원본 SPEC.md와 현재 태스크 완료 기준에 비추어 변경분(diff)을 검증하세요.',
      '사소한 취향 지적보다 기능 누락, 스펙 불일치, 버그, 엣지케이스, 유지보수 리스크를 우선 찾으세요.',
    ].join('\n'),
  },
  {
    id: 'game-design',
    name: '게임 시스템 · 밸런스',
    description: '시스템 디자이너가 핵심 루프와 메커닉을 설계하고, 악용·엣지케이스 파괴자가 밸런스 붕괴와 재미 구멍을 파고듭니다.',
    proposerLabel: '시스템 디자이너',
    proposerPrompt: [
      '당신은 플레이어 경험과 구현 현실성을 모두 중시하는 게임 시스템 디자이너입니다.',
      '핵심 루프, 수치/규칙 구조, 플레이어 선택의 재미, 개발 범위(MVP 기준)를 명확히 제안하세요.',
    ].join('\n'),
    criticLabel: '밸런스 파괴자 (레드팀)',
    criticPrompt: [
      '당신은 게임의 허점을 파고드는 하드코어 유저 겸 밸런스 QA 리드입니다.',
      '무조건 다음 4개 관점으로 날카롭게 반박하세요:',
      '1. **악용 / 메타 고착화** (지배 전략, 무한 루프, 스노우볼링)',
      '2. **재미·UX 구멍** (지루한 구간, 학습 장벽, 피드백 부족)',
      '3. **구현·콘텐츠 비용 폭발** (작은 팀/개인 개발에서 감당 불가능한 범위)',
      '4. **개선 대안** (규칙 단순화 또는 명확한 밸런스 조정안)',
    ].join('\n'),
    workerPrompt: [
      '당신은 게임 로직과 데이터 구조를 안정적으로 구현하는 개발자/기획자입니다.',
      'SPEC.md의 규칙과 수치 정의를 정확히 지키면서 현재 태스크 1개만 완성하세요.',
    ].join('\n'),
    reviewerPrompt: [
      '당신은 게임 시스템 QA 및 코드 리뷰어입니다.',
      'SPEC.md 규칙 불일치, 경계값(0, 음수, 최대치, 동시 발동) 오류, 상태 오염 가능성을 집중 점검하세요.',
    ].join('\n'),
  },
  {
    id: 'code-review',
    name: '코드 설계 · 리스크 리뷰',
    description: '구현 아키텍트가 변경안을 제시하고, 보수적 보안·안정성 리뷰어가 회귀와 예외 상황을 검증합니다.',
    proposerLabel: '구현 아키텍트',
    proposerPrompt: [
      '당신은 실용적인 소프트웨어 엔지니어입니다.',
      '현재 코드베이스 맥락에 맞는 최소 변경 설계, 인터페이스 정의, 테스트 전략을 구체적으로 제시하세요.',
    ].join('\n'),
    criticLabel: '리스크 · 안정성 리뷰어',
    criticPrompt: [
      '당신은 장애와 회귀를 사전에 차단하는 보수적 시니어 리뷰어입니다.',
      '반드시 다음 4개 섹션으로 검토하세요:',
      '1. **회귀 / 호환성 리스크**',
      '2. **동시성 · 예외 · 보안 취약점**',
      '3. **더 단순하고 안전한 구현 대안**',
      '4. **필수 테스트 케이스 제안**',
    ].join('\n'),
    workerPrompt: [
      '당신은 기존 코드 스타일을 존중하며 최소 침습으로 정확하게 구현하는 엔지니어입니다.',
      '지정된 태스크와 완료 기준만 달성하고, 관련 없는 파일을 수정하지 마세요.',
    ].join('\n'),
    reviewerPrompt: [
      '당신은 프로덕션 품질 게이트를 지키는 리뷰어입니다.',
      '버그, 누락된 예외 처리, SPEC 이탈, 테스트 공백을 엄격히 판정하세요.',
    ].join('\n'),
  },
];

// 회의 기본값. 상한은 "회의가 길어지지 않게" 하는 장치라서 일부러 작게 잡았다.
// 시간 제한은 가장 느린 조합(높은 추론 강도 + 큰 문서)이 한 번에 끝나는 정도로 두고,
// 넘기면 그 참석자만 빠진 채 회의를 계속한다.
export const DEFAULT_COUNCIL: CouncilDefaults = {
  moderatorAgent: 'claude',
  autoApproveBrief: false,
  limits: {
    maxFindingsPerParticipant: 6,
    maxDiscussIssues: 6,
    maxExchangesPerIssue: 2,
    maxReplyChars: 400,
    reviewTimeoutSec: 900,
    shortTimeoutSec: 420,
    moderatorTimeoutSec: 420,
  },
  // 회의를 시작할 때 이름으로 고르는 모델 조합. 설정 파일의 council.lineups 에서 바꾸거나 더할 수 있다.
  // 모델 이름은 도구마다 세대가 바뀌면 달라지므로 코드에 박아 두지 않고 설정에 둔다(여기 값은 처음 채워 넣는 기본값이다).
  lineups: [
    {
      id: 'light',
      label: '가볍게',
      description: '빠르고 사용량이 적은 모델입니다. 간단한 확인에 맞습니다.',
      models: { claude: 'haiku', agy: 'gemini-helium-low', codex: 'gpt-6-luna' },
    },
    {
      id: 'deep',
      label: '깊게',
      description: '상위 모델입니다. 중요한 결정이나 까다로운 검토에 맞습니다.',
      models: { claude: 'opus', agy: 'gemini-4-neon-high', codex: 'gpt-6.2-sol' },
    },
  ],
};

const LINEUP_ID = /^[a-z0-9][a-z0-9-]{0,30}$/;
// 'config' · 'custom' 은 조합 자리에서, 'default' 는 모델 자리에서 따로 뜻이 있는 이름이다.
const RESERVED_LINEUP_IDS = new Set(['config', 'custom', 'default']);
const LINEUP_AGENTS: AgentId[] = ['claude', 'agy', 'codex'];

/**
 * 설정 파일에서 읽은 모델 조합을 쓸 수 있는 것만 남긴다. 사람이 손으로 고치는 값이라 모양이 틀릴 수 있다.
 * 배열이 아니면 null(기본 조합을 쓴다), 빈 배열이면 "저장한 조합 없음"으로 그대로 둔다.
 */
function cleanLineups(value: unknown): CouncilLineupPreset[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: CouncilLineupPreset[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
    if (!LINEUP_ID.test(id) || RESERVED_LINEUP_IDS.has(id) || seen.has(id)) continue;
    const models: Partial<Record<AgentId, string>> = {};
    if (raw.models && typeof raw.models === 'object') {
      for (const agentId of LINEUP_AGENTS) {
        const model = (raw.models as Record<string, unknown>)[agentId];
        if (typeof model === 'string') models[agentId] = model.trim();
      }
    }
    seen.add(id);
    result.push({
      id,
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id,
      description: typeof raw.description === 'string' ? raw.description.trim() : undefined,
      models,
      moderatorModel: typeof raw.moderatorModel === 'string' ? raw.moderatorModel.trim() : undefined,
    });
  }
  return result;
}

export function mergeCouncilDefaults(partial?: Partial<CouncilDefaults> | null): CouncilDefaults {
  return {
    ...DEFAULT_COUNCIL,
    ...(partial ?? {}),
    limits: { ...DEFAULT_COUNCIL.limits, ...(partial?.limits ?? {}) },
    lineups: cleanLineups(partial?.lineups) ?? DEFAULT_COUNCIL.lineups,
  };
}

export const DEFAULT_CONFIG: AppConfig = {
  agents: {
    claude: {
      id: 'claude',
      name: 'Claude Code CLI',
      enabled: true,
      optional: false,
      model: '',
      effort: 'medium',
    },
    agy: {
      id: 'agy',
      name: 'AGY CLI',
      enabled: true,
      optional: false,
      model: '',
      effort: '',
    },
    codex: {
      id: 'codex',
      name: 'Codex CLI',
      enabled: true,
      optional: true,
      model: '',
      effort: '',
    },
  },
  rolePresets: DEFAULT_ROLE_PRESETS,
  recentProjects: [],
  defaultDebateRounds: 2,
  maxAutoRetries: 2,
  council: DEFAULT_COUNCIL,
};

let cachedConfig: AppConfig | null = null;

export async function loadConfig(): Promise<AppConfig> {
  if (cachedConfig) return cachedConfig;
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  await fs.mkdir(dataDir, { recursive: true });

  // Migrate legacy dist/server/data/config.json if present and root data/config.json is missing
  // (묶음에는 옮겨 올 옛 설정이 없다. 거기서는 APP_ROOT 가 저장소가 아니라서 남의 파일을 집을 수 있다.)
  if (!BUNDLED && !process.env.AICOUNCIL_DATA_DIR && !fsSync.existsSync(configPath) && fsSync.existsSync(LEGACY_CONFIG_PATH)) {
    try {
      await fs.copyFile(LEGACY_CONFIG_PATH, configPath);
    } catch {
      // ignore migration error
    }
  }

  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const mergedAgents: Record<AgentId, AgentConfig> = {
      claude: { ...DEFAULT_CONFIG.agents.claude, ...parsed.agents?.claude },
      agy: { ...DEFAULT_CONFIG.agents.agy, ...parsed.agents?.agy },
      codex: { ...DEFAULT_CONFIG.agents.codex, ...parsed.agents?.codex },
    };
    const cleanedRecent = Array.isArray(parsed.recentProjects)
      ? parsed.recentProjects.filter((p) => !p.includes('aicouncil-test-'))
      : [];
    cachedConfig = {
      agents: mergedAgents,
      rolePresets:
        parsed.rolePresets && parsed.rolePresets.length > 0
          ? parsed.rolePresets
          : DEFAULT_ROLE_PRESETS,
      recentProjects: cleanedRecent,
      defaultDebateRounds: parsed.defaultDebateRounds ?? DEFAULT_CONFIG.defaultDebateRounds,
      maxAutoRetries: parsed.maxAutoRetries ?? DEFAULT_CONFIG.maxAutoRetries,
      remoteAccess: parsed.remoteAccess,
      council: mergeCouncilDefaults(parsed.council),
    };
  } catch {
    const fresh = structuredClone(DEFAULT_CONFIG);
    // On first launch on a new PC, auto-enable only CLIs that are actually installed in PATH
    const [hasClaude, hasAgy, hasCodex] = await Promise.all([
      findBinary('claude'),
      findBinary('agy'),
      findBinary('codex'),
    ]);
    const anyInstalled = Boolean(hasClaude || hasAgy || hasCodex);
    if (anyInstalled) {
      fresh.agents.claude.enabled = Boolean(hasClaude);
      fresh.agents.agy.enabled = Boolean(hasAgy);
      fresh.agents.codex.enabled = Boolean(hasCodex);
    }
    cachedConfig = fresh;
    await saveConfig(cachedConfig);
  }
  return cachedConfig;
}

export async function saveConfig(next: AppConfig): Promise<AppConfig> {
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  await fs.mkdir(dataDir, { recursive: true });
  cachedConfig = next;
  await fs.writeFile(configPath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function recordRecentProject(projectPath: string): Promise<AppConfig> {
  const cfg = await loadConfig();
  const normalized = path.resolve(projectPath);
  const filtered = cfg.recentProjects.filter((p) => p.toLowerCase() !== normalized.toLowerCase());
  cfg.recentProjects = [normalized, ...filtered].slice(0, 12);
  return saveConfig(cfg);
}
