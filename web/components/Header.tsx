import {
  FolderOpen,
  GitBranch,
  FolderClosed,
  MessageSquare,
  Hammer,
  Shield,
  Zap,
  Settings,
  Scale,
} from 'lucide-react';
import type {
  AgentHealth,
  AutomationMode,
  ProjectInfo,
  SessionMode,
} from '../../shared/types';

interface HeaderProps {
  project: ProjectInfo | null;
  recentProjects: string[];
  mode: SessionMode;
  automationMode: AutomationMode;
  agents: AgentHealth[];
  hasSession: boolean;
  onPickFolder: () => void;
  onOpenProject: (path: string) => void;
  onChangeMode: (mode: SessionMode) => void;
  onToggleAutomation: () => void;
  onOpenSettings: () => void;
}

export function Header({
  project,
  recentProjects,
  mode,
  automationMode,
  agents,
  hasSession,
  onPickFolder,
  onOpenProject,
  onChangeMode,
  onToggleAutomation,
  onOpenSettings,
}: HeaderProps) {
  const isSemiAuto = automationMode === 'semi-auto';

  return (
    <header className="top-header">
      <div className="header-left">
        <div className="brand-mark">
          <Scale size={18} color="#58a6ff" />
          <span>AICouncil</span>
        </div>

        <button onClick={onPickFolder} title="Windows 폴더 탐색기로 프로젝트 열기">
          <FolderOpen size={15} />
          <span>폴더 선택</span>
        </button>

        {recentProjects.length > 0 && (
          <select
            value={project?.rootPath ?? ''}
            onChange={(e) => {
              if (e.target.value) onOpenProject(e.target.value);
            }}
            style={{ maxWidth: 220, padding: '5px 8px', fontSize: 12.5 }}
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
                ? 'Git 저장소 감지됨 (증분 스냅샷 + Git 상태 지원)'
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
        {hasSession && (
          <>
            <div className="mode-tabs">
              <button
                className={`mode-tab ${mode === 'debate' ? 'active' : ''}`}
                onClick={() => onChangeMode('debate')}
              >
                <MessageSquare size={14} />
                기획 · 토론
              </button>
              <button
                className={`mode-tab ${mode === 'build' ? 'active' : ''}`}
                onClick={() => onChangeMode('build')}
              >
                <Hammer size={14} />
                제작 · 검수
              </button>
            </div>

            <div
              className={`auto-switch ${automationMode}`}
              onClick={onToggleAutomation}
              role="switch"
              aria-checked={isSemiAuto}
              title={
                isSemiAuto
                  ? '반자동 모드(ON): 토론 2라운드 자동 진행 / 검수 경미한 지적 최대 2회 자동 수정 후 보고 (클릭하여 안전 모드로 전환)'
                  : '안전 모드(OFF): 토론 1라운드마다, 태스크 검수마다 멈추고 사용자 승인 대기 (클릭하여 반자동 모드로 전환)'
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
          </>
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
              {a.model && (
                <span style={{ color: '#8b98ab', fontSize: 11, maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {a.model}
                </span>
              )}
            </span>
          ))}

        <button onClick={onOpenSettings} title="에이전트(Codex 토글), 모델, 역할 프리셋 설정">
          <Settings size={15} />
          <span>설정</span>
        </button>
      </div>
    </header>
  );
}
