import type { Express } from 'express';
import type { HostShellKind } from '../../shared/types.js';
import type { RemoteAuthManager } from './auth.js';
import { browseDirectory } from './fsBrowse.js';
import {
  killHostCommand,
  startHostCommand,
  writeHostCommandStdin,
} from './hostExec.js';
import { getTailscaleStatus, probeTailscalePeer } from './tailscale.js';
import {
  createGitWorktree,
  listGitWorktrees,
  removeGitWorktree,
} from '../workspace/worktree.js';
import { listSlashCommands } from '../workspace/slashCommands.js';
import { usageTracker } from '../usage/tracker.js';

export interface TailscaleListenerController {
  enable: () => Promise<string | null>;
  disable: () => Promise<void>;
}

export function registerRemoteRoutes(
  app: Express,
  auth: RemoteAuthManager,
  tailscaleListener: TailscaleListenerController
): void {
  // ── Remote Auth, Tailscale Status & Info ──
  app.get('/api/auth/status', async (req, res) => {
    // 이 길은 토큰 검사를 거치지 않는다. 무엇을 돌려줄지는 buildStatusInfo 가 토큰을 보고 정한다.
    const refresh = req.query.refresh === '1';
    res.json(await auth.buildStatusInfo(req, () => getTailscaleStatus(refresh)));
  });

  app.post('/api/auth/login', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token || token !== auth.getToken()) {
      res.status(401).json({ error: '접속 토큰이 일치하지 않습니다.' });
      return;
    }
    auth.setAuthCookie(res, token);
    const ts = await getTailscaleStatus(false);
    res.json({
      ok: true,
      info: { ...auth.buildInfo(req, ts), authenticated: true, token: auth.getToken() },
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    auth.clearAuthCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/regenerate', async (req, res) => {
    try {
      const token = await auth.regenerateToken();
      auth.setAuthCookie(res, token);
      const ts = await getTailscaleStatus(false);
      res.json({ ok: true, info: auth.buildInfo(req, ts) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/tailscale/status', async (req, res) => {
    const refresh = req.query.refresh === '1';
    const status = await getTailscaleStatus(refresh);
    res.json({ tailscale: status, tailscaleBindIp: auth.getTailscaleBindIp() });
  });

  app.post('/api/tailscale/probe', async (req, res) => {
    try {
      const host = String(req.body?.host || '').trim();
      const port = Number(req.body?.port || auth.bind.port) || auth.bind.port;
      const result = await probeTailscalePeer(host, port);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/remote/tailscale-bind', async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      if (enabled) {
        await tailscaleListener.enable();
      } else {
        await tailscaleListener.disable();
      }
      const ts = await getTailscaleStatus(true);
      res.json({ ok: true, info: auth.buildInfo(req, ts) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Direct Web Host Shell Command Runner (PowerShell / CMD / bash / sh) ──
  app.post('/api/host/exec', (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    const rawShell = typeof req.body?.shell === 'string' ? req.body.shell : undefined;
    const shell: HostShellKind | undefined =
      rawShell === 'powershell' || rawShell === 'cmd' || rawShell === 'bash' || rawShell === 'sh'
        ? rawShell
        : undefined;

    if (!command.trim()) {
      res.status(400).json({ error: '실행할 명령어를 입력해 주세요.' });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (obj: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(JSON.stringify(obj) + '\n');
      }
    };

    try {
      const entry = startHostCommand({
        command,
        cwd,
        shell,
        onStdout: (chunk) => writeEvent({ type: 'stdout', chunk }),
        onStderr: (chunk) => writeEvent({ type: 'stderr', chunk }),
        onCwdChange: (newCwd) => writeEvent({ type: 'cwd', cwd: newCwd }),
        onExit: (code, durationMs) => {
          writeEvent({ type: 'exit', code, durationMs });
          if (!res.writableEnded) res.end();
        },
        onError: (err) => {
          writeEvent({ type: 'error', message: err.message });
          if (!res.writableEnded) res.end();
        },
      });

      writeEvent({
        type: 'started',
        id: entry.id,
        cwd: entry.cwd,
        shell: entry.shell,
        shellLabel: entry.shellLabel,
      });

      // Listen on `res` close (NOT `req` close, which fires right after POST body is parsed)
      res.on('close', () => {
        if (!res.writableEnded) {
          void killHostCommand(entry.id);
        }
      });
    } catch (err) {
      writeEvent({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
      if (!res.writableEnded) res.end();
    }
  });

  app.post('/api/host/exec/:id/stdin', (req, res) => {
    const data = typeof req.body?.data === 'string' ? req.body.data : '';
    const ok = writeHostCommandStdin(req.params.id, data);
    if (!ok) {
      res.status(404).json({ error: '실행 중인 명령 세션을 찾을 수 없습니다.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/host/exec/:id/kill', async (req, res) => {
    const killed = await killHostCommand(req.params.id);
    res.json({ ok: true, killed });
  });

  // ── Cross-Platform Directory Browser ──
  app.get('/api/fs/browse', async (req, res) => {
    try {
      const target = typeof req.query.path === 'string' ? req.query.path : undefined;
      const result = await browseDirectory(target);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Slash Commands & Local/Global Skill Discovery ──
  app.get('/api/slash-commands', async (req, res) => {
    try {
      const projectPath =
        typeof req.query.projectPath === 'string' ? req.query.projectPath : undefined;
      const commands = await listSlashCommands(projectPath);
      res.json({ commands });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Real-Time Per-Model Usage Tracking & SSE Stream ──
  app.get('/api/usage', async (_req, res) => {
    try {
      const snapshot = await usageTracker.getSnapshot();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/usage/events', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendSnapshot = (snap: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(snap)}\n\n`);
      }
    };

    try {
      sendSnapshot(await usageTracker.getSnapshot());
    } catch {
      // ignore initial error
    }

    const unsubscribe = usageTracker.subscribe(sendSnapshot);
    const keepalive = setInterval(() => {
      if (!res.writableEnded) res.write(': keepalive\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepalive);
      unsubscribe();
    });
  });

  app.delete('/api/usage', async (_req, res) => {
    try {
      const snapshot = await usageTracker.reset();
      res.json({ ok: true, snapshot });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Git Worktree Management ──
  app.get('/api/worktrees', async (req, res) => {
    try {
      const repoPath = String(req.query.projectPath || '').trim();
      if (!repoPath) {
        res.status(400).json({ error: 'projectPath가 필요합니다.' });
        return;
      }
      const worktrees = await listGitWorktrees(repoPath);
      res.json({ worktrees });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/worktrees', async (req, res) => {
    try {
      const { projectPath, branch, targetDir, baseRef } = req.body as {
        projectPath: string;
        branch: string;
        targetDir?: string;
        baseRef?: string;
      };
      const created = await createGitWorktree({
        repoPath: projectPath,
        branch,
        targetDir,
        baseRef,
      });
      const worktrees = await listGitWorktrees(projectPath);
      res.json({ created, worktrees });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/worktrees', async (req, res) => {
    try {
      const { projectPath, worktreePath, force } = req.body as {
        projectPath: string;
        worktreePath: string;
        force?: boolean;
      };
      await removeGitWorktree({ repoPath: projectPath, worktreePath, force });
      const worktrees = await listGitWorktrees(projectPath);
      res.json({ ok: true, worktrees });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
