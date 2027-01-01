import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';
import type { ActivityItem, TurnUsage } from '../../shared/types.js';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from './types.js';
import { findBinary, killProcessTree, spawnCrossPlatform } from '../utils/windows.js';
import { createEmptyUsage, detectRateLimit } from '../usage/tracker.js';
import { codexEffortArgs, detectCodexEffortFlag } from './codexEffort.js';

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

export class CodexAdapter implements AgentAdapter {
  public readonly id = 'codex' as const;
  public readonly binaryName = 'codex';

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error('Codex CLI(codex)를 PATH에서 찾을 수 없습니다.');
    }

    const emitActivity = (kind: ActivityItem['kind'], text: string) => {
      const item: ActivityItem = { time: nowTime(), kind, text };
      console.log(`[${item.time}] [CODEX] ${text}`);
      req.onActivity?.(item);
    };

    const tmpPrefix = path.join(os.tmpdir(), `aicouncil-codex-${crypto.randomUUID()}`);
    const lastMsgFile = `${tmpPrefix}-last.txt`;
    let schemaFile: string | null = null;

    try {
      const args: string[] = [
        'exec',
        '-',
        '--json',
        '--skip-git-repo-check',
        '--ephemeral',
        '-C',
        req.cwd,
        '-o',
        lastMsgFile,
      ];

      // Full local permissions so Codex can read external engine/SDK paths without Windows sandbox blocks
      args.push('--dangerously-bypass-approvals-and-sandbox');

      const selectedModel = req.agentConfig.model?.trim() || '';
      if (selectedModel) {
        args.push('-m', selectedModel);
      }
      const ultraCodexEffort = selectedModel.toLowerCase().includes('luna') ? 'max' : 'ultra';
      const effectiveEffort = req.ultraBoost ? ultraCodexEffort : req.agentConfig.effort?.trim();
      if (effectiveEffort) {
        args.push(...codexEffortArgs(effectiveEffort, await detectCodexEffortFlag(binary)));
      }

      if (req.jsonSchema) {
        schemaFile = `${tmpPrefix}-schema.json`;
        await fs.writeFile(schemaFile, JSON.stringify(req.jsonSchema, null, 2), 'utf8');
        args.push('--output-schema', schemaFile);
      }

      // Windows 샌드박스 문제로 권한을 다 열어 두는 구조라, 도구 제한은 안내문으로만 건다(강제가 아니라 요청).
      const toolNotice =
        req.permissionMode !== 'read-only'
          ? ''
          : req.toolPolicy === 'none'
            ? '[규칙: 명령을 실행하거나 파일을 읽지 말고, 이 요청에 담긴 자료만으로 답하세요. 파일을 수정하지 마세요.]\n\n'
            : req.toolPolicy === 'read-light'
              ? '[규칙: 근거 확인에 필요한 파일 읽기 · 찾기만 하고, 파일을 수정하거나 새로 만들지 마세요.]\n\n'
              : '';

      const fullPrompt = req.systemPrompt.trim()
        ? `${toolNotice}[역할 및 규칙]\n${req.systemPrompt.trim()}\n\n[요청]\n${req.prompt}`
        : `${toolNotice}${req.prompt}`;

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
      let stderrBuf = '';
      let aborted = false;
      let notifiedTextStart = false;
      const usage: TurnUsage = createEmptyUsage('codex', selectedModel || 'codex-default', true);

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
          const item = evt.item as Record<string, unknown> | undefined;

          if (typeof evt.model === 'string' && evt.model.trim()) {
            usage.model = evt.model.trim();
          }

          if (evt.type === 'turn.started') {
            emitActivity('info', 'Codex 턴 시작...');
          } else if (evt.type === 'item.started' && item) {
            if (item.type === 'reasoning') {
              emitActivity('thinking', '심층 추론 중...');
            } else if (item.type === 'command_execution') {
              const cmd = typeof item.command === 'string' ? item.command.slice(0, 70) : '';
              emitActivity('tool', cmd ? `명령 실행: ${cmd}` : '명령 실행 중...');
            } else if (item.type === 'file_change') {
              emitActivity('tool', '파일 수정 중...');
            }
          } else if (
            (evt.type === 'item.completed' || evt.type === 'item.updated') &&
            item?.type === 'agent_message' &&
            typeof item.text === 'string'
          ) {
            if (!notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity('text', '응답 작성 시작...');
            }
            if (item.text.startsWith(streamedText)) {
              const delta = item.text.slice(streamedText.length);
              if (delta) {
                streamedText = item.text;
                req.onChunk?.(delta);
              }
            } else {
              streamedText += (streamedText ? '\n' : '') + item.text;
              req.onChunk?.(item.text);
            }
          } else if (evt.type === 'agent_message_delta' && typeof evt.delta === 'string') {
            if (!notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity('text', '응답 작성 중...');
            }
            streamedText += evt.delta;
            req.onChunk?.(evt.delta);
          } else if (evt.type === 'turn.completed') {
            const u = evt.usage as Record<string, unknown> | undefined;
            if (u && typeof u === 'object') {
              const inT = Number(u.input_tokens) || 0;
              const cachedIn = Number(u.cached_input_tokens) || 0;
              const outT = Number(u.output_tokens) || 0;
              const reasoningT = Number(u.reasoning_output_tokens ?? u.thinking_tokens) || 0;
              usage.inputTokens = inT;
              usage.cacheReadTokens = cachedIn;
              usage.outputTokens = outT;
              usage.thinkingTokens = reasoningT;
              // OpenAI/Codex cached_input_tokens is a subset of input_tokens
              usage.totalTokens = Number(u.total_tokens) || inT + outT;
              usage.isLive = false;
              req.onUsage?.({ ...usage });
            }
            emitActivity('info', `응답 완료 (${((Date.now() - start) / 1000).toFixed(1)}s)`);
          } else if (evt.type === 'error' && typeof evt.message === 'string') {
            stderrBuf += `\n${evt.message}`;
            const rlCheck = detectRateLimit(evt.message);
            if (rlCheck.limited) {
              usage.rateLimited = true;
              usage.rateLimitMessage = rlCheck.message;
            }
            emitActivity('warn', `오류: ${evt.message.slice(0, 140)}`);
          }
        } catch {
          // ignore non-JSON lines
        }
      });

      child.stdin?.write(fullPrompt, 'utf8');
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

      const fileMsg = await fs.readFile(lastMsgFile, 'utf8').catch(() => '');
      const text = fileMsg.trim() || streamedText.trim();

      if (exitCode !== 0 && !text) {
        throw new Error(
          `Codex CLI 실행 실패 (exit ${exitCode}): ${stderrBuf.trim().slice(0, 600) || '알 수 없는 오류'}`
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
          // Will be parsed by caller's fallback JSON extractor
        }
      }

      usage.isLive = false;
      return {
        text,
        structuredJson,
        model: usage.model,
        usage,
        durationMs: Date.now() - start,
        rawStderr: stderrBuf.trim() || undefined,
      };
    } finally {
      await fs.rm(lastMsgFile, { force: true }).catch(() => {});
      if (schemaFile) {
        await fs.rm(schemaFile, { force: true }).catch(() => {});
      }
    }
  }
}
