import { useEffect, useMemo, useRef, useState } from 'react';
import { Rocket, Slash, Sparkles, Terminal, Wrench, Zap } from 'lucide-react';
import type { SessionMode, SlashCommandDef } from '../../shared/types';
import { filterSlashCommands } from '../utils/slashCommands';

interface SlashCommandInputProps {
  multiline?: boolean;
  value: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
  disabled?: boolean;
  placeholder?: string;
  mode: SessionMode;
  commands: SlashCommandDef[];
  /** When true, Enter submits (single-line); when multiline, Ctrl+Enter submits */
  style?: React.CSSProperties;
}

const CATEGORY_META: Record<
  SlashCommandDef['category'],
  { label: string; cls: string }
> = {
  workflow: { label: '워크플로우', cls: 'slash-cat-workflow' },
  shell: { label: '쉘', cls: 'slash-cat-shell' },
  action: { label: '액션', cls: 'slash-cat-action' },
  skill: { label: '스킬', cls: 'slash-cat-skill' },
};

export function SlashCommandInput({
  multiline = false,
  value,
  onChange,
  onSubmit,
  disabled = false,
  placeholder,
  mode,
  commands,
  style,
}: SlashCommandInputProps) {
  const [manualOpen, setManualOpen] = useState(false);
  const [dismissedValue, setDismissedValue] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Detect active slash query at start of input (before first space)
  const leadingSlashMatch = value.match(/^(\/\S*)$/);
  const isTypingSlash = Boolean(leadingSlashMatch) && dismissedValue !== value;
  const popupOpen = !disabled && (manualOpen || isTypingSlash);

  const query = manualOpen && !leadingSlashMatch ? '' : (leadingSlashMatch?.[1] ?? '');

  const filtered = useMemo(
    () => filterSlashCommands(query, commands, mode),
    [query, commands, mode]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, manualOpen]);

  // Close manual popover on outside click
  useEffect(() => {
    if (!manualOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setManualOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [manualOpen]);

  const focusField = () => {
    setTimeout(() => {
      if (multiline) {
        textareaRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 0);
  };

  const applyCommand = (item: SlashCommandDef) => {
    const rest = value.startsWith('/')
      ? value.replace(/^\/\S*\s*/, '')
      : value;
    const nextVal = rest ? `${item.command} ${rest}` : `${item.command} `;
    onChange(nextVal);
    setManualOpen(false);
    setDismissedValue(null);
    focusField();
  };

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    if (popupOpen && filtered.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % filtered.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        applyCommand(filtered[Math.min(activeIndex, filtered.length - 1)]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setManualOpen(false);
        setDismissedValue(value);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const chosen = filtered[Math.min(activeIndex, filtered.length - 1)];
        // If user already typed the exact command (e.g. "/cycle" or "/settings"), let Enter submit!
        if (value.trim().toLowerCase() !== chosen.command.toLowerCase()) {
          e.preventDefault();
          applyCommand(chosen);
          return;
        }
        setManualOpen(false);
      }
    }

    if (multiline) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setManualOpen(false);
        onSubmit?.();
      }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      if (value.trim()) {
        e.preventDefault();
        setManualOpen(false);
        onSubmit?.();
      }
    }
  };

  const renderCategoryIcon = (item: SlashCommandDef) => {
    if (item.ultraBoost) return <Rocket size={12} color="#f2cc60" />;
    if (item.category === 'shell') return <Terminal size={12} color="#58a6ff" />;
    if (item.category === 'skill') return <Sparkles size={12} color="#d2b3ff" />;
    if (item.category === 'action') return <Zap size={12} color="#3fb950" />;
    return <Wrench size={12} color="#79c0ff" />;
  };

  return (
    <div ref={wrapRef} className={`slash-input-wrap ${multiline ? 'is-multiline' : ''}`}>
      {popupOpen && (
        <div className="slash-popup" role="listbox" aria-label="슬래시 명령어 목록">
          <div className="slash-popup-header">
            <span>
              <strong>/</strong> 슬래시 명령어 &amp; 로컬 스킬 ({filtered.length})
            </span>
            <span className="slash-popup-hint">↑↓ 이동 · Tab/Enter 선택 · Esc 닫기</span>
          </div>

          {filtered.length === 0 ? (
            <div className="slash-popup-empty">
              일치하는 명령어가 없습니다. 그대로 전송하면 CLI 원본 명령으로 전달됩니다.
            </div>
          ) : (
            <div className="slash-popup-list">
              {filtered.map((item, idx) => {
                const cat = CATEGORY_META[item.category];
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={`${item.command}-${item.source || ''}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`slash-popup-item ${isActive ? 'active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyCommand(item);
                    }}
                  >
                    <div className="slash-item-top">
                      <span className="slash-item-cmd">
                        {renderCategoryIcon(item)}
                        <code>{item.command}</code>
                        {item.argHint && <span className="slash-item-arg">{item.argHint}</span>}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {item.source && item.source !== 'builtin' && (
                          <span className="slash-source-tag">{item.source}</span>
                        )}
                        <span className={`slash-cat-badge ${cat.cls}`}>{cat.label}</span>
                      </span>
                    </div>
                    <div className="slash-item-desc">
                      <strong>{item.label}</strong> — {item.description}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className={`slash-trigger-btn ${popupOpen ? 'active' : ''}`}
        disabled={disabled}
        onClick={() => {
          setDismissedValue(null);
          setManualOpen((v) => !v);
          focusField();
        }}
        title="슬래시 명령어(/plan, /boost, /review, /ps, /cmd, 로컬 스킬 등) 목록 열기"
      >
        <Slash size={13} />
      </button>

      {multiline ? (
        <textarea
          ref={textareaRef}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => {
            setDismissedValue(null);
            onChange(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          style={style}
        />
      ) : (
        <input
          ref={inputRef}
          type="text"
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => {
            setDismissedValue(null);
            onChange(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          style={style}
        />
      )}
    </div>
  );
}
