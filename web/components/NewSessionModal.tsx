import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { SessionMode } from '../../shared/types';

// 브라우저의 prompt() 창을 쓰지 않는 이유: Electron(단독 앱)과 Orca 내장 브라우저는 prompt()를 지원하지 않아
// 버튼을 눌러도 아무 일도 일어나지 않는다. 어디서 열어도 같게 동작하도록 앱 안에서 직접 묻는다.

type NewSessionMode = Exclude<SessionMode, 'debate'>;

const MODES: Array<{ mode: NewSessionMode; label: string; hint: string; defaultTitle: string }> = [
  {
    mode: 'relay',
    label: '핸드오프 · 릴레이',
    hint: '정해 둔 순서대로 AI가 작업을 이어받습니다.',
    defaultTitle: '새 핸드오프 세션',
  },
  {
    mode: 'council',
    label: '회의',
    hint: '사회자 AI가 진행합니다. 문서를 점검하거나 선택지를 비교할 때 씁니다.',
    defaultTitle: '새 회의',
  },
  {
    mode: 'build',
    label: '제작 · 검수',
    hint: '태스크 목록을 하나씩 만들고 검수합니다.',
    defaultTitle: '새 제작 세션',
  },
];

interface NewSessionModalProps {
  /** 지금 보고 있던 탭. 같은 종류의 세션을 이어서 만드는 경우가 많아 처음 선택으로 둔다. */
  initialMode: SessionMode;
  onCreate: (title: string, mode: NewSessionMode) => Promise<void>;
  onClose: () => void;
}

export function NewSessionModal({ initialMode, onCreate, onClose }: NewSessionModalProps) {
  const [mode, setMode] = useState<NewSessionMode>(initialMode === 'debate' ? 'council' : initialMode);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const current = MODES.find((item) => item.mode === mode) ?? MODES[0];

  const submit = async () => {
    if (creating) return;
    setCreating(true);
    try {
      // 제목을 비워 두면 종류에 맞는 기본 이름을 쓴다. 이름은 나중에도 구분만 되면 충분하다.
      await onCreate(title.trim() || current.defaultTitle, mode);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-box"
        style={{ maxWidth: 480 }}
        role="dialog"
        aria-modal="true"
        aria-label="새 세션"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>새 세션</h3>
          <button type="button" className="btn-ghost btn-sm" aria-label="닫기" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <span className="field-label">무엇을 할까요?</span>
            <div className="mode-tabs" role="radiogroup" aria-label="세션 종류">
              {MODES.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  role="radio"
                  aria-checked={item.mode === mode}
                  className={`mode-tab ${item.mode === mode ? 'active' : ''}`}
                  onClick={() => setMode(item.mode)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>{current.hint}</p>
          </div>

          <div>
            <label className="field-label" htmlFor="new-session-title">
              세션 제목
            </label>
            <input
              id="new-session-title"
              type="text"
              autoFocus
              style={{ width: '100%' }}
              placeholder={current.defaultTitle}
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                // 한글 조합 중의 Enter는 글자를 확정하는 키라서 만들기로 받지 않는다.
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit();
              }}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn-primary" disabled={creating} onClick={() => void submit()}>
            <Plus size={15} />
            만들기
          </button>
        </div>
      </div>
    </div>
  );
}
