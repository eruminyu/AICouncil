import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fsSync from 'node:fs';
import os from 'node:os';
import type { TailscalePeer, TailscaleStatus } from '../../shared/types.js';
import { findBinary } from '../utils/windows.js';

const execFileAsync = promisify(execFile);

/**
 * Check if an IPv4/IPv6 string belongs to Tailscale's address space:
 * - IPv4 CGNAT 100.64.0.0/10 (100.64.0.0 – 100.127.255.255)
 * - IPv6 ULA fd7a:115c:a1e0::/48
 */
export function isTailscaleIp(rawIp?: string | null): boolean {
  if (!rawIp) return false;
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (ip.startsWith('fd7a:115c:a1e0:')) {
    return true;
  }
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

export function detectTailscaleIpv4FromInterfaces(): string | null {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal && isTailscaleIp(net.address)) {
        return net.address;
      }
    }
  }
  return null;
}

export async function findTailscaleBinary(): Promise<string | null> {
  const fromPath = await findBinary('tailscale');
  if (fromPath) return fromPath;

  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Tailscale\\tailscale.exe',
          'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
            '/opt/homebrew/bin/tailscale',
            '/usr/local/bin/tailscale',
          ]
        : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/snap/bin/tailscale'];

  for (const c of candidates) {
    if (fsSync.existsSync(c)) return c;
  }
  return null;
}

function cleanDns(dns?: string | null): string {
  return (dns || '').trim().replace(/\.$/, '');
}

function makeShortName(dnsName: string, hostName: string): string {
  const base = dnsName ? dnsName.split('.')[0] : hostName;
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean || 'peer';
}

let cachedStatus: { fetchedAt: number; status: TailscaleStatus } | null = null;

export async function getTailscaleStatus(forceRefresh = false): Promise<TailscaleStatus> {
  if (!forceRefresh && cachedStatus && Date.now() - cachedStatus.fetchedAt < 10_000) {
    return cachedStatus.status;
  }

  const ifaceIp = detectTailscaleIpv4FromInterfaces();
  const binaryPath = await findTailscaleBinary();

  if (!binaryPath) {
    const fallback: TailscaleStatus = {
      installed: Boolean(ifaceIp),
      running: Boolean(ifaceIp),
      backendState: ifaceIp ? 'Running' : 'NotInstalled',
      binaryPath: null,
      selfHostName: os.hostname(),
      selfDnsName: '',
      selfIp: ifaceIp,
      selfIps: ifaceIp ? [ifaceIp] : [],
      selfOs: process.platform === 'win32' ? 'windows' : process.platform,
      peers: [],
    };
    cachedStatus = { fetchedAt: Date.now(), status: fallback };
    return fallback;
  }

  try {
    const { stdout } = await execFileAsync(binaryPath, ['status', '--json'], {
      windowsHide: true,
      timeout: 5_000,
      maxBuffer: 4 * 1024 * 1024,
    });

    const parsed = JSON.parse(stdout) as {
      BackendState?: string;
      Self?: {
        HostName?: string;
        DNSName?: string;
        TailscaleIPs?: string[];
        OS?: string;
      };
      Peer?: Record<
        string,
        {
          ID?: string;
          HostName?: string;
          DNSName?: string;
          TailscaleIPs?: string[];
          OS?: string;
          Online?: boolean;
        }
      >;
    };

    const backendState = parsed.BackendState || 'Unknown';
    const selfIps = Array.isArray(parsed.Self?.TailscaleIPs) ? parsed.Self!.TailscaleIPs! : [];
    const selfIp = selfIps.find((ip) => ip.includes('.')) || ifaceIp || null;
    const selfDnsName = cleanDns(parsed.Self?.DNSName);
    const selfHostName = parsed.Self?.HostName || os.hostname();

    const peers: TailscalePeer[] = [];
    if (parsed.Peer && typeof parsed.Peer === 'object') {
      for (const [key, peer] of Object.entries(parsed.Peer)) {
        const ip = (peer.TailscaleIPs || []).find((x) => x.includes('.')) || '';
        if (!ip) continue;
        const dnsName = cleanDns(peer.DNSName);
        const hostName = peer.HostName || dnsName || ip;
        peers.push({
          id: peer.ID || key,
          hostName,
          shortName: makeShortName(dnsName, hostName),
          dnsName,
          ip,
          os: (peer.OS || 'unknown').toLowerCase(),
          online: Boolean(peer.Online),
        });
      }
    }

    // Sort: online first, desktop/server OS (linux/windows/macos) before mobile, then name
    const osRank = (o: string) => {
      if (o === 'linux') return 0;
      if (o === 'windows') return 1;
      if (o === 'macos' || o === 'darwin') return 2;
      return 3;
    };
    peers.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      const r = osRank(a.os) - osRank(b.os);
      if (r !== 0) return r;
      return a.shortName.localeCompare(b.shortName);
    });

    const status: TailscaleStatus = {
      installed: true,
      running: backendState === 'Running' && Boolean(selfIp),
      backendState,
      binaryPath,
      selfHostName,
      selfDnsName,
      selfIp,
      selfIps,
      selfOs: (parsed.Self?.OS || process.platform).toLowerCase(),
      peers,
    };
    cachedStatus = { fetchedAt: Date.now(), status };
    return status;
  } catch (err) {
    const status: TailscaleStatus = {
      installed: true,
      running: Boolean(ifaceIp),
      backendState: ifaceIp ? 'Running' : 'Error',
      binaryPath,
      selfHostName: os.hostname(),
      selfDnsName: '',
      selfIp: ifaceIp,
      selfIps: ifaceIp ? [ifaceIp] : [],
      selfOs: process.platform === 'win32' ? 'windows' : process.platform,
      peers: [],
      error: err instanceof Error ? err.message : String(err),
    };
    cachedStatus = { fetchedAt: Date.now(), status };
    return status;
  }
}

export interface PeerProbeResult {
  reachable: boolean;
  url: string;
  hostname?: string;
  platform?: string;
  requiresAuth?: boolean;
  error?: string;
}

/**
 * Probes whether another Tailscale peer is currently running an AICouncil server on `port`.
 */
export async function probeTailscalePeer(
  ipOrDns: string,
  port: number
): Promise<PeerProbeResult> {
  const cleanHost = ipOrDns.trim().replace(/\.$/, '');
  if (!cleanHost || /[\s/\\@:?#]/.test(cleanHost)) {
    throw new Error('유효한 Tailscale IP 또는 MagicDNS 호스트를 입력하세요.');
  }
  const url = `http://${cleanHost}:${port}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);

  try {
    const res = await fetch(`${url}/api/auth/status`, { signal: controller.signal });
    if (!res.ok) {
      return { reachable: false, url, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      hostname?: string;
      platform?: string;
      requiresAuth?: boolean;
    };
    return {
      reachable: true,
      url,
      hostname: data.hostname,
      platform: data.platform,
      requiresAuth: data.requiresAuth,
    };
  } catch (err) {
    return {
      reachable: false,
      url,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? '응답 없음 (AICouncil 미실행 또는 방화벽)'
          : err instanceof Error
            ? err.message
            : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
