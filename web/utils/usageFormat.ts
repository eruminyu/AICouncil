import type { TurnUsage } from '../../shared/types';

export function formatTokens(n?: number | null): string {
  const val = Math.max(0, Math.round(n || 0));
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(2)}k`;
  return String(val);
}

export function formatCostUsd(usd?: number | null): string {
  if (!usd || usd <= 0) return '-';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatDurationShort(ms?: number | null): string {
  if (!ms || ms <= 0) return '-';
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

export function formatUsageTooltip(u: TurnUsage): string {
  const lines = [
    `모델: ${u.model}`,
    `총 토큰: ${u.totalTokens.toLocaleString()}`,
    `• 입력: ${u.inputTokens.toLocaleString()}`,
    `• 출력: ${u.outputTokens.toLocaleString()}`,
  ];
  if (u.cacheReadTokens > 0) {
    lines.push(`• 캐시 읽기: ${u.cacheReadTokens.toLocaleString()}`);
  }
  if (u.cacheWriteTokens > 0) {
    lines.push(`• 캐시 쓰기: ${u.cacheWriteTokens.toLocaleString()}`);
  }
  if (u.thinkingTokens > 0) {
    lines.push(`• 추론(Thinking): ${u.thinkingTokens.toLocaleString()}`);
  }
  if (u.costUsd && u.costUsd > 0) {
    lines.push(`• 추정 비용: ${formatCostUsd(u.costUsd)}`);
  }
  if (u.rateLimited) {
    lines.push(`⚠ 한도 경고: ${u.rateLimitMessage || 'Rate Limit 감지'}`);
  }
  return lines.join('\n');
}
