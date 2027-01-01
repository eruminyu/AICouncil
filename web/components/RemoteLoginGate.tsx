import { useState } from 'react';
import { Lock, Scale } from 'lucide-react';
import type { RemoteAccessInfo } from '../../shared/types';
import { api } from '../api';

interface RemoteLoginGateProps {
  info: RemoteAccessInfo;
  onAuthenticated: (nextInfo: RemoteAccessInfo) => void;
}

export function RemoteLoginGate({ info, onAuthenticated }: RemoteLoginGateProps) {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api.loginWithToken(token.trim());
      onAuthenticated(res.info);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-app)',
        padding: 20,
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        style={{
          width: '100%',
          maxWidth: 420,
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 14px 40px rgba(0,0,0,0.45)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Scale size={22} color="#58a6ff" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>AICouncil 원격 접속 인증</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {/* 서버는 토큰을 확인하기 전에는 PC 이름을 알려 주지 않으므로, 브라우저가 접속한 주소를 보여 준다. */}
              접속한 주소: {window.location.host} ({info.platform})
            </div>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
          원격 브라우저에서 이 AICouncil 서버에 접속하려면 서버 콘솔 또는{' '}
          <code>data/config.json</code>에 표시된 접속 토큰을 입력하세요.
        </p>

        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="접속 토큰 입력..."
          autoFocus
          style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            padding: '9px 11px',
            color: 'var(--text)',
          }}
        />

        {error && <div style={{ color: '#ff8a84', fontSize: 12.5 }}>{error}</div>}

        <button className="btn-primary" type="submit" disabled={submitting || !token.trim()} style={{ justifyContent: 'center' }}>
          <Lock size={14} />
          {submitting ? '확인 중...' : '연결하기'}
        </button>
      </form>
    </div>
  );
}
