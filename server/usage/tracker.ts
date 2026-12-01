import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ActiveUsageRun,
  AgentId,
  AgentUsageBucket,
  ClaudeLocalModelStat,
  ClaudeLocalStatsSummary,
  ModelUsageBucket,
  RateLimitAlert,
  SessionMode,
  TurnUsage,
  UsageRecord,
  UsageSnapshot,
  UsageTimeframeSummary,
} from '../../shared/types.js';
import { getDataDir } from '../config.js';
import { getAdapter } from '../adapters/registry.js';
import type { AgentRunRequest, AgentRunResult } from '../adapters/types.js';

const MAX_RECORDS = 2000;
const RATE_LIMIT_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours

const RATE_LIMIT_RE =
  /(rate[\s_-]*limit|usage[\s_-]*limit|quota[\s_-]*(exceeded|exhausted|limit)|resource_exhausted|insufficient_quota|too many requests|\b429\b|hit your limit|out of extra usage|overloaded_error)/i;

export function detectRateLimit(text?: string | null): { limited: boolean; message?: string } {
  if (!text) return { limited: false };
  const match = text.match(RATE_LIMIT_RE);
  if (!match) return { limited: false };
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => RATE_LIMIT_RE.test(l)) || text.trim();
  return {
    limited: true,
    message: line.slice(0, 180),
  };
}

export function createEmptyUsage(agentId: AgentId, model: string, isLive = true): TurnUsage {
  return {
    agentId,
    model: model || `${agentId}-default`,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    isLive,
  };
}

function getUsageFilePath(): string {
  return path.join(getDataDir(), 'usage.json');
}

type UsageListener = (snapshot: UsageSnapshot) => void;

class UsageTracker {
  private records: UsageRecord[] = [];
  private loaded = false;
  private loadingPromise: Promise<void> | null = null;
  private activeRuns = new Map<string, ActiveUsageRun>();
  private listeners = new Set<UsageListener>();
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  private claudeCacheMemo: { at: number; data?: ClaudeLocalStatsSummary } | null = null;

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadingPromise) {
      this.loadingPromise = (async () => {
        try {
          const filePath = getUsageFilePath();
          if (fsSync.existsSync(filePath)) {
            const raw = await fs.readFile(filePath, 'utf8');
            const parsed = JSON.parse(raw) as { records?: UsageRecord[] } | UsageRecord[];
            const list = Array.isArray(parsed) ? parsed : parsed?.records;
            if (Array.isArray(list)) {
              this.records = list.slice(-MAX_RECORDS);
            }
          }
        } catch {
          this.records = [];
        } finally {
          this.loaded = true;
          this.loadingPromise = null;
        }
      })();
    }
    await this.loadingPromise;
  }

  private async persist(): Promise<void> {
    try {
      const dir = getDataDir();
      await fs.mkdir(dir, { recursive: true });
      const filePath = getUsageFilePath();
      await fs.writeFile(
        filePath,
        JSON.stringify({ version: 1, records: this.records.slice(-MAX_RECORDS) }, null, 2),
        'utf8'
      );
    } catch (err) {
      console.warn('[AICouncil Usage] Failed to persist usage.json:', err);
    }
  }

  private async readClaudeLocalCache(): Promise<ClaudeLocalStatsSummary | undefined> {
    const now = Date.now();
    if (this.claudeCacheMemo && now - this.claudeCacheMemo.at < 15_000) {
      return this.claudeCacheMemo.data;
    }
    try {
      const statsPath = path.join(os.homedir(), '.claude', 'stats-cache.json');
      if (!fsSync.existsSync(statsPath)) {
        this.claudeCacheMemo = { at: now, data: undefined };
        return undefined;
      }
      const raw = await fs.readFile(statsPath, 'utf8');
      const json = JSON.parse(raw) as {
        lastComputedDate?: string;
        totalSessions?: number;
        totalMessages?: number;
        modelUsage?: Record<
          string,
          {
            inputTokens?: number;
            outputTokens?: number;
            cacheReadInputTokens?: number;
            cacheCreationInputTokens?: number;
            costUSD?: number;
          }
        >;
      };
      const models: ClaudeLocalModelStat[] = [];
      if (json.modelUsage && typeof json.modelUsage === 'object') {
        for (const [model, stat] of Object.entries(json.modelUsage)) {
          if (!stat || typeof stat !== 'object') continue;
          const inputTokens = Number(stat.inputTokens) || 0;
          const outputTokens = Number(stat.outputTokens) || 0;
          const cacheReadTokens = Number(stat.cacheReadInputTokens) || 0;
          const cacheWriteTokens = Number(stat.cacheCreationInputTokens) || 0;
          const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
          models.push({
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens,
            costUsd: Number(stat.costUSD) || 0,
          });
        }
      }
      models.sort((a, b) => b.totalTokens - a.totalTokens);
      const summary: ClaudeLocalStatsSummary = {
        lastComputedDate: json.lastComputedDate,
        totalSessions: json.totalSessions,
        totalMessages: json.totalMessages,
        models,
      };
      this.claudeCacheMemo = { at: now, data: summary };
      return summary;
    } catch {
      this.claudeCacheMemo = { at: now, data: undefined };
      return undefined;
    }
  }

  private aggregate(records: UsageRecord[]): UsageTimeframeSummary {
    const modelMap = new Map<string, ModelUsageBucket>();
    const agentMap = new Map<AgentId, AgentUsageBucket>();

    let turns = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let thinkingTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;
    let totalDurationMs = 0;

    for (const r of records) {
      turns++;
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
      cacheReadTokens += r.cacheReadTokens;
      cacheWriteTokens += r.cacheWriteTokens;
      thinkingTokens += r.thinkingTokens;
      totalTokens += r.totalTokens;
      costUsd += r.costUsd || 0;
      totalDurationMs += r.durationMs || 0;

      const modelName = r.model || `${r.agentId}-default`;
      const mKey = `${r.agentId}::${modelName}`;
      let mb = modelMap.get(mKey);
      if (!mb) {
        mb = {
          agentId: r.agentId,
          model: modelName,
          turns: 0,
          errorTurns: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          thinkingTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          totalDurationMs: 0,
          avgDurationMs: 0,
          lastUsedAt: r.timestamp,
        };
        modelMap.set(mKey, mb);
      }
      mb.turns++;
      if (r.status === 'error') mb.errorTurns++;
      mb.inputTokens += r.inputTokens;
      mb.outputTokens += r.outputTokens;
      mb.cacheReadTokens += r.cacheReadTokens;
      mb.cacheWriteTokens += r.cacheWriteTokens;
      mb.thinkingTokens += r.thinkingTokens;
      mb.totalTokens += r.totalTokens;
      mb.costUsd += r.costUsd || 0;
      mb.totalDurationMs += r.durationMs || 0;
      mb.avgDurationMs = Math.round(mb.totalDurationMs / mb.turns);
      if (r.timestamp > mb.lastUsedAt) mb.lastUsedAt = r.timestamp;
      if (r.rateLimited && (!mb.rateLimitedAt || r.timestamp > mb.rateLimitedAt)) {
        mb.rateLimitedAt = r.timestamp;
        mb.rateLimitMessage = r.rateLimitMessage;
      }

      let ab = agentMap.get(r.agentId);
      if (!ab) {
        ab = {
          agentId: r.agentId,
          turns: 0,
          totalTokens: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          thinkingTokens: 0,
          costUsd: 0,
        };
        agentMap.set(r.agentId, ab);
      }
      ab.turns++;
      ab.totalTokens += r.totalTokens;
      ab.inputTokens += r.inputTokens;
      ab.outputTokens += r.outputTokens;
      ab.cacheReadTokens += r.cacheReadTokens;
      ab.cacheWriteTokens += r.cacheWriteTokens;
      ab.thinkingTokens += r.thinkingTokens;
      ab.costUsd += r.costUsd || 0;
    }

    const byModel = Array.from(modelMap.values()).sort(
      (a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns
    );
    const byAgent = Array.from(agentMap.values()).sort(
      (a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns
    );

    return {
      turns,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      thinkingTokens,
      totalTokens,
      costUsd,
      totalDurationMs,
      byModel,
      byAgent,
    };
  }

  async getSnapshot(): Promise<UsageSnapshot> {
    await this.ensureLoaded();

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const rateLimitCutoff = now.getTime() - RATE_LIMIT_WINDOW_MS;

    const todayRecords: UsageRecord[] = [];
    const weekRecords: UsageRecord[] = [];
    const alertMap = new Map<string, RateLimitAlert>();

    for (const r of this.records) {
      const ts = Date.parse(r.timestamp);
      if (Number.isFinite(ts)) {
        if (ts >= startOfToday) todayRecords.push(r);
        if (ts >= weekAgo) weekRecords.push(r);
        if (r.rateLimited && ts >= rateLimitCutoff) {
          const key = `${r.agentId}::${r.model}`;
          alertMap.set(key, {
            agentId: r.agentId,
            model: r.model,
            timestamp: r.timestamp,
            message: r.rateLimitMessage || '사용 한도(Rate Limit) 도달 감지',
          });
        }
      }
    }

    const claudeLocalCache = await this.readClaudeLocalCache();

    return {
      updatedAt: now.toISOString(),
      activeRuns: Array.from(this.activeRuns.values()),
      today: this.aggregate(todayRecords),
      week: this.aggregate(weekRecords),
      all: this.aggregate(this.records),
      recentRuns: this.records.slice(-30).reverse(),
      rateLimitAlerts: Array.from(alertMap.values()).sort((a, b) =>
        b.timestamp.localeCompare(a.timestamp)
      ),
      claudeLocalCache,
    };
  }

  subscribe(listener: UsageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private scheduleBroadcast(immediate = false): void {
    if (this.listeners.size === 0) return;
    if (immediate) {
      if (this.broadcastTimer) {
        clearTimeout(this.broadcastTimer);
        this.broadcastTimer = null;
      }
      void this.emitNow();
      return;
    }
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      void this.emitNow();
    }, 380);
  }

  private async emitNow(): Promise<void> {
    if (this.listeners.size === 0) return;
    const snap = await this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // ignore broken listener
      }
    }
  }

  startRun(meta: {
    agentId: AgentId;
    model: string;
    mode: SessionMode;
    projectName?: string;
    slotLabel?: string;
    ultraBoost?: boolean;
  }): string {
    const runId = crypto.randomUUID();
    const entry: ActiveUsageRun = {
      runId,
      startedAt: new Date().toISOString(),
      agentId: meta.agentId,
      model: meta.model || `${meta.agentId}-default`,
      mode: meta.mode,
      projectName: meta.projectName,
      slotLabel: meta.slotLabel,
      ultraBoost: meta.ultraBoost,
      usage: createEmptyUsage(meta.agentId, meta.model, true),
    };
    this.activeRuns.set(runId, entry);
    this.scheduleBroadcast(true);
    return runId;
  }

  updateLiveRun(runId: string, usage: TurnUsage): void {
    const entry = this.activeRuns.get(runId);
    if (!entry) return;
    entry.model = usage.model || entry.model;
    entry.usage = { ...usage, isLive: true };
    this.scheduleBroadcast(false);
  }

  async finishRun(params: {
    runId: string;
    sessionId?: string;
    projectName?: string;
    slotLabel?: string;
    mode: SessionMode;
    ultraBoost?: boolean;
    agentId: AgentId;
    fallbackModel: string;
    usage?: TurnUsage;
    durationMs: number;
    status: 'done' | 'error' | 'aborted';
    errorText?: string;
  }): Promise<UsageRecord> {
    await this.ensureLoaded();
    const active = this.activeRuns.get(params.runId);
    this.activeRuns.delete(params.runId);

    const u = params.usage ?? active?.usage ?? createEmptyUsage(params.agentId, params.fallbackModel, false);
    const model = u.model || active?.model || params.fallbackModel || `${params.agentId}-default`;

    const rlFromErr = detectRateLimit(params.errorText);
    const rateLimited = Boolean(u.rateLimited || rlFromErr.limited);
    const rateLimitMessage = u.rateLimitMessage || rlFromErr.message;

    const record: UsageRecord = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      agentId: params.agentId,
      model,
      mode: params.mode,
      sessionId: params.sessionId,
      projectName: params.projectName,
      slotLabel: params.slotLabel,
      ultraBoost: params.ultraBoost || undefined,
      inputTokens: Math.max(0, Math.round(u.inputTokens || 0)),
      outputTokens: Math.max(0, Math.round(u.outputTokens || 0)),
      cacheReadTokens: Math.max(0, Math.round(u.cacheReadTokens || 0)),
      cacheWriteTokens: Math.max(0, Math.round(u.cacheWriteTokens || 0)),
      thinkingTokens: Math.max(0, Math.round(u.thinkingTokens || 0)),
      totalTokens: Math.max(0, Math.round(u.totalTokens || 0)),
      costUsd: typeof u.costUsd === 'number' && u.costUsd > 0 ? u.costUsd : undefined,
      durationMs: Math.max(0, Math.round(params.durationMs || 0)),
      status: params.status,
      rateLimited: rateLimited || undefined,
      rateLimitMessage,
    };

    this.records.push(record);
    if (this.records.length > MAX_RECORDS) {
      this.records = this.records.slice(-MAX_RECORDS);
    }

    await this.persist();
    this.scheduleBroadcast(true);
    return record;
  }

  async reset(): Promise<UsageSnapshot> {
    await this.ensureLoaded();
    this.records = [];
    await this.persist();
    this.scheduleBroadcast(true);
    return this.getSnapshot();
  }
}

export const usageTracker = new UsageTracker();

/**
 * Convenience wrapper used by Relay / Debate / Build engines so every CLI run
 * automatically streams live per-model usage and persists finalized stats.
 */
export async function runTrackedAgent(params: {
  agentId: AgentId;
  mode: SessionMode;
  sessionId?: string;
  projectPath: string;
  slotLabel?: string;
  request: AgentRunRequest;
}): Promise<AgentRunResult> {
  const { agentId, mode, sessionId, projectPath, slotLabel, request } = params;
  const projectName = path.basename(projectPath) || projectPath;
  const fallbackModel = request.agentConfig.model?.trim() || `${agentId}-default`;

  const runId = usageTracker.startRun({
    agentId,
    model: fallbackModel,
    mode,
    projectName,
    slotLabel,
    ultraBoost: request.ultraBoost,
  });

  const startedAt = Date.now();
  let lastLiveUsage: TurnUsage | undefined;

  try {
    const adapter = getAdapter(agentId);
    const result = await adapter.run({
      ...request,
      onUsage: (u) => {
        lastLiveUsage = u;
        usageTracker.updateLiveRun(runId, u);
        request.onUsage?.(u);
      },
    });

    const finalUsage: TurnUsage = result.usage
      ? { ...result.usage, isLive: false }
      : lastLiveUsage
        ? { ...lastLiveUsage, isLive: false }
        : createEmptyUsage(agentId, result.model || fallbackModel, false);

    await usageTracker.finishRun({
      runId,
      sessionId,
      projectName,
      slotLabel,
      mode,
      ultraBoost: request.ultraBoost,
      agentId,
      fallbackModel: result.model || fallbackModel,
      usage: finalUsage,
      durationMs: result.durationMs || Date.now() - startedAt,
      status: 'done',
      errorText: result.rawStderr,
    });

    return {
      ...result,
      model: finalUsage.model,
      usage: finalUsage,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await usageTracker.finishRun({
      runId,
      sessionId,
      projectName,
      slotLabel,
      mode,
      ultraBoost: request.ultraBoost,
      agentId,
      fallbackModel,
      usage: lastLiveUsage ? { ...lastLiveUsage, isLive: false } : undefined,
      durationMs: Date.now() - startedAt,
      status: request.signal?.aborted ? 'aborted' : 'error',
      errorText: msg,
    });
    throw err;
  }
}
