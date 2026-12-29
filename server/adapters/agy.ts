import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';
import type { ActivityItem, TurnUsage } from '../../shared/types.js';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from './types.js';
import { findBinary, killProcessTree, spawnCrossPlatform } from '../utils/windows.js';
import { COUNCIL_DIR_NAME, ensureCouncilRoot } from '../workspace/files.js';
import { createEmptyUsage, detectRateLimit } from '../usage/tracker.js';

function pickNum(obj: Record<string, unknown> | undefined, keys: string[]): number {
  if (!obj) return 0;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  }
  return 0;
}

const MAX_INLINE_PROMPT_CHARS = 18_000;

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

function summarizeAgyTool(su: Record<string, unknown>): string {
  const toolName = typeof su.tool_name === 'string' ? su.tool_name : '';
  const info = su.tool_info as Record<string, unknown> | undefined;
  const params = info?.parameters as Record<string, unknown> | undefined;
  if (params && typeof params === 'object') {
    const target =
      params.Path ??
      params.AbsolutePath ??
      params.DirectoryPath ??
      params.SearchPath ??
      params.Query ??
      params.CommandLine ??
      params.Pattern;
    if (typeof target === 'string' && target.trim()) {
      const clean = target.trim();
      const short = clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
      return `${toolName} (${short})`;
    }
  }
  return toolName || 'tool';
}

export class AgyAdapter implements AgentAdapter {
  public readonly id = 'agy' as const;
  public readonly binaryName = 'agy';

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error('AGY CLI(agy)를 PATH에서 찾을 수 없습니다.');
    }

    const emitActivity = (kind: ActivityItem['kind'], text: string) => {
      const item: ActivityItem = { time: nowTime(), kind, text };
      console.log(`[${item.time}] [AGY] ${text}`);
      req.onActivity?.(item);
    };

    // AGY에는 도구를 끄는 플래그가 없어 안내문으로만 제한한다(강제가 아니라 요청).
    const toolPolicy = req.toolPolicy ?? 'default';
    const readOnlyNotice =
      req.permissionMode !== 'read-only'
        ? ''
        : toolPolicy === 'none'
          ? '[규칙: 파일을 읽거나 명령을 실행하지 말고, 이 요청에 담긴 자료만으로 답하세요. 프로젝트 파일을 수정하거나 새 파일(implementation_plan.md 포함)을 만들지 마세요.]\n\n'
          : toolPolicy === 'read-light'
            ? '[규칙: 근거 확인에 필요한 파일 읽기 · 찾기만 하고, 명령 실행이나 파일 수정은 하지 마세요. 최종 답은 이 응답 텍스트로 출력하고 별도 계획 파일(implementation_plan.md)은 만들지 마세요.]\n\n'
            : '[검토 모드 규칙: 외부 엔진 소스나 참고 경로까지 자유롭게 읽고 조사할 수 있지만, 프로젝트의 원본 소스/문서 파일은 직접 수정하지 말고 최종 검토 의견을 이 응답 텍스트로 출력하세요. 별도 계획 파일(implementation_plan.md)은 만들지 마세요.]\n\n';

    const ultraPrefix = req.ultraBoost
      ? req.permissionMode === 'read-only'
        ? '[ULTRA BOOST 활성화: 최고 추론 강도로 다각도 심층 분석하고, 누락된 엣지케이스와 구조적 리스크를 철저히 검증하세요.]\n\n'
        : '[ULTRA BOOST 활성화: 최고 추론 강도로 전략을 세우고, 복잡한 작업은 철저한 자가 검증을 거쳐 높은 완성도로 구현하세요.]\n\n'
      : '';

    const fullPrompt = req.systemPrompt.trim()
      ? `${readOnlyNotice}${ultraPrefix}[역할 및 규칙]\n${req.systemPrompt.trim()}\n\n[요청]\n${req.prompt}`
      : `${readOnlyNotice}${ultraPrefix}${req.prompt}`;

    let promptTempFile: string | null = null;
    let schemaTempFile: string | null = null;

    try {
      let promptArg = fullPrompt;
      if (fullPrompt.length > MAX_INLINE_PROMPT_CHARS) {
        const tmpDir = path.join(req.cwd, COUNCIL_DIR_NAME, '.tmp');
        await ensureCouncilRoot(req.cwd);
        await fs.mkdir(tmpDir, { recursive: true });
        promptTempFile = path.join(tmpDir, `agy-prompt-${crypto.randomUUID()}.md`);
        await fs.writeFile(promptTempFile, fullPrompt, 'utf8');
        // 긴 요청은 파일로 넘기므로, 도구를 쓰지 말라는 안내와 충돌하지 않게 이 파일 읽기만 예외로 둔다.
        const fileOnlyNote =
          toolPolicy === 'none' ? ' (이 파일을 읽는 것 말고는 다른 파일을 읽거나 명령을 실행하지 마세요.)' : '';
        promptArg = `${readOnlyNotice}다음 파일에 적힌 전체 지시와 컨텍스트를 먼저 읽고 그대로 수행하세요${fileOnlyNote}: ${promptTempFile}`;
      }

      const args: string[] = [
        '--output-format',
        'stream-json',
        '--print-timeout',
        '15m',
      ];

      if (req.permissionMode === 'read-only') {
        // Full permissions so AGY can read external engine/SDK paths and run inspection commands
        // without headless auto-deny aborts, while prompt rules prevent editing master files.
        args.push('--dangerously-skip-permissions');
      } else {
        args.push('--mode', 'auto', '--dangerously-skip-permissions');
      }

      const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh|max)$/i;
      const selectedModel = req.agentConfig.model?.trim() || '';
      const hasEmbeddedEffort = EFFORT_SUFFIX_RE.test(selectedModel);

      if (selectedModel) {
        args.push('--model', selectedModel);
      }

      // AGY model IDs like "gemini-4-neon-xhigh" already embed the effort level and reject
      // a conflicting --effort flag. Only pass --effort when the model does not embed one.
      const effectiveEffort = hasEmbeddedEffort
        ? ''
        : req.ultraBoost
          ? 'max'
          : req.agentConfig.effort?.trim() || '';
      if (effectiveEffort) {
        args.push('--effort', effectiveEffort);
      }
      if (req.jsonSchema) {
        schemaTempFile = path.join(os.tmpdir(), `aicouncil-agy-schema-${crypto.randomUUID()}.json`);
        await fs.writeFile(schemaTempFile, JSON.stringify(req.jsonSchema, null, 2), 'utf8');
        args.push('--json-schema', schemaTempFile);
      }
      if (req.extraReadDirs && req.extraReadDirs.length > 0) {
        for (const dir of req.extraReadDirs) {
          args.push('--add-dir', dir);
        }
      }

      args.push(`-p=${promptArg}`);

      emitActivity(
        'info',
        `CLI 실행 (모델: ${selectedModel || '기본값'}, effort: ${effectiveEffort || (hasEmbeddedEffort ? '모델포함' : '기본값')}${req.ultraBoost ? ', 🚀 ULTRA' : ''})`
      );

      const child = spawnCrossPlatform({
        binary,
        args,
        cwd: req.cwd,
      });

      child.stdin?.end();

      let streamedText = '';
      let finalResultText = '';
      let sessionId: string | undefined;
      let stderrBuf = '';
      let errorFromResult = '';
      let aborted = false;
      let notifiedTextStart = false;
      const seenSteps = new Set<string>();

      const usage: TurnUsage = createEmptyUsage('agy', selectedModel || 'agy-default', true);
      interface StepTokenSnapshot {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
        thinking: number;
        total: number;
      }
      const stepUsages = new Map<number, StepTokenSnapshot>();

      const parseUsageObj = (raw: Record<string, unknown> | undefined): StepTokenSnapshot | null => {
        if (!raw || typeof raw !== 'object') return null;
        const input = pickNum(raw, ['input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens', 'prompt_token_count']);
        const output = pickNum(raw, ['output_tokens', 'outputTokens', 'completion_tokens', 'candidates_token_count', 'response_tokens']);
        const cacheRead = pickNum(raw, ['cache_read_input_tokens', 'cache_read_tokens', 'cached_tokens', 'cached_content_token_count', 'cacheReadTokens']);
        const cacheWrite = pickNum(raw, ['cache_creation_input_tokens', 'cache_write_tokens', 'cacheWriteTokens']);
        const thinking = pickNum(raw, ['thinking_tokens', 'thinkingTokens', 'thoughts_token_count', 'reasoning_tokens']);
        const total = pickNum(raw, ['total_tokens', 'totalTokens', 'total_token_count']);
        if (input + output + cacheRead + cacheWrite + thinking + total === 0) return null;
        return { input, output, cacheRead, cacheWrite, thinking, total };
      };

      const recomputeAgyUsage = (authoritative?: StepTokenSnapshot | null) => {
        let inT = 0, outT = 0, crT = 0, cwT = 0, thT = 0, explicitTot = 0;
        for (const s of stepUsages.values()) {
          inT += s.input;
          outT += s.output;
          crT += s.cacheRead;
          cwT += s.cacheWrite;
          thT += s.thinking;
          explicitTot += s.total;
        }
        if (authoritative) {
          inT = Math.max(inT, authoritative.input);
          outT = Math.max(outT, authoritative.output);
          crT = Math.max(crT, authoritative.cacheRead);
          cwT = Math.max(cwT, authoritative.cacheWrite);
          thT = Math.max(thT, authoritative.thinking);
          explicitTot = Math.max(explicitTot, authoritative.total);
        }
        usage.inputTokens = inT;
        usage.outputTokens = outT;
        usage.cacheReadTokens = crT;
        usage.cacheWriteTokens = cwT;
        usage.thinkingTokens = thT;
        usage.totalTokens = Math.max(explicitTot, inT + outT + crT + cwT + thT);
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
          emitActivity('warn', `stderr: ${line.slice(0, 160)}`);
        }
      });

      const rl = createInterface({ input: child.stdout!, crlfDelay: Infinity });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const evt = JSON.parse(trimmed) as Record<string, unknown>;
          if (typeof evt.conversation_id === 'string') {
            sessionId = evt.conversation_id;
          }

          if (evt.event === 'init') {
            if (typeof evt.model === 'string' && evt.model.trim()) {
              usage.model = evt.model.trim();
              req.onUsage?.({ ...usage });
            }
            emitActivity('info', 'AGY 세션 초기화 완료 — 요청 분석 중...');
          } else if (evt.event === 'step_update') {
            const su = evt.step_update as Record<string, unknown> | undefined;
            const stepType = typeof su?.step_type === 'string' ? su.step_type : '';
            const stepIdx = typeof su?.step_index === 'number' ? su.step_index : -1;
            const state = typeof su?.state === 'string' ? su.state : '';
            const stepKey = `${stepIdx}:${stepType}`;

            if (typeof su?.model === 'string' && su.model.trim()) {
              usage.model = su.model.trim();
            }
            const parsedStepUsage = parseUsageObj(su?.usage as Record<string, unknown> | undefined);
            if (parsedStepUsage) {
              const prev = stepUsages.get(stepIdx);
              stepUsages.set(stepIdx, {
                input: Math.max(prev?.input ?? 0, parsedStepUsage.input),
                output: Math.max(prev?.output ?? 0, parsedStepUsage.output),
                cacheRead: Math.max(prev?.cacheRead ?? 0, parsedStepUsage.cacheRead),
                cacheWrite: Math.max(prev?.cacheWrite ?? 0, parsedStepUsage.cacheWrite),
                thinking: Math.max(prev?.thinking ?? 0, parsedStepUsage.thinking),
                total: Math.max(prev?.total ?? 0, parsedStepUsage.total),
              });
              recomputeAgyUsage();
            }

            if (stepType === 'agent_response') {
              if (typeof su?.text_delta === 'string' && su.text_delta) {
                if (!notifiedTextStart) {
                  notifiedTextStart = true;
                  emitActivity('text', '응답 작성 시작...');
                }
                streamedText += su.text_delta;
                req.onChunk?.(su.text_delta);
              } else if (state === 'DONE' && !notifiedTextStart) {
                const u = su?.usage as { thinking_tokens?: number } | undefined;
                if (u?.thinking_tokens) {
                  emitActivity(
                    'thinking',
                    `추론 완료 (약 ${u.thinking_tokens.toLocaleString()} tokens)`
                  );
                }
              }
            } else if (stepType && stepType !== 'user_input' && !seenSteps.has(stepKey)) {
              seenSteps.add(stepKey);
              if (stepType.includes('think') || stepType.includes('reason')) {
                emitActivity('thinking', '심층 추론 중...');
              } else if (typeof su?.tool_name === 'string') {
                emitActivity('tool', `도구 실행: ${summarizeAgyTool(su)}`);
              } else {
                emitActivity('tool', `단계 진행: ${stepType}`);
              }
            }
          } else if (evt.event === 'result') {
            const res = evt.result as Record<string, unknown> | undefined;
            if (typeof res?.conversation_id === 'string') {
              sessionId = res.conversation_id;
            }
            if (typeof res?.model === 'string' && res.model.trim()) {
              usage.model = res.model.trim();
            }
            const resUsage =
              parseUsageObj(res?.usage as Record<string, unknown> | undefined) ||
              parseUsageObj(res?.stats as Record<string, unknown> | undefined) ||
              parseUsageObj(evt.usage as Record<string, unknown> | undefined);
            if (typeof res?.response === 'string') {
              finalResultText = res.response;
            }
            if (res?.status === 'ERROR' && typeof res.error === 'string') {
              errorFromResult = res.error;
              const rlCheck = detectRateLimit(res.error);
              if (rlCheck.limited) {
                usage.rateLimited = true;
                usage.rateLimitMessage = rlCheck.message;
              }
              emitActivity('warn', `오류: ${res.error.slice(0, 160)}`);
            } else {
              const dur =
                typeof res?.duration_seconds === 'number'
                  ? res.duration_seconds.toFixed(1)
                  : ((Date.now() - start) / 1000).toFixed(1);
              emitActivity('info', `응답 완료 (${dur}s)`);
            }
            usage.isLive = false;
            recomputeAgyUsage(resUsage);
          }
        } catch {
          // ignore non-JSON output
        }
      });

      const exitCode = await new Promise<number>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code) => resolve(code ?? 1));
      });

      rl.close();
      req.signal?.removeEventListener('abort', onAbort);

      if (aborted) {
        throw new Error('사용자에 의해 실행이 중단되었습니다.');
      }

      const text = (finalResultText || streamedText).trim();
      if (!text) {
        throw new Error(
          `AGY CLI가 응답을 생성하지 못했습니다 (exit ${exitCode}): ${errorFromResult || stderrBuf.trim().slice(0, 600) || '빈 응답 반환'}`
        );
      }

      if (!streamedText && text) {
        req.onChunk?.(text);
      }

      let structuredJson: unknown = undefined;
      if (req.jsonSchema && text) {
        try {
          structuredJson = JSON.parse(text);
        } catch {
          // caller fallback parser will handle wrapped JSON
        }
      }

      usage.isLive = false;
      return {
        text,
        structuredJson,
        sessionId,
        model: usage.model,
        usage,
        durationMs: Date.now() - start,
        rawStderr: stderrBuf.trim() || undefined,
      };
    } finally {
      if (promptTempFile) {
        await fs.rm(promptTempFile, { force: true }).catch(() => {});
      }
      if (schemaTempFile) {
        await fs.rm(schemaTempFile, { force: true }).catch(() => {});
      }
    }
  }
}
