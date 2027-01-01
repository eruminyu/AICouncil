import fsSync from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type {
  AgentId,
  AppConfig,
  CouncilCheckpoint,
  CouncilKind,
  CouncilLimits,
  SessionMode,
  SessionState,
} from '../shared/types.js';
import { loadConfig, recordRecentProject, saveConfig } from './config.js';
import {
  checkAllAgentsHealth,
  clearModelsCache,
  listAgyModels,
  listAllAgentModels,
} from './adapters/registry.js';
import { clearBinaryCache, openNativeFolderPicker } from './utils/windows.js';
import {
  deleteSession,
  inspectProject,
  listSessions,
  readSingleProjectFile,
  scanProjectTree,
} from './workspace/files.js';
import { parseTasksMarkdown } from './workspace/tasks.js';
import { eventBus } from './engine/bus.js';
import {
  evictLiveSession,
  getLiveSession,
  persistLiveSession,
} from './engine/store.js';
import {
  CouncilBusyError,
  CouncilInputError,
  abortCouncil,
  continueCouncil,
  exportCouncilTasks,
  getCouncilSnapshot,
  isCouncilRunningElsewhere,
  planCouncilSeats,
  renderCouncilReportHtml,
  reviseCouncilBrief,
  startCouncil,
  waitForCouncilRun,
  type CouncilParticipantSpec,
} from './engine/council.js';
import {
  LINEUP_REQUIRED_MESSAGE,
  describeLineupOptions,
  loadLineupCatalog,
  resolveLineupChoice,
  summarizeLineup,
  type LineupChoice,
} from './engine/councilLineup.js';
import type { BriefEdits } from './engine/councilRules.js';
import { createSession } from './engine/sessions.js';
import {
  approveGateAndContinue,
  rollbackBuildAttempt,
  runBuildTaskLoop,
} from './engine/builder.js';
import {
  addRelayUserNote,
  ensureRelayInitialized,
  retryRelayTurn,
  rollbackRelayTurn,
  runRelayTurns,
} from './engine/relay.js';
import { RemoteAuthManager, resolveBindOptions } from './remote/auth.js';
import { getTailscaleStatus } from './remote/tailscale.js';
import {
  registerRemoteRoutes,
  type TailscaleListenerController,
} from './remote/routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const bind = resolveBindOptions();
let activePort = bind.port;
const auth = new RemoteAuthManager(bind);
let customFolderPicker: ((initialDir?: string) => Promise<string | null>) | null = null;

export function setCustomFolderPicker(
  fn: ((initialDir?: string) => Promise<string | null>) | null
): void {
  customFolderPicker = fn;
}

const app = express();
// 다른 웹사이트에서 온 요청은 여기서 끊는다. 아래 cors는 요청의 출처를 그대로 되돌려 주므로,
// 이 검사가 앞에 없으면 아무 웹페이지나 이 서버의 응답을 읽고 명령을 보낼 수 있다.
app.use(auth.originGuard);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '14mb' }));
app.use(auth.middleware);

const primaryServer = http.createServer(app);

let tailscaleServer: http.Server | null = null;

const tailscaleListener: TailscaleListenerController = {
  enable: async () => {
    if (bind.remoteEnabled) {
      // Already listening on all interfaces (0.0.0.0)
      const ts = await getTailscaleStatus(true);
      auth.setTailscaleBindIp(ts.selfIp);
      return ts.selfIp;
    }
    const ts = await getTailscaleStatus(true);
    if (!ts.running || !ts.selfIp) {
      throw new Error('실행 중인 Tailscale 인터페이스(100.x.x.x)를 찾지 못했습니다. Tailscale이 켜져 있는지 확인해 주세요.');
    }
    if (tailscaleServer && auth.getTailscaleBindIp() === ts.selfIp) {
      return ts.selfIp;
    }
    await tailscaleListener.disable();
    const srv = http.createServer(app);
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(activePort, ts.selfIp!, () => {
        srv.off('error', reject);
        resolve();
      });
    });
    tailscaleServer = srv;
    auth.setTailscaleBindIp(ts.selfIp);
    console.log(
      `[AICouncil] Tailscale listener ENABLED on http://${ts.selfIp}:${activePort}` +
        (ts.selfDnsName ? ` (MagicDNS: http://${ts.selfDnsName}:${activePort})` : '')
    );
    return ts.selfIp;
  },
  disable: async () => {
    if (tailscaleServer) {
      const srv = tailscaleServer;
      tailscaleServer = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    auth.setTailscaleBindIp(null);
    console.log('[AICouncil] Tailscale listener disabled (local loopback only).');
  },
};

registerRemoteRoutes(app, auth, tailscaleListener);

// Health & CLI discovery
app.get('/api/health', async (_req, res) => {
  try {
    const config = await loadConfig();
    const agents = await checkAllAgentsHealth(config);
    res.json({ ok: true, port: activePort, agents });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post('/api/health/refresh', async (_req, res) => {
  clearBinaryCache();
  clearModelsCache();
  const config = await loadConfig();
  const [agents, models] = await Promise.all([
    checkAllAgentsHealth(config),
    listAllAgentModels(true),
  ]);
  res.json({ ok: true, agents, models });
});

app.get('/api/models', async (req, res) => {
  const refresh = req.query.refresh === '1';
  const models = await listAllAgentModels(refresh);
  res.json({ models });
});

app.get('/api/models/agy', async (_req, res) => {
  const models = await listAgyModels();
  res.json({ models });
});

// App Config (agents toggle, models, role presets)
app.get('/api/config', async (_req, res) => {
  const config = await loadConfig();
  res.json(config);
});

app.put('/api/config', async (req, res) => {
  try {
    const next = req.body as AppConfig;
    const saved = await saveConfig(next);
    const agents = await checkAllAgentsHealth(saved);
    res.json({ config: saved, agents });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Project operations
app.post('/api/project/pick', async (req, res) => {
  try {
    const initialDir = typeof req.body?.initialDir === 'string' ? req.body.initialDir : undefined;
    const picked = customFolderPicker
      ? await customFolderPicker(initialDir)
      : await openNativeFolderPicker(initialDir);
    res.json({ path: picked });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[AICouncil] Folder picker error:', message);
    res.status(500).json({ error: `Windows 폴더 선택기를 열지 못했습니다: ${message}` });
  }
});

app.post('/api/project/open', async (req, res) => {
  try {
    const projectPath = String(req.body?.projectPath || '').trim();
    if (!projectPath) {
      res.status(400).json({ error: '프로젝트 폴더 경로를 입력해 주세요.' });
      return;
    }
    const project = await inspectProject(projectPath);
    const [tree, sessions, config] = await Promise.all([
      scanProjectTree(project.rootPath),
      listSessions(project.rootPath),
      recordRecentProject(project.rootPath),
    ]);
    res.json({ project, tree, sessions, recentProjects: config.recentProjects });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/project/tree', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '');
    const tree = await scanProjectTree(projectPath);
    res.json({ tree });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/project/file', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '').trim();
    const relPath = String(req.query.relPath || '').trim();
    if (!projectPath || !relPath) {
      res.status(400).json({ error: 'projectPath와 relPath가 필요합니다.' });
      return;
    }
    const file = await readSingleProjectFile(projectPath, relPath);
    res.json(file);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Session CRUD
app.get('/api/sessions', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '');
    const sessions = await listSessions(projectPath);
    res.json({ sessions });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sessions', async (req, res) => {
  try {
    const { projectPath, title, agenda, rolePresetId, agentA, agentB, mode } = req.body as {
      projectPath: string;
      title?: string;
      agenda?: string;
      rolePresetId?: string;
      agentA?: AgentId;
      agentB?: AgentId;
      mode?: SessionMode;
    };

    const session = await createSession({ projectPath, title, agenda, rolePresetId, agentA, agentB, mode });
    const sessions = await listSessions(session.projectPath);
    res.json({ session, sessions });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 다른 프로세스(명령줄 · Orca)가 이 세션의 회의를 돌리는 동안에는 세션을 고치는 요청을 받지 않는다.
// 두 프로세스가 같은 session.json을 번갈아 덮어쓰면 한쪽의 변경이 아무 표시 없이 사라진다.
// 읽기와 중단 요청은 그대로 통과시킨다.
app.use('/api/sessions/:id', async (req, res, next) => {
  if (req.method === 'GET' || req.path === '/abort') {
    next();
    return;
  }
  const rawPath = req.method === 'DELETE' ? req.query.projectPath : req.body?.projectPath;
  const projectPath = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!projectPath) {
    next();
    return;
  }
  const running = await isCouncilRunningElsewhere(projectPath, String(req.params.id)).catch(() => false);
  if (running) {
    res.status(409).json({
      error: '명령줄이나 Orca에서 이 세션의 회의가 진행 중입니다. 끝나거나 중단한 뒤에 다시 시도해 주세요.',
    });
    return;
  }
  next();
});

app.get('/api/sessions/:id', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '');
    const session = await getLiveSession(projectPath, req.params.id);
    const config = await loadConfig();
    ensureRelayInitialized(session, config);
    session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
    res.json({ session });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch('/api/sessions/:id', async (req, res) => {
  try {
    const { projectPath, patch } = req.body as {
      projectPath: string;
      patch: Partial<SessionState>;
    };
    const session = await getLiveSession(projectPath, req.params.id);

    const allowedKeys: Array<keyof SessionState> = [
      'title',
      'mode',
      'automationMode',
      'rolePresetId',
      'agentA',
      'agentB',
      'workerAgent',
      'reviewerAgent',
      'agenda',
      'pinnedFiles',
      'verifyCommand',
      'semiAutoRounds',
      'maxRetries',
      'specMarkdown',
      'tasksMarkdown',
      'relaySlots',
      'relayNextIndex',
      'handoffMarkdown',
    ];

    for (const key of allowedKeys) {
      if (patch[key] !== undefined) {
        (session as unknown as Record<string, unknown>)[key] = patch[key];
      }
    }

    if (patch.tasksMarkdown !== undefined) {
      session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
    }

    if (patch.relaySlots !== undefined) {
      const activeCount = (session.relaySlots ?? []).filter((s) => s.enabled).length;
      if (activeCount > 0) {
        session.relayNextIndex = ((session.relayNextIndex ?? 0) % activeCount + activeCount) % activeCount;
      } else {
        session.relayNextIndex = 0;
      }
    }

    await persistLiveSession(session);
    eventBus.emit(session.id, { type: 'session_updated', session });
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/sessions/:id', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '');
    eventBus.abortRun(req.params.id);
    // 중단된 회의는 멈추면서 상태를 한 번 더 저장한다. 그 전에 지우면 지운 폴더가 다시 생긴다.
    await waitForCouncilRun(req.params.id);
    evictLiveSession(projectPath, req.params.id);
    await deleteSession(projectPath, req.params.id);
    const sessions = await listSessions(projectPath);
    res.json({ ok: true, sessions });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// SSE real-time stream
app.get('/api/sessions/:id/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sessionId = req.params.id;
  eventBus.subscribe(sessionId, res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.unsubscribe(sessionId, res);
  });
});

app.post('/api/sessions/:id/abort', async (req, res) => {
  try {
    // 회의는 이 서버 밖(명령줄 · Orca)에서 돌고 있을 수 있다. 폴더를 알려 주면 그쪽에도 중단을 요청하고,
    // 목적서 확인을 기다리던 회의는 그 자리에서 그만둔 것으로 정리한다. 릴레이 · 제작 실행은 예전처럼 바로 멈춘다.
    const projectPath = typeof req.body?.projectPath === 'string' ? req.body.projectPath.trim() : '';
    const aborted = await abortCouncil({ projectPath: projectPath || undefined, sessionId: req.params.id });
    res.json({ aborted });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Mode 0 (Primary): Flexible Multi-Agent Handoff Relay actions
app.post('/api/sessions/:id/relay/run', (req, res) => {
  const { projectPath, turnsToRun, targetSlotId, userMessage, ultraBoost } = req.body as {
    projectPath: string;
    turnsToRun?: number;
    targetSlotId?: string;
    userMessage?: string;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void runRelayTurns({
    projectPath,
    sessionId: req.params.id,
    turnsToRun,
    targetSlotId,
    userMessage,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/relay/note', async (req, res) => {
  try {
    const { projectPath, message } = req.body as { projectPath: string; message: string };
    const session = await addRelayUserNote({
      projectPath,
      sessionId: req.params.id,
      message,
    });
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sessions/:id/relay/retry-turn', (req, res) => {
  const { projectPath, turnId, ultraBoost } = req.body as {
    projectPath: string;
    turnId: string;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void retryRelayTurn({
    projectPath,
    sessionId: req.params.id,
    turnId,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/relay/rollback', async (req, res) => {
  try {
    const { projectPath, turnId } = req.body as { projectPath: string; turnId: string };
    const session = await rollbackRelayTurn({
      projectPath,
      sessionId: req.params.id,
      turnId,
    });
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Mode 1: 회의(문서 검토 · 자유 회의). 요청은 바로 돌아오고, 진행 상황은 SSE(council_updated)로 전달된다.
function sendCouncilError(res: express.Response, err: unknown): void {
  const status = err instanceof CouncilBusyError ? 409 : 400;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

const COUNCIL_CHECKPOINTS: CouncilCheckpoint[] = ['plan', 'midpoint', 'final'];

// 회의를 시작하기 전에 고를 수 있는 모델 조합과 추론 강도. lineup을 함께 보내면 그 선택이 자리마다
// 어떤 모델 · 강도가 되는지도 돌려준다(회의는 시작하지 않는다). 시작 화면이 고른 결과를 미리 보여 주는 데 쓴다.
app.post('/api/council/lineup', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      participantAgentIds?: AgentId[];
      moderatorAgentId?: AgentId;
      lineup?: LineupChoice;
    };
    const plan = await planCouncilSeats({
      participantAgentIds: body.participantAgentIds,
      moderatorAgentId: body.moderatorAgentId,
    });
    const config = await loadConfig();
    const catalog = await loadLineupCatalog(plan);
    const options = describeLineupOptions({ plan, config, catalog });
    const choice = body.lineup?.preset && body.lineup?.effort ? body.lineup : undefined;
    res.json({
      ...options,
      ...(choice ? { resolved: summarizeLineup(await resolveLineupChoice({ choice, plan, config }), plan) } : {}),
    });
  } catch (err) {
    sendCouncilError(res, err);
  }
});

app.post('/api/sessions/:id/council/start', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      projectPath: string;
      kind: CouncilKind;
      participantAgentIds?: AgentId[];
      participants?: CouncilParticipantSpec[];
      moderatorAgentId?: AgentId;
      // 사용자가 시작 화면에서 고른 모델 조합과 추론 강도. 없으면 시작하지 않는다.
      lineup?: LineupChoice;
      autoApproveBrief?: boolean;
      limits?: Partial<CouncilLimits>;
    };
    const choice = body.lineup;
    if (!choice?.preset || !choice?.effort) throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);
    const seats = {
      participantAgentIds: body.participantAgentIds,
      participants: body.participants,
      moderatorAgentId: body.moderatorAgentId,
    };
    const plan = await planCouncilSeats(seats);
    const lineup = await resolveLineupChoice({ choice, plan, config: await loadConfig() });
    await startCouncil({
      projectPath: body.projectPath,
      sessionId: req.params.id,
      kind: body.kind,
      ...seats,
      lineup,
      autoApproveBrief: body.autoApproveBrief,
      limits: body.limits,
    });
    res.json({ started: true });
  } catch (err) {
    sendCouncilError(res, err);
  }
});

app.post('/api/sessions/:id/council/continue', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { projectPath: string; brief?: BriefEdits; userNote?: string };
    await continueCouncil({
      projectPath: body.projectPath,
      sessionId: req.params.id,
      brief: body.brief,
      userNote: body.userNote,
    });
    res.json({ started: true });
  } catch (err) {
    sendCouncilError(res, err);
  }
});

app.post('/api/sessions/:id/council/revise-brief', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { projectPath: string; userNote: string };
    await reviseCouncilBrief({
      projectPath: body.projectPath,
      sessionId: req.params.id,
      userNote: body.userNote,
    });
    res.json({ started: true });
  } catch (err) {
    sendCouncilError(res, err);
  }
});

app.post('/api/sessions/:id/council/export-tasks', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { projectPath: string };
    const session = await exportCouncilTasks({ projectPath: body.projectPath, sessionId: req.params.id });
    res.json({ session });
  } catch (err) {
    sendCouncilError(res, err);
  }
});

app.get('/api/sessions/:id/council', async (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '');
    res.json(await getCouncilSnapshot({ projectPath, sessionId: req.params.id }));
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/sessions/:id/council/report', async (req, res) => {
  // 보고서에는 AI가 쓴 글이 들어간다. 글자는 그리는 쪽에서 모두 이스케이프하지만, 이 주소는 앱과 같은 출처로
  // 열리므로 혹시 빠져나간 것이 있어도 스크립트가 돌지 못하게 응답 쪽에서 한 번 더 막는다.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const projectPath = String(req.query.projectPath || '');
    const upTo = COUNCIL_CHECKPOINTS.find((key) => key === req.query.upTo);
    const html = await renderCouncilReportHtml({
      projectPath,
      sessionId: req.params.id,
      variant: req.query.variant === 'embed' ? 'embed' : 'standalone',
      upTo,
    });
    res.type('html').send(html);
  } catch (err) {
    res
      .status(404)
      .type('text/plain')
      .send(err instanceof Error ? err.message : String(err));
  }
});

// Mode 2: Build & Review actions
app.post('/api/sessions/:id/build/run', (req, res) => {
  const { projectPath, taskId, revisionHint, ultraBoost } = req.body as {
    projectPath: string;
    taskId?: string;
    revisionHint?: string;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void runBuildTaskLoop({
    projectPath,
    sessionId: req.params.id,
    taskId,
    initialRevisionHint: revisionHint,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/build/approve', (req, res) => {
  const { projectPath, action, customFixHint, ultraBoost } = req.body as {
    projectPath: string;
    action: 'approve_next' | 'revise';
    customFixHint?: string;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void approveGateAndContinue({
    projectPath,
    sessionId: req.params.id,
    action,
    customFixHint,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/build/rollback', async (req, res) => {
  try {
    const { projectPath, attemptId } = req.body as {
      projectPath: string;
      attemptId: string;
    };
    const session = await rollbackBuildAttempt({
      projectPath,
      sessionId: req.params.id,
      attemptId,
    });
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Serve built web assets in production mode
// Compiled path: dist/server/server/index.js -> ../../web => dist/web
// Dev tsx path:  server/index.ts             -> ../dist/web => dist/web
let staticMounted = false;

function mountWebStatic(overrideDir?: string): void {
  if (staticMounted) return;
  const webDistCandidates = [
    ...(overrideDir ? [overrideDir] : []),
    path.resolve(__dirname, '../../web'),
    path.resolve(__dirname, '../dist/web'),
  ];
  const webDist = webDistCandidates.find((p) => fsSync.existsSync(path.join(p, 'index.html')));

  if (webDist) {
    staticMounted = true;
    app.use(express.static(webDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }
}

function listenOnPort(srv: http.Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      srv.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      srv.off('error', onError);
      const addr = srv.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve(boundPort);
    };
    srv.once('error', onError);
    srv.once('listening', onListening);
    srv.listen(port, host);
  });
}

export interface StartedCouncilServer {
  port: number;
  host: string;
  url: string;
  close: () => Promise<void>;
}

export async function startCouncilServer(opts?: {
  allowPortFallback?: boolean;
  webDistDir?: string;
}): Promise<StartedCouncilServer> {
  mountWebStatic(opts?.webDistDir);
  await auth.init();

  try {
    activePort = await listenOnPort(primaryServer, bind.port, bind.host);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (opts?.allowPortFallback && code === 'EADDRINUSE') {
      console.warn(`[AICouncil] Port ${bind.port} already in use — falling back to an available local port.`);
      activePort = await listenOnPort(primaryServer, 0, bind.host);
    } else {
      throw err;
    }
  }
  bind.port = activePort;

  const displayHost = bind.host === '0.0.0.0' ? '127.0.0.1' : bind.host;
  const url = `http://${displayHost}:${activePort}`;
  console.log(`[AICouncil] Server listening on http://${bind.host}:${activePort} (OS: ${process.platform})`);

  // Auto-bind dedicated Tailscale listener (100.x.x.x only — NEVER exposes public LAN/Wi-Fi!)
  if (!bind.localOnly && !bind.remoteEnabled) {
    try {
      const ts = await getTailscaleStatus(true);
      if (ts.running && ts.selfIp) {
        await tailscaleListener.enable();
        console.log(`[AICouncil] Tailscale access token: ${auth.getToken()}`);
      } else if (bind.tailscaleRequested) {
        console.warn('[AICouncil] --tailscale requested, but Tailscale is not running yet.');
      } else {
        console.log('[AICouncil] Tailscale not active — running local-only on 127.0.0.1.');
      }
    } catch (err) {
      console.warn(
        `[AICouncil] Tailscale listener skipped: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else if (bind.remoteEnabled) {
    console.log(`[AICouncil] All-interfaces remote mode (${bind.host}:${activePort}) — token: ${auth.getToken()}`);
  } else {
    console.log('[AICouncil] Strict --local-only mode (127.0.0.1 only).');
  }

  const close = async () => {
    if (tailscaleServer) {
      const srv = tailscaleServer;
      tailscaleServer = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    await new Promise<void>((resolve) => primaryServer.close(() => resolve()));
  };

  return { port: activePort, host: bind.host, url, close };
}

if (process.env.AICOUNCIL_EMBEDDED !== '1') {
  let serverHandle: StartedCouncilServer | null = null;

  const shutdown = () => {
    void (async () => {
      try {
        await serverHandle?.close();
      } finally {
        process.exit(0);
      }
    })();
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.on('uncaughtException', (err) => {
    console.error('[AICouncil] Uncaught exception (kept alive):', err);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[AICouncil] Unhandled rejection (kept alive):', reason);
  });

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  void startCouncilServer().then((handle) => {
    serverHandle = handle;
  });
}
