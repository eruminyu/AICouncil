import crypto from 'node:crypto';
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  DiffFileSummary,
  RelaySlot,
  RelayTurn,
  SessionState,
} from '../../shared/types.js';
import { loadConfig } from '../config.js';
import { runTrackedAgent } from '../usage/tracker.js';
import { readPinnedFiles } from '../workspace/files.js';
import { createWorkspaceTracker, type SnapshotCapture } from '../workspace/tracker.js';
import { eventBus } from './bus.js';
import { getLiveSession, persistLiveSession } from './store.js';

export function buildDefaultRelaySlots(config: AppConfig): RelaySlot[] {
  const hasClaude = Boolean(config.agents.claude?.enabled);
  const hasAgy = Boolean(config.agents.agy?.enabled);
  const hasCodex = Boolean(config.agents.codex?.enabled);

  const slots: RelaySlot[] = [];

  if (hasClaude) {
    slots.push({
      id: `slot-${crypto.randomUUID().slice(0, 8)}`,
      agentId: 'claude',
      name: 'Claude 설계',
      rolePrompt: '요구사항 분석, 아키텍처·파일 구조 설계 및 핵심 초안 코드를 작성합니다.',
      permissionMode: 'write',
      enabled: true,
    });
  }

  if (hasAgy) {
    slots.push({
      id: `slot-${crypto.randomUUID().slice(0, 8)}`,
      agentId: 'agy',
      name: 'AGY 구현·검증',
      rolePrompt: '앞선 설계와 인수인계서를 이어받아 핵심 로직을 구현하고 테스트·실행 검증을 수행합니다.',
      permissionMode: 'write',
      enabled: true,
    });
  }

  if (hasCodex) {
    slots.push({
      id: `slot-${crypto.randomUUID().slice(0, 8)}`,
      agentId: 'codex',
      name: 'Codex 리뷰',
      rolePrompt: '변경된 코드와 Diff를 비판적으로 검수하고 버그·보안·리팩토링 개선 사항을 정리합니다.',
      permissionMode: 'read-only',
      enabled: true,
    });
  }

  if (slots.length === 0) {
    slots.push(
      {
        id: `slot-${crypto.randomUUID().slice(0, 8)}`,
        agentId: 'claude',
        name: 'Claude 설계',
        rolePrompt: '요구사항 분석 및 핵심 초안 코드를 작성합니다.',
        permissionMode: 'write',
        enabled: true,
      },
      {
        id: `slot-${crypto.randomUUID().slice(0, 8)}`,
        agentId: 'agy',
        name: 'AGY 구현·검증',
        rolePrompt: '초안을 이어받아 기능을 완성하고 검증합니다.',
        permissionMode: 'write',
        enabled: true,
      }
    );
  }

  return slots;
}

export function buildInitialHandoffMarkdown(session: SessionState): string {
  const active = (session.relaySlots ?? []).filter((s) => s.enabled);
  const pipeStr =
    active.length > 0
      ? active.map((s, i) => `${i + 1}. ${s.name} (${s.agentId.toUpperCase()})`).join(' ➔ ')
      : '(파이프라인 미구성)';
  return [
    `# 📋 AI 핸드오프 인수인계서 (HANDOFF.md)`,
    '',
    `- **작업 폴더**: \`${session.projectPath}\``,
    `- **현재 파이프라인**: ${pipeStr}`,
    `- **상태**: 시작 대기 중`,
    '',
    `## 1. 작업 목표`,
    session.agenda.trim() || '(상단 과제 입력창에 개발 목표를 입력해 주세요)',
    '',
    `## 2. 누적 작업 내역`,
    '- (아직 진행된 턴이 없습니다.)',
    '',
    `## 3. 다음 담당자 지침`,
    active[0]
      ? `- **To @${active[0].name}**: ${active[0].rolePrompt}`
      : '- 파이프라인에서 에이전트를 활성화한 뒤 릴레이를 시작해 주세요.',
  ].join('\n');
}

export function ensureRelayInitialized(session: SessionState, config: AppConfig): void {
  if (!Array.isArray(session.relaySlots) || session.relaySlots.length === 0) {
    session.relaySlots = buildDefaultRelaySlots(config);
  }
  if (!Array.isArray(session.relayTurns)) {
    session.relayTurns = [];
  }
  if (typeof session.relayNextIndex !== 'number' || !Number.isFinite(session.relayNextIndex)) {
    session.relayNextIndex = 0;
  }
  const activeCount = session.relaySlots.filter((s) => s.enabled).length;
  if (activeCount > 0) {
    session.relayNextIndex = ((session.relayNextIndex % activeCount) + activeCount) % activeCount;
  } else {
    session.relayNextIndex = 0;
  }
  if (!session.handoffMarkdown || !session.handoffMarkdown.trim()) {
    session.handoffMarkdown = buildInitialHandoffMarkdown(session);
  }
}

function extractHandoffSummary(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  const match = /(?:\[인수인계 요약\]|##\s*인수인계\s*요약)([\s\S]*)$/i.exec(clean);
  if (match && match[1].trim()) {
    return match[1].trim().slice(0, 600);
  }
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.slice(-3).join(' / ').slice(0, 400);
}

function formatDiffSummaryBlock(diffFiles?: DiffFileSummary[]): string {
  if (!diffFiles || diffFiles.length === 0) {
    return '- (파일 변경 없음)';
  }
  return diffFiles
    .map((f) => `- [${f.status.toUpperCase()}] \`${f.path}\` (+${f.additions} / -${f.deletions})`)
    .join('\n');
}

function buildUpdatedHandoffMarkdown(params: {
  session: SessionState;
  completedTurn: RelayTurn;
  nextSlot: RelaySlot;
  activeSlots: RelaySlot[];
}): string {
  const { session, completedTurn, nextSlot, activeSlots } = params;
  const pipeStr = activeSlots
    .map(
      (s, i) =>
        `${i + 1}. ${s.name} (${s.agentId.toUpperCase()}/${s.permissionMode === 'read-only' ? 'RO' : 'RW'})`
    )
    .join(' ➔ ');

  const trimmedBody =
    completedTurn.content.length > 5500
      ? `${completedTurn.content.slice(0, 5500)}\n\n...(이하 전문은 relay_history.md 참조)...`
      : completedTurn.content;

  // Gather recent PM notes since previous agent turn (if any)
  const pmNotes = (session.relayTurns ?? [])
    .filter((t) => t.kind === 'user')
    .slice(-3)
    .map((t) => `- ${t.content}`);

  const lines: string[] = [
    `# 📋 AI 핸드오프 인수인계서 (HANDOFF.md)`,
    '',
    `- **작업 폴더**: \`${session.projectPath}\``,
    `- **현재 파이프라인**: ${pipeStr}`,
    `- **방금 완료한 담당자**: **${completedTurn.slotName}** (${(completedTurn.agentId ?? 'agent').toUpperCase()} / ${completedTurn.permissionMode === 'read-only' ? 'Read-Only' : 'Write'}) — Turn #${completedTurn.turnNumber}`,
    `- **다음 인수인계 대상**: **@${nextSlot.name}** (${nextSlot.agentId.toUpperCase()} / ${nextSlot.permissionMode === 'read-only' ? 'Read-Only' : 'Write'})`,
    `- **업데이트 시각**: ${new Date().toLocaleString('ko-KR')}`,
    '',
    `## 1. 작업 목표`,
    session.agenda.trim() || '(미입력)',
    '',
    `## 2. 방금 전 담당자(${completedTurn.slotName})의 작업 결과`,
    trimmedBody || '(내용 없음)',
    '',
    `## 3. 이번 턴 실제 변경된 파일`,
    formatDiffSummaryBlock(completedTurn.diffFiles),
    '',
  ];

  if (pmNotes.length > 0) {
    lines.push(`## 4. 최근 사용자(PM) 지시사항`, ...pmNotes, '');
  }

  lines.push(
    `## ${pmNotes.length > 0 ? '5' : '4'}. 다음 담당자(@${nextSlot.name}) 진행 지침`,
    `- **담당 역할**: ${nextSlot.rolePrompt}`,
    `- **권한**: ${nextSlot.permissionMode === 'read-only' ? 'Read-Only (파일 수정 금지, 분석·리뷰만 출력)' : 'Write (작업 폴더 코드 직접 생성/수정 및 테스트 실행 가능)'}`,
    '- 위 작업 결과와 프로젝트 폴더의 실제 파일을 확인하여 이어서 작업을 수행하세요.'
  );

  return lines.join('\n');
}

function buildRelayPrompts(params: {
  session: SessionState;
  slot: RelaySlot;
  nextSlot: RelaySlot;
  activeSlots: RelaySlot[];
  pinned: Array<{ path: string; content: string; truncated: boolean }>;
  userDirective?: string;
}): { systemPrompt: string; prompt: string } {
  const { session, slot, nextSlot, activeSlots, pinned, userDirective } = params;
  const pipeDesc = activeSlots
    .map(
      (s, i) =>
        `${i + 1}. ${s.name} (${s.agentId.toUpperCase()}/${s.permissionMode === 'read-only' ? 'Read-Only' : 'Write'})`
    )
    .join(' ➔ ');

  const permRule =
    slot.permissionMode === 'read-only'
      ? '당신은 현재 **읽기 전용(Read-Only)** 권한입니다. 프로젝트의 원본 소스/문서 파일을 직접 수정하지 말고, 파일을 읽어 분석·코드 리뷰·개선안만 마크다운 응답으로 출력하세요.'
      : `당신은 현재 **쓰기 허용(Write)** 권한입니다. 작업 폴더(\`${session.projectPath}\`)의 실제 파일을 직접 생성·수정하고, 필요한 빌드/테스트 명령을 실행해 검증하세요.`;

  const systemPrompt = [
    `당신은 멀티 AI 협업 핸드오프 팀의 [${slot.name}] (${slot.agentId.toUpperCase()}) 담당자입니다.`,
    `- 전체 협업 파이프라인: ${pipeDesc}`,
    `- 당신의 핵심 역할: ${slot.rolePrompt}`,
    `- 권한 규칙: ${permRule}`,
    `- 언어: 한국어로 명확하고 구조적으로 응답하세요.`,
    '',
    `[핸드오프 출력 규칙]`,
    `1. 팀 단톡방에서 다음 동료(@${nextSlot.name})에게 설명하듯, 내가 한 작업(또는 리뷰 발견 사항)과 핵심 변경점을 간결하게 설명하세요.`,
    `2. 응답 맨 마지막에 반드시 아래 헤더와 형식으로 인수인계 요약을 남기세요:`,
    `[인수인계 요약]`,
    `- 완료한 작업 / 수정한 파일: ...`,
    `- @${nextSlot.name} 님이 이어서 해야 할 일: ...`,
  ].join('\n');

  const promptParts: string[] = [
    `# 프로젝트 과제`,
    session.agenda.trim() || '(과제 미입력 — HANDOFF.md와 PM 지시사항을 참고하여 진행하세요)',
    '',
  ];

  if (pinned.length > 0) {
    promptParts.push(`# 참고 파일 (Pinned Context)`);
    for (const f of pinned) {
      promptParts.push(`## 파일: ${f.path}${f.truncated ? ' (일부 생략됨)' : ''}`);
      promptParts.push('```');
      promptParts.push(f.content);
      promptParts.push('```', '');
    }
  }

  if (session.handoffMarkdown?.trim()) {
    promptParts.push(`# 현재 인수인계서 (HANDOFF.md)`, session.handoffMarkdown.trim(), '');
  }

  // Include recent 4 turns as lightweight conversational memory
  const recentTurns = (session.relayTurns ?? []).slice(-4);
  if (recentTurns.length > 0) {
    promptParts.push(`# 최근 단톡방 대화 흐름`);
    for (const t of recentTurns) {
      const who =
        t.kind === 'user'
          ? `👤 사용자(PM)`
          : `${t.slotName} (${(t.agentId ?? '').toUpperCase()})`;
      const excerpt =
        t.content.length > 1400 ? `${t.content.slice(0, 1400)}\n...(생략)...` : t.content;
      promptParts.push(`### Turn #${t.turnNumber} · ${who}`);
      promptParts.push(excerpt);
      if (t.diffFiles && t.diffFiles.length > 0) {
        promptParts.push(
          `변경 파일: ${t.diffFiles.map((f) => `${f.path}(+${f.additions}/-${f.deletions})`).join(', ')}`
        );
      }
      promptParts.push('');
    }
  }

  if (userDirective?.trim()) {
    promptParts.push(`# 👤 사용자(PM) 긴급 추가 지시 (최우선 반영)`, userDirective.trim(), '');
  }

  promptParts.push(
    `이제 [${slot.name}] 역할을 수행하고, 완료 후 @${nextSlot.name} 에게 바통을 넘기는 [인수인계 요약]으로 마무리해 주세요.`
  );

  return {
    systemPrompt,
    prompt: promptParts.join('\n'),
  };
}

function resolveEffectiveAgentConfig(config: AppConfig, slot: RelaySlot): AgentConfig {
  const base = config.agents[slot.agentId];
  return {
    ...base,
    model: slot.modelOverride?.trim() || base.model,
    effort: slot.effortOverride?.trim() || base.effort,
  };
}

function getNextTurnNumber(session: SessionState): number {
  const list = session.relayTurns ?? [];
  return list.reduce((max, t) => Math.max(max, t.turnNumber), 0) + 1;
}

async function executeSingleRelaySlot(params: {
  session: SessionState;
  config: AppConfig;
  slot: RelaySlot;
  nextSlot: RelaySlot;
  activeSlots: RelaySlot[];
  pinned: Array<{ path: string; content: string; truncated: boolean }>;
  userDirective?: string;
  ultraBoost?: boolean;
  signal: AbortSignal;
  replaceTurnId?: string;
}): Promise<RelayTurn> {
  const {
    session,
    config,
    slot,
    nextSlot,
    activeSlots,
    pinned,
    userDirective,
    ultraBoost,
    signal,
    replaceTurnId,
  } = params;

  if (!config.agents[slot.agentId]?.enabled) {
    throw new Error(
      `에이전트 '${slot.agentId}'가 설정에서 비활성화되어 있습니다. 설정에서 활성화하거나 파이프라인에서 다른 엔진으로 변경하세요.`
    );
  }

  const turns = session.relayTurns!;
  let turn: RelayTurn;

  if (replaceTurnId) {
    const idx = turns.findIndex((t) => t.id === replaceTurnId);
    if (idx === -1) throw new Error('재시도할 턴을 찾을 수 없습니다.');
    turn = {
      ...turns[idx],
      slotId: slot.id,
      slotName: slot.name,
      agentId: slot.agentId,
      permissionMode: slot.permissionMode,
      content: '',
      handoffSummary: undefined,
      nextSlotName: nextSlot.name,
      status: 'streaming',
      ultraBoost: ultraBoost || undefined,
      activities: [],
      diffFiles: [],
      diffText: '',
      error: undefined,
      durationMs: undefined,
      createdAt: new Date().toISOString(),
    };
    turns[idx] = turn;
  } else {
    turn = {
      id: crypto.randomUUID(),
      turnNumber: getNextTurnNumber(session),
      kind: 'agent',
      slotId: slot.id,
      slotName: slot.name,
      agentId: slot.agentId,
      permissionMode: slot.permissionMode,
      content: '',
      nextSlotName: nextSlot.name,
      status: 'streaming',
      ultraBoost: ultraBoost || undefined,
      activities: [],
      diffFiles: [],
      diffText: '',
      createdAt: new Date().toISOString(),
    };
    turns.push(turn);
  }

  await persistLiveSession(session);
  eventBus.emit(session.id, { type: 'relay_turn_started', sessionId: session.id, turn });
  eventBus.emit(session.id, {
    type: 'status',
    sessionId: session.id,
    message: `Turn #${turn.turnNumber} · ${slot.name}(${slot.agentId.toUpperCase()}) 작업 준비 중...`,
  });

  // Capture workspace snapshot before Write turns so we get automatic Unified Diff + 1-click Rollback!
  const tracker = createWorkspaceTracker(session.projectPath, session.isGitRepo);
  let snapshot: SnapshotCapture | null = null;
  if (slot.permissionMode === 'write') {
    snapshot = await tracker.captureBefore(`relay_t${turn.turnNumber}_${slot.agentId}`);
    turn.snapshotId = snapshot.snapshotId;
  }

  const { systemPrompt, prompt } = buildRelayPrompts({
    session,
    slot,
    nextSlot,
    activeSlots,
    pinned,
    userDirective,
  });

  const effectiveAgentConfig = resolveEffectiveAgentConfig(config, slot);
  const startMs = Date.now();

  try {
    const result = await runTrackedAgent({
      agentId: slot.agentId,
      mode: 'relay',
      sessionId: session.id,
      projectPath: session.projectPath,
      slotLabel: slot.name,
      request: {
        cwd: session.projectPath,
        systemPrompt,
        prompt,
        permissionMode: slot.permissionMode,
        agentConfig: effectiveAgentConfig,
        ultraBoost,
        signal,
        onUsage: (usage) => {
          turn.usage = usage;
          turn.model = usage.model;
          eventBus.emit(session.id, {
            type: 'relay_turn_usage',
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
            turn.activities = [...list.slice(-49), item];
          }
          eventBus.emit(session.id, {
            type: 'relay_turn_activity',
            sessionId: session.id,
            turnId: turn.id,
            item,
          });
          eventBus.emit(session.id, {
            type: 'status',
            sessionId: session.id,
            message: `Turn #${turn.turnNumber} · ${slot.name}(${slot.agentId.toUpperCase()}) — ${item.text}`,
          });
        },
        onChunk: (chunk) => {
          turn.content += chunk;
          eventBus.emit(session.id, {
            type: 'relay_turn_delta',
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
    turn.durationMs = result.durationMs || Date.now() - startMs;
    turn.handoffSummary = extractHandoffSummary(turn.content);

    if (snapshot) {
      const diff = await tracker.computeDiff(snapshot);
      turn.diffFiles = diff.files;
      turn.diffText = diff.diffText;
    }

    turn.status = 'done';

    // Update live HANDOFF.md for the next agent!
    session.handoffMarkdown = buildUpdatedHandoffMarkdown({
      session,
      completedTurn: turn,
      nextSlot,
      activeSlots,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    turn.error = message;
    turn.durationMs = Date.now() - startMs;
    turn.status = signal.aborted ? 'aborted' : 'error';
    if (!turn.content) {
      turn.content = `⚠️ ${message}`;
    }
    if (snapshot) {
      try {
        const diff = await tracker.computeDiff(snapshot);
        turn.diffFiles = diff.files;
        turn.diffText = diff.diffText;
      } catch {
        // ignore diff errors on failure
      }
    }
    eventBus.emit(session.id, { type: 'relay_turn_completed', sessionId: session.id, turn });
    await persistLiveSession(session);
    throw err;
  }

  eventBus.emit(session.id, { type: 'relay_turn_completed', sessionId: session.id, turn });
  await persistLiveSession(session);
  return turn;
}

export async function addRelayUserNote(params: {
  projectPath: string;
  sessionId: string;
  message: string;
}): Promise<SessionState> {
  const { projectPath, sessionId, message } = params;
  const trimmed = message.trim();
  if (!trimmed) {
    throw new Error('지시 내용을 입력해 주세요.');
  }
  const session = await getLiveSession(projectPath, sessionId);
  const config = await loadConfig();
  ensureRelayInitialized(session, config);

  const activeSlots = session.relaySlots!.filter((s) => s.enabled);
  const nextSlot = activeSlots[session.relayNextIndex ?? 0];

  const userTurn: RelayTurn = {
    id: crypto.randomUUID(),
    turnNumber: getNextTurnNumber(session),
    kind: 'user',
    slotName: '사용자 (PM)',
    content: trimmed,
    nextSlotName: nextSlot?.name,
    status: 'done',
    createdAt: new Date().toISOString(),
  };
  session.relayTurns!.push(userTurn);
  session.handoffMarkdown =
    (session.handoffMarkdown || '') +
    `\n\n> 💬 **[사용자 PM 지시 (${new Date().toLocaleTimeString('ko-KR')}) → @${nextSlot?.name ?? '다음 담당자'}]**: ${trimmed}`;

  await persistLiveSession(session);
  eventBus.emit(session.id, { type: 'session_updated', session });
  return session;
}

export async function runRelayTurns(params: {
  projectPath: string;
  sessionId: string;
  turnsToRun?: number;
  targetSlotId?: string;
  userMessage?: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, turnsToRun = 1, targetSlotId, userMessage, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const config = await loadConfig();
  ensureRelayInitialized(session, config);

  const activeSlots = session.relaySlots!.filter((s) => s.enabled);
  if (activeSlots.length === 0) {
    throw new Error('활성화된 에이전트가 없습니다. 파이프라인에서 최소 1개의 에이전트를 켜주세요.');
  }

  const ctrl = eventBus.startRun(sessionId);

  try {
    session.mode = 'relay';
    session.runStatus = 'running';
    session.gateMessage = undefined;

    // Optional jump to a specific slot requested by the user
    if (targetSlotId) {
      const targetIdx = activeSlots.findIndex((s) => s.id === targetSlotId);
      if (targetIdx !== -1) {
        session.relayNextIndex = targetIdx;
      }
    }

    // Record PM intervention if provided
    let pendingDirective: string | undefined = userMessage?.trim() || undefined;
    if (pendingDirective) {
      const targetSlot = activeSlots[session.relayNextIndex ?? 0];
      const userTurn: RelayTurn = {
        id: crypto.randomUUID(),
        turnNumber: getNextTurnNumber(session),
        kind: 'user',
        slotName: '사용자 (PM)',
        content: pendingDirective,
        nextSlotName: targetSlot?.name,
        status: 'done',
        createdAt: new Date().toISOString(),
      };
      session.relayTurns!.push(userTurn);
      session.handoffMarkdown =
        (session.handoffMarkdown || '') +
        `\n\n> 💬 **[사용자 PM 지시 (${new Date().toLocaleTimeString('ko-KR')}) → @${targetSlot?.name ?? '다음 담당자'}]**: ${pendingDirective}`;
    }

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    const totalSteps = Math.max(1, Math.min(20, Math.floor(turnsToRun)));
    let useUltraOnce = Boolean(ultraBoost);

    for (let step = 0; step < totalSteps; step++) {
      if (ctrl.signal.aborted) break;

      const curIdx = (session.relayNextIndex ?? 0) % activeSlots.length;
      const nextIdx = (curIdx + 1) % activeSlots.length;
      const slot = activeSlots[curIdx];
      const nextSlot = activeSlots[nextIdx];

      const applyUltra = useUltraOnce;
      useUltraOnce = false;

      await executeSingleRelaySlot({
        session,
        config,
        slot,
        nextSlot,
        activeSlots,
        pinned,
        userDirective: pendingDirective,
        ultraBoost: applyUltra,
        signal: ctrl.signal,
      });

      pendingDirective = undefined;
      session.relayNextIndex = nextIdx;
      await persistLiveSession(session);
      eventBus.emit(session.id, { type: 'session_updated', session });
    }

    session.runStatus = 'idle';
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    eventBus.emit(session.id, {
      type: 'status',
      sessionId: session.id,
      message: ctrl.signal.aborted
        ? '릴레이 실행이 사용자에 의해 중단되었습니다.'
        : `핸드오프 완료 — 다음 차례: ${activeSlots[session.relayNextIndex ?? 0]?.name ?? ''}`,
    });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'idle' : 'error';
    session.gateMessage = ctrl.signal.aborted ? '사용자 중단됨' : message;
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

export async function retryRelayTurn(params: {
  projectPath: string;
  sessionId: string;
  turnId: string;
  ultraBoost?: boolean;
}): Promise<SessionState> {
  const { projectPath, sessionId, turnId, ultraBoost } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const config = await loadConfig();
  ensureRelayInitialized(session, config);

  const existing = session.relayTurns!.find((t) => t.id === turnId);
  if (!existing || existing.kind !== 'agent') {
    throw new Error('재시도할 AI 턴을 찾을 수 없습니다.');
  }

  const activeSlots = session.relaySlots!.filter((s) => s.enabled);
  const matchedSlot =
    session.relaySlots!.find((s) => s.id === existing.slotId) ||
    activeSlots.find((s) => s.agentId === existing.agentId) ||
    activeSlots[0];

  if (!matchedSlot) {
    throw new Error('이 턴을 실행할 에이전트 슬롯을 찾을 수 없습니다.');
  }

  const curIdx = activeSlots.findIndex((s) => s.id === matchedSlot.id);
  const nextSlot = activeSlots[curIdx >= 0 ? (curIdx + 1) % activeSlots.length : 0] ?? matchedSlot;

  const ctrl = eventBus.startRun(sessionId);
  try {
    session.runStatus = 'running';
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });

    const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
    await executeSingleRelaySlot({
      session,
      config,
      slot: matchedSlot,
      nextSlot,
      activeSlots: activeSlots.length > 0 ? activeSlots : [matchedSlot],
      pinned,
      ultraBoost,
      signal: ctrl.signal,
      replaceTurnId: turnId,
    });

    session.runStatus = 'idle';
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    return session;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.runStatus = ctrl.signal.aborted ? 'idle' : 'error';
    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    eventBus.emit(session.id, { type: 'error', sessionId: session.id, message });
    throw err;
  } finally {
    eventBus.endRun(sessionId);
  }
}

export async function rollbackRelayTurn(params: {
  projectPath: string;
  sessionId: string;
  turnId: string;
}): Promise<SessionState> {
  const { projectPath, sessionId, turnId } = params;
  const session = await getLiveSession(projectPath, sessionId);
  const turn = (session.relayTurns ?? []).find((t) => t.id === turnId);
  if (!turn || !turn.snapshotId) {
    throw new Error('복원할 스냅샷이 없는 턴입니다.');
  }

  const tracker = createWorkspaceTracker(session.projectPath, session.isGitRepo);
  await tracker.rollback({
    snapshotId: turn.snapshotId,
    isGit: session.isGitRepo,
    createdAt: turn.createdAt,
  });

  turn.handoffSummary = `${turn.handoffSummary ? `${turn.handoffSummary}\n` : ''}[↩ 이 턴 이전 스냅샷 상태로 롤백됨]`;
  await persistLiveSession(session);
  eventBus.emit(session.id, { type: 'session_updated', session });
  return session;
}
