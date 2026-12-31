import type {
  AgentId,
  AgentModelsMap,
  AppConfig,
  CouncilEffortLevel,
  CouncilLineup,
  CouncilSeat,
  CouncilState,
  ModelOption,
} from '../../shared/types.js';
import {
  COUNCIL_AGENT_LABEL,
  COUNCIL_EFFORT_HINT,
  COUNCIL_EFFORT_LABEL,
  COUNCIL_EFFORT_LEVELS,
  COUNCIL_LINEUP_CONFIG,
  COUNCIL_LINEUP_CONFIG_LABEL,
  COUNCIL_LINEUP_CUSTOM,
  COUNCIL_LINEUP_CUSTOM_LABEL,
  councilLineupSeats,
  councilSeatText,
} from '../../shared/councilLabels.js';
import { listAgentModels } from '../adapters/registry.js';
import { mergeCouncilDefaults } from '../config.js';
import { CouncilInputError } from './councilFiles.js';

// 회의에 쓸 모델과 추론 강도를 정하는 계산.
//
// 사용자는 회의를 시작할 때 두 가지를 고른다: 모델 조합(설정값 그대로 · 저장해 둔 조합 · 자리마다 직접)과 추론 강도.
// 여기서는 그 선택을 자리(참석자의 도구마다 하나 + 사회자)별 모델 · 강도로 풀어 낸다.
// 명령줄 · 앱 서버 · Orca 패널이 모두 이 계산을 거쳐야, 같은 선택이 어느 입구에서나 같은 결과가 된다.

export type SeatKey = AgentId | 'moderator';

/** 회의를 시작할 때 사용자가 고른 것. 자리별로 풀기 전의 모양이다. */
export interface LineupChoice {
  /** 'config' · 'custom' · 설정에 저장한 조합의 id */
  preset: string;
  /** 'config' · 추론 강도 */
  effort: string;
  /** 자리마다 따로 정한 값. 모델의 'default'는 그 도구의 기본 모델, 강도의 'default'는 그 도구의 기본 강도다. */
  seats?: Partial<Record<SeatKey, { model?: string; effort?: string }>>;
}

/** 누가 참석하고 누가 사회를 보는가. 같은 도구를 여러 번 앉혔으면 participants에 여러 번 들어 있다. */
export interface SeatPlan {
  participants: AgentId[];
  moderator: AgentId;
}

export const LINEUP_REQUIRED_MESSAGE =
  '모델 조합과 추론 강도를 정해야 회의를 시작할 수 있습니다. 회의마다 사용자가 직접 고릅니다.';

const DEFAULT_WORD = 'default';
// AGY는 추론 강도가 모델 이름 끝에 붙는다(gemini-helium-low). 강도는 따로 고르므로 이름에서 떼어 다룬다.
const EFFORT_IN_MODEL_NAME = /-(low|medium|high|xhigh|max)$/i;
const LEVELS: string[] = COUNCIL_EFFORT_LEVELS;

function isLevel(value: string): value is CouncilEffortLevel {
  return LEVELS.includes(value);
}

function seatKeys(plan: SeatPlan): SeatKey[] {
  return [...new Set<AgentId>(plan.participants), 'moderator'];
}

function seatName(key: SeatKey, plan: SeatPlan): string {
  return key === 'moderator' ? `사회자(${COUNCIL_AGENT_LABEL[plan.moderator]})` : COUNCIL_AGENT_LABEL[key];
}

/** 설정에 정해 둔 그 자리의 모델과 강도. */
function configuredSeat(config: AppConfig, plan: SeatPlan, key: SeatKey): CouncilSeat {
  if (key !== 'moderator') {
    const agent = config.agents[key];
    return { model: agent?.model?.trim() ?? '', effort: agent?.effort?.trim() ?? '' };
  }
  const defaults = mergeCouncilDefaults(config.council);
  const agent = config.agents[plan.moderator];
  // 설정의 사회자 모델은 설정의 사회자 도구에 맞춘 이름이다. 다른 도구가 사회를 보면 그 도구의 값을 쓴다.
  const own = plan.moderator === defaults.moderatorAgent;
  return {
    model: (own && defaults.moderatorModel?.trim()) || agent?.model?.trim() || '',
    effort: (own && defaults.moderatorEffort?.trim()) || agent?.effort?.trim() || '',
  };
}

/** 고른 강도를 받지 않는 모델에서 대신 쓸 강도: 그보다 낮은 것 가운데 가장 높은 것, 없으면 받는 것 가운데 가장 낮은 것. */
function nearestEffort(want: string, allowed: string[]): string {
  const usable = LEVELS.filter((level) => allowed.includes(level));
  if (usable.length === 0) return want;
  // 목록에 없는 이름(Codex의 ultra 등)은 최대보다 높은 것으로 본다.
  const wantIndex = LEVELS.includes(want) ? LEVELS.indexOf(want) : LEVELS.length;
  const lower = usable.filter((level) => LEVELS.indexOf(level) <= wantIndex);
  return lower.length > 0 ? lower[lower.length - 1] : usable[0];
}

function agyBase(model: string): { base: string; embedded: string } {
  const match = model.match(EFFORT_IN_MODEL_NAME);
  return match ? { base: model.slice(0, -match[0].length), embedded: match[1].toLowerCase() } : { base: model, embedded: '' };
}

interface Fitted {
  seat: CouncilSeat;
  notes: string[];
}

const unknownModelNote = (name: string, model: string) =>
  `${name}: "${model}"은 이 컴퓨터에서 읽은 모델 목록에 없는 이름입니다. 이름이 틀렸다면 이 자리는 회의에서 실패합니다.`;

/** Claude Code · Codex: 모델은 받은 그대로 쓰고, 그 모델이 받지 않는 강도만 가까운 값으로 맞춘다. */
function fitSeat(agentId: AgentId, name: string, model: string, effort: string, options: ModelOption[]): Fitted {
  const notes: string[] = [];
  const known = options.find((option) => option.id === model);
  // Claude Code의 목록은 별칭과 이 컴퓨터에서 써 본 모델뿐이라 전부가 아니다. claude- 로 시작하는 이름은 그대로 통과시킨다.
  const looksValid = agentId === 'claude' && /^claude-/.test(model);
  if (model && options.length > 0 && !known && !looksValid) notes.push(unknownModelNote(name, model));

  const allowed = known?.efforts ?? [];
  if (effort && allowed.length > 0 && !allowed.includes(effort)) {
    const fitted = nearestEffort(effort, allowed);
    notes.push(`${name}: ${model} 모델은 ${effort} 강도를 받지 않아 가장 가까운 ${fitted} 강도를 씁니다.`);
    return { seat: { model, effort: fitted }, notes };
  }
  return { seat: { model, effort }, notes };
}

/** AGY: 강도가 모델 이름에 들어 있어서, 고른 강도에 해당하는 이름의 모델로 바꾼다. */
function fitAgySeat(name: string, model: string, effort: string, options: ModelOption[]): Fitted {
  const notes: string[] = [];
  if (!model) return { seat: { model: '', effort }, notes };

  const ids = new Set(options.map((option) => option.id));
  const { base, embedded } = agyBase(model);
  const variants = LEVELS.filter((level) => ids.has(`${base}-${level}`));

  if (variants.length === 0) {
    // 강도가 이름에 붙지 않는 모델이거나 모델 목록을 읽지 못했다. 이름을 추측해서 만들면 없는 모델을 부르게 되므로 받은 그대로 쓴다.
    if (ids.size > 0 && !ids.has(model)) notes.push(unknownModelNote(name, model));
    if (ids.size === 0 && embedded && effort && effort !== embedded) {
      notes.push(`${name}: AGY의 모델 목록을 읽지 못해 ${model} 을 그대로 씁니다. 고른 ${effort} 강도는 적용하지 못했습니다.`);
    }
    return { seat: { model, effort: embedded || effort }, notes };
  }

  const want = effort || embedded || (variants.includes('medium') ? 'medium' : variants[0]);
  const picked = variants.includes(want) ? want : nearestEffort(want, variants);
  if (picked !== want) notes.push(`${name}: ${base} 모델에는 ${want} 강도가 없어 가장 가까운 ${picked} 강도를 씁니다.`);
  return { seat: { model: `${base}-${picked}`, effort: picked }, notes };
}

/**
 * 사용자의 선택을 자리별 모델 · 추론 강도로 풀어 낸다.
 * 고른 대로 맞추지 못한 것은 조용히 바꾸지 않고 notes에 남긴다. 회의를 시작한 쪽이 그대로 사용자에게 알린다.
 */
export function resolveLineup(input: {
  choice: LineupChoice;
  plan: SeatPlan;
  config: AppConfig;
  catalog: AgentModelsMap;
}): CouncilLineup {
  const { plan, config, catalog } = input;
  const presets = mergeCouncilDefaults(config.council).lineups;
  const presetId = (input.choice?.preset ?? '').trim().toLowerCase();
  const effortId = (input.choice?.effort ?? '').trim().toLowerCase();
  if (!presetId || !effortId) throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);

  const preset = presets.find((item) => item.id === presetId);
  if (presetId !== COUNCIL_LINEUP_CONFIG && presetId !== COUNCIL_LINEUP_CUSTOM && !preset) {
    const names = [COUNCIL_LINEUP_CONFIG, ...presets.map((item) => item.id), COUNCIL_LINEUP_CUSTOM].join(', ');
    throw new CouncilInputError(`모델 조합을 찾지 못했습니다: ${input.choice.preset}. 고를 수 있는 이름: ${names}`);
  }
  if (effortId !== COUNCIL_LINEUP_CONFIG && !isLevel(effortId)) {
    throw new CouncilInputError(
      `알 수 없는 추론 강도입니다: ${input.choice.effort}. 고를 수 있는 값: ${[...LEVELS, COUNCIL_LINEUP_CONFIG].join(', ')}`
    );
  }

  const keys = seatKeys(plan);
  const overrides = input.choice.seats ?? {};
  for (const key of Object.keys(overrides)) {
    if (!keys.includes(key as SeatKey)) {
      throw new CouncilInputError(`"${key}" 자리는 이 회의에 없습니다. 이 회의의 자리: ${keys.join(', ')}`);
    }
  }

  const presetLabel =
    presetId === COUNCIL_LINEUP_CONFIG ? COUNCIL_LINEUP_CONFIG_LABEL : preset ? preset.label : COUNCIL_LINEUP_CUSTOM_LABEL;
  const notes: string[] = [];
  const missing: SeatKey[] = [];
  const seats = new Map<SeatKey, CouncilSeat>();

  for (const key of keys) {
    const agentId = key === 'moderator' ? plan.moderator : key;
    const name = seatName(key, plan);
    const configured = configuredSeat(config, plan, key);
    const override = overrides[key];
    const options = catalog[agentId] ?? [];

    let model: string;
    const overrideModel = override?.model?.trim();
    if (overrideModel) {
      const word = overrideModel.toLowerCase();
      model = word === DEFAULT_WORD ? '' : word === COUNCIL_LINEUP_CONFIG ? configured.model : overrideModel;
    } else if (!preset) {
      if (presetId === COUNCIL_LINEUP_CUSTOM) {
        missing.push(key);
        continue;
      }
      model = configured.model;
    } else {
      const own = key === 'moderator' ? preset.moderatorModel?.trim() : undefined;
      const fromPreset = own || preset.models[agentId]?.trim();
      if (fromPreset) {
        model = fromPreset.toLowerCase() === DEFAULT_WORD ? '' : fromPreset;
      } else {
        model = configured.model;
        notes.push(`${name}: "${presetLabel}" 조합에 이 도구의 모델이 정해져 있지 않아 설정값(${model || '기본 모델'})을 씁니다.`);
      }
    }

    let effort: string;
    const overrideEffort = override?.effort?.trim().toLowerCase();
    if (overrideEffort) {
      effort = overrideEffort === DEFAULT_WORD ? '' : overrideEffort === COUNCIL_LINEUP_CONFIG ? configured.effort : overrideEffort;
      // 다섯 단계 밖의 이름(Codex의 ultra 등)은 그 모델이 받는다고 목록에 적혀 있을 때만 받는다.
      const allowed = options.find((option) => option.id === model)?.efforts ?? [];
      if (effort && !isLevel(effort) && !allowed.includes(effort)) {
        throw new CouncilInputError(`알 수 없는 추론 강도입니다: ${name} 자리의 ${override?.effort}. 고를 수 있는 값: ${LEVELS.join(', ')}`);
      }
    } else {
      effort = effortId === COUNCIL_LINEUP_CONFIG ? configured.effort : effortId;
    }

    const fitted = agentId === 'agy' ? fitAgySeat(name, model, effort, options) : fitSeat(agentId, name, model, effort, options);
    seats.set(key, fitted.seat);
    notes.push(...fitted.notes);
  }

  if (missing.length > 0) {
    throw new CouncilInputError(
      `자리마다 직접 고를 때는 모든 자리의 모델이 필요합니다. 빠진 자리: ${missing.map((key) => `${key}(${seatName(key, plan)})`).join(', ')}`
    );
  }

  const agents: Partial<Record<AgentId, CouncilSeat>> = {};
  for (const key of keys) {
    const seat = seats.get(key);
    if (key !== 'moderator' && seat) agents[key] = seat;
  }
  return {
    preset: presetId,
    presetLabel,
    effort: effortId,
    effortLabel: isLevel(effortId) ? COUNCIL_EFFORT_LABEL[effortId] : COUNCIL_LINEUP_CONFIG_LABEL,
    agents,
    moderator: seats.get('moderator') as CouncilSeat,
    notes,
  };
}

/**
 * 계산에 쓸 모델 목록을 읽는다. 둘 다 "설정값 그대로"이고 자리별 지정도 없으면 읽지 않는다 —
 * 설정에 적힌 값을 손대지 않고 쓰는 선택이라 맞출 것이 없고, AGY 목록은 도구를 실행해서 받느라 몇 초가 든다.
 */
export async function loadLineupCatalog(plan: SeatPlan, choice?: LineupChoice): Promise<AgentModelsMap> {
  const untouched =
    choice &&
    choice.preset?.trim().toLowerCase() === COUNCIL_LINEUP_CONFIG &&
    choice.effort?.trim().toLowerCase() === COUNCIL_LINEUP_CONFIG &&
    Object.keys(choice.seats ?? {}).length === 0;
  if (untouched) return { claude: [], agy: [], codex: [] };
  return listAgentModels([...new Set<AgentId>([...plan.participants, plan.moderator])]);
}

/**
 * 선택을 자리별 모델 · 추론 강도로 푼다. 미리 보여 줄 때와 실제로 시작할 때 모두 이 함수를 거친다 —
 * 따로 계산하면 "이렇게 시작합니다"라고 보여 준 것과 다른 모델로 회의가 열릴 수 있다.
 */
export async function resolveLineupChoice(input: {
  choice: LineupChoice;
  plan: SeatPlan;
  config: AppConfig;
}): Promise<CouncilLineup> {
  return resolveLineup({ ...input, catalog: await loadLineupCatalog(input.plan, input.choice) });
}

// ── 고를 수 있는 것 ──────────────────────────────────────────────────────────

export interface LineupModelChoice {
  id: string;
  label: string;
  efforts: string[];
}

export interface LineupOptions {
  seats: Array<{ seat: SeatKey; agentId: AgentId; name: string }>;
  presets: Array<{ id: string; label: string; description: string; text: string }>;
  /** primary: 선택지를 네 개까지만 보여 줄 수 있는 화면에서 먼저 보여 줄 것 */
  efforts: Array<{ id: string; label: string; description: string; primary: boolean }>;
  /** 자리마다 직접 고를 때의 모델 목록. 맨 앞의 'default'는 그 도구의 기본 모델이다. */
  models: Partial<Record<AgentId, LineupModelChoice[]>>;
}

function modelChoices(agentId: AgentId, options: ModelOption[]): LineupModelChoice[] {
  const first: LineupModelChoice = { id: DEFAULT_WORD, label: '그 도구의 기본 모델', efforts: [] };
  if (agentId !== 'agy') {
    return [first, ...options.map((option) => ({ id: option.id, label: option.label, efforts: option.efforts ?? [] }))];
  }
  // AGY는 같은 모델이 강도별로 따로 올라와 있다. 강도는 따로 고르므로 모델 하나로 묶어 보여 준다.
  const families = new Map<string, { label: string; efforts: string[] }>();
  for (const option of options) {
    const { base, embedded } = agyBase(option.id);
    const family = families.get(base) ?? { label: agyFamilyLabel(option.label, base), efforts: [] };
    if (embedded) family.efforts.push(embedded);
    families.set(base, family);
  }
  return [
    first,
    ...[...families].map(([id, family]) => ({
      id,
      label: family.label,
      efforts: LEVELS.filter((level) => family.efforts.includes(level)),
    })),
  ];
}

/** "Gemini Neon (High) (gemini-4-neon-high)" → "Gemini Neon (gemini-4-neon)" */
function agyFamilyLabel(label: string, base: string): string {
  const human = label
    .replace(/\s*\([^()]*\)\s*$/, '')
    .replace(/\s*\((low|medium|high|xhigh|max)\)\s*$/i, '')
    .trim();
  return human && human !== base ? `${human} (${base})` : base;
}

/** 조합 하나가 이 회의의 자리에 어떤 모델을 놓는지 한 줄로. 강도는 따로 고르므로 AGY 이름에서 강도는 뗀다. */
function presetText(plan: SeatPlan, modelOf: (key: SeatKey) => string): string {
  return seatKeys(plan)
    .map((key) => {
      const model = modelOf(key);
      const shown = (key === 'moderator' ? plan.moderator : key) === 'agy' ? agyBase(model).base : model;
      return `${seatName(key, plan)} ${shown || '기본 모델'}`;
    })
    .join(' · ');
}

/** 회의를 시작하기 전에 사용자에게 물을 때 보여 줄 선택지. */
export function describeLineupOptions(input: { plan: SeatPlan; config: AppConfig; catalog: AgentModelsMap }): LineupOptions {
  const { plan, config, catalog } = input;
  const keys = seatKeys(plan);
  const presets = mergeCouncilDefaults(config.council).lineups;

  const models: Partial<Record<AgentId, LineupModelChoice[]>> = {};
  for (const agentId of new Set<AgentId>([...plan.participants, plan.moderator])) {
    models[agentId] = modelChoices(agentId, catalog[agentId] ?? []);
  }

  const configuredEfforts = keys
    .map((key) => `${seatName(key, plan)} ${configuredSeat(config, plan, key).effort || '기본 강도'}`)
    .join(' · ');

  return {
    seats: keys.map((key) => ({ seat: key, agentId: key === 'moderator' ? plan.moderator : key, name: seatName(key, plan) })),
    presets: [
      {
        id: COUNCIL_LINEUP_CONFIG,
        label: COUNCIL_LINEUP_CONFIG_LABEL,
        description: '설정에 정해 둔 모델을 그대로 씁니다.',
        text: presetText(plan, (key) => configuredSeat(config, plan, key).model),
      },
      ...presets.map((preset) => ({
        id: preset.id,
        label: preset.label,
        description: preset.description ?? '',
        text: presetText(plan, (key) => {
          const agentId = key === 'moderator' ? plan.moderator : key;
          const own = key === 'moderator' ? preset.moderatorModel?.trim() : undefined;
          const model = own || preset.models[agentId]?.trim();
          if (!model) return configuredSeat(config, plan, key).model;
          return model.toLowerCase() === DEFAULT_WORD ? '' : model;
        }),
      })),
      {
        id: COUNCIL_LINEUP_CUSTOM,
        label: COUNCIL_LINEUP_CUSTOM_LABEL,
        description: '참석자와 사회자마다 모델을 따로 고릅니다.',
        text: '',
      },
    ],
    efforts: [
      ...COUNCIL_EFFORT_LEVELS.map((level) => ({
        id: level as string,
        label: COUNCIL_EFFORT_LABEL[level],
        description: COUNCIL_EFFORT_HINT[level],
        primary: level !== 'max',
      })),
      {
        id: COUNCIL_LINEUP_CONFIG,
        label: COUNCIL_LINEUP_CONFIG_LABEL,
        description: `설정에 정해 둔 강도를 그대로 씁니다(${configuredEfforts}).`,
        primary: false,
      },
    ],
    models,
  };
}

// ── 정해진 것을 보여 주기 ────────────────────────────────────────────────────

export interface LineupSummary {
  preset: string;
  presetLabel: string;
  effort: string;
  effortLabel: string;
  seats: Array<{ name: string; text: string }>;
  /** 사용자에게 그대로 전할 한 줄 */
  text: string;
  notes: string[];
}

function summaryOf(lineup: CouncilLineup, seats: Array<{ name: string; text: string }>): LineupSummary {
  return {
    preset: lineup.preset,
    presetLabel: lineup.presetLabel,
    effort: lineup.effort,
    effortLabel: lineup.effortLabel,
    seats,
    text: `모델 조합 ${lineup.presetLabel} · 추론 강도 ${lineup.effortLabel} — ${seats.map((seat) => `${seat.name} ${seat.text}`).join(' / ')}`,
    notes: lineup.notes ?? [],
  };
}

/** 아직 시작하지 않은 선택을 보여 준다(시작 전 미리 보기). */
export function summarizeLineup(lineup: CouncilLineup, plan: SeatPlan): LineupSummary {
  return summaryOf(
    lineup,
    seatKeys(plan).map((key) => ({
      name: seatName(key, plan),
      text: councilSeatText(key === 'moderator' ? lineup.moderator : lineup.agents[key]),
    }))
  );
}

/** 이미 열린 회의의 것을 보여 준다. 이 칸이 생기기 전의 회의에는 없다. */
export function summarizeCouncilLineup(council: CouncilState): LineupSummary | undefined {
  return council.lineup ? summaryOf(council.lineup, councilLineupSeats(council)) : undefined;
}
