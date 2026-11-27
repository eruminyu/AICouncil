import { useEffect, useState } from 'react';
import { X, RefreshCw, Save, Plus, Trash2 } from 'lucide-react';
import type {
  AgentHealth,
  AgentId,
  AgentModelsMap,
  AppConfig,
  ModelOption,
  RolePreset,
} from '../../shared/types';
import { api } from '../api';

interface SettingsModalProps {
  config: AppConfig;
  agents: AgentHealth[];
  initialModelsMap: AgentModelsMap;
  onSaveConfig: (next: AppConfig, silent?: boolean) => Promise<void>;
  onRefreshHealth: () => Promise<AgentModelsMap | null>;
  onClose: () => void;
}

const CUSTOM_SENTINEL = '__custom__';

const DEFAULT_EFFORTS_BY_AGENT: Record<AgentId, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  agy: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
};

const DEFAULT_MODEL_LABEL: Record<AgentId, string> = {
  claude: '(Claude Code CLI 기본 모델)',
  agy: '(AGY CLI 기본 모델)',
  codex: '(Codex CLI 기본 모델)',
};

function groupOptions(options: ModelOption[]): Array<[string | null, ModelOption[]]> {
  const map = new Map<string | null, ModelOption[]>();
  for (const opt of options) {
    const key = opt.group ?? null;
    const list = map.get(key) ?? [];
    list.push(opt);
    map.set(key, list);
  }
  return Array.from(map.entries());
}

export function SettingsModal({
  config,
  agents,
  initialModelsMap,
  onSaveConfig,
  onRefreshHealth,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppConfig>(() => structuredClone(config));
  const [modelsMap, setModelsMap] = useState<AgentModelsMap>(initialModelsMap);
  const [customMode, setCustomMode] = useState<Record<AgentId, boolean>>(() => ({
    claude:
      Boolean(config.agents.claude.model) &&
      initialModelsMap.claude.length > 0 &&
      !initialModelsMap.claude.some((m) => m.id === config.agents.claude.model),
    agy:
      Boolean(config.agents.agy.model) &&
      initialModelsMap.agy.length > 0 &&
      !initialModelsMap.agy.some((m) => m.id === config.agents.agy.model),
    codex:
      Boolean(config.agents.codex.model) &&
      initialModelsMap.codex.length > 0 &&
      !initialModelsMap.codex.some((m) => m.id === config.agents.codex.model),
  }));
  const [loadingModels, setLoadingModels] = useState(
    initialModelsMap.claude.length === 0 && initialModelsMap.agy.length === 0
  );
  const [saveBadge, setSaveBadge] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<'agents' | 'presets'>('agents');

  const syncModels = (nextModels: AgentModelsMap, currentDraft: AppConfig) => {
    setModelsMap(nextModels);
    setCustomMode({
      claude:
        Boolean(currentDraft.agents.claude.model) &&
        nextModels.claude.length > 0 &&
        !nextModels.claude.some((m) => m.id === currentDraft.agents.claude.model),
      agy:
        Boolean(currentDraft.agents.agy.model) &&
        nextModels.agy.length > 0 &&
        !nextModels.agy.some((m) => m.id === currentDraft.agents.agy.model),
      codex:
        Boolean(currentDraft.agents.codex.model) &&
        nextModels.codex.length > 0 &&
        !nextModels.codex.some((m) => m.id === currentDraft.agents.codex.model),
    });
  };

  const fetchModels = async (refresh = false) => {
    setLoadingModels(true);
    try {
      const res = await api.getAllModels(refresh);
      syncModels(res.models, draft);
    } catch {
      // keep existing state
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (
      initialModelsMap.claude.length === 0 ||
      initialModelsMap.agy.length === 0 ||
      initialModelsMap.codex.length === 0
    ) {
      void fetchModels(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const healthById = new Map(agents.map((a) => [a.id, a]));

  const updateAgent = (id: AgentId, patch: Partial<AppConfig['agents'][AgentId]>) => {
    setDraft((prev) => {
      const next: AppConfig = {
        ...prev,
        agents: {
          ...prev.agents,
          [id]: { ...prev.agents[id], ...patch },
        },
      };
      // Auto-persist immediately so changing model/effort/toggle is NEVER lost!
      setSaveBadge('saving');
      void onSaveConfig(next, true)
        .then(() => setSaveBadge('saved'))
        .catch(() => setSaveBadge('idle'));
      return next;
    });
  };

  const updatePreset = (idx: number, patch: Partial<RolePreset>) => {
    setDraft((prev) => {
      const next = [...prev.rolePresets];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, rolePresets: next };
    });
  };

  const addPreset = () => {
    setDraft((prev) => ({
      ...prev,
      rolePresets: [
        ...prev.rolePresets,
        {
          id: `custom-${Date.now()}`,
          name: '새 역할 프리셋',
          description: '사용자 정의 역할 조합',
          proposerLabel: '초안 작성자',
          proposerPrompt: '실행 가능한 구체적인 초안을 작성하세요.',
          criticLabel: '레드팀 비평가',
          criticPrompt: '치명적 허점, 숨은 가정, 단순화 기회, 대안을 구조화해 반박하세요.',
          workerPrompt: '지정된 태스크 1개만 정확히 구현하세요.',
          reviewerPrompt: 'SPEC 대비 변경분을 엄격히 검수하세요.',
        },
      ],
    }));
  };

  const handleRefreshAll = async () => {
    setLoadingModels(true);
    try {
      const refreshed = await onRefreshHealth();
      if (refreshed) {
        syncModels(refreshed, draft);
      } else {
        await fetchModels(true);
      }
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>AICouncil 설정</span>
            <div className="mode-tabs">
              <button
                className={`mode-tab ${tab === 'agents' ? 'active' : ''}`}
                onClick={() => setTab('agents')}
              >
                CLI 에이전트
              </button>
              <button
                className={`mode-tab ${tab === 'presets' ? 'active' : ''}`}
                onClick={() => setTab('presets')}
              >
                역할 프리셋 ({draft.rolePresets.length})
              </button>
            </div>
            {saveBadge === 'saving' && <span className="badge badge-blue">저장 중...</span>}
            {saveBadge === 'saved' && <span className="badge badge-git">자동 저장됨 ✓</span>}
          </div>
          <button className="btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {tab === 'agents' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: '#8b98ab' }}>
                  기본은 <strong>Claude Code CLI + AGY CLI</strong> 2인 체제입니다.{' '}
                  <strong>Codex CLI</strong>는 크레딧이 남았을 때만 ON으로 켜고, 다 쓰면 OFF로 끌 수 있습니다.
                </span>
                <button className="btn-sm" disabled={loadingModels} onClick={handleRefreshAll}>
                  <RefreshCw size={13} className={loadingModels ? 'spin' : undefined} />
                  CLI · 모델 새로고침
                </button>
              </div>

              {(['claude', 'agy', 'codex'] as AgentId[]).map((id) => {
                const cfg = draft.agents[id];
                const health = healthById.get(id);
                const options = modelsMap[id] ?? [];
                const grouped = groupOptions(options);
                const isCustom = customMode[id];
                const selectedOpt = options.find((o) => o.id === cfg.model);
                const efforts = selectedOpt?.efforts ?? DEFAULT_EFFORTS_BY_AGENT[id];
                const agyHasEmbeddedEffort =
                  id === 'agy' && /-(low|medium|high|xhigh|max)$/i.test(cfg.model.trim());

                return (
                  <div
                    key={id}
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 14,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 10,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong>{cfg.name}</strong>
                        {cfg.optional && <span className="badge badge-purple">선택 슬롯</span>}
                        <span className={`badge ${health?.installed ? 'badge-git' : ''}`}>
                          {health?.installed ? '설치됨' : '미감지'}
                        </span>
                        {options.length > 0 && (
                          <span className="badge">{options.length}개 모델</span>
                        )}
                      </div>

                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={cfg.enabled}
                          onChange={(e) => updateAgent(id, { enabled: e.target.checked })}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600 }}>
                          {cfg.enabled ? '활성 (ON)' : '비활성 (OFF)'}
                        </span>
                      </label>
                    </div>

                    {health?.binaryPath ? (
                      <div style={{ fontSize: 11.5, color: '#8b98ab', marginBottom: 10 }}>
                        경로: <code>{health.binaryPath}</code>
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: '#f2cc60', marginBottom: 10 }}>
                        PATH에서 <code>{id}</code> 명령을 찾지 못했습니다. 설치 및 로그인 후 상단의 <strong>CLI · 모델 새로고침</strong>을 눌러주세요.
                      </div>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: 10 }}>
                      <div>
                        <label style={{ fontSize: 12, color: '#8b98ab', display: 'block', marginBottom: 4 }}>
                          모델 (비워두면 CLI 기본값 사용)
                        </label>
                        <select
                          value={isCustom ? CUSTOM_SENTINEL : cfg.model}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === CUSTOM_SENTINEL) {
                              setCustomMode((prev) => ({ ...prev, [id]: true }));
                            } else {
                              setCustomMode((prev) => ({ ...prev, [id]: false }));
                              const nextOpt = options.find((o) => o.id === val);
                              const nextEfforts = nextOpt?.efforts ?? DEFAULT_EFFORTS_BY_AGENT[id];
                              const nextEmbedded =
                                id === 'agy' && /-(low|medium|high|xhigh|max)$/i.test(val);
                              const nextEffort =
                                nextEmbedded || (cfg.effort && !nextEfforts.includes(cfg.effort))
                                  ? ''
                                  : cfg.effort;
                              updateAgent(id, { model: val, effort: nextEffort });
                            }
                          }}
                          style={{ width: '100%' }}
                        >
                          <option value="">{DEFAULT_MODEL_LABEL[id]}</option>
                          {grouped.map(([groupName, groupItems]) =>
                            groupName ? (
                              <optgroup key={groupName} label={groupName}>
                                {groupItems.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </optgroup>
                            ) : (
                              groupItems.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label}
                                </option>
                              ))
                            )
                          )}
                          <option value={CUSTOM_SENTINEL}>직접 입력...</option>
                        </select>

                        {isCustom && (
                          <input
                            type="text"
                            placeholder="직접 사용할 모델 ID 입력"
                            value={cfg.model}
                            onChange={(e) => updateAgent(id, { model: e.target.value })}
                            style={{ width: '100%', marginTop: 6 }}
                          />
                        )}
                      </div>

                      <div>
                        <label style={{ fontSize: 12, color: '#8b98ab', display: 'block', marginBottom: 4 }}>
                          추론 강도 (Effort)
                        </label>
                        <select
                          value={agyHasEmbeddedEffort ? '' : cfg.effort}
                          disabled={agyHasEmbeddedEffort}
                          onChange={(e) => updateAgent(id, { effort: e.target.value })}
                          style={{ width: '100%' }}
                          title={
                            agyHasEmbeddedEffort
                              ? '선택한 AGY 모델 이름에 이미 추론 강도가 포함되어 있습니다.'
                              : undefined
                          }
                        >
                          <option value="">
                            {agyHasEmbeddedEffort ? '(모델 이름에 포함됨)' : '기본값'}
                          </option>
                          {!agyHasEmbeddedEffort &&
                            efforts.map((level) => (
                              <option key={level} value={level}>
                                {level}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn-sm btn-primary" onClick={addPreset}>
                  <Plus size={13} />프리셋 추가
                </button>
              </div>
              {draft.rolePresets.map((preset, idx) => (
                <div
                  key={preset.id}
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      type="text"
                      value={preset.name}
                      onChange={(e) => updatePreset(idx, { name: e.target.value })}
                      style={{ flex: 1, fontWeight: 600 }}
                    />
                    {draft.rolePresets.length > 1 && (
                      <button
                        className="btn-sm btn-danger"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            rolePresets: prev.rolePresets.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 11.5, color: '#8b98ab' }}>A 역할 이름 &amp; 프롬프트</label>
                      <input
                        type="text"
                        value={preset.proposerLabel}
                        onChange={(e) => updatePreset(idx, { proposerLabel: e.target.value })}
                        style={{ width: '100%', marginTop: 3, marginBottom: 4 }}
                      />
                      <textarea
                        value={preset.proposerPrompt}
                        onChange={(e) => updatePreset(idx, { proposerPrompt: e.target.value })}
                        style={{ width: '100%', minHeight: 88, fontSize: 12 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11.5, color: '#8b98ab' }}>B 레드팀 이름 &amp; 프롬프트</label>
                      <input
                        type="text"
                        value={preset.criticLabel}
                        onChange={(e) => updatePreset(idx, { criticLabel: e.target.value })}
                        style={{ width: '100%', marginTop: 3, marginBottom: 4 }}
                      />
                      <textarea
                        value={preset.criticPrompt}
                        onChange={(e) => updatePreset(idx, { criticPrompt: e.target.value })}
                        style={{ width: '100%', minHeight: 88, fontSize: 12 }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button onClick={onClose}>취소</button>
          <button className="btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={14} />
            {saving ? '저장 중...' : '설정 저장'}
          </button>
        </div>
      </div>
    </div>
  );
}
