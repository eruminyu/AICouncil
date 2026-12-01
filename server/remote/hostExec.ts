import crypto from 'node:crypto';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { HostShellKind } from '../../shared/types.js';
import { killProcessTree } from '../utils/windows.js';

const CWD_SENTINEL = '__AICOUNCIL_CWD__';

export interface ActiveHostCommand {
  id: string;
  command: string;
  cwd: string;
  shell: HostShellKind;
  shellLabel: string;
  child: ChildProcess;
  tempScriptPath?: string;
  startedAt: number;
}

const activeCommands = new Map<string, ActiveHostCommand>();

function resolveDefaultShell(): HostShellKind {
  if (process.platform === 'win32') return 'powershell';
  return fsSync.existsSync('/bin/bash') ? 'bash' : 'sh';
}

function normalizeShell(requested?: HostShellKind): HostShellKind {
  if (process.platform === 'win32') {
    return requested === 'cmd' ? 'cmd' : 'powershell';
  }
  if (requested === 'sh') return 'sh';
  if (requested === 'bash' && fsSync.existsSync('/bin/bash')) return 'bash';
  return resolveDefaultShell();
}

function prepareShellInvocation(
  command: string,
  shell: HostShellKind,
  runId: string
): { bin: string; args: string[]; label: string; tempScriptPath?: string } {
  if (shell === 'powershell') {
    const psScript = [
      '$ProgressPreference = "SilentlyContinue"',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$OutputEncoding = [System.Text.Encoding]::UTF8',
      '$__ac_ec = 0',
      '$global:LASTEXITCODE = 0',
      'try {',
      command,
      '  if ($null -ne $global:LASTEXITCODE -and $global:LASTEXITCODE -ne 0) { $__ac_ec = [int]$global:LASTEXITCODE }',
      '  elseif (-not $?) { $__ac_ec = 1 }',
      '} catch {',
      '  [Console]::Error.WriteLine($_.Exception.Message)',
      '  $__ac_ec = 1',
      '}',
      `[Console]::Out.WriteLine("${CWD_SENTINEL}" + (Get-Location).Path)`,
      'exit $__ac_ec',
    ].join('\n');
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    return {
      bin: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', encoded],
      label: 'PowerShell',
    };
  }

  if (shell === 'cmd') {
    const tempScriptPath = path.join(os.tmpdir(), `aicouncil-cmd-${runId}.cmd`);
    const scriptBody = [
      '@echo off',
      'chcp 65001 >nul 2>&1',
      command,
      'set "__AC_EC=%ERRORLEVEL%"',
      `echo ${CWD_SENTINEL}%CD%`,
      'exit /b %__AC_EC%',
      '',
    ].join('\r\n');
    fsSync.writeFileSync(tempScriptPath, scriptBody, 'utf8');
    return {
      bin: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', tempScriptPath],
      label: 'CMD',
      tempScriptPath,
    };
  }

  const posixScript = [
    command,
    '__ac_ec=$?',
    `printf '\\n${CWD_SENTINEL}%s\\n' "$(pwd)"`,
    'exit $__ac_ec',
  ].join('\n');

  if (shell === 'bash' && fsSync.existsSync('/bin/bash')) {
    return {
      bin: '/bin/bash',
      args: ['-lc', posixScript],
      label: 'bash',
    };
  }

  return {
    bin: '/bin/sh',
    args: ['-c', posixScript],
    label: 'sh',
  };
}

function buildEnrichedPath(basePath?: string): string {
  const sep = process.platform === 'win32' ? ';' : ':';
  const existing = (basePath || '').split(sep).filter(Boolean);
  const existingLower = new Set(existing.map((p) => p.toLowerCase()));
  const home = os.homedir();

  const extras =
    process.platform === 'win32'
      ? [
          path.join(home, '.local', 'bin'),
          path.join(home, '.cargo', 'bin'),
          'C:\\Program Files\\Tailscale',
          'C:\\Program Files\\Git\\usr\\bin',
        ]
      : [
          path.join(home, '.local', 'bin'),
          path.join(home, '.cargo', 'bin'),
          '/usr/local/bin',
          '/opt/homebrew/bin',
        ];

  const added: string[] = [];
  for (const dir of extras) {
    if (dir && !existingLower.has(dir.toLowerCase()) && fsSync.existsSync(dir)) {
      added.push(dir);
      existingLower.add(dir.toLowerCase());
    }
  }
  return [...added, ...existing].join(sep);
}

function cleanupTempScript(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fsSync.existsSync(filePath)) {
      fsSync.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup error
  }
}

export function startHostCommand(params: {
  command: string;
  cwd?: string;
  shell?: HostShellKind;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onCwdChange?: (newCwd: string) => void;
  onExit: (code: number, durationMs: number) => void;
  onError: (err: Error) => void;
}): ActiveHostCommand {
  const cmdText = params.command.trim();
  if (!cmdText) {
    throw new Error('실행할 명령어를 입력해 주세요.');
  }

  let resolvedCwd = os.homedir();
  if (params.cwd?.trim()) {
    const candidate = path.resolve(params.cwd.trim());
    if (fsSync.existsSync(candidate) && fsSync.statSync(candidate).isDirectory()) {
      resolvedCwd = candidate;
    }
  }

  const shell = normalizeShell(params.shell);
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  const { bin, args, label, tempScriptPath } = prepareShellInvocation(cmdText, shell, id);

  const child = spawn(bin, args, {
    cwd: resolvedCwd,
    env: {
      ...process.env,
      PATH: buildEnrichedPath(process.env.PATH),
      PYTHONIOENCODING: 'utf-8',
      TERM: 'dumb',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const entry: ActiveHostCommand = {
    id,
    command: cmdText,
    cwd: resolvedCwd,
    shell,
    shellLabel: label,
    child,
    tempScriptPath,
    startedAt,
  };
  activeCommands.set(id, entry);

  // Buffer trailing partial line so CWD_SENTINEL is never leaked even when split across chunks
  let stdoutPending = '';

  const flushStdoutChunk = (text: string, isFinal: boolean) => {
    const combined = stdoutPending + text;
    if (!isFinal) {
      const lastNl = combined.lastIndexOf('\n');
      if (lastNl === -1) {
        // Hold partial line only if it could be a prefix of CWD_SENTINEL
        if (combined.length < CWD_SENTINEL.length + 512 && (CWD_SENTINEL.startsWith(combined.trimStart()) || combined.includes(CWD_SENTINEL))) {
          stdoutPending = combined;
          return;
        }
        stdoutPending = '';
        if (combined) params.onStdout(combined);
        return;
      }
      const ready = combined.slice(0, lastNl + 1);
      stdoutPending = combined.slice(lastNl + 1);
      emitFiltered(ready);
    } else {
      stdoutPending = '';
      if (combined) emitFiltered(combined);
    }
  };

  const emitFiltered = (segment: string) => {
    if (!segment.includes(CWD_SENTINEL)) {
      if (segment) params.onStdout(segment);
      return;
    }
    const lines = segment.split(/\r?\n/);
    const kept: string[] = [];
    for (const line of lines) {
      const idx = line.indexOf(CWD_SENTINEL);
      if (idx !== -1) {
        const before = line.slice(0, idx);
        if (before) kept.push(before);
        const reportedCwd = line.slice(idx + CWD_SENTINEL.length).trim();
        if (reportedCwd && fsSync.existsSync(reportedCwd)) {
          entry.cwd = reportedCwd;
          params.onCwdChange?.(reportedCwd);
        }
      } else {
        kept.push(line);
      }
    }
    const cleaned = kept.join('\n').replace(/\n+$/, (m) => (m.length > 1 ? '\n' : ''));
    if (cleaned.trim().length > 0) {
      params.onStdout(cleaned.endsWith('\n') ? cleaned : `${cleaned}\n`);
    }
  };

  child.stdout?.on('data', (buf: Buffer) => {
    flushStdoutChunk(buf.toString('utf8'), false);
  });

  child.stderr?.on('data', (buf: Buffer) => {
    params.onStderr(buf.toString('utf8'));
  });

  child.on('error', (err) => {
    activeCommands.delete(id);
    cleanupTempScript(tempScriptPath);
    params.onError(err);
  });

  child.on('close', (code) => {
    flushStdoutChunk('', true);
    activeCommands.delete(id);
    cleanupTempScript(tempScriptPath);
    params.onExit(code ?? 1, Date.now() - startedAt);
  });

  return entry;
}

export function writeHostCommandStdin(id: string, data: string): boolean {
  const entry = activeCommands.get(id);
  if (!entry || !entry.child.stdin || entry.child.stdin.destroyed) {
    return false;
  }
  entry.child.stdin.write(data, 'utf8');
  return true;
}

export async function killHostCommand(id: string): Promise<boolean> {
  const entry = activeCommands.get(id);
  if (!entry) return false;
  await killProcessTree(entry.child);
  cleanupTempScript(entry.tempScriptPath);
  activeCommands.delete(id);
  return true;
}
