import crypto from 'node:crypto';
import type {
  BuildAttempt,
  ReviewIssue,
  ReviewVerdict,
  RolePreset,
  SessionState,
  TaskItem,
} from '../../shared/types.js';
import { loadConfig } from '../config.js';
import { runTrackedAgent } from '../usage/tracker.js';
import { readPinnedFiles, saveBuildReviewArtifact } from '../workspace/files.js';
import { parseTasksMarkdown, setTaskCompletedInMarkdown } from '../workspace/tasks.js';
import { createWorkspaceTracker, type SnapshotCapture } from '../workspace/tracker.js';
import { runShellCommand } from '../utils/windows.js';
import { eventBus } from './bus.js';
import {
  buildReviewerPrompt,
  buildWorkerPrompt,
  REVIEW_VERDICT_SCHEMA,
} from './prompts.js';
import { getLiveSession, persistLiveSession } from './store.js';

function resolvePreset(presets: RolePreset[], presetId: string): RolePreset {
  return presets.find((p) => p.id === presetId) ?? presets[0];
}

function parseVerdict(structured: unknown, rawText: string): ReviewVerdict {
  let obj: Record<string, unknown> | null = null;

  if (structured && typeof structured === 'object') {
    obj = structured as Record<string, unknown>;
  } else {
    // Try direct JSON parse, then fenced ```json ... ``` block, then outermost {...}
    const candidates: string[] = [rawText.trim()];
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText);
    if (fence) candidates.push(fence[1].trim());
    const firstBrace = rawText.indexOf('{');
    const lastBrace = rawText.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidates.push(rawText.slice(firstBrace, lastBrace + 1));
    }

    for (const c of candidates) {
      try {
        const parsed = JSON.parse(c);
        if (parsed && typeof parsed === 'object') {
          obj = parsed as Record<string, unknown>;
          break;
        }
      } catch {
        // try next
      }
    }
  }

  if (!obj) {
    return {
      verdict: 'BLOCKER',
      summary: 'Reviewer 응답을 구조화된 JSON 판정으로 파싱하지 못해 안전을 위해 중단했습니다.',
      specAlignment: 'PARTIAL',
      issues: [],
      rawText,
    };
  }

  const rawVerdict = String(obj.verdict || '').toUpperCase();
  const verdict: ReviewVerdict['verdict'] =
    rawVerdict === 'PASS' || rawVerdict === 'MINOR_FIX' || rawVerdict === 'BLOCKER'
      ? rawVerdict
      : 'BLOCKER';

  const rawAlign = String(obj.spec_alignment || obj.specAlignment || 'PARTIAL').toUpperCase();
  const specAlignment: ReviewVerdict['specAlignment'] =
    rawAlign === 'ALIGNED' || rawAlign === 'PARTIAL' || rawAlign === 'DRIFT'
      ? rawAlign
      : 'PARTIAL';

  const rawIssues = Array.isArray(obj.issues) ? obj.issues : [];
  const issues: ReviewIssue[] = rawIssues
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x) => {
      const sev = String(x.severity || 'major').toLowerCase();
      return {
        severity: sev === 'critical' || sev === 'major' || sev === 'minor' ? sev : 'major',
        file: String(x.file || '(미지정)'),
        problem: String(x.problem || ''),
        fixHint: String(x.fix_hint || x.fixHint || ''),
      };
    });

  return {
    verdict,
    summary: String(obj.summary || rawText.slice(0, 400)),
    specAlignment,
    issues,
    rawText,
  };
}

function formatFixHintFromVerdict(verdict: ReviewVerdict): string {
  const lines = [`리뷰어 요약: ${verdict.summary}`];
  for (const issue of verdict.issues) {
    lines.push(
      `- [${issue.severity.toUpperCase()}] ${issue.file}: ${issue.problem}${issue.fixHint ? ` → 수정 방법: ${issue.fixHint}` : ''}`
    );
  }
  return lines.join('\n');
}

function findNextTask(session: SessionState, requestedTaskId?: string): TaskItem | null {
  session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
  if (requestedTaskId) {
    return session.tasks.find((t) => t.id === requestedTaskId) ?? null;
  }
  return session.tasks.find((t) => !t.completed) ?? null;
}

export async function runBuildTaskLoop(params: {
  projectPath: string;
  sessionId: string;
  taskId?: string;
  initialRevisionHint?: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, taskId, initialRevisionHint, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const config = await loadConfig();

  if (!config.agents[session.workerAgent]?.enabled) {
    throw new Error(`Worker 에이전트 '${session.workerAgent}'가 비활성화되어 있습니다.`);
  }
  if (!config.agents[session.reviewerAgent]?.enabled) {
    throw new Error(`Reviewer 에이전트 '${session.reviewerAgent}'가 비활성화되어 있습니다.`);
  }

  const ctrl = eventBus.startRun(sessionId);
  const preset = resolvePreset(config.rolePresets, session.rolePresetId);
  const tracker = createWorkspaceTracker(session.projectPath, session.isGitRepo);

  try {
    session.mode = 'build';
    session.runStatus = 'running';
    session.gateMessage = undefined;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    let nextTaskId: string | undefined = taskId;
    let pendingHint: string | undefined = initialRevisionHint;
    // One-shot Ultra Boost applies ONLY to the very first Worker attempt, then resets automatically
    let useUltraOnce = Boolean(ultraBoost);

    while (!ctrl.signal.aborted) {
      const task = findNextTask(session, nextTaskId);
      nextTaskId = undefined; // subsequent loop iterations auto-pick next pending task

      if (!task) {
        session.activeTaskId = undefined;
        session.runStatus = 'completed';
        session.gateMessage = '모든 태스크 체크리스트가 완료되었습니다!';
        await persistLiveSession(session);
        eventBus.emit(session.id, { type: 'session_updated', session });
        return session;
      }

      session.activeTaskId = task.id;
      const priorAttempts = session.buildAttempts.filter((a) => a.taskId === task.id).length;
      const maxAttemptsForThisRun =
        session.automationMode === 'semi-auto' ? Math.max(1, session.maxRetries + 1) : 1;

      let localTry = 0;
      let shouldStopAfterTask = false;

      while (localTry < maxAttemptsForThisRun && !ctrl.signal.aborted) {
        localTry++;
        const attemptNum = priorAttempts + localTry;
        const startTime = Date.now();

        task.status = attemptNum > 1 ? 'revising' : 'working';

        const attemptUltra = useUltraOnce;
        useUltraOnce = false;

        const attempt: BuildAttempt = {
          id: crypto.randomUUID(),
          taskId: task.id,
          taskTitle: task.title,
          attempt: attemptNum,
          workerAgentId: session.workerAgent,
          reviewerAgentId: session.reviewerAgent,
          workerOutput: '',
          diffFiles: [],
          diffText: '',
          status: 'working',
          ultraBoost: attemptUltra || undefined,
          activities: [],
          createdAt: new Date().toISOString(),
        };
        session.buildAttempts.push(attempt);
        await persistLiveSession(session);
        eventBus.emit(session.id, { type: 'session_updated', session });
        eventBus.emit(session.id, {
          type: 'status',
          sessionId: session.id,
          message: `[${task.id}]${attemptUltra ? ' [🚀 ULTRA]' : ''} 스냅샷 캡처 및 Worker(${session.workerAgent}) 작업 시작 (시도 #${attemptNum})...`,
        });

        // 1. Capture pre-work snapshot (works for both Git and non-Git folders!)
        const snapshot: SnapshotCapture = await tracker.captureBefore(`${task.id}_try${attemptNum}`);
        attempt.snapshotId = snapshot.snapshotId;

        // 2. Run Single-Writer Worker
        const workerPrompt = buildWorkerPrompt({
          session,
          preset,
          task,
          pinned,
          revisionHint: pendingHint,
        });
        pendingHint = undefined;

        const workerRes = await runTrackedAgent({
          agentId: session.workerAgent,
          mode: 'build',
          sessionId: session.id,
          projectPath: session.projectPath,
          slotLabel: `Worker [${task.id}]`,
          request: {
            cwd: session.projectPath,
            systemPrompt: workerPrompt.systemPrompt,
            prompt: workerPrompt.prompt,
            permissionMode: 'write',
            agentConfig: config.agents[session.workerAgent],
            ultraBoost: attemptUltra,
            signal: ctrl.signal,
            onUsage: (usage) => {
              attempt.workerUsage = usage;
              eventBus.emit(session.id, {
                type: 'build_usage',
                sessionId: session.id,
                attemptId: attempt.id,
                role: 'worker',
                usage,
              });
            },
            onActivity: (item) => {
              const tagged = { ...item, text: `[Worker] ${item.text}` };
              const list = attempt.activities ?? [];
              if (
                tagged.kind === 'thinking' &&
                list.length > 0 &&
                list[list.length - 1].kind === 'thinking'
              ) {
                attempt.activities = [...list.slice(0, -1), tagged];
              } else {
                attempt.activities = [...list.slice(-49), tagged];
              }
              eventBus.emit(session.id, {
                type: 'build_activity',
                sessionId: session.id,
                attemptId: attempt.id,
                item: tagged,
              });
              eventBus.emit(session.id, {
                type: 'status',
                sessionId: session.id,
                message: `[${task.id}] ${tagged.text}`,
              });
            },
            onChunk: (chunk) => {
              attempt.workerOutput += chunk;
              eventBus.emit(session.id, {
                type: 'build_worker_delta',
                sessionId: session.id,
                attemptId: attempt.id,
                chunk,
              });
            },
          },
        });
        attempt.workerOutput = workerRes.text || attempt.workerOutput;
        attempt.workerUsage = workerRes.usage || attempt.workerUsage;

        if (ctrl.signal.aborted) {
          attempt.status = 'aborted';
          break;
        }

        // 3. Optional local verification command (e.g., build / test)
        if (session.verifyCommand.trim()) {
          attempt.status = 'verifying';
          attempt.verifyCommand = session.verifyCommand.trim();
          eventBus.emit(session.id, {
            type: 'build_attempt_updated',
            sessionId: session.id,
            attempt,
          });
          eventBus.emit(session.id, {
            type: 'status',
            sessionId: session.id,
            message: `[${task.id}] 검증 명령 실행 중: ${attempt.verifyCommand}`,
          });

          const check = await runShellCommand(
            attempt.verifyCommand,
            session.projectPath,
            ctrl.signal
          );
          attempt.verifyExitCode = check.exitCode;
          attempt.verifyOutput = check.output;
        }

        // 4. Compute exact incremental diff for this task attempt
        const diffRes = await tracker.computeDiff(snapshot);
        attempt.diffFiles = diffRes.files;
        attempt.diffText = diffRes.diffText;

        // 5. Run Read-Only Reviewer with structured JSON verdict
        attempt.status = 'reviewing';
        task.status = 'reviewing';
        eventBus.emit(session.id, {
          type: 'build_attempt_updated',
          sessionId: session.id,
          attempt,
        });
        eventBus.emit(session.id, {
          type: 'status',
          sessionId: session.id,
          message: `[${task.id}] Reviewer(${session.reviewerAgent}) 교차 검수 중 (${diffRes.files.length}개 파일 변경)...`,
        });

        const reviewerPrompt = buildReviewerPrompt({
          session,
          preset,
          task,
          workerAgent: session.workerAgent,
          workerSummary: attempt.workerOutput,
          diffText: attempt.diffText,
          verifyCommand: attempt.verifyCommand,
          verifyExitCode: attempt.verifyExitCode,
          verifyOutput: attempt.verifyOutput,
        });

        let reviewerStream = '';
        const reviewRes = await runTrackedAgent({
          agentId: session.reviewerAgent,
          mode: 'build',
          sessionId: session.id,
          projectPath: session.projectPath,
          slotLabel: `Reviewer [${task.id}]`,
          request: {
            cwd: session.projectPath,
            systemPrompt: reviewerPrompt.systemPrompt,
            prompt: reviewerPrompt.prompt,
            permissionMode: 'read-only',
            agentConfig: config.agents[session.reviewerAgent],
            jsonSchema: REVIEW_VERDICT_SCHEMA,
            signal: ctrl.signal,
            onUsage: (usage) => {
              attempt.reviewerUsage = usage;
              eventBus.emit(session.id, {
                type: 'build_usage',
                sessionId: session.id,
                attemptId: attempt.id,
                role: 'reviewer',
                usage,
              });
            },
            onActivity: (item) => {
              const tagged = { ...item, text: `[Reviewer] ${item.text}` };
              const list = attempt.activities ?? [];
              if (
                tagged.kind === 'thinking' &&
                list.length > 0 &&
                list[list.length - 1].kind === 'thinking'
              ) {
                attempt.activities = [...list.slice(0, -1), tagged];
              } else {
                attempt.activities = [...list.slice(-49), tagged];
              }
              eventBus.emit(session.id, {
                type: 'build_activity',
                sessionId: session.id,
                attemptId: attempt.id,
                item: tagged,
              });
              eventBus.emit(session.id, {
                type: 'status',
                sessionId: session.id,
                message: `[${task.id}] ${tagged.text}`,
              });
            },
            onChunk: (chunk) => {
              reviewerStream += chunk;
              eventBus.emit(session.id, {
                type: 'build_reviewer_delta',
                sessionId: session.id,
                attemptId: attempt.id,
                chunk,
              });
            },
          },
        });
        attempt.reviewerUsage = reviewRes.usage || attempt.reviewerUsage;

        const verdict = parseVerdict(
          reviewRes.structuredJson,
          reviewRes.text || reviewerStream
        );
        attempt.verdict = verdict;
        attempt.durationMs = Date.now() - startTime;

        // 6. Decide next step based on verdict + live automationMode switch!
        const isSemiAuto = session.automationMode === 'semi-auto';

        if (verdict.verdict === 'PASS') {
          if (isSemiAuto) {
            attempt.status = 'passed';
            task.completed = true;
            task.status = 'passed';
            session.tasksMarkdown = setTaskCompletedInMarkdown(
              session.tasksMarkdown,
              task.id,
              true
            );
            await saveBuildReviewArtifact(session.projectPath, session.id, attempt);
            await persistLiveSession(session);
            eventBus.emit(session.id, { type: 'session_updated', session });
            // Move on to next task automatically in semi-auto mode
            break;
          } else {
            attempt.status = 'waiting_gate';
            attempt.gateReason = `[${task.id}] Reviewer가 PASS 판정했습니다. (안전 모드: 승인 후 다음 태스크 진행)`;
            task.status = 'reviewing';
            session.runStatus = 'paused_gate';
            session.gateMessage = attempt.gateReason;
            await saveBuildReviewArtifact(session.projectPath, session.id, attempt);
            await persistLiveSession(session);
            eventBus.emit(session.id, { type: 'session_updated', session });
            return session;
          }
        }

        if (verdict.verdict === 'MINOR_FIX') {
          const canAutoRetry = isSemiAuto && localTry < maxAttemptsForThisRun;
          if (canAutoRetry) {
            attempt.status = 'revising';
            task.status = 'revising';
            pendingHint = formatFixHintFromVerdict(verdict);
            await saveBuildReviewArtifact(session.projectPath, session.id, attempt);
            await persistLiveSession(session);
            eventBus.emit(session.id, { type: 'session_updated', session });
            eventBus.emit(session.id, {
              type: 'status',
              sessionId: session.id,
              message: `[${task.id}] 경미한 지적(${verdict.issues.length}건) 자동 수정 재시도 (${localTry}/${session.maxRetries})...`,
            });
            continue;
          } else {
            attempt.status = 'waiting_gate';
            attempt.gateReason = isSemiAuto
              ? `[${task.id}] 자동 수정 재시도 한도(${session.maxRetries}회)에 도달했습니다. 검토 후 수정 지시 또는 승인/롤백을 선택하세요.`
              : `[${task.id}] Reviewer가 MINOR_FIX를 요청했습니다. (안전 모드: 수정 지시 확인 후 재실행)`;
            task.status = 'revising';
            session.runStatus = 'paused_gate';
            session.gateMessage = attempt.gateReason;
            await saveBuildReviewArtifact(session.projectPath, session.id, attempt);
            await persistLiveSession(session);
            eventBus.emit(session.id, { type: 'session_updated', session });
            return session;
          }
        }

        // BLOCKER -> ALWAYS stop immediately in both modes!
        attempt.status = 'blocked';
        attempt.gateReason = `[${task.id}] BLOCKER 발생: ${verdict.summary}`;
        task.status = 'blocked';
        session.runStatus = 'paused_gate';
        session.gateMessage = attempt.gateReason;
        await saveBuildReviewArtifact(session.projectPath, session.id, attempt);
        await persistLiveSession(session);
        eventBus.emit(session.id, { type: 'session_updated', session });
        shouldStopAfterTask = true;
        break;
      }

      if (shouldStopAfterTask) {
        return session;
      }
    }

    if (ctrl.signal.aborted) {
      session.runStatus = 'paused_gate';
      session.gateMessage = '사용자가 제작·검수 루프를 중단했습니다.';
      await persistLiveSession(session);
      eventBus.emit(session.id, { type: 'session_updated', session });
    }

    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'paused_gate' : 'error';
    session.gateMessage = ctrl.signal.aborted
      ? '작업이 중단되었습니다.'
      : `오류 발생: ${message}`;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    eventBus.emit(session.id, { type: 'session_updated', session });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

export async function approveGateAndContinue(params: {
  projectPath: string;
  sessionId: string;
  action: 'approve_next' | 'revise';
  customFixHint?: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, action, customFixHint, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const lastAttempt = session.buildAttempts[session.buildAttempts.length - 1];
  if (!lastAttempt) {
    throw new Error('승인하거나 수정할 최근 작업 시도가 없습니다.');
  }

  if (action === 'approve_next') {
    lastAttempt.status = 'passed';
    session.tasksMarkdown = setTaskCompletedInMarkdown(
      session.tasksMarkdown,
      lastAttempt.taskId,
      true
    );
    session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
    const t = session.tasks.find((item) => item.id === lastAttempt.taskId);
    if (t) {
      t.completed = true;
      t.status = 'passed';
    }
    session.runStatus = 'idle';
    session.gateMessage = undefined;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    // Kick off next pending task automatically if there is one
    const hasNext = session.tasks.some((item) => !item.completed);
    if (hasNext) {
      return runBuildTaskLoop({ projectPath, sessionId });
    }
    session.runStatus = 'completed';
    session.gateMessage = '모든 태스크 체크리스트가 완료되었습니다!';
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  }

  // Revise same task with user's custom fix hint or reviewer's hints
  const hint =
    customFixHint?.trim() ||
    (lastAttempt.verdict ? formatFixHintFromVerdict(lastAttempt.verdict) : '리뷰 지적 사항을 수정하세요.');

  return runBuildTaskLoop({
    projectPath,
    sessionId,
    taskId: lastAttempt.taskId,
    initialRevisionHint: hint,
    ultraBoost,
  });
}

export async function rollbackBuildAttempt(params: {
  projectPath: string;
  sessionId: string;
  attemptId: string;
}): Promise<SessionState> {
  const { projectPath, sessionId, attemptId } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const attempt = session.buildAttempts.find((a) => a.id === attemptId);
  if (!attempt?.snapshotId) {
    throw new Error('이 시도에 대한 롤백 스냅샷을 찾을 수 없습니다.');
  }

  const tracker = createWorkspaceTracker(session.projectPath, session.isGitRepo);
  await tracker.rollback({
    snapshotId: attempt.snapshotId,
    isGit: session.isGitRepo,
    createdAt: attempt.createdAt,
  });

  // Reset task completion if it was marked completed
  session.tasksMarkdown = setTaskCompletedInMarkdown(session.tasksMarkdown, attempt.taskId, false);
  session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
  const task = session.tasks.find((t) => t.id === attempt.taskId);
  if (task) {
    task.completed = false;
    task.status = 'pending';
  }
  attempt.status = 'aborted';
  attempt.gateReason = '사용자 요청으로 작업 전 스냅샷 상태로 롤백되었습니다.';
  session.runStatus = 'idle';
  session.gateMessage = `[${attempt.taskId}] 시도 #${attempt.attempt} 직전 상태로 복원되었습니다.`;

  await persistLiveSession(session);
  eventBus.emit(session.id, { type: 'session_updated', session });
  return session;
}
