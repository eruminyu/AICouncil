import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type { AgentId, AppConfig, SessionState } from '../shared/types.js';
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
  runDebateRounds,
  runThirdOpinionTurn,
} from './engine/debate.js';
import {
  approveGateAndContinue,
  rollbackBuildAttempt,
  runBuildTaskLoop,
} from './engine/builder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3847);

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Health & CLI discovery
app.get('/api/health', async (_req, res) => {
  try {
    const config = await loadConfig();
    const agents = await checkAllAgentsHealth(config);
    res.json({ ok: true, port: PORT, agents });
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
    const picked = await openNativeFolderPicker(initialDir);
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
    const { projectPath, title, agenda, rolePresetId, agentA, agentB } = req.body as {
      projectPath: string;
      title?: string;
      agenda?: string;
      rolePresetId?: string;
      agentA?: AgentId;
      agentB?: AgentId;
    };

    const project = await inspectProject(projectPath);
    const config = await loadConfig();
    const sessionTitle = (title || '새 토론 세션').trim();
    const id = makeSessionId(sessionTitle);
    const now = new Date().toISOString();

    const defaultA: AgentId = agentA ?? 'claude';
    const defaultB: AgentId = agentB ?? 'agy';

    const session: SessionState = {
      id,
      title: sessionTitle,
      projectPath: project.rootPath,
      isGitRepo: project.isGitRepo,
      mode: 'debate',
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
    ];

    for (const key of allowedKeys) {
      if (patch[key] !== undefined) {
        (session as unknown as Record<string, unknown>)[key] = patch[key];
      }
    }

    if (patch.tasksMarkdown !== undefined) {
      session.tasks = parseTasksMarkdown(session.tasksMarkdown, session.tasks);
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
const webDistCandidates = [
  path.resolve(__dirname, '../../web'),
  path.resolve(__dirname, '../dist/web'),
];
const webDist = webDistCandidates.find((p) => fsSync.existsSync(path.join(p, 'index.html')));

if (webDist) {
  app.use(express.static(webDist));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[AICouncil] Local server listening on http://127.0.0.1:${PORT}`);
});
