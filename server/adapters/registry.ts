import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  ModelOption,
} from '../../shared/types.js';
import type { AgentAdapter } from './types.js';
import { ClaudeAdapter } from './claude.js';
import { AgyAdapter } from './agy.js';
import { CodexAdapter } from './codex.js';
import { findBinary } from '../utils/windows.js';

const execFileAsync = promisify(execFile);

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CODEX_DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

const adapters: Record<AgentId, AgentAdapter> = {
  claude: new ClaudeAdapter(),
  agy: new AgyAdapter(),
  codex: new CodexAdapter(),
};

export function getAdapter(id: AgentId): AgentAdapter {
  const adapter = adapters[id];
  if (!adapter) {
    throw new Error(`지원하지 않는 에이전트입니다: ${id}`);
  }
  return adapter;
}

/**
 * 테스트 전용 교체 지점. 실제 CLI를 부르면 한 번에 몇 분과 사용량이 들어서, 회의의 흐름 · 규칙은
 * 정해진 답을 돌려주는 가짜 어댑터로 검증한다. 돌려주는 함수를 부르면 원래 어댑터로 되돌린다.
 */
export function setAdapterForTesting(id: AgentId, adapter: AgentAdapter): () => void {
  const original = adapters[id];
  adapters[id] = adapter;
  return () => {
    adapters[id] = original;
  };
}

export async function checkAllAgentsHealth(config: AppConfig): Promise<AgentHealth[]> {
  const ids: AgentId[] = ['claude', 'agy', 'codex'];
  return Promise.all(
    ids.map(async (id) => {
      const cfg = config.agents[id];
      const binaryPath = await findBinary(adapters[id].binaryName);
      return {
        id,
        name: cfg.name,
        installed: Boolean(binaryPath),
        binaryPath,
        enabled: cfg.enabled,
        model: cfg.model,
        effort: cfg.effort,
      };
    })
  );
}

function prettifyClaudeModelId(id: string): string {
  return id
    .split('-')
    .map((part, idx, arr) => {
      if (idx === 0) return part.charAt(0).toUpperCase() + part.slice(1);
      if (/^\d+$/.test(part) && idx > 0 && /^\d+$/.test(arr[idx - 1])) {
        return `.${part}`;
      }
      if (/^\d+$/.test(part)) return ` ${part}`;
      return ` ${part.charAt(0).toUpperCase() + part.slice(1)}`;
    })
    .join('')
    .replace(/\s+\./g, '.');
}

export async function listClaudeModels(): Promise<ModelOption[]> {
  const aliases: ModelOption[] = [
    { id: 'opus', label: 'Opus 최신 별칭 (opus)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'sonnet', label: 'Sonnet 최신 별칭 (sonnet)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'fable', label: 'Fable 최신 별칭 (fable)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'haiku', label: 'Haiku 최신 별칭 (haiku)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'best', label: '최고 티어 자동 선택 (best)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'opusplan', label: 'Opus 기획 + Sonnet 실행 (opusplan)', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'opus[1m]', label: 'Opus 1M 컨텍스트 (opus[1m])', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
    { id: 'sonnet[1m]', label: 'Sonnet 1M 컨텍스트 (sonnet[1m])', group: '자동 최신 별칭', efforts: CLAUDE_EFFORTS },
  ];

  // Curated latest concrete Claude Code models + dynamically discovered local usage/settings models
  const concreteIds = new Set<string>([
    'claude-fable-5-2',
    'claude-opus-5-5',
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
  ]);

  const claudeDir = path.join(os.homedir(), '.claude');
  try {
    const settingsRaw = await fs.readFile(path.join(claudeDir, 'settings.json'), 'utf8');
    const settings = JSON.parse(settingsRaw) as {
      model?: string;
      modelSettings?: Record<string, unknown>;
    };
    if (typeof settings.model === 'string' && settings.model.startsWith('claude-')) {
      concreteIds.add(settings.model);
    }
    if (settings.modelSettings && typeof settings.modelSettings === 'object') {
      for (const key of Object.keys(settings.modelSettings)) {
        if (key.startsWith('claude-')) concreteIds.add(key);
      }
    }
  } catch {
    // ignore
  }

  try {
    const statsRaw = await fs.readFile(path.join(claudeDir, 'stats-cache.json'), 'utf8');
    const stats = JSON.parse(statsRaw) as { modelUsage?: Record<string, unknown> };
    if (stats.modelUsage && typeof stats.modelUsage === 'object') {
      for (const key of Object.keys(stats.modelUsage)) {
        if (key.startsWith('claude-')) concreteIds.add(key);
      }
    }
  } catch {
    // ignore
  }

  // Sort concrete models: newest family/version first
  const tierRank = (id: string) => {
    if (id.includes('fable')) return 0;
    if (id.includes('opus')) return 1;
    if (id.includes('sonnet')) return 2;
    if (id.includes('haiku')) return 3;
    return 4;
  };
  const sortedConcrete = Array.from(concreteIds).sort((a, b) => {
    const diff = tierRank(a) - tierRank(b);
    return diff !== 0 ? diff : b.localeCompare(a);
  });

  const concreteOptions: ModelOption[] = sortedConcrete.map((id) => ({
    id,
    label: `${prettifyClaudeModelId(id)} (${id})`,
    group: '고정 모델 버전',
    efforts: CLAUDE_EFFORTS,
  }));

  return [...aliases, ...concreteOptions];
}

export async function listCodexModels(): Promise<ModelOption[]> {
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  try {
    const raw = await fs.readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        priority?: number;
        supported_reasoning_levels?: Array<{ effort?: string }>;
      }>;
    };

    if (Array.isArray(parsed.models) && parsed.models.length > 0) {
      const visible = parsed.models
        .filter((m) => m.slug && m.visibility !== 'hide')
        .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));

      if (visible.length > 0) {
        return visible.map((m) => {
          const slug = m.slug!;
          const efforts = (m.supported_reasoning_levels ?? [])
            .map((e) => e.effort)
            .filter((e): e is string => Boolean(e));
          return {
            id: slug,
            label: `${m.display_name || slug} (${slug})`,
            group: 'Codex 로컬 캐시 (최신)',
            efforts: efforts.length > 0 ? efforts : CODEX_DEFAULT_EFFORTS,
          };
        });
      }
    }
  } catch {
    // fallback below if ~/.codex/models_cache.json does not exist yet
  }

  return [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol (gpt-6.2-sol)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra (gpt-6.2-astra)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (gpt-6.1-terra)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol (gpt-6.1-sol)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6-astra', label: 'GPT-6-Astra (gpt-6-astra)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6-sol', label: 'GPT-6-Sol (gpt-6-sol)', efforts: CODEX_DEFAULT_EFFORTS },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna (gpt-6-luna)', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  ];
}

let agyModelsCache: { fetchedAt: number; models: ModelOption[] } | null = null;

export function clearModelsCache(): void {
  agyModelsCache = null;
}

export async function listAgyModels(forceRefresh = false): Promise<ModelOption[]> {
  if (!forceRefresh && agyModelsCache && Date.now() - agyModelsCache.fetchedAt < 5 * 60_000) {
    return agyModelsCache.models;
  }

  const binary = await findBinary('agy');
  if (!binary) return [];

  try {
    const { stdout } = await execFileAsync(binary, ['models'], {
      windowsHide: true,
      timeout: 15_000,
    });
    const models: ModelOption[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('Fetching')) continue;
      const [id, label] = trimmed.split('\t');
      if (id && !id.includes(' ')) {
        const cleanId = id.trim();
        const cleanLabel = (label || cleanId).trim();
        const group = cleanId.startsWith('gemini-')
          ? 'Gemini'
          : cleanId.startsWith('claude-')
            ? 'Claude (via AGY)'
            : '기타';
        models.push({
          id: cleanId,
          label: `${cleanLabel} (${cleanId})`,
          group,
          efforts: AGY_EFFORTS,
        });
      }
    }
    agyModelsCache = { fetchedAt: Date.now(), models };
    return models;
  } catch {
    return [];
  }
}

export async function listAllAgentModels(forceRefresh = false): Promise<AgentModelsMap> {
  const [claude, agy, codex] = await Promise.all([
    listClaudeModels(),
    listAgyModels(forceRefresh),
    listCodexModels(),
  ]);
  return { claude, agy, codex };
}
