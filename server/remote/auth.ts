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

/** 토큰을 확인하지 못한 쪽에 주는 빈 Tailscale 상태. 이 PC의 주소와 망 안의 기기 목록이 담기지 않는다. */
const HIDDEN_TAILSCALE_STATUS: TailscaleStatus = {
  installed: false,
  running: false,
  backendState: '',
  binaryPath: null,
  selfHostName: '',
  selfDnsName: '',
  selfIp: null,
  selfIps: [],
  selfOs: '',
  peers: [],
};

export interface ServerBindOptions {
  host: string;
  port: number;
  remoteEnabled: boolean; // true when bound to 0.0.0.0 / non-loopback primary
  localOnly: boolean; // explicitly disable Tailscale listener
  tailscaleRequested: boolean; // --tailscale flag
  /**
   * --dev-ui: 개발용 Vite 화면(5173)에서 온 요청도 받는다. `npm run dev` 만 붙인다.
   * 묶인 앱이나 빌드해서 띄운 서버에서는 꺼져 있어야 한다(isOriginAllowed 의 ③ 참고).
   */
  devUi?: boolean;
  envToken?: string;
}

export function resolveBindOptions(): ServerBindOptions {
  const argv = process.argv.slice(2);
  let cliHost = '';
  let cliPort = 0;
  let cliRemote = false;
  let cliLocalOnly = false;
  let cliTailscale = false;
  let cliDevUi = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--remote') {
      cliRemote = true;
    } else if (arg === '--dev-ui') {
      cliDevUi = true;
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
    // 환경 변수로는 켜지 않는다. 켜는 길이 하나여야 묶인 앱에서 실수로 켜질 일이 없다.
    devUi: cliDevUi,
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

/** Host 머리글("이름:포트", IPv6는 "[::1]:포트")을 이름과 포트로 나눈다. 읽지 못하면 빈 값. */
export function splitHostHeader(value?: string | null): { hostname: string; port: string } {
  const raw = (value || '').trim().toLowerCase();
  if (!raw) return { hostname: '', port: '' };
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end === -1) return { hostname: '', port: '' };
    const rest = raw.slice(end + 1);
    return { hostname: raw.slice(1, end), port: rest.startsWith(':') ? rest.slice(1) : '' };
  }
  const idx = raw.lastIndexOf(':');
  if (idx === -1) return { hostname: raw, port: '' };
  return { hostname: raw.slice(0, idx), port: raw.slice(idx + 1) };
}

function isLoopbackName(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

/** 요청의 Host가 이 PC 자신을 가리키는 이름(127.0.0.1 · localhost · ::1)인지. */
export function isLoopbackHostHeader(value?: string | null): boolean {
  return isLoopbackName(splitHostHeader(value).hostname);
}

/**
 * Tailscale Serve가 넘겨준 요청인지. 이 요청은 주소로는 같은 PC에서 온 것처럼 보이지만 실제로는 다른 기기의 것이다.
 * (`Tailscale-User-Login` 머리글이 붙거나 Host가 `*.ts.net` 이다.)
 */
export function isTailscaleServeRequest(req: http.IncomingMessage): boolean {
  const host = (req.headers.host || '').toLowerCase();
  return Boolean(req.headers['tailscale-user-login']) || host.includes('.ts.net');
}

/**
 * 브라우저가 붙이는 Origin(요청을 보낸 페이지의 주소)을 보고, 이 서버의 화면에서 온 요청인지 가린다.
 *
 * 같은 PC에서 온 요청은 토큰 없이 받는다. 그래서 출처를 보지 않으면 사용자가 연 아무 웹페이지나
 * 사용자의 브라우저를 거쳐 이 서버에 명령 실행을 시킬 수 있다. 받는 출처는 넷뿐이고,
 * 그중 ③은 개발 모드로 띄운 서버(devUi)에서만 받는다.
 */
export function isOriginAllowed(req: http.IncomingMessage, opts: { devUi?: boolean } = {}): boolean {
  const origin = req.headers.origin;
  // 명령줄 · 스크립트 같은 브라우저 밖의 호출과 같은 출처의 GET에는 Origin이 없다.
  if (!origin) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    // 출처를 숨긴 페이지가 보내는 "null" 도 여기로 온다.
    return false;
  }
  const reqHost = (req.headers.host || '').trim().toLowerCase();
  // ① 이 서버가 내준 화면(주소가 무엇이든 Host와 같으면 같은 화면이다)
  if (reqHost && originUrl.host.toLowerCase() === reqHost) {
    return true;
  }
  const originHostname = originUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const target = splitHostHeader(reqHost);
  if (isLoopbackName(originHostname) && isLoopbackName(target.hostname)) {
    // ② 같은 PC에서 이름만 다르게 부른 경우(localhost ↔ 127.0.0.1)
    if (originUrl.port && originUrl.port === target.port) {
      return true;
    }
    // ③ 개발용 Vite 화면(5173). 묶인 앱까지 받으면 이 PC에서 5173번으로 뜬 아무 개발 서버의
    //    페이지(그 페이지에 섞인 남의 스크립트 포함)가 이 서버에 명령을 보낼 수 있다.
    if (opts.devUi && originUrl.port === '5173') {
      return true;
    }
  }
  // ④ Tailscale Serve를 거쳐 온 화면. 넘겨받은 요청일 때만 받는다(아무 *.ts.net 페이지나 받지 않는다).
  if (isTailscaleServeRequest(req) && originHostname.endsWith('.ts.net')) {
    return true;
  }
  return false;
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
    if (isTailscaleServeRequest(req)) {
      return true;
    }
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      return true;
    }
    // 같은 PC에서 왔어도 Host가 이 PC의 이름이 아니면 토큰을 요구한다. 웹페이지가 자기 도메인 이름을
    // 127.0.0.1 로 바꿔 쳐서 브라우저를 이 서버에 닿게 하는 수법(DNS 리바인딩)이 이 모양으로 온다.
    return !isLoopbackHostHeader(req.headers.host);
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

    return {
      host: this.bind.host,
      port: this.bind.port,
      platform: process.platform,
      hostname,
      username,
      remoteMode: this.currentRemoteMode(),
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

  private currentRemoteMode(): RemoteAccessInfo['remoteMode'] {
    return this.bind.remoteEnabled ? 'all-interfaces' : this.tailscaleBindIp ? 'tailscale' : 'local-only';
  }

  /**
   * 토큰을 확인하지 못한 요청에 돌려주는 정보. 로그인 화면을 그리는 데 필요한 것만 담는다.
   * 이 PC의 이름 · 계정 이름 · 주소 · Tailscale 기기 목록은 토큰을 가진 쪽에만 준다.
   * /api/auth/status 는 토큰 검사를 거치지 않는 길이라, 비우지 않으면 같은 망의 아무 기기나 읽어 간다.
   */
  buildPublicInfo(req: http.IncomingMessage): RemoteAccessInfo {
    return {
      host: '',
      port: this.bind.port,
      platform: process.platform,
      hostname: '',
      username: '',
      remoteMode: this.currentRemoteMode(),
      remoteEnabled: this.bind.remoteEnabled || Boolean(this.tailscaleBindIp),
      tailscaleBound: Boolean(this.tailscaleBindIp) || this.bind.remoteEnabled,
      tailscaleBindIp: null,
      requiresAuth: this.requiresAuthForRequest(req),
      authenticated: false,
      tailscaleUrls: [],
      lanUrls: [],
      sshTunnelCommand: '',
      tailscaleServeCommand: '',
      tailscale: HIDDEN_TAILSCALE_STATUS,
    };
  }

  /**
   * /api/auth/status 의 응답. 토큰을 확인한 쪽에만 전체 정보를 주고, Tailscale 상태도 그때만 알아본다
   * (확인하지 못한 쪽의 요청으로 tailscale 명령을 돌리지 않는다).
   */
  async buildStatusInfo(
    req: http.IncomingMessage,
    loadTailscale: () => Promise<TailscaleStatus>
  ): Promise<RemoteAccessInfo> {
    if (!this.isAuthenticated(req)) {
      return this.buildPublicInfo(req);
    }
    return this.buildInfo(req, await loadTailscale());
  }

  /**
   * 다른 웹사이트에서 온 요청을 맨 앞에서 거절한다. CORS 응답을 만드는 단계보다 먼저 걸어야
   * 미리 묻는 요청(preflight)에도 허용 머리글이 나가지 않는다.
   */
  originGuard = (req: Request, res: Response, next: NextFunction): void => {
    if (isOriginAllowed(req, { devUi: this.bind.devUi })) {
      next();
      return;
    }
    res.status(403).json({
      error: '이 주소의 페이지에서 온 요청은 받지 않습니다. AICouncil 화면에서 다시 시도해 주세요.',
    });
  };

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
