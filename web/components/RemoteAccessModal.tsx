import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import type { RemoteAccessInfo, TailscalePeer } from '../../shared/types';
import { api } from '../api';
import { copyToClipboard } from '../utils/clipboard';

interface RemoteAccessModalProps {
  info: RemoteAccessInfo;
  onUpdated: (info: RemoteAccessInfo) => void;
  onRunInConsole?: (command: string) => void;
  onShowToast?: (msg: string) => void;
  onClose: () => void;
}

interface ProbeState {
  checking?: boolean;
  reachable?: boolean;
  url?: string;
  platform?: string;
  error?: string;
}

export function RemoteAccessModal({
  info,
  onUpdated,
  onRunInConsole,
  onShowToast,
  onClose,
}: RemoteAccessModalProps) {
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [togglingBind, setTogglingBind] = useState(false);
  const [refreshingTs, setRefreshingTs] = useState(false);
  const [bindError, setBindError] = useState('');
  const [probes, setProbes] = useState<Record<string, ProbeState>>({});

  const copyText = (key: string, text: string) => {
    void copyToClipboard(text).then((ok) => {
      if (ok) {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1800);
        onShowToast?.('클립보드에 복사되었습니다.');
      } else {
        onShowToast?.('복사에 실패했습니다. 명령 텍스트를 클릭해 직접 복사해 주세요.');
      }
    });
  };

  const handleRefresh = async () => {
    setRefreshingTs(true);
    setBindError('');
    try {
      const next = await api.getAuthStatus(true);
      onUpdated(next);
    } catch (err) {
      setBindError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingTs(false);
    }
  };

  const handleToggleTailscaleBind = async (enabled: boolean) => {
    setTogglingBind(true);
    setBindError('');
    try {
      const res = await api.setTailscaleBind(enabled);
      onUpdated(res.info);
    } catch (err) {
      setBindError(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingBind(false);
    }
  };

  const handleRegenerate = async () => {
    if (!confirm('접속 토큰을 재발급하면 기존 원격 브라우저 세션이 로그아웃됩니다. 계속할까요?')) {
      return;
    }
    setBusy(true);
    try {
      const res = await api.regenerateAuthToken();
      onUpdated(res.info);
      setShowToken(true);
    } finally {
      setBusy(false);
    }
  };

  const handleProbePeer = async (peer: TailscalePeer) => {
    setProbes((p) => ({ ...p, [peer.id]: { checking: true } }));
    try {
      const host = peer.dnsName || peer.ip;
      const res = await api.probeTailscalePeer(host, info.port);
      setProbes((p) => ({
        ...p,
        [peer.id]: {
          checking: false,
          reachable: res.reachable,
          url: res.url,
          platform: res.platform,
          error: res.error,
        },
      }));
    } catch (err) {
      setProbes((p) => ({
        ...p,
        [peer.id]: {
          checking: false,
          reachable: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  };

  const osLabel =
    info.platform === 'win32' ? 'Windows' : info.platform === 'linux' ? 'Linux' : info.platform;
  const ts = info.tailscale;
  const desktopPeers = ts.peers.filter((p) => p.os !== 'android' && p.os !== 'ios');
  const otherPeers = ts.peers.filter((p) => p.os === 'android' || p.os === 'ios');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 740 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Radio size={18} color="#3fb950" />
            <h3 style={{ margin: 0 }}>Tailscale 원격 연결 (Windows ↔ Linux)</h3>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="btn-ghost btn-sm"
              disabled={refreshingTs}
              onClick={() => void handleRefresh()}
              title="Tailscale 상태 새로고침"
            >
              <RefreshCw size={13} className={refreshingTs ? 'spin' : ''} />
              새로고침
            </button>
            <button className="btn-ghost btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Host & Tailscale Binding Card */}
          <div className="remote-status-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Server size={15} color="#7ee787" />
                <strong>{ts.selfHostName || info.hostname}</strong>
                <span className="badge badge-blue">{osLabel}</span>
                {info.remoteMode === 'tailscale' ? (
                  <span className="badge badge-git">
                    <ShieldCheck size={11} /> Tailscale 전용 바인딩 ({info.tailscaleBindIp}:{info.port})
                  </span>
                ) : info.remoteMode === 'all-interfaces' ? (
                  <span className="badge badge-local">전체 인터페이스 ({info.host}:{info.port})</span>
                ) : (
                  <span className="badge">로컬 전용 (127.0.0.1:{info.port})</span>
                )}
              </div>

              {info.remoteMode !== 'all-interfaces' && (
                <button
                  className={info.tailscaleBound ? 'btn-sm' : 'btn-primary btn-sm'}
                  disabled={togglingBind || !ts.running}
                  onClick={() => void handleToggleTailscaleBind(!info.tailscaleBound)}
                >
                  {togglingBind
                    ? '변경 중...'
                    : info.tailscaleBound
                      ? 'Tailscale 수신 끄기'
                      : 'Tailscale 수신 켜기'}
                </button>
              )}
            </div>

            {bindError && (
              <div style={{ color: '#ff8a84', fontSize: 12, marginTop: 8 }}>{bindError}</div>
            )}
          </div>

          {/* Section 1: This machine's Tailscale URLs + Access Token */}
          <div className="remote-section">
            <div className="remote-section-title">
              <ShieldCheck size={15} color="#3fb950" />
              <span>이 머신에 다른 OS에서 접속하기 (Tailscale 암호화 망)</span>
            </div>

            {!ts.running ? (
              <p className="remote-desc" style={{ marginBottom: 0 }}>
                현재 이 기기에서 Tailscale이 실행 중이지 않거나 로그인되지 않았습니다.
                Tailscale을 켠 뒤 우측 상단 <strong>새로고침</strong>을 누르면 전용 접속 주소가 자동 활성화됩니다.
              </p>
            ) : (
              <>
                <p className="remote-desc">
                  공용 Wi-Fi/LAN 포트 노출 없이 <strong>Tailscale 전용 IP(<code>{ts.selfIp}</code>)</strong>로만
                  수신합니다. 반대쪽 기기(Linux/Windows/macOS) 브라우저에서 아래 주소를 열고 접속 토큰을 입력하세요.
                </p>

                {info.tailscaleUrls.map((url, idx) => (
                  <div key={url} className="code-copy-row" style={{ marginBottom: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span className="badge badge-blue" style={{ fontSize: 10 }}>
                        {idx === 0 && ts.selfDnsName ? 'MagicDNS' : 'Tailscale IP'}
                      </span>
                      <code>{url}</code>
                    </div>
                    <button className="btn-sm" onClick={() => copyText(url, url)}>
                      {copiedKey === url ? <Check size={13} color="#3fb950" /> : <Copy size={13} />}
                      복사
                    </button>
                  </div>
                ))}

                {info.token && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Lock size={12} color="#f2cc60" />
                      <span>Tailscale 원격 접속 토큰 (외부 기기 로그인 시 1회 입력):</span>
                    </div>
                    <div className="code-copy-row">
                      <code style={{ letterSpacing: showToken ? 0.3 : 2 }}>
                        {showToken ? info.token : '••••••••••••••••••••••••••••••••'}
                      </code>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="btn-sm" onClick={() => setShowToken((v) => !v)} title="보기/숨기기">
                          {showToken ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                        <button className="btn-sm" onClick={() => copyText('token', info.token!)}>
                          {copiedKey === 'token' ? <Check size={13} color="#3fb950" /> : <Copy size={13} />}
                          복사
                        </button>
                        <button className="btn-sm" disabled={busy} onClick={() => void handleRegenerate()} title="토큰 재발급">
                          <RefreshCw size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                  HTTPS(포트 번호 생략)로 쓰고 싶다면 터미널에서 1회 실행:
                  <div className="code-copy-row" style={{ marginTop: 4 }}>
                    <code>{info.tailscaleServeCommand}</code>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {onRunInConsole && (
                        <button
                          className="btn-primary btn-sm"
                          onClick={() => {
                            onClose();
                            onRunInConsole(info.tailscaleServeCommand);
                          }}
                        >
                          웹에서 실행
                        </button>
                      )}
                      <button
                        className="btn-sm"
                        onClick={() => copyText('serve', info.tailscaleServeCommand)}
                      >
                        {copiedKey === 'serve' ? <Check size={13} color="#3fb950" /> : <Copy size={13} />}
                        복사
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Section 2: Tailnet Peer Discovery */}
          {ts.peers.length > 0 && (
            <div className="remote-section">
              <div className="remote-section-title" style={{ justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Server size={14} color="#a371f7" />
                  내 Tailnet 기기 ({ts.peers.filter((p) => p.online).length} online / {ts.peers.length})
                </span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 400 }}>
                  상대 기기에서 AICouncil 실행 여부 확인 · 바로 열기
                </span>
              </div>

              <div className="ts-peer-list">
                {[...desktopPeers, ...otherPeers].map((peer) => {
                  const probe = probes[peer.id];
                  return (
                    <div key={peer.id} className={`ts-peer-row ${peer.online ? 'online' : 'offline'}`}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <span
                          className="dot"
                          style={{ background: peer.online ? '#3fb950' : '#4b5563', flexShrink: 0 }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 12.5 }}>{peer.hostName}</strong>
                            <span className="badge" style={{ fontSize: 10, padding: '0px 6px' }}>
                              {peer.os}
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                              {peer.ip}
                            </span>
                          </div>
                          {peer.dnsName && (
                            <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                              {peer.dnsName}
                            </div>
                          )}
                          {probe && !probe.checking && (
                            <div style={{ fontSize: 11, marginTop: 2, color: probe.reachable ? '#7ee787' : '#f2cc60' }}>
                              {probe.reachable
                                ? `AICouncil 실행 중 (${probe.platform || peer.os})`
                                : probe.error || 'AICouncil 응답 없음'}
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 5, flexShrink: 0, alignItems: 'center' }}>
                        {probe?.reachable && probe.url && (
                          <a
                            href={probe.url}
                            target="_blank"
                            rel="noreferrer"
                            className="ts-open-link"
                          >
                            열기 <ExternalLink size={11} />
                          </a>
                        )}
                        {peer.online && (
                          <button
                            className="btn-sm"
                            disabled={probe?.checking}
                            onClick={() => void handleProbePeer(peer)}
                            title={`${peer.ip}:${info.port}에서 AICouncil 실행 여부 확인`}
                          >
                            {probe?.checking ? '확인 중...' : 'AICouncil 확인'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 3: SSH Tunnel fallback over Tailscale */}
          <div className="remote-section">
            <div className="remote-section-title">
              <Terminal size={14} color="#58a6ff" />
              <span>대안: Tailscale 위 SSH 포트포워딩 (토큰 입력 없이 로컬처럼 접속)</span>
            </div>
            <div className="code-copy-row">
              <code>{info.sshTunnelCommand}</code>
              <button className="btn-sm" onClick={() => copyText('ssh', info.sshTunnelCommand)}>
                {copiedKey === 'ssh' ? <Check size={13} color="#3fb950" /> : <Copy size={13} />}
                복사
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
