import { useState } from 'react';
import { X, Save, Hammer } from 'lucide-react';

interface SpecEditorModalProps {
  specMarkdown: string;
  tasksMarkdown: string;
  onSave: (specMarkdown: string, tasksMarkdown: string, switchToBuild: boolean) => void;
  onClose: () => void;
}

export function SpecEditorModal({
  specMarkdown,
  tasksMarkdown,
  onSave,
  onClose,
}: SpecEditorModalProps) {
  const [spec, setSpec] = useState(
    specMarkdown || '# 기획서 (SPEC)\n\n## 1. 목표\n\n## 2. 핵심 요구사항\n'
  );
  const [tasks, setTasks] = useState(
    tasksMarkdown ||
      '# Tasks\n\n- [ ] [T1] 첫 번째 작업 단위 | 완료기준: 핵심 기능 동작 및 검증\n- [ ] [T2] 두 번째 작업 단위 | 완료기준: SPEC 요구사항 충족\n'
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>SPEC.md &amp; TASKS.md 편집기</span>
          <button className="btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontWeight: 600, fontSize: 13 }}>SPEC.md (기준 기획서)</label>
              <textarea
                value={spec}
                onChange={(e) => setSpec(e.target.value)}
                style={{ minHeight: 380, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontWeight: 600, fontSize: 13 }}>
                TASKS.md (체크리스트 — 항목 1개 완료마다 자동 검수)
              </label>
              <textarea
                value={tasks}
                onChange={(e) => setTasks(e.target.value)}
                style={{ minHeight: 380, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <div style={{ fontSize: 11.5, color: '#8b98ab' }}>
                형식: <code>- [ ] [T1] 작업 제목 | 완료기준: 검증 기준</code>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button onClick={onClose}>취소</button>
          <button onClick={() => onSave(spec, tasks, false)}>
            <Save size={14} />
            저장만 하기
          </button>
          <button className="btn-primary" onClick={() => onSave(spec, tasks, true)}>
            <Hammer size={14} />
            저장 후 제작 · 검수 모드로 이동
          </button>
        </div>
      </div>
    </div>
  );
}
