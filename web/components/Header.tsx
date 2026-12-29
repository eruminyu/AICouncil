import {
  BarChart3,
  FolderOpen,
  GitBranch,
  FolderClosed,
  Globe,
  MessageSquare,
  Hammer,
  Repeat,
  Shield,
  Zap,
  Settings,
  Scale,
  Terminal,
} from 'lucide-react';
import type {
  AgentHealth,
  AutomationMode,
  ProjectInfo,
  RemoteAccessInfo,
  SessionMode,
  UsageSnapshot,
} from '../../shared/types';
import { formatTokens } from '../utils/usageFormat';

interface HeaderProps {
  project: ProjectInfo | null;
  recentProjects: string[];
  mode: SessionMode;
  automationMode: AutomationMode;
  agents: AgentHealth[];
  hasSession: boolean;
  remoteInfo: RemoteAccessInfo | null;
  usageSnapshot: UsageSnapshot | null;
  consoleOpen: boolean;
  onSelectCouncilMode: (mode: SessionMode) => void;
  onPickFolder: () => void;
  onOpenProject: (path: string) => void;
  onToggleAutomation: () => void;
  onToggleConsole: () => void;
  onOpenUsage: () => void;
  onOpenRemoteAccess: () => void;
  onOpenSettings: () => void;
}

export function Header({
  project,
  recentProjects,
  mode,
  automationMode,
  agents,
  hasSession,
  remoteInfo,
  usageSnapshot,
  consoleOpen,
  onSelectCouncilMode,
  onPickFolder,
  onOpenProject,
  onToggleAutomation,
  onToggleConsole,
  onOpenUsage,
  onOpenRemoteAccess,
  onOpenSettings,
}: HeaderProps) {
  const isSemiAuto = automationMode === 'semi-auto';
  const isWin = remoteInfo?.platform === 'win32';
  const activeRunTokens = (usageSnapshot?.activeRuns ?? []).reduce(
    (sum, r) => sum + (r.usage?.totalTokens || 0),
    0
  );
  const todayTokens = (usageSnapshot?.today.totalTokens ?? 0) + activeRunTokens;
  const hasActiveRun = (usageSnapshot?.activeRuns.length ?? 0) > 0;
  const hasRateLimitAlert = (usageSnapshot?.rateLimitAlerts.length ?? 0) > 0;
  const osTag =
    remoteInfo?.platform === 'win32'
      ? 'Win'
      : remoteInfo?.platform === 'linux'
        ? 'Linux'
        : remoteInfo?.platform === 'darwin'
          ? 'macOS'
          : '';

  return (
    <header className="top-header">
      <div className="header-left">
        <div className="brand-mark">
          <Scale size={18} color="#58a6ff" />
          <span>AICouncil</span>
        </div>

        <button onClick={onPickFolder} title="프로젝트 폴더 찾아보기 (Windows / Linux / 원격 호환)">
          <FolderOpen size={15} />
          <span>폴더 선택</span>
        </button>

        {recentProjects.length > 0 && (
          <select
            value={project?.rootPath ?? ''}
            onChange={(e) => {
              if (e.target.value) onOpenProject(e.target.value);
            }}
            style={{ maxWidth: 200, padding: '5px 8px', fontSize: 12.5 }}
            title="최근 프로젝트 폴더"
          >
            <option value="" disabled>
              최근 프로젝트...
            </option>
            {recentProjects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        )}

        {project && (
          <span
            className={`badge ${project.isGitRepo ? 'badge-git' : 'badge-local'}`}
            title={
              project.isGitRepo
                ? 'Git 저장소 감지됨 (증분 스냅샷 Diff & 롤백 지원)'
                : '비-Git 로컬 문서 폴더 (자동 스냅샷 Diff & 롤백 지원)'
            }
          >
            {project.isGitRepo ? (
              <>
                <GitBranch size={12} />
                Git{project.gitBranch ? ` (${project.gitBranch})` : ''}
              </>
            ) : (
              <>
                <FolderClosed size={12} />
                Local Docs
              </>
            )}
          </span>
        )}
      </div>

      <div className="header-center">
        <div className="mode-tabs">
          <button
            className={`mode-tab ${mode === 'relay' ? 'active' : ''}`}
            onClick={() => onSelectCouncilMode('relay')}
            title="자유 커스텀 파이프라인 기반 멀티 AI 핸드오프 & 코드 인수인계 스튜디오"
          >
            <Repeat size={14} />
            핸드오프 · 릴레이
          </button>

          <button
            className={`mode-tab ${mode === 'council' || mode === 'debate' ? 'active' : ''}`}
            onClick={() => onSelectCouncilMode('council')}
            title="사회자 AI가 진행하는 회의로 문서를 점검하거나 선택지를 비교합니다"
          >
            <MessageSquare size={14} />
            회의
          </button>

          <button
            className={`mode-tab ${mode === 'build' ? 'active' : ''}`}
            onClick={() => onSelectCouncilMode('build')}
          >
            <Hammer size={14} />
            제작 · 검수
          </button>
        </div>

        {hasSession && mode !== 'relay' && (
          <div
            className={`auto-switch ${automationMode}`}
            onClick={onToggleAutomation}
            role="switch"
            aria-checked={isSemiAuto}
            title={
              isSemiAuto
                ? '제작 · 검수 탭에만 적용됩니다. 지금은 반자동 모드: 검수에서 나온 가벼운 지적은 정해 둔 횟수까지 자동으로 고칩니다. (클릭하면 안전 모드로 전환)'
                : '제작 · 검수 탭에만 적용됩니다. 지금은 안전 모드: 태스크 검수가 끝날 때마다 멈추고 승인을 기다립니다. (클릭하면 반자동 모드로 전환)'
            }
          >
            <span className="switch-label">
              {isSemiAuto ? <Zap size={13} color="#58a6ff" /> : <Shield size={13} color="#3fb950" />}
              {isSemiAuto ? '반자동 ON' : '안전 모드'}
            </span>
            <div className="switch-track">
              <div className="switch-thumb" />
            </div>
          </div>
        )}
      </div>

      <div className="header-right">
        {agents
          .filter((a) => a.enabled)
          .map((a) => (
            <span
              key={a.id}
              className="agent-chip"
              title={
                a.installed
                  ? `${a.name} · 모델: ${a.model || '기본값'} · effort: ${a.effort || '기본값'}\n${a.binaryPath}`
                  : `${a.name} 미설치`
              }
            >
              <span className={`dot ${a.installed ? 'ok' : 'warn'}`} />
              <span>{a.id.toUpperCase()}</span>
            </span>
          ))}

        <button
          onClick={onOpenUsage}
          title={
            hasRateLimitAlert
              ? '모델별 실시간 사용량 (최근 한도 도달 경고 있음 — 클릭하여 상세 보기)'
              : hasActiveRun
                ? '실시간 실행 중 — 클릭하여 모델별 토큰·비용 대시보드 보기'
                : '모델별 실시간 사용량 대시보드 열기 (/usage)'
          }
        >
          {hasRateLimitAlert ? (
            <span className="dot warn" />
          ) : hasActiveRun ? (
            <span className="usage-pulse-dot" style={{ background: '#58a6ff' }} />
          ) : null}
          <BarChart3 size={14} color={hasRateLimitAlert ? '#f85149' : '#79c0ff'} />
          <span>
            사용량{todayTokens > 0 ? ` · ${formatTokens(todayTokens)}` : ''}
          </span>
        </button>

        <button
          className={consoleOpen ? 'btn-primary' : undefined}
          onClick={onToggleConsole}
          title={
            isWin
              ? '현재 화면 하단에서 PowerShell / CMD 콘솔 열기·닫기 (단축키: Ctrl+`)'
              : '현재 화면 하단에서 bash / sh 콘솔 열기·닫기 (단축키: Ctrl+`)'
          }
        >
          <Terminal size={14} />
          <span>{isWin ? 'PowerShell / CMD' : '쉘 콘솔'}</span>
        </button>

        <button
          onClick={onOpenRemoteAccess}
          title={
            remoteInfo?.tailscaleBound
              ? `Tailscale 원격 활성 (${remoteInfo.tailscale.selfDnsName || remoteInfo.tailscaleBindIp}:${remoteInfo.port}) — 클릭하여 주소·토큰·기기 목록 보기`
              : 'Tailscale 원격 접속 설정 및 기기 목록 보기'
          }
        >
          <span
            className={`dot ${remoteInfo?.tailscaleBound ? 'ok' : ''}`}
            style={remoteInfo?.tailscaleBound ? undefined : { background: '#627084' }}
          />
          <Globe size={14} />
          <span>
            {remoteInfo?.remoteMode === 'tailscale'
              ? `Tailscale${osTag ? ` (${osTag})` : ''}`
              : osTag
                ? `원격 (${osTag})`
                : '원격 접속'}
          </span>
        </button>

        <button onClick={onOpenSettings} title="에이전트, 모델, 역할 프리셋 설정">
          <Settings size={15} />
          <span>설정</span>
        </button>
      </div>
    </header>
  );
}
