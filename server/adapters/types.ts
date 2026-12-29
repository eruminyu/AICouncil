import type { ActivityItem, AgentConfig, AgentId, TurnUsage } from '../../shared/types.js';

export type AgentPermissionMode = 'read-only' | 'write';

// 읽기 전용 실행에서 도구를 얼마나 허용할지. 회의는 단계마다 필요한 도구가 달라서 나눈다.
// (사회자의 쟁점 정리는 주어진 자료만 보면 되는데, 도구를 열어 두면 프로젝트를 훑느라 시간과 토큰을 쓴다.)
//  - default: 기존 읽기 전용 묶음(읽기 · 찾기 · 명령 실행)
//  - read-light: 읽기 · 찾기만
//  - none: 도구 없이 프롬프트에 담긴 자료만
// 도구 제한 플래그가 없는 CLI(AGY · Codex)에서는 프롬프트 안내문으로만 적용된다.
export type AgentToolPolicy = 'default' | 'read-light' | 'none';

export interface AgentRunRequest {
  cwd: string;
  systemPrompt: string;
  prompt: string;
  permissionMode: AgentPermissionMode;
  toolPolicy?: AgentToolPolicy;
  agentConfig: AgentConfig;
  ultraBoost?: boolean;
  jsonSchema?: Record<string, unknown>;
  extraReadDirs?: string[];
  signal?: AbortSignal;
  onChunk?: (chunk: string) => void;
  onActivity?: (item: ActivityItem) => void;
  onUsage?: (usage: TurnUsage) => void;
  onStatus?: (status: string) => void;
}

export interface AgentRunResult {
  text: string;
  structuredJson?: unknown;
  sessionId?: string;
  model?: string;
  usage?: TurnUsage;
  durationMs: number;
  rawStderr?: string;
}

export interface AgentAdapter {
  readonly id: AgentId;
  readonly binaryName: string;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}
