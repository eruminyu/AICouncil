import { useState } from 'react';
import {
  Plus,
  Trash2,
  ChevronRight,
  ChevronDown,
  FileText,
  Folder,
  RefreshCw,
  CheckCircle2,
  Circle,
  AlertOctagon,
  Loader2,
  Pin,
} from 'lucide-react';
import { COUNCIL_PHASE_LABEL } from '../../shared/councilLabels';
import type { FileNode, SessionMode, SessionState, SessionSummary, TaskItem } from '../../shared/types';

const MODE_LABEL: Record<SessionMode, string> = {
  relay: '릴레이',
  council: '회의',
  debate: '예전 토론',
  build: '제작',
};

interface SidebarProps {
  sessions: SessionSummary[];
  activeSession: SessionState | null;
  tree: FileNode[];
  onCreateSession: () => void;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onTogglePin: (relPath: string) => void;
  onClearPins: () => void;
  onRefreshTree: () => void;
  onSelectTaskToRun: (task: TaskItem) => void;
}

function FileTreeItem({
  node,
  depth,
  pinnedSet,
  filter,
  onTogglePin,
}: {
  node: FileNode;
  depth: number;
  pinnedSet: Set<string>;
  filter: string;
  onTogglePin: (p: string) => void;
}) {
  const [open, setOpen] = useState(depth < 1);

  if (node.type === 'dir') {
    const children = node.children ?? [];
    const matchingChildren = filter
      ? children.filter((c) => matchesFilter(c, filter))
      : children;
    if (filter && matchingChildren.length === 0) return null;

    const expanded = filter ? true : open;
    return (
      <div>
        <div
          className="tree-row"
          style={{ paddingLeft: depth * 12 + 4, cursor: 'pointer' }}
          onClick={() => setOpen((v) => !v)}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Folder size={13} color="#8b98ab" />
          <span className="tree-name">{node.name}</span>
        </div>
        {expanded &&
          matchingChildren.map((child) => (
            <FileTreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              pinnedSet={pinnedSet}
              filter={filter}
              onTogglePin={onTogglePin}
            />
          ))}
      </div>
    );
  }

  if (filter && !node.path.toLowerCase().includes(filter)) {
    return null;
  }

  const checked = pinnedSet.has(node.path);
  return (
    <label
      className="tree-row"
      style={{ paddingLeft: depth * 12 + 18, cursor: 'pointer' }}
      title={node.path}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => onTogglePin(node.path)}
      />
      <FileText size={13} color={checked ? '#58a6ff' : '#627084'} />
      <span className="tree-name" style={{ color: checked ? '#fff' : undefined }}>
        {node.name}
      </span>
    </label>
  );
}

function matchesFilter(node: FileNode, filter: string): boolean {
  if (node.path.toLowerCase().includes(filter)) return true;
  if (node.children) {
    return node.children.some((c) => matchesFilter(c, filter));
  }
  return false;
}

export function Sidebar({
  sessions,
  activeSession,
  tree,
  onCreateSession,
  onSelectSession,
  onDeleteSession,
  onTogglePin,
  onClearPins,
  onRefreshTree,
  onSelectTaskToRun,
}: SidebarProps) {
  const [treeFilter, setTreeFilter] = useState('');
  const pinnedSet = new Set(activeSession?.pinnedFiles ?? []);

  return (
    <aside className="sidebar">
      {/* Sessions List */}
      <div className="sidebar-section" style={{ maxHeight: '34%' }}>
        <div className="sidebar-section-header">
          <span>세션 ({sessions.length})</span>
          <button className="btn-sm btn-primary" onClick={onCreateSession}>
            <Plus size={12} />새 세션
          </button>
        </div>
        <div className="sidebar-scroll">
          {sessions.length === 0 ? (
            <div className="muted-italic" style={{ padding: 10, fontSize: 12 }}>
              아직 세션이 없습니다. 새 세션을 시작해 보세요.
            </div>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className={`session-item ${activeSession?.id === s.id ? 'active' : ''}`}
                onClick={() => onSelectSession(s.id)}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="session-item-title">{s.title}</div>
                  <div className="session-item-meta">
                    <span>{MODE_LABEL[s.mode]}</span>
                    {s.mode === 'council' ? (
                      s.councilPhase && <span>· {COUNCIL_PHASE_LABEL[s.councilPhase]}</span>
                    ) : (
                      <span>
                        · 턴 {s.mode === 'relay' ? (s.relayTurnCount ?? 0) : s.turnCount}
                      </span>
                    )}
                    {s.tasksTotal > 0 && (
                      <span>
                        · 태스크 {s.tasksDone}/{s.tasksTotal}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  className="btn-ghost btn-sm"
                  title="세션 삭제"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm(`세션 "${s.title}"을 삭제할까요?`)) {
                      onDeleteSession(s.id);
                    }
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Mode 2: Tasks Checklist (shown when in build mode or when tasks exist) */}
      {activeSession && (activeSession.mode === 'build' || activeSession.tasks.length > 0) && (
        <div className="sidebar-section" style={{ maxHeight: '32%' }}>
          <div className="sidebar-section-header">
            <span>
              태스크 ({activeSession.tasks.filter((t) => t.completed).length}/
              {activeSession.tasks.length})
            </span>
          </div>
          <div className="sidebar-scroll">
            {activeSession.tasks.length === 0 ? (
              <div className="muted-italic" style={{ padding: 8, fontSize: 12 }}>
                회의 결론의 수정 목록을 TASKS로 내보내거나 직접 작성하세요.
              </div>
            ) : (
              activeSession.tasks.map((task) => {
                const isActive = activeSession.activeTaskId === task.id;
                const isRunning = activeSession.runStatus === 'running';
                return (
                  <div
                    key={task.id}
                    className={`task-row ${isActive ? 'active' : ''} ${task.status}`}
                    onClick={() => {
                      if (!isRunning) onSelectTaskToRun(task);
                    }}
                    title={
                      isRunning
                        ? '작업 진행 중'
                        : `클릭하면 [${task.id}] 태스크만 실행합니다`
                    }
                  >
                    <div style={{ marginTop: 2 }}>
                      {task.completed ? (
                        <CheckCircle2 size={14} color="#3fb950" />
                      ) : task.status === 'blocked' ? (
                        <AlertOctagon size={14} color="#f85149" />
                      ) : task.status === 'working' ||
                        task.status === 'reviewing' ||
                        task.status === 'revising' ? (
                        <Loader2 size={14} color="#58a6ff" className="spin" />
                      ) : (
                        <Circle size={14} color="#627084" />
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                        [{task.id}] {task.title}
                      </div>
                      {task.doneCriteria && (
                        <div style={{ fontSize: 11, color: '#8b98ab', marginTop: 2 }}>
                          기준: {task.doneCriteria}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Pinned Context Files */}
      <div className="sidebar-section grow">
        <div className="sidebar-section-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Pin size={12} />
            참고 파일 ({activeSession?.pinnedFiles.length ?? 0})
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            {(activeSession?.pinnedFiles.length ?? 0) > 0 && (
              <button className="btn-ghost btn-sm" onClick={onClearPins} title="핀 모두 해제">
                해제
              </button>
            )}
            <button className="btn-ghost btn-sm" onClick={onRefreshTree} title="파일 목록 새로고침">
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
        <div style={{ padding: '6px 8px 2px' }}>
          <input
            type="text"
            placeholder="파일 필터 (예: .md, src)"
            value={treeFilter}
            onChange={(e) => setTreeFilter(e.target.value)}
            style={{ width: '100%', padding: '5px 8px', fontSize: 12 }}
          />
        </div>
        <div className="sidebar-scroll">
          {tree.map((node) => (
            <FileTreeItem
              key={node.path}
              node={node}
              depth={0}
              pinnedSet={pinnedSet}
              filter={treeFilter.trim().toLowerCase()}
              onTogglePin={onTogglePin}
            />
          ))}
        </div>
      </div>
    </aside>
  );
}
