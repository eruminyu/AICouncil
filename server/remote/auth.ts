import crypto from 'node:crypto';
import os from 'node:os';
import type http from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import type {
  RemoteAccessConfig,
  RemoteAccessInfo,
  TailscaleStatus,
} from '../../shared/types.js';
import { loadConfig, saveConfig } from '../config.js';
import { isTailscaleIp } from './tailscale.js';

const COOKIE_NAME = 'aicouncil_token';

export interface ServerBindOptions {
  host: string;
  port: number;
  remoteEnabled: boolean; // true when bound to 0.0.0.0 / non-loopback primary
  localOnly: boolean; // explicitly disable Tailscale listener
  tailscaleRequested: boolean; // --tailscale flag
  envToken?: string;
}

export function resolveBindOptions(): ServerBindOptions {
  const argv = process.argv.slice(2);
  let cliHost = '';
  let cliPort = 0;
  let cliRemote = false;
  let cliLocalOnly = false;
  let cliTailscale = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--remote') {
      cliRemote = true;
    } else if (arg === '--local-only') {
      cliLocalOnly = true;
    } else if (arg === '--tailscale') {
      cliTailscale = true;
    } else if (arg === '--host' && argv[i + 1]) {
      cliHost = argv[++i];
    } else if (arg.startsWith('--host=')) {
      cliHost = arg.slice('--host='.length);
    } else if (arg === '--port' && argv[i + 1]) {
      cliPort = Number(argv[++i]) || 0;
    } else if (arg.startsWith('--port=')) {
      cliPort = Number(arg.slice('--port='.length)) || 0;
    }
  }

  const envRemote =
    process.env.AICOUNCIL_REMOTE === '1' || process.env.AICOUNCIL_REMOTE === 'true';
  const envLocalOnly =
    process.env.AICOUNCIL_LOCAL_ONLY === '1' || process.env.AICOUNCIL_LOCAL_ONLY === 'true';
  const envHost = (process.env.HOST || '').trim();
  const port = cliPort || Number(process.env.PORT || 3847);
  const host = cliHost || envHost || (cliRemote || envRemote ? '0.0.0.0' : '127.0.0.1');
  const remoteEnabled = !isLoopbackHost(host);
  const envToken = (process.env.AICOUNCIL_TOKEN || '').trim() || undefined;

  return {
    host,
    port,
    remoteEnabled,
    localOnly: cliLocalOnly || envLocalOnly,
    tailscaleRequested: cliTailscale,
    envToken,
  };
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

export function isLoopbackAddress(addr?: string | null): boolean {
  if (!addr) return false;
  const normalized = addr.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1' ||
    normalized === 'localhost'
  );
}

export function generateAccessToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export async function ensureRemoteAccessConfig(
  bind: ServerBindOptions
): Promise<RemoteAccessConfig> {
  const cfg = await loadConfig();
  let changed = false;
  const current: RemoteAccessConfig = cfg.remoteAccess
    ? { ...cfg.remoteAccess }
    : {
        enabled: !bind.localOnly,
        host: bind.host,
        token: generateAccessToken(),
      };

  if (!current.token || current.token.length < 16) {
    current.token = generateAccessToken();
    changed = true;
  }
  if (changed || !cfg.remoteAccess) {
    cfg.remoteAccess = current;
    await saveConfig(cfg);
  }
  return {
    ...current,
    token: bind.envToken || current.token,
  };
}

export function listLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal && !isTailscaleIp(net.address)) {
        ips.push(net.address);
      }
    }
  }
  return Array.from(new Set(ips));
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function safeTokenEquals(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractTokenFromRequest(req: http.IncomingMessage): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) {
    return cookies[COOKIE_NAME];
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const q = parsed.searchParams.get('token');
      if (q) return q.trim();
    } catch {
      // ignore invalid url
    }
  }
  return '';
}

/**
 * CSWSH defense: validate browser Origin header on WebSocket upgrades so arbitrary
 * third-party web pages cannot silently open a terminal socket to AICouncil.
 */
export function isOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const reqHost = (req.headers.host || '').toLowerCase();
    if (reqHost && originUrl.host.toLowerCase() === reqHost) {
      return true;
    }
    const originHostname = originUrl.hostname.toLowerCase();
    // Tailscale MagicDNS (*.ts.net) — including Tailscale Serve HTTPS proxy
    if (originHostname.endsWith('.ts.net')) {
      return true;
    }
    // Tailscale 100.64.0.0/10 IP
    if (isTailscaleIp(originHostname)) {
      return true;
    }
    // Vite dev server on localhost/127.0.0.1:5173
    if (
      (originHostname === 'localhost' ||
        originHostname === '127.0.0.1' ||
        originHostname === '[::1]') &&
      (originUrl.port === '5173' || originUrl.port === reqHost.split(':')[1])
    ) {
      return true;
    }
    const reqHostname = reqHost.split(':')[0];
    if (reqHostname && originHostname === reqHostname) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export class RemoteAuthManager {
  public readonly bind: ServerBindOptions;
  private activeToken = '';
  private tailscaleBindIp: string | null = null;

  constructor(bind: ServerBindOptions) {
    this.bind = bind;
  }

  async init(): Promise<void> {
    const remoteCfg = await ensureRemoteAccessConfig(this.bind);
    this.activeToken = remoteCfg.token;
  }

  setTailscaleBindIp(ip: string | null): void {
    this.tailscaleBindIp = ip;
  }

  getTailscaleBindIp(): string | null {
    return this.tailscaleBindIp;
  }

  getToken(): string {
    return this.activeToken;
  }

  async regenerateToken(): Promise<string> {
    const next = generateAccessToken();
    this.activeToken = this.bind.envToken || next;
    const cfg = await loadConfig();
    cfg.remoteAccess = {
      enabled: cfg.remoteAccess?.enabled ?? true,
      host: cfg.remoteAccess?.host ?? this.bind.host,
      token: next,
    };
    await saveConfig(cfg);
    return this.activeToken;
  }

  /**
   * True when the request arrived via Tailscale Serve reverse proxy on loopback
   * (`Tailscale-User-Login` header or non-local Host `*.ts.net`).
   */
  private isProxiedViaTailscaleServe(req: http.IncomingMessage): boolean {
    const host = (req.headers.host || '').toLowerCase();
    return Boolean(req.headers['tailscale-user-login']) || host.includes('.ts.net');
  }

  isPeerAllowed(req: http.IncomingMessage): boolean {
    const remoteIp = req.socket?.remoteAddress;
    if (isLoopbackAddress(remoteIp)) return true;
    if (this.bind.remoteEnabled) return true; // --remote / 0.0.0.0 allows all interfaces
    // Tailscale-only mode: strictly allow Tailscale CGNAT / ULA peers only!
    if (this.tailscaleBindIp && isTailscaleIp(remoteIp)) {
      return true;
    }
    return false;
  }

  requiresAuthForRequest(req: http.IncomingMessage): boolean {
    if (this.isProxiedViaTailscaleServe(req)) {
      return true;
    }
    return !isLoopbackAddress(req.socket?.remoteAddress);
  }

  isAuthenticated(req: http.IncomingMessage): boolean {
    if (!this.isPeerAllowed(req)) {
      return false;
    }
    if (!this.requiresAuthForRequest(req)) {
      return true;
    }
    const provided = extractTokenFromRequest(req);
    return safeTokenEquals(provided, this.activeToken);
  }

  setAuthCookie(res: Response, token: string): void {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`
    );
  }

  clearAuthCookie(res: Response): void {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  buildInfo(req: http.IncomingMessage, tailscale: TailscaleStatus): RemoteAccessInfo {
    const authenticated = this.isAuthenticated(req);
    const requiresAuth = this.requiresAuthForRequest(req);
    const lanIps = listLanIpv4Addresses();
    const hostname = os.hostname();
    let username = 'user';
    try {
      username = os.userInfo().username || username;
    } catch {
      // ignore in restricted environments
    }

    const tailscaleUrls: string[] = [];
    if (tailscale.selfDnsName) {
      tailscaleUrls.push(`http://${tailscale.selfDnsName}:${this.bind.port}`);
    }
    if (tailscale.selfIp) {
      tailscaleUrls.push(`http://${tailscale.selfIp}:${this.bind.port}`);
    }

    const lanUrls = lanIps.map((ip) => `http://${ip}:${this.bind.port}`);
    const sshHostTarget =
      tailscale.selfDnsName || tailscale.selfIp || lanIps[0] || hostname;
    const sshTunnelCommand = `ssh -L ${this.bind.port}:127.0.0.1:${this.bind.port} ${username}@${sshHostTarget}`;
    const tailscaleServeCommand = `tailscale serve --bg http://127.0.0.1:${this.bind.port}`;

    const remoteMode: RemoteAccessInfo['remoteMode'] = this.bind.remoteEnabled
      ? 'all-interfaces'
      : this.tailscaleBindIp
        ? 'tailscale'
        : 'local-only';

    return {
      host: this.bind.host,
      port: this.bind.port,
      platform: process.platform,
      hostname,
      username,
      remoteMode,
      remoteEnabled: this.bind.remoteEnabled || Boolean(this.tailscaleBindIp),
      tailscaleBound: Boolean(this.tailscaleBindIp) || this.bind.remoteEnabled,
      tailscaleBindIp: this.tailscaleBindIp,
      requiresAuth,
      authenticated,
      token: authenticated ? this.activeToken : undefined,
      tailscaleUrls,
      lanUrls,
      sshTunnelCommand,
      tailscaleServeCommand,
      tailscale,
    };
  }

  middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (!this.isPeerAllowed(req)) {
      res.status(403).json({
        error: 'Tailscale 전용 원격 모드입니다. Tailscale 네트워크(100.x.x.x)를 통해서만 접속할 수 있습니다.',
      });
      return;
    }

    if (
      !req.path.startsWith('/api/') ||
      req.path === '/api/auth/status' ||
      req.path === '/api/auth/login' ||
      req.path === '/api/auth/logout'
    ) {
      next();
      return;
    }

    if (!this.isAuthenticated(req)) {
      res.status(401).json({
        error: '원격 접속 인증이 필요합니다. AICouncil 접속 토큰을 입력해 주세요.',
        requiresAuth: true,
      });
      return;
    }
    next();
  };
}
