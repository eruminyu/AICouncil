import crypto from 'node:crypto';
import type { AgentId, DebateTurn, RolePreset, SessionState } from '../../shared/types.js';
import { loadConfig } from '../config.js';
import { runTrackedAgent } from '../usage/tracker.js';
import { readPinnedFiles } from '../workspace/files.js';
import { parseTasksMarkdown } from '../workspace/tasks.js';
import { eventBus } from './bus.js';
import { buildDebateTurnPrompt, buildFinalizeSpecPrompt } from './prompts.js';
import { getLiveSession, persistLiveSession } from './store.js';

function resolvePreset(presets: RolePreset[], presetId: string): RolePreset {
  return presets.find((p) => p.id === presetId) ?? presets[0];
}

function assertAgentEnabled(config: Awaited<ReturnType<typeof loadConfig>>, agentId: AgentId): void {
  if (!config.agents[agentId]?.enabled) {
    throw new Error(`에이전트 '${agentId}'가 비활성화되어 있습니다. 설정에서 활성화하거나 다른 에이전트를 선택하세요.`);
  }
}

async function executeDebateTurn(params: {
  session: SessionState;
  preset: RolePreset;
  slot: 'A' | 'B' | 'C';
  agentId: AgentId;
  roleLabel: string;
  round: number;
  pinned: Awaited<ReturnType<typeof readPinnedFiles>>;
  userSteering?: string;
  ultraBoost?: boolean;
  signal: AbortSignal;
}): Promise<DebateTurn> {
  const {
    session,
    preset,
    slot,
    agentId,
    roleLabel,
    round,
    pinned,
    userSteering,
    ultraBoost,
    signal,
  } = params;
  const config = await loadConfig();
  assertAgentEnabled(config, agentId);

  const turn: DebateTurn = {
    id: crypto.randomUUID(),
    round,
    slot,
    agentId,
    roleLabel,
    content: '',
    status: 'streaming',
    ultraBoost: ultraBoost || undefined,
    activities: [],
    createdAt: new Date().toISOString(),
  };

  session.turns.push(turn);
  eventBus.emit(session.id, { type: 'turn_started', sessionId: session.id, turn });

  const { systemPrompt, prompt } = buildDebateTurnPrompt({
    session,
    preset,
    slot,
    round,
    pinned,
    userSteering,
  });

  try {
    const result = await runTrackedAgent({
      agentId,
      mode: 'debate',
      sessionId: session.id,
      projectPath: session.projectPath,
      slotLabel: roleLabel,
      request: {
        cwd: session.projectPath,
        systemPrompt,
        prompt,
        permissionMode: 'read-only',
        agentConfig: config.agents[agentId],
        ultraBoost,
        signal,
        onUsage: (usage) => {
          turn.usage = usage;
          turn.model = usage.model;
          eventBus.emit(session.id, {
            type: 'turn_usage',
            sessionId: session.id,
            turnId: turn.id,
            usage,
          });
        },
        onActivity: (item) => {
          const list = turn.activities ?? [];
          if (
            item.kind === 'thinking' &&
            list.length > 0 &&
            list[list.length - 1].kind === 'thinking'
          ) {
            turn.activities = [...list.slice(0, -1), item];
          } else {
            turn.activities = [...list.slice(-39), item];
          }
          eventBus.emit(session.id, {
            type: 'turn_activity',
            sessionId: session.id,
            turnId: turn.id,
            item,
          });
          eventBus.emit(session.id, {
            type: 'status',
            sessionId: session.id,
            message: `Round ${round} · ${roleLabel}(${agentId}) — ${item.text}`,
          });
        },
        onChunk: (chunk) => {
          turn.content += chunk;
          eventBus.emit(session.id, {
            type: 'turn_delta',
            sessionId: session.id,
            turnId: turn.id,
            chunk,
          });
        },
      },
    });

    turn.content = result.text || turn.content;
    turn.model = result.model || turn.model;
    turn.usage = result.usage || turn.usage;
    turn.durationMs = result.durationMs;
    turn.status = 'done';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    turn.error = message;
    turn.status = signal.aborted ? 'aborted' : 'error';
    if (!turn.content) {
      turn.content = `⚠️ ${message}`;
    }
    eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn });
    await persistLiveSession(session);
    throw err;
  }

  eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn });
  await persistLiveSession(session);
  return turn;
}

export async function runDebateRounds(params: {
  projectPath: string;
  sessionId: string;
  userSteering?: string;
  roundsToRun?: number;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, userSteering, roundsToRun, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  if (!session.agenda.trim()) {
    throw new Error('먼저 안건(Agenda)을 입력해 주세요.');
  }

  const ctrl = eventBus.startRun(sessionId);
  const config = await loadConfig();
  const preset = resolvePreset(config.rolePresets, session.rolePresetId);

  try {
    session.mode = 'debate';
    session.runStatus = 'running';
    session.gateMessage = undefined;

    // Record user steering comment as an explicit turn when provided
    if (userSteering?.trim()) {
      const userTurn: DebateTurn = {
        id: crypto.randomUUID(),
        round: session.currentRound + 1,
        slot: 'user',
        roleLabel: '사용자 개입',
        content: userSteering.trim(),
        status: 'done',
        createdAt: new Date().toISOString(),
      };
      session.turns.push(userTurn);
      eventBus.emit(session.id, { type: 'turn_started', sessionId: session.id, turn: userTurn });
      eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn: userTurn });
    }

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);

    // Ultra Boost is strictly one-shot (1 round = A + B) to prevent accidental quota burn;
    // otherwise Safe mode runs 1 round and Semi-Auto runs configured rounds (default 2).
    const targetRounds = ultraBoost
      ? 1
      : roundsToRun ??
        (session.automationMode === 'safe' ? 1 : Math.max(1, session.semiAutoRounds));

    let executedRounds = 0;

    while (executedRounds < targetRounds) {
      if (ctrl.signal.aborted) break;
      const nextRound = session.currentRound + 1;
      session.currentRound = nextRound;
      const ultraTag = ultraBoost ? ' [🚀 ULTRA]' : '';
      eventBus.emit(session.id, {
        type: 'status',
        sessionId: session.id,
        message: `Round ${nextRound}${ultraTag} — ${preset.proposerLabel}(${session.agentA}) 초안/수정안 작성 중...`,
      });

      await executeDebateTurn({
        session,
        preset,
        slot: 'A',
        agentId: session.agentA,
        roleLabel: preset.proposerLabel,
        round: nextRound,
        pinned,
        userSteering: executedRounds === 0 ? userSteering : undefined,
        ultraBoost,
        signal: ctrl.signal,
      });

      if (ctrl.signal.aborted) break;

      eventBus.emit(session.id, {
        type: 'status',
        sessionId: session.id,
        message: `Round ${nextRound}${ultraTag} — ${preset.criticLabel}(${session.agentB}) 레드팀 검토 중...`,
      });

      await executeDebateTurn({
        session,
        preset,
        slot: 'B',
        agentId: session.agentB,
        roleLabel: preset.criticLabel,
        round: nextRound,
        pinned,
        ultraBoost,
        signal: ctrl.signal,
      });

      executedRounds++;

      // Respect live switch! If user switched to safe mode mid-run, stop right after this round.
      if (session.automationMode === 'safe') {
        break;
      }
    }

    session.runStatus = 'paused_gate';
    session.gateMessage = ultraBoost
      ? `🚀 울트라 부스트 Round ${session.currentRound} 완료 — 1회성 부스트가 자동 해제되었습니다.`
      : session.automationMode === 'safe'
        ? `Round ${session.currentRound} 완료 (안전 모드) — 방향 코멘트를 주거나 다음 라운드 / 기획 확정을 선택하세요.`
        : `${executedRounds}라운드 반자동 토론 완료 — 결과를 검토한 뒤 개입 코멘트를 주거나 SPEC + TASKS로 확정하세요.`;

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'paused_gate' : 'error';
    session.gateMessage = ctrl.signal.aborted
      ? '사용자가 토론을 중단했습니다.'
      : `오류 발생: ${message}`;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    eventBus.emit(session.id, { type: 'session_updated', session });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

export async function runThirdOpinionTurn(params: {
  projectPath: string;
  sessionId: string;
  agentId?: AgentId;
  userSteering?: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, agentId = 'codex', userSteering, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const ctrl = eventBus.startRun(sessionId);
  const config = await loadConfig();
  const preset = resolvePreset(config.rolePresets, session.rolePresetId);

  try {
    assertAgentEnabled(config, agentId);
    session.runStatus = 'running';
    session.gateMessage = undefined;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    const round = Math.max(1, session.currentRound);

    eventBus.emit(session.id, {
      type: 'status',
      sessionId: session.id,
      message: `제3 의견 리뷰어 (${agentId})${ultraBoost ? ' [🚀 ULTRA]' : ''} 추가 검토 중...`,
    });

    await executeDebateTurn({
      session,
      preset,
      slot: 'C',
      agentId,
      roleLabel: `추가 검토 (${config.agents[agentId].name})`,
      round,
      pinned,
      userSteering,
      ultraBoost,
      signal: ctrl.signal,
    });

    session.runStatus = 'paused_gate';
    session.gateMessage = `${config.agents[agentId].name} 추가 검토 완료 — 반영 후 다음 라운드를 진행하거나 기획을 확정하세요.`;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'paused_gate' : 'error';
    session.gateMessage = ctrl.signal.aborted ? '추가 검토가 중단되었습니다.' : message;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    eventBus.emit(session.id, { type: 'session_updated', session });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

export async function retryDebateTurn(params: {
  projectPath: string;
  sessionId: string;
  turnId: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, turnId, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const targetIdx = session.turns.findIndex((t) => t.id === turnId);
  if (targetIdx === -1) {
    throw new Error('재시도할 토론 턴을 찾을 수 없습니다.');
  }

  const target = session.turns[targetIdx];
  if (target.slot !== 'A' && target.slot !== 'B' && target.slot !== 'C') {
    throw new Error('AI 응답 턴(A/B/C)만 재시도할 수 있습니다.');
  }

  const ctrl = eventBus.startRun(sessionId);
  const config = await loadConfig();
  const preset = resolvePreset(config.rolePresets, session.rolePresetId);
  const agentId: AgentId =
    target.slot === 'A'
      ? session.agentA
      : target.slot === 'B'
        ? session.agentB
        : target.agentId ?? 'codex';

  try {
    assertAgentEnabled(config, agentId);
    session.runStatus = 'running';
    session.gateMessage = undefined;

    const useUltra = ultraBoost ?? Boolean(target.ultraBoost);
    // Reset only this target turn in-place; keep all prior turns intact!
    target.agentId = agentId;
    target.content = '';
    target.error = undefined;
    target.durationMs = undefined;
    target.status = 'streaming';
    target.ultraBoost = useUltra || undefined;
    target.activities = [];
    target.createdAt = new Date().toISOString();

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    const priorSessionView: SessionState = {
      ...session,
      turns: session.turns.slice(0, targetIdx),
    };

    const { systemPrompt, prompt } = buildDebateTurnPrompt({
      session: priorSessionView,
      preset,
      slot: target.slot,
      round: target.round,
      pinned,
    });

    eventBus.emit(session.id, {
      type: 'status',
      sessionId: session.id,
      message: `Round ${target.round} · ${target.roleLabel}(${agentId}) 턴 재시도 중...`,
    });

    const result = await runTrackedAgent({
      agentId,
      mode: 'debate',
      sessionId: session.id,
      projectPath: session.projectPath,
      slotLabel: `${target.roleLabel} (재시도)`,
      request: {
        cwd: session.projectPath,
        systemPrompt,
        prompt,
        permissionMode: 'read-only',
        agentConfig: config.agents[agentId],
        ultraBoost: useUltra,
        signal: ctrl.signal,
        onUsage: (usage) => {
          target.usage = usage;
          target.model = usage.model;
          eventBus.emit(session.id, {
            type: 'turn_usage',
            sessionId: session.id,
            turnId: target.id,
            usage,
          });
        },
        onActivity: (item) => {
          const list = target.activities ?? [];
          if (
            item.kind === 'thinking' &&
            list.length > 0 &&
            list[list.length - 1].kind === 'thinking'
          ) {
            target.activities = [...list.slice(0, -1), item];
          } else {
            target.activities = [...list.slice(-39), item];
          }
          eventBus.emit(session.id, {
            type: 'turn_activity',
            sessionId: session.id,
            turnId: target.id,
            item,
          });
          eventBus.emit(session.id, {
            type: 'status',
            sessionId: session.id,
            message: `Round ${target.round} · ${target.roleLabel}(${agentId}) — ${item.text}`,
          });
        },
        onChunk: (chunk) => {
          target.content += chunk;
          eventBus.emit(session.id, {
            type: 'turn_delta',
            sessionId: session.id,
            turnId: target.id,
            chunk,
          });
        },
      },
    });

    target.content = result.text || target.content;
    target.model = result.model || target.model;
    target.usage = result.usage || target.usage;
    target.durationMs = result.durationMs;
    target.status = 'done';
    eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn: target });

    session.runStatus = 'paused_gate';
    session.gateMessage = `Round ${target.round} ${target.roleLabel}(${agentId}) 턴 재시도 완료!`;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    target.error = message;
    target.status = ctrl.signal.aborted ? 'aborted' : 'error';
    if (!target.content) {
      target.content = `⚠️ ${message}`;
    }
    eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn: target });
    session.runStatus = ctrl.signal.aborted ? 'paused_gate' : 'error';
    session.gateMessage = ctrl.signal.aborted ? '재시도가 중단되었습니다.' : `오류 발생: ${message}`;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    eventBus.emit(session.id, { type: 'session_updated', session });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

function extractTag(text: string, tag: string): string {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(text);
  return m ? m[1].trim() : '';
}

export async function finalizeDebateToSpec(params: {
  projectPath: string;
  sessionId: string;
  synthesizerAgentId?: AgentId;
}): Promise<SessionState> {
  const { projectPath, sessionId, synthesizerAgentId } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const ctrl = eventBus.startRun(sessionId);
  const config = await loadConfig();
  const agentId = synthesizerAgentId ?? session.agentA;

  try {
    assertAgentEnabled(config, agentId);
    session.runStatus = 'running';
    session.gateMessage = undefined;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    const { systemPrompt, prompt } = buildFinalizeSpecPrompt(session, pinned);

    const summaryTurn: DebateTurn = {
      id: crypto.randomUUID(),
      round: session.currentRound,
      slot: 'summary',
      agentId,
      roleLabel: '최종 SPEC · TASKS 정리',
      content: '',
      status: 'streaming',
      createdAt: new Date().toISOString(),
    };
    session.turns.push(summaryTurn);
    eventBus.emit(session.id, { type: 'turn_started', sessionId: session.id, turn: summaryTurn });
    eventBus.emit(session.id, {
      type: 'status',
      sessionId: session.id,
      message: `${agentId}가 토론 합의안을 SPEC.md와 TASKS.md로 정리 중...`,
    });

    const result = await runTrackedAgent({
      agentId,
      mode: 'debate',
      sessionId: session.id,
      projectPath: session.projectPath,
      slotLabel: 'SPEC·TASKS 확정',
      request: {
        cwd: session.projectPath,
        systemPrompt,
        prompt,
        permissionMode: 'read-only',
        agentConfig: config.agents[agentId],
        signal: ctrl.signal,
        onUsage: (usage) => {
          summaryTurn.usage = usage;
          summaryTurn.model = usage.model;
          eventBus.emit(session.id, {
            type: 'turn_usage',
            sessionId: session.id,
            turnId: summaryTurn.id,
            usage,
          });
        },
        onChunk: (chunk) => {
          summaryTurn.content += chunk;
          eventBus.emit(session.id, {
            type: 'turn_delta',
            sessionId: session.id,
            turnId: summaryTurn.id,
            chunk,
          });
        },
      },
    });

    const fullText = result.text || summaryTurn.content;
    summaryTurn.content = fullText;
    summaryTurn.model = result.model || summaryTurn.model;
    summaryTurn.usage = result.usage || summaryTurn.usage;
    summaryTurn.durationMs = result.durationMs;
    summaryTurn.status = 'done';
    eventBus.emit(session.id, { type: 'turn_completed', sessionId: session.id, turn: summaryTurn });

    const spec = extractTag(fullText, 'SPEC_MD') || fullText;
    const tasksMd =
      extractTag(fullText, 'TASKS_MD') ||
      '# Tasks\n\n- [ ] [T1] 핵심 기능 구현 | 완료기준: SPEC.md 요구사항 충족\n';

    session.specMarkdown = spec;
    session.tasksMarkdown = tasksMd;
    session.tasks = parseTasksMarkdown(tasksMd, session.tasks);
    session.runStatus = 'paused_gate';
    session.gateMessage = `SPEC.md와 ${session.tasks.length}개의 태스크가 생성되었습니다. 내용을 검토한 뒤 제작·검수 모드로 전환하세요.`;

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'paused_gate' : 'error';
    session.gateMessage = ctrl.signal.aborted ? '기획 확정이 중단되었습니다.' : message;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    eventBus.emit(session.id, { type: 'session_updated', session });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}
