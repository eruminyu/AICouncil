import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { ActivityItem, TurnUsage } from '../../shared/types.js';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from './types.js';
import { findBinary, killProcessTree, spawnCrossPlatform } from '../utils/windows.js';
import { createEmptyUsage, detectRateLimit } from '../usage/tracker.js';

const EMPTY_MCP_PATH = path.join(os.tmpdir(), 'aicouncil-empty-mcp.json');

async function ensureEmptyMcpFile(): Promise<string> {
  try {
    await fs.writeFile(EMPTY_MCP_PATH, '{"mcpServers":{}}', 'utf8');
  } catch {
    // ignore if already writable
  }
  return EMPTY_MCP_PATH;
}

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

function summarizeToolInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const obj = input as Record<string, unknown>;
  const target =
    obj.file_path ?? obj.path ?? obj.pattern ?? obj.command ?? obj.query ?? obj.description;
  if (typeof target === 'string' && target.trim()) {
    const clean = target.trim();
    return clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
  }
  return '';
}

export class ClaudeAdapter implements AgentAdapter {
  public readonly id = 'claude' as const;
  public readonly binaryName = 'claude';

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error('Claude Code CLI(claude)를 PATH에서 찾을 수 없습니다.');
    }

    let lastThinkingUiAt = 0;
    let lastThinkingConsoleAt = 0;

    const emitActivity = (kind: ActivityItem['kind'], text: string, logToConsole = true) => {
      const item: ActivityItem = { time: nowTime(), kind, text };
      if (logToConsole) {
        console.log(`[${item.time}] [CLAUDE] ${text}`);
      }
      req.onActivity?.(item);
    };

    const args: string[] = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-prompts',
      'none',
      '--no-session-persistence',
    ];

    if (req.permissionMode === 'read-only') {
      // Grant full read access across the entire machine (e.g. external engine/SDK paths like
      // C:\Program Files\Epic Games\...) while keeping only read-only tools in review mode.
      const emptyMcp = await ensureEmptyMcpFile();
      const policy = req.toolPolicy ?? 'default';
      // --tools "" 는 도구를 전부 끈다(claude --help 기준). 회의의 정리 단계처럼 자료만 보면 되는 호출용.
      const roTools =
        policy === 'none'
          ? ''
          : policy === 'read-light'
            ? 'Read,Glob,Grep'
            : req.ultraBoost
              ? 'Read,Glob,Grep,Bash,PowerShell,Task,Workflow'
              : 'Read,Glob,Grep,Bash,PowerShell';
      args.push(
        '--dangerously-skip-permissions',
        '--tools',
        roTools,
        '--strict-mcp-config',
        '--mcp-config',
        emptyMcp
      );
    } else {
      args.push('--dangerously-skip-permissions');
    }

    const selectedModel = req.agentConfig.model?.trim() || '';
    if (selectedModel) {
      args.push('--model', selectedModel);
    }
    const effectiveEffort = req.ultraBoost
      ? req.agentConfig.effort?.trim() === 'max'
        ? 'max'
        : 'xhigh'
      : req.agentConfig.effort?.trim();
    if (effectiveEffort) {
      args.push('--effort', effectiveEffort);
    }
    if (req.systemPrompt.trim()) {
      args.push('--append-system-prompt', req.systemPrompt.trim());
    }
    if (req.jsonSchema) {
      args.push('--json-schema', JSON.stringify(req.jsonSchema));
    }
    if (req.extraReadDirs && req.extraReadDirs.length > 0) {
      args.push('--add-dir', ...req.extraReadDirs);
    }

    emitActivity(
      'info',
      `CLI 실행 (모델: ${selectedModel || '기본값'}, effort: ${effectiveEffort || '기본값'}${req.ultraBoost ? ', 🚀 ULTRA' : ''})`
    );

    const child = spawnCrossPlatform({
      binary,
      args,
      cwd: req.cwd,
    });

    let streamedText = '';
    let finalResultText = '';
    let structuredJson: unknown = undefined;
    let sessionId: string | undefined;
    let stderrBuf = '';
    let aborted = false;
    let notifiedTextStart = false;

    const usage: TurnUsage = createEmptyUsage('claude', selectedModel || 'claude-default', true);
    let accInput = 0;
    let accOutput = 0;
    let accCacheRead = 0;
    let accCacheWrite = 0;
    let curMsgOutput = 0;
    let gotAuthoritativeResultUsage = false;

    const emitLiveUsage = () => {
      if (!gotAuthoritativeResultUsage) {
        usage.inputTokens = accInput;
        usage.outputTokens = accOutput + curMsgOutput;
        usage.cacheReadTokens = accCacheRead;
        usage.cacheWriteTokens = accCacheWrite;
        const effectiveOut = Math.max(usage.outputTokens, usage.thinkingTokens);
        usage.totalTokens =
          usage.inputTokens + effectiveOut + usage.cacheReadTokens + usage.cacheWriteTokens;
      }
      req.onUsage?.({ ...usage });
    };

    const onAbort = () => {
      aborted = true;
      emitActivity('warn', '실행 중단 요청됨');
      void killProcessTree(child);
    };
    req.signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (d: Buffer) => {
      const chunk = d.toString('utf8');
      stderrBuf += chunk;
      const rlCheck = detectRateLimit(chunk);
      if (rlCheck.limited) {
        usage.rateLimited = true;
        usage.rateLimitMessage = rlCheck.message;
      }
      const line = chunk.trim().split(/\r?\n/)[0];
      if (line) {
        emitActivity('warn', `stderr: ${line.slice(0, 140)}`);
      }
    });

    const rl = createInterface({ input: child.stdout!, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const evt = JSON.parse(trimmed) as Record<string, unknown>;
        if (typeof evt.session_id === 'string') {
          sessionId = evt.session_id;
        }

        if (evt.type === 'system') {
          if (evt.subtype === 'init') {
            const actualModel = typeof evt.model === 'string' ? evt.model : selectedModel || 'default';
            if (typeof evt.model === 'string' && evt.model.trim()) {
              usage.model = evt.model.trim();
              emitLiveUsage();
            }
            emitActivity('info', `세션 초기화 완료 (모델: ${actualModel})`);
          } else if (evt.subtype === 'status' && typeof evt.status === 'string') {
            if (evt.status === 'requesting') {
              emitActivity('info', 'API 요청 전송 중...');
            }
          } else if (evt.subtype === 'thinking_tokens') {
            const est = typeof evt.estimated_tokens === 'number' ? evt.estimated_tokens : 0;
            if (est > usage.thinkingTokens) {
              usage.thinkingTokens = est;
              emitLiveUsage();
            }
            const now = Date.now();
            if (est > 0 && now - lastThinkingUiAt >= 2500) {
              lastThinkingUiAt = now;
              const shouldLogConsole = now - lastThinkingConsoleAt >= 15000;
              if (shouldLogConsole) lastThinkingConsoleAt = now;
              emitActivity(
                'thinking',
                `심층 추론 중... (약 ${est.toLocaleString()} tokens)`,
                shouldLogConsole
              );
            }
          }
        } else if (evt.type === 'stream_event') {
          const inner = evt.event as Record<string, unknown> | undefined;
          if (inner?.type === 'message_start') {
            const msg = inner.message as Record<string, unknown> | undefined;
            if (typeof msg?.model === 'string' && msg.model.trim()) {
              usage.model = msg.model.trim();
            }
            const u = msg?.usage as Record<string, unknown> | undefined;
            if (u) {
              accOutput += curMsgOutput;
              curMsgOutput = Number(u.output_tokens) || 0;
              accInput += Number(u.input_tokens) || 0;
              accCacheRead += Number(u.cache_read_input_tokens) || 0;
              accCacheWrite += Number(u.cache_creation_input_tokens) || 0;
              emitLiveUsage();
            }
          } else if (inner?.type === 'message_delta') {
            const u = inner.usage as Record<string, unknown> | undefined;
            if (u && typeof u.output_tokens === 'number') {
              curMsgOutput = Math.max(curMsgOutput, u.output_tokens);
              emitLiveUsage();
            }
          } else if (inner?.type === 'content_block_start') {
            const block = inner.content_block as Record<string, unknown> | undefined;
            if (block?.type === 'thinking') {
              emitActivity('thinking', '사고(Thinking) 시작...');
            } else if (block?.type === 'tool_use' && typeof block.name === 'string') {
              emitActivity('tool', `도구 준비: ${block.name}`);
            } else if (block?.type === 'text' && !notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity('text', '응답 작성 시작...');
            }
          } else if (inner?.type === 'content_block_delta') {
            const delta = inner.delta as Record<string, unknown> | undefined;
            if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
              if (!notifiedTextStart) {
                notifiedTextStart = true;
                emitActivity('text', '응답 작성 중...');
              }
              streamedText += delta.text;
              req.onChunk?.(delta.text);
            }
          }
        } else if (evt.type === 'assistant') {
          const msg = evt.message as {
            model?: string;
            content?: Array<Record<string, unknown>>;
          } | undefined;
          if (typeof msg?.model === 'string' && msg.model.trim()) {
            usage.model = msg.model.trim();
          }
          if (Array.isArray(msg?.content)) {
            for (const block of msg.content) {
              if (block.type === 'tool_use' && typeof block.name === 'string') {
                const detail = summarizeToolInput(block.input);
                emitActivity('tool', detail ? `도구 실행: ${block.name} (${detail})` : `도구 실행: ${block.name}`);
              }
            }
          }
        } else if (evt.type === 'result') {
          if (typeof evt.result === 'string') {
            finalResultText = evt.result;
          }
          if (evt.structured_output !== undefined) {
            structuredJson = evt.structured_output;
          }

          // Extract authoritative final turn usage & cost from Claude Code result event
          const resUsage = evt.usage as Record<string, unknown> | undefined;
          const modelUsage = evt.modelUsage as Record<string, Record<string, unknown>> | undefined;
          if (modelUsage && typeof modelUsage === 'object') {
            const modelKeys = Object.keys(modelUsage);
            if (modelKeys.length > 0 && (!usage.model || usage.model === 'claude-default' || usage.model === selectedModel)) {
              // Pick the model with highest token volume as primary model label
              modelKeys.sort((a, b) => {
                const sa = modelUsage[a] || {};
                const sb = modelUsage[b] || {};
                const ta = (Number(sa.inputTokens) || 0) + (Number(sa.outputTokens) || 0) + (Number(sa.cacheReadInputTokens) || 0);
                const tb = (Number(sb.inputTokens) || 0) + (Number(sb.outputTokens) || 0) + (Number(sb.cacheReadInputTokens) || 0);
                return tb - ta;
              });
              usage.model = modelKeys[0];
            }
          }
          if (resUsage && typeof resUsage === 'object') {
            gotAuthoritativeResultUsage = true;
            usage.inputTokens = Number(resUsage.input_tokens) || 0;
            usage.outputTokens = Number(resUsage.output_tokens) || 0;
            usage.cacheReadTokens = Number(resUsage.cache_read_input_tokens) || 0;
            usage.cacheWriteTokens = Number(resUsage.cache_creation_input_tokens) || 0;
            usage.totalTokens =
              usage.inputTokens +
              usage.outputTokens +
              usage.cacheReadTokens +
              usage.cacheWriteTokens;
          } else if (modelUsage && typeof modelUsage === 'object') {
            gotAuthoritativeResultUsage = true;
            let inT = 0, outT = 0, crT = 0, cwT = 0, cost = 0;
            for (const m of Object.values(modelUsage)) {
              inT += Number(m?.inputTokens) || 0;
              outT += Number(m?.outputTokens) || 0;
              crT += Number(m?.cacheReadInputTokens) || 0;
              cwT += Number(m?.cacheCreationInputTokens) || 0;
              cost += Number(m?.costUSD) || 0;
            }
            usage.inputTokens = inT;
            usage.outputTokens = outT;
            usage.cacheReadTokens = crT;
            usage.cacheWriteTokens = cwT;
            usage.totalTokens = inT + outT + crT + cwT;
            if (cost > 0) usage.costUsd = cost;
          }
          if (typeof evt.total_cost_usd === 'number' && evt.total_cost_usd > 0) {
            usage.costUsd = evt.total_cost_usd;
          }

          if (evt.is_error === true && typeof evt.result === 'string') {
            stderrBuf += `\n${evt.result}`;
            const rlCheck = detectRateLimit(evt.result);
            if (rlCheck.limited) {
              usage.rateLimited = true;
              usage.rateLimitMessage = rlCheck.message;
            }
            emitActivity('warn', `오류 응답: ${evt.result.slice(0, 140)}`);
          } else {
            const durSec =
              typeof evt.duration_ms === 'number'
                ? (evt.duration_ms / 1000).toFixed(1)
                : ((Date.now() - start) / 1000).toFixed(1);
            emitActivity('info', `응답 완료 (${durSec}s)`);
          }
          usage.isLive = false;
          emitLiveUsage();
        }
      } catch {
        // Ignore malformed non-JSON lines
      }
    });

    // Write prompt via UTF-8 stdin to avoid Windows cmd-line limits & escaping issues
    const promptPayload = req.ultraBoost
      ? `ultracode\n\n[ULTRA BOOST 활성화: 최고 심도 추론 및 필요 시 서브에이전트/워크플로우를 활용해 철저히 분석·검증하세요.]\n\n${req.prompt}`
      : req.prompt;
    child.stdin?.write(promptPayload, 'utf8');
    child.stdin?.end();

    const exitCode = await new Promise<number>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    });

    rl.close();
    req.signal?.removeEventListener('abort', onAbort);

    if (aborted) {
      throw new Error('사용자에 의해 실행이 중단되었습니다.');
    }

    const text = finalResultText || streamedText;
    if (exitCode !== 0 && !text) {
      throw new Error(
        `Claude CLI 실행 실패 (exit ${exitCode}): ${stderrBuf.trim().slice(0, 600) || '알 수 없는 오류'}`
      );
    }

    if (!streamedText && text) {
      req.onChunk?.(text);
    }

    usage.isLive = false;
    return {
      text: text.trim(),
      structuredJson,
      sessionId,
      model: usage.model,
      usage,
      durationMs: Date.now() - start,
      rawStderr: stderrBuf.trim() || undefined,
    };
  }
}
