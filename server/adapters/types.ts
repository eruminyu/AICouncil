import type { ActivityItem, AgentConfig, AgentId } from '../../shared/types.js';

export type AgentPermissionMode = 'read-only' | 'write';

export interface AgentRunRequest {
  cwd: string;
  systemPrompt: string;
  prompt: string;
  permissionMode: AgentPermissionMode;
  agentConfig: AgentConfig;
  ultraBoost?: boolean;
  jsonSchema?: Record<string, unknown>;
  extraReadDirs?: string[];
  signal?: AbortSignal;
  onChunk?: (chunk: string) => void;
  onActivity?: (item: ActivityItem) => void;
  onStatus?: (status: string) => void;
}

export interface AgentRunResult {
  text: string;
  structuredJson?: unknown;
  sessionId?: string;
  durationMs: number;
  rawStderr?: string;
}

export interface AgentAdapter {
  readonly id: AgentId;
  readonly binaryName: string;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}
