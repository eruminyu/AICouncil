import type { DiffFileSummary } from '../../shared/types';

interface DiffViewerProps {
  files: DiffFileSummary[];
  diffText: string;
}

export function DiffViewer({ files, diffText }: DiffViewerProps) {
  if (files.length === 0 && !diffText.trim()) {
    return (
      <div className="empty-box">
        감지된 파일 변경 사항이 없습니다.
      </div>
    );
  }

  const lines = diffText.split(/\r?\n/);

  return (
    <div className="diff-container">
      {files.length > 0 && (
        <div className="diff-file-list">
          {files.map((f) => (
            <div key={f.path} className="diff-file-chip">
              <span className={`diff-status diff-status-${f.status}`}>
                {f.status === 'added' ? 'A' : f.status === 'deleted' ? 'D' : 'M'}
              </span>
              <span className="diff-file-path">{f.path}</span>
              <span className="diff-stat-add">+{f.additions}</span>
              <span className="diff-stat-del">-{f.deletions}</span>
            </div>
          ))}
        </div>
      )}

      {diffText.trim() && (
        <pre className="diff-code">
          {lines.map((line, i) => {
            let cls = 'diff-line';
            if (line.startsWith('diff --git') || line.startsWith('---') || line.startsWith('+++')) {
              cls += ' diff-header';
            } else if (line.startsWith('@@')) {
              cls += ' diff-hunk';
            } else if (line.startsWith('+')) {
              cls += ' diff-add';
            } else if (line.startsWith('-')) {
              cls += ' diff-del';
            }
            return (
              <div key={i} className={cls}>
                {line || ' '}
              </div>
            );
          })}
        </pre>
      )}
    </div>
  );
}
