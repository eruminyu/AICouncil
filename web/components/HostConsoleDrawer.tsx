import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FolderGit2,
  FolderOpen,
  Maximize2,
  Minimize2,
  Play,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { HostShellKind, RemoteAccessInfo } from '../../shared/types';
import { api } from '../api';
import { copyToClipboard } from '../utils/clipboard';
import { FolderBrowserModal } from './FolderBrowserModal';

interface ConsoleLine {
  id: number;
  kind: 'cmd' | 'stdout' | 'stderr' | 'sys' | 'ok' | 'err';
  text: string;
}

export interface PendingConsoleRequest {
  command: string;
  shell?: HostShellKind;
}

interface HostConsoleDrawerProps {
  open: boolean;
  defaultCwd: string;
  remoteInfo: RemoteAccessInfo | null;
  pendingRun: PendingConsoleRequest | null;
  onConsumePendingRun: () => void;
  onShowToast: (msg: string) => void;
  onClose: () => void;
}

export function HostConsoleDrawer({
  open,
  defaultCwd,
  remoteInfo,
  pendingRun,
  onConsumePendingRun,
  onShowToast,
  onClose,
}: HostConsoleDrawerProps) {
  const hostPlatform = remoteInfo?.platform || 'win32';
  const isWin = hostPlatform === 'win32';

  const [shell, setShell] = useState<HostShellKind>(isWin ? 'powershell' : 'bash');
  const [cwd, setCwd] = useState(defaultCwd || '');
  const [manualCwd, setManualCwd] = useState(false);
  const [commandInput, setCommandInput] = useState('');
  const [stdinInput, setStdinInput] = useState('');
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [showBrowser, setShowBrowser] = useState(false);

  const lineIdRef = useRef(1);
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Sync default shell when platform metadata arrives
  useEffect(() => {
    if (!remoteInfo?.platform) return;
    setShell((cur) => {
      if (remoteInfo.platform === 'win32') {
        return cur === 'cmd' ? 'cmd' : 'powershell';
      }
      return cur === 'sh' ? 'sh' : 'bash';
    });
  }, [remoteInfo?.platform]);

  // Follow active project folder automatically unless user navigated manually via cd/picker
  useEffect(() => {
    if (defaultCwd && (!cwd || !manualCwd)) {
      setCwd(defaultCwd);
    }
  }, [defaultCwd, cwd, manualCwd]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [lines]);

  const appendLine = useCallback((kind: ConsoleLine['kind'], text: string) => {
    setLines((prev) => {
      const next = [...prev, { id: lineIdRef.current++, kind, text }];
      return next.length > 800 ? next.slice(-800) : next;
    });
  }, []);

  const promptPrefix =
    shell === 'powershell'
      ? `PS ${cwd || '~'}>`
      : shell === 'cmd'
        ? `${cwd || 'C:\\'}>`
        : `${cwd || '~'} $`;

  const executeCommand = useCallback(
    async (rawCmd: string, overrideShell?: HostShellKind) => {
      const cmd = rawCmd.trim();
      if (!cmd || runningId) return;

      const targetShell = overrideShell ?? shell;
      if (overrideShell && overrideShell !== shell) {
        setShell(overrideShell);
      }

      // Built-in clear / cls shortcut inside web console
      if (cmd.toLowerCase() === 'cls' || cmd.toLowerCase() === 'clear') {
        setLines([]);
        setCommandInput('');
        return;
      }

      setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 60));
      setHistoryIdx(-1);
      setCommandInput('');

      const tag =
        targetShell === 'powershell'
          ? 'PS>'
          : targetShell === 'cmd'
            ? 'CMD>'
            : targetShell === 'sh'
              ? 'sh$'
              : '$';
      appendLine('cmd', `${tag} ${cmd}`);

      let activeId: string | null = null;

      try {
        await api.runHostCommandStream(
          { command: cmd, cwd: cwd.trim() || undefined, shell: targetShell },
          (evt) => {
            if (evt.type === 'started' && evt.id) {
              activeId = evt.id;
              setRunningId(evt.id);
              if (evt.cwd && !cwd) setCwd(evt.cwd);
            } else if (evt.type === 'cwd' && evt.cwd) {
              if (evt.cwd !== cwd) {
                setCwd(evt.cwd);
                setManualCwd(true);
              }
            } else if (evt.type === 'stdout' && evt.chunk) {
              appendLine('stdout', evt.chunk);
            } else if (evt.type === 'stderr' && evt.chunk) {
              appendLine('stderr', evt.chunk);
            } else if (evt.type === 'error' && evt.message) {
              appendLine('err', `[오류] ${evt.message}`);
            } else if (evt.type === 'exit') {
              const exitCode = evt.code ?? 1;
              const sec = ((evt.durationMs ?? 0) / 1000).toFixed(1);
              appendLine(
                exitCode === 0 ? 'ok' : 'err',
                exitCode === 0
                  ? `✓ 완료 (exit 0, ${sec}s)`
                  : `✗ 종료됨 (exit ${exitCode}, ${sec}s)`
              );
            }
          }
        );
      } catch (err) {
        appendLine('err', `[실행 실패] ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (activeId) {
          setRunningId((cur) => (cur === activeId ? null : cur));
        } else {
          setRunningId(null);
        }
      }
    },
    [runningId, cwd, shell, appendLine]
  );

  // Run pending command triggered from /ps, /cmd, or RemoteAccessModal
  useEffect(() => {
    if (!open || !pendingRun || runningId) return;
    const req = pendingRun;
    onConsumePendingRun();
    if (req.shell) {
      setShell(req.shell);
    }
    if (req.command.trim()) {
      void executeCommand(req.command, req.shell);
    }
  }, [open, pendingRun, runningId, onConsumePendingRun, executeCommand]);

  const handleSendStdin = async () => {
    if (!runningId) return;
    const payload = stdinInput + '\n';
    setStdinInput('');
    appendLine('sys', `> ${stdinInput}`);
    try {
      await api.sendHostCommandStdin(runningId, payload);
    } catch (err) {
      appendLine('err', err instanceof Error ? err.message : String(err));
    }
  };

  const handleKill = async () => {
    if (!runningId) return;
    appendLine('sys', '실행 중단 요청 중...');
    try {
      await api.killHostCommand(runningId);
    } catch {
      // ignore
    }
  };

  const handleCopyAll = async () => {
    const fullText = lines.map((l) => l.text).join('\n');
    const ok = await copyToClipboard(fullText);
    if (ok) {
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 1800);
      onShowToast('콘솔 출력이 클립보드에 복사되었습니다.');
    } else {
      onShowToast('브라우저에서 클립보드 복사가 차단되었습니다. 텍스트를 드래그해 복사해 주세요.');
    }
  };

  if (!open) return null;

  const shellChoices: Array<{ id: HostShellKind; label: string }> = isWin
    ? [
        { id: 'powershell', label: 'PowerShell' },
        { id: 'cmd', label: 'CMD' },
      ]
    : [
        { id: 'bash', label: 'bash' },
        { id: 'sh', label: 'sh' },
      ];

  const quickCommands: Array<{ label: string; cmd: string; shell?: HostShellKind }> = [
    { label: 'git status', cmd: 'git status -sb' },
    { label: 'git diff --stat', cmd: 'git diff --stat' },
    { label: 'Tailscale 상태', cmd: 'tailscale status' },
    {
      label: 'CLI 설치 확인',
      cmd: isWin
        ? shell === 'cmd'
          ? 'where claude agy codex git tailscale'
          : 'foreach ($c in @("claude","agy","codex","git","tailscale")) { $p=(Get-Command $c -EA SilentlyContinue).Source; "$c : $p" }'
        : 'for c in claude agy codex git tailscale; do printf "%-10s: %s\\n" "$c" "$(command -v $c || echo not-found)"; done',
    },
  ];

  return (
    <>
      <div className={`host-console-drawer ${expanded ? 'expanded' : ''}`}>
        <div className="host-console-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
            <Terminal size={15} color="#58a6ff" />
            <strong style={{ fontSize: 13 }}>호스트 쉘 콘솔</strong>

            {/* PowerShell / CMD (or bash / sh) Switcher */}
            <div className="shell-switcher" role="group" aria-label="쉘 종류 선택">
              {shellChoices.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={Boolean(runningId)}
                  className={`shell-switch-btn ${shell === opt.id ? 'active' : ''}`}
                  onClick={() => setShell(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {remoteInfo?.hostname && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                @ {remoteInfo.hostname}
              </span>
            )}
            {runningId && (
              <span className="badge badge-ultra" style={{ fontSize: 10.5 }}>
                실행 중...
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="text"
                value={cwd}
                onChange={(e) => {
                  setCwd(e.target.value);
                  setManualCwd(true);
                }}
                placeholder="실행 폴더 (기본: 프로젝트)"
                style={{ width: 240, padding: '3px 7px', fontSize: 11.5 }}
                title="명령 실행 작업 폴더 (cd 명령 실행 시 자동 추적)"
              />
              {defaultCwd && cwd !== defaultCwd && (
                <button
                  className="btn-sm btn-ghost"
                  onClick={() => {
                    setCwd(defaultCwd);
                    setManualCwd(false);
                  }}
                  title={`현재 프로젝트 폴더로 이동 (${defaultCwd})`}
                >
                  <FolderGit2 size={13} />
                </button>
              )}
              <button
                className="btn-sm btn-ghost"
                onClick={() => setShowBrowser(true)}
                title="작업 폴더 찾아보기"
              >
                <FolderOpen size={13} />
              </button>
            </div>

            <button
              className="btn-sm btn-ghost"
              disabled={lines.length === 0}
              onClick={() => void handleCopyAll()}
              title="출력 전체 복사"
            >
              {copiedLog ? <Check size={13} color="#3fb950" /> : <Copy size={13} />}
            </button>
            <button
              className="btn-sm btn-ghost"
              disabled={lines.length === 0}
              onClick={() => setLines([])}
              title="화면 지우기 (cls / clear / Ctrl+L)"
            >
              <Trash2 size={13} />
            </button>
            <button
              className="btn-sm btn-ghost"
              onClick={() => setExpanded((e) => !e)}
              title={expanded ? '기본 크기로' : '넓게 보기'}
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button className="btn-sm btn-ghost" onClick={onClose} title="콘솔 닫기 (Ctrl+`)">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Quick 1-click command chips */}
        <div className="host-console-chips">
          <span style={{ fontSize: 11, color: 'var(--text-dim)', marginRight: 2 }}>빠른 실행:</span>
          {quickCommands.map((q) => (
            <button
              key={q.label}
              className="btn-sm"
              disabled={Boolean(runningId)}
              onClick={() => void executeCommand(q.cmd, q.shell)}
              title={q.cmd}
            >
              {q.label}
            </button>
          ))}
        </div>

        {/* Output stream */}
        <div ref={logRef} className="host-console-log">
          {lines.length === 0 ? (
            <div style={{ color: 'var(--text-dim)', fontSize: 12, lineHeight: 1.55 }}>
              현재 페이지 하단에서 바로{' '}
              <strong>{isWin ? 'PowerShell / CMD' : 'bash / sh'}</strong> 명령을 실행할 수 있습니다
              (호스트: <strong>{remoteInfo?.hostname || 'local'}</strong>).
              <br />
              <code>cd</code>로 폴더를 이동하면 다음 명령에도 경로가 유지되며, 대화창에서{' '}
              <code>/ps 명령어</code> · <code>/cmd 명령어</code> 또는 단축키 <code>Ctrl+`</code>로
              언제든 바로 열 수 있습니다.
            </div>
          ) : (
            lines.map((line) => (
              <pre key={line.id} className={`console-line kind-${line.kind}`}>
                {line.text}
              </pre>
            ))
          )}
        </div>

        {/* Command / Stdin input bar */}
        <div className="host-console-input-bar">
          {runningId ? (
            <>
              <input
                type="text"
                value={stdinInput}
                onChange={(e) => setStdinInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSendStdin();
                  }
                }}
                placeholder="실행 중인 명령에 표준 입력 전송 (예: y + Enter)..."
                style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <button className="btn-sm" onClick={() => void handleSendStdin()}>
                전송
              </button>
              <button className="btn-danger btn-sm" onClick={() => void handleKill()}>
                <Square size={12} /> 중단
              </button>
            </>
          ) : (
            <>
              <span
                className="console-prompt-label"
                title={cwd || '기본 폴더'}
              >
                {promptPrefix}
              </span>
              <input
                ref={inputRef}
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commandInput.trim()) {
                    e.preventDefault();
                    void executeCommand(commandInput);
                  } else if (e.key === 'l' && e.ctrlKey) {
                    e.preventDefault();
                    setLines([]);
                  } else if (e.key === 'ArrowUp' && history.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(history.length - 1, historyIdx + 1);
                    setHistoryIdx(nextIdx);
                    setCommandInput(history[nextIdx]);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (historyIdx <= 0) {
                      setHistoryIdx(-1);
                      setCommandInput('');
                    } else {
                      const nextIdx = historyIdx - 1;
                      setHistoryIdx(nextIdx);
                      setCommandInput(history[nextIdx]);
                    }
                  }
                }}
                placeholder={
                  shell === 'cmd'
                    ? 'CMD 명령어 입력 후 Enter (cd 이동 유지 · cls 지우기 · ↑/↓ 기록)...'
                    : shell === 'powershell'
                      ? 'PowerShell 명령어 입력 후 Enter (cd 이동 유지 · clear 지우기 · ↑/↓ 기록)...'
                      : '쉘 명령어 입력 후 Enter (cd 이동 유지 · clear 지우기 · ↑/↓ 기록)...'
                }
                style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <button
                className="btn-primary btn-sm"
                disabled={!commandInput.trim()}
                onClick={() => void executeCommand(commandInput)}
              >
                <Play size={12} /> 실행
              </button>
            </>
          )}
        </div>
      </div>

      {showBrowser && (
        <FolderBrowserModal
          initialPath={cwd || undefined}
          title="쉘 콘솔 작업 폴더 선택"
          onSelect={(selected) => {
            setCwd(selected);
            setManualCwd(true);
            setShowBrowser(false);
          }}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}
