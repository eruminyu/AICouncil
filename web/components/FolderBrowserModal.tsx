import { useEffect, useState } from 'react';
import { ArrowUp, Folder, GitBranch, Home, HardDrive, Monitor, X } from 'lucide-react';
import type { BrowseDirResult } from '../../shared/types';
import { api } from '../api';

interface FolderBrowserModalProps {
  initialPath?: string;
  title?: string;
  allowNativePicker?: boolean;
  onSelect: (selectedPath: string) => void;
  onUseNativePicker?: () => void;
  onClose: () => void;
}

export function FolderBrowserModal({
  initialPath,
  title = '서버 폴더 선택',
  allowNativePicker,
  onSelect,
  onUseNativePicker,
  onClose,
}: FolderBrowserModalProps) {
  const [data, setData] = useState<BrowseDirResult | null>(null);
  const [pathInput, setPathInput] = useState(initialPath || '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDir = async (target?: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.browseDir(target);
      setData(res);
      setPathInput(res.isRoot ? '' : res.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDir(initialPath);
  }, [initialPath]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Folder size={17} color="#58a6ff" />
            <h3 style={{ margin: 0 }}>{title}</h3>
            {data && (
              <span className="badge badge-blue">
                {data.platform === 'win32' ? 'Windows' : data.platform === 'linux' ? 'Linux' : data.platform}
              </span>
            )}
          </div>
          <button className="btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn-sm"
              disabled={!data?.parentPath}
              onClick={() => data?.parentPath && void loadDir(data.parentPath)}
              title="상위 폴더"
            >
              <ArrowUp size={14} />
            </button>
            <button
              className="btn-sm"
              disabled={!data?.homePath}
              onClick={() => data?.homePath && void loadDir(data.homePath)}
              title="홈 폴더"
            >
              <Home size={14} />
            </button>
            {data?.platform === 'win32' && (
              <button
                className="btn-sm"
                onClick={() => void loadDir('__ROOT__')}
                title="드라이브 목록"
              >
                <HardDrive size={14} />
              </button>
            )}
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pathInput.trim()) {
                  void loadDir(pathInput.trim());
                }
              }}
              placeholder="경로 입력 후 Enter (예: C:\Project 또는 /home/user/projects)"
              style={{ flex: 1, fontSize: 13 }}
            />
            <button className="btn-sm" onClick={() => void loadDir(pathInput.trim() || undefined)}>
              이동
            </button>
          </div>

          {error && (
            <div style={{ color: '#ff8a84', fontSize: 12.5, padding: '6px 10px', background: 'rgba(248,81,73,0.12)', borderRadius: 6 }}>
              {error}
            </div>
          )}

          <div
            style={{
              height: 310,
              overflowY: 'auto',
              border: '1px solid var(--border)',
              borderRadius: 8,
              background: 'var(--bg-input)',
              padding: 6,
            }}
          >
            {loading ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
                폴더 목록을 불러오는 중...
              </div>
            ) : !data || data.entries.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
                하위 폴더가 없습니다.
              </div>
            ) : (
              data.entries.map((entry) => (
                <div
                  key={entry.path}
                  className="folder-browse-row"
                  onClick={() => void loadDir(entry.path)}
                  onDoubleClick={() => onSelect(entry.path)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {data.isRoot ? (
                      <HardDrive size={15} color="#58a6ff" />
                    ) : (
                      <Folder size={15} color="#8cc5ff" />
                    )}
                    <span className="tree-name">{entry.name}</span>
                    {entry.isGitRepo && (
                      <span className="badge badge-git" style={{ fontSize: 10 }}>
                        <GitBranch size={10} /> Git
                      </span>
                    )}
                  </div>
                  <button
                    className="btn-sm btn-ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(entry.path);
                    }}
                  >
                    선택
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <div>
            {allowNativePicker && onUseNativePicker && (
              <button
                className="btn-sm"
                onClick={() => {
                  onClose();
                  onUseNativePicker();
                }}
              >
                <Monitor size={13} />
                Windows 기본 탐색기 열기
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={onClose}>취소</button>
            <button
              className="btn-primary"
              disabled={!data || data.isRoot}
              onClick={() => data && !data.isRoot && onSelect(data.currentPath)}
            >
              현재 폴더 열기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
