import fsSync from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type { AgentId, AppConfig, SessionMode, SessionState } from '../shared/types.js';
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
  makeSessionId,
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
  finalizeDebateToSpec,
  retryDebateTurn,
  runDebateRounds,
  runThirdOpinionTurn,
} from './engine/debate.js';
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

    const project = await inspectProject(projectPath);
    const config = await loadConfig();
    const sessionTitle = (title || '새 핸드오프 세션').trim();
    const id = makeSessionId(sessionTitle);
    const now = new Date().toISOString();

    const defaultA: AgentId = agentA ?? 'claude';
    const defaultB: AgentId = agentB ?? 'agy';

    const session: SessionState = {
      id,
      title: sessionTitle,
      projectPath: project.rootPath,
      isGitRepo: project.isGitRepo,
      mode: mode || 'relay',
      automationMode: 'semi-auto',
      rolePresetId: rolePresetId || config.rolePresets[0]?.id || 'general-design',
      agentA: defaultA,
      agentB: defaultB,
      workerAgent: defaultA,
      reviewerAgent: defaultB,
      agenda: agenda || '',
      pinnedFiles: [],
      verifyCommand: '',
      semiAutoRounds: config.defaultDebateRounds,
      maxRetries: config.maxAutoRetries,
      currentRound: 0,
      runStatus: 'idle',
      turns: [],
      specMarkdown: '',
      tasksMarkdown: '',
      tasks: [],
      buildAttempts: [],
      createdAt: now,
      updatedAt: now,
    };

    ensureRelayInitialized(session, config);
    await persistLiveSession(session);
    const sessions = await listSessions(project.rootPath);
    res.json({ session, sessions });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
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

app.post('/api/sessions/:id/abort', (req, res) => {
  const aborted = eventBus.abortRun(req.params.id);
  res.json({ aborted });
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

// Mode 1: Debate actions (run asynchronously so HTTP returns immediately while SSE streams)
app.post('/api/sessions/:id/debate/run', (req, res) => {
  const { projectPath, userSteering, roundsToRun, ultraBoost } = req.body as {
    projectPath: string;
    userSteering?: string;
    roundsToRun?: number;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void runDebateRounds({
    projectPath,
    sessionId: req.params.id,
    userSteering,
    roundsToRun,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/debate/third-opinion', (req, res) => {
  const { projectPath, agentId, userSteering, ultraBoost } = req.body as {
    projectPath: string;
    agentId?: AgentId;
    userSteering?: string;
    ultraBoost?: boolean;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void runThirdOpinionTurn({
    projectPath,
    sessionId: req.params.id,
    agentId,
    userSteering,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/debate/retry-turn', (req, res) => {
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
  void retryDebateTurn({
    projectPath,
    sessionId: req.params.id,
    turnId,
    ultraBoost,
  }).catch(() => {});
});

app.post('/api/sessions/:id/debate/finalize', (req, res) => {
  const { projectPath, synthesizerAgentId } = req.body as {
    projectPath: string;
    synthesizerAgentId?: AgentId;
  };
  if (eventBus.isRunning(req.params.id)) {
    res.status(409).json({ error: '이미 실행 중인 작업이 있습니다.' });
    return;
  }
  res.json({ started: true });
  void finalizeDebateToSpec({
    projectPath,
    sessionId: req.params.id,
    synthesizerAgentId,
  }).catch(() => {});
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
