import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentModelsMap, AppConfig } from '../../shared/types.js';
import { setModelCatalogForTesting } from '../adapters/registry.js';
import { DEFAULT_CONFIG, DEFAULT_COUNCIL } from '../config.js';
import { CouncilInputError } from './councilFiles.js';
import {
  LINEUP_REQUIRED_MESSAGE,
  describeLineupOptions,
  resolveLineup,
  resolveLineupChoice,
  summarizeLineup,
  type LineupChoice,
  type SeatPlan,
} from './councilLineup.js';
import { DEMO_MODEL_CATALOG } from './testing/fakeAgents.js';

// 사용자가 고른 "모델 조합 + 추론 강도"가 자리마다 어떤 모델 · 강도로 풀리는지 확인한다.
// 이 계산이 틀리면 사용자가 고른 것과 다른 모델로 회의가 돌기 때문에, 맞추지 못한 경우를 알리는지까지 본다.

const PLAN: SeatPlan = { participants: ['claude', 'agy', 'codex'], moderator: 'claude' };
const NO_CATALOG: AgentModelsMap = { claude: [], agy: [], codex: [] };

function configWith(edit?: (config: AppConfig) => void): AppConfig {
  const config = structuredClone(DEFAULT_CONFIG);
  edit?.(config);
  return config;
}

function resolve(choice: LineupChoice, options: { plan?: SeatPlan; config?: AppConfig; catalog?: AgentModelsMap } = {}) {
  return resolveLineup({
    choice,
    plan: options.plan ?? PLAN,
    config: options.config ?? configWith(),
    catalog: options.catalog ?? DEMO_MODEL_CATALOG,
  });
}

test('모델 조합: 둘 다 "설정값 그대로"면 설정에 적힌 값을 손대지 않고 쓴다', () => {
  const config = configWith((next) => {
    next.agents.claude.model = 'claude-opus-5-5';
    next.agents.claude.effort = 'high';
    // 모델 목록에 없는 이름이어도, 설정값 그대로를 고른 것이라 고쳐 쓰지 않는다.
    next.agents.agy.model = 'gemini-4-carbon-xhigh';
    next.council = { ...DEFAULT_COUNCIL, moderatorModel: 'fable', moderatorEffort: 'max' };
  });
  const lineup = resolve({ preset: 'config', effort: 'config' }, { config, catalog: NO_CATALOG });

  assert.deepEqual(lineup.agents, {
    claude: { model: 'claude-opus-5-5', effort: 'high' },
    agy: { model: 'gemini-4-carbon-xhigh', effort: 'xhigh' },
    codex: { model: '', effort: '' },
  });
  assert.deepEqual(lineup.moderator, { model: 'fable', effort: 'max' });
  assert.deepEqual([lineup.presetLabel, lineup.effortLabel, lineup.notes], ['설정값 그대로', '설정값 그대로', []]);

  // 설정의 사회자 모델은 설정의 사회자 도구에 맞춘 이름이다. 다른 도구가 사회를 보면 그 도구의 설정값을 쓴다.
  const other = resolve({ preset: 'config', effort: 'config' }, { config, catalog: NO_CATALOG, plan: { ...PLAN, moderator: 'codex' } });
  assert.deepEqual(other.moderator, { model: '', effort: '' });
});

test('모델 조합: 미리 보기와 실제 시작이 같은 계산을 쓴다 — "설정값 그대로"는 모델 목록이 있어도 다듬지 않는다', async () => {
  // 명령줄의 미리 보기 · 앱의 시작 화면 · 실제 시작이 모두 이 함수를 거친다. 따로 계산하면 보여 준 것과 다른 모델로 열린다.
  const restore = setModelCatalogForTesting(DEMO_MODEL_CATALOG);
  try {
    const config = configWith((next) => {
      // 목록에 따르면 이 모델은 xhigh를 받지 않는다.
      next.agents.codex.model = 'gpt-6-luna';
      next.agents.codex.effort = 'xhigh';
    });

    const asIs = await resolveLineupChoice({ choice: { preset: 'config', effort: 'config' }, plan: PLAN, config });
    assert.deepEqual(asIs.agents.codex, { model: 'gpt-6-luna', effort: 'xhigh' }, '설정에 적힌 값을 손대지 않는다');
    assert.deepEqual(asIs.notes, []);

    // 하나라도 직접 고르면 그때부터는 목록에 맞추고, 맞추지 못한 것을 알린다.
    const chosen = await resolveLineupChoice({ choice: { preset: 'config', effort: 'xhigh' }, plan: PLAN, config });
    assert.deepEqual(chosen.agents.codex, { model: 'gpt-6-luna', effort: 'high' });
    assert.match(chosen.notes.join('\n'), /Codex: gpt-6-luna 모델은 xhigh 강도를 받지 않아 가장 가까운 high 강도를 씁니다/);
  } finally {
    restore();
  }
});

test('모델 조합: 저장한 조합과 강도를 고르면 모든 자리가 그 모델 · 그 강도가 된다', () => {
  const lineup = resolve({ preset: 'light', effort: 'high' });
  assert.deepEqual(lineup.agents, {
    claude: { model: 'haiku', effort: 'high' },
    // AGY는 강도가 모델 이름에 붙는다. 조합에 적힌 이름(…-low)이 아니라 고른 강도의 이름으로 바뀐다.
    agy: { model: 'gemini-helium-high', effort: 'high' },
    codex: { model: 'gpt-6-luna', effort: 'high' },
  });
  assert.deepEqual(lineup.moderator, { model: 'haiku', effort: 'high' }, '사회자는 자기 도구의 조합 모델을 쓴다');
  assert.deepEqual([lineup.preset, lineup.presetLabel, lineup.effort, lineup.effortLabel], ['light', '가볍게', 'high', '높음']);
  assert.deepEqual(lineup.notes, []);

  // 강도를 설정값 그대로 두면 조합에 적힌 AGY 이름의 강도가 남는다.
  assert.equal(resolve({ preset: 'deep', effort: 'config' }).agents.agy?.model, 'gemini-4-neon-high');
  // 이름은 대소문자 · 빈칸을 가리지 않는다.
  assert.equal(resolve({ preset: ' Light ', effort: 'HIGH' }).preset, 'light');

  assert.equal(
    summarizeLineup(lineup, PLAN).text,
    '모델 조합 가볍게 · 추론 강도 높음 — Claude Code haiku · high / AGY gemini-helium-high / Codex gpt-6-luna · high / 사회자(Claude Code) haiku · high'
  );
});

test('모델 조합: 고른 강도를 받지 않는 모델은 가장 가까운 낮은 강도로 맞추고, 그 사실을 알린다', () => {
  const lineup = resolve({ preset: 'light', effort: 'xhigh', seats: { agy: { model: 'gemini-4-carbon' } } });
  assert.deepEqual(lineup.agents.codex, { model: 'gpt-6-luna', effort: 'high' });
  assert.deepEqual(lineup.agents.agy, { model: 'gemini-4-carbon-high', effort: 'high' });
  assert.deepEqual(lineup.agents.claude, { model: 'haiku', effort: 'xhigh' }, '받는 모델은 고른 대로');
  assert.equal(lineup.notes.length, 2);
  assert.match(lineup.notes.join('\n'), /AGY: gemini-4-carbon 모델에는 xhigh 강도가 없어 가장 가까운 high 강도를 씁니다/);
  assert.match(lineup.notes.join('\n'), /Codex: gpt-6-luna 모델은 xhigh 강도를 받지 않아 가장 가까운 high 강도를 씁니다/);

  // 강도가 이름에 붙지 않는 AGY 모델은 이름을 지어내지 않고 그대로 두고, 강도는 따로 넘긴다.
  const plain = resolve({ preset: 'deep', effort: 'low', seats: { agy: { model: 'gemini-pro-orchestrator' } } });
  assert.deepEqual(plain.agents.agy, { model: 'gemini-pro-orchestrator', effort: 'low' });
  assert.deepEqual(plain.notes, []);

  // AGY 목록을 읽지 못했으면 이름을 바꾸지 못한다. 고른 강도가 적용되지 않았다고 알린다.
  const blind = resolve({ preset: 'light', effort: 'high' }, { catalog: NO_CATALOG });
  assert.deepEqual(blind.agents.agy, { model: 'gemini-helium-low', effort: 'low' });
  assert.match(blind.notes.join('\n'), /AGY의 모델 목록을 읽지 못해 gemini-helium-low 을 그대로 씁니다/);
});

test('모델 조합: 한 자리만 따로 정할 수 있고, default 는 그 도구의 기본값이다', () => {
  const lineup = resolve({
    preset: 'deep',
    effort: 'medium',
    seats: {
      claude: { model: 'default' },
      agy: { effort: 'default' },
      codex: { effort: 'ultra' },
      moderator: { model: 'claude-fable-9-9', effort: 'max' },
    },
  });
  assert.deepEqual(lineup.agents.claude, { model: '', effort: 'medium' }, '빈 모델은 설정값이 아니라 그 도구의 기본 모델이다');
  assert.deepEqual(lineup.agents.agy, { model: 'gemini-4-neon-high', effort: 'high' }, '강도를 기본으로 두면 조합에 적힌 이름 그대로');
  assert.deepEqual(lineup.agents.codex, { model: 'gpt-6.2-sol', effort: 'ultra' }, '다섯 단계 밖의 강도는 그 모델이 받을 때만');
  assert.deepEqual(lineup.moderator, { model: 'claude-fable-9-9', effort: 'max' });
  assert.deepEqual(lineup.notes, [], 'claude- 로 시작하는 이름은 목록에 없어도 알림 없이 통과시킨다');

  // 설정값을 한 자리에만 쓰기
  const config = configWith((next) => {
    next.agents.codex.model = 'gpt-6-luna';
    next.agents.codex.effort = 'low';
  });
  const mixed = resolve({ preset: 'deep', effort: 'high', seats: { codex: { model: 'config', effort: 'config' } } }, { config });
  assert.deepEqual(mixed.agents.codex, { model: 'gpt-6-luna', effort: 'low' });

  // 목록에 없는 모델 이름은 막지 않고 알린다(새로 나온 모델일 수 있다).
  const unknown = resolve({ preset: 'deep', effort: 'high', seats: { codex: { model: 'gpt-9-nova' } } });
  assert.deepEqual(unknown.agents.codex, { model: 'gpt-9-nova', effort: 'high' });
  assert.match(unknown.notes.join('\n'), /Codex: "gpt-9-nova"은 이 컴퓨터에서 읽은 모델 목록에 없는 이름입니다/);
});

test('모델 조합: 자리마다 직접 고를 때는 모든 자리가 채워져야 한다', () => {
  assert.throws(
    () => resolve({ preset: 'custom', effort: 'medium', seats: { claude: { model: 'opus' } } }),
    /빠진 자리: agy\(AGY\), codex\(Codex\), moderator\(사회자\(Claude Code\)\)/
  );
  const lineup = resolve({
    preset: 'custom',
    effort: 'low',
    seats: {
      claude: { model: 'opus' },
      agy: { model: 'gemini-4-neon' },
      codex: { model: 'default' },
      moderator: { model: 'haiku', effort: 'high' },
    },
  });
  assert.equal(lineup.presetLabel, '자리마다 직접');
  assert.deepEqual(lineup.agents, {
    claude: { model: 'opus', effort: 'low' },
    agy: { model: 'gemini-4-neon-low', effort: 'low' },
    codex: { model: '', effort: 'low' },
  });
  assert.deepEqual(lineup.moderator, { model: 'haiku', effort: 'high' });
});

test('모델 조합: 고르지 않았거나 이름이 틀리면 회의를 열지 않는다', () => {
  const rejects = (choice: LineupChoice, pattern: RegExp, plan?: SeatPlan) =>
    assert.throws(
      () => resolve(choice, { plan }),
      (err: unknown) => err instanceof CouncilInputError && pattern.test(err.message),
      String(pattern)
    );

  rejects({ preset: '', effort: 'high' }, new RegExp(LINEUP_REQUIRED_MESSAGE));
  rejects({ preset: 'light', effort: ' ' }, new RegExp(LINEUP_REQUIRED_MESSAGE));
  rejects({ preset: 'turbo', effort: 'high' }, /모델 조합을 찾지 못했습니다: turbo\. 고를 수 있는 이름: config, light, deep, custom/);
  rejects({ preset: 'light', effort: 'extreme' }, /알 수 없는 추론 강도입니다: extreme/);
  rejects({ preset: 'light', effort: 'ultra' }, /알 수 없는 추론 강도입니다: ultra/);
  rejects({ preset: 'light', effort: 'high', seats: { codex: { effort: 'ultra' } } }, /Codex 자리의 ultra/);
  rejects(
    { preset: 'light', effort: 'high', seats: { codex: { model: 'gpt-6.2-sol' } } },
    /"codex" 자리는 이 회의에 없습니다\. 이 회의의 자리: claude, agy, moderator/,
    { participants: ['claude', 'agy'], moderator: 'agy' }
  );
});

test('모델 조합: 설정 파일에 저장한 조합을 쓰고, 조합에 빠진 도구는 설정값으로 채우며 알린다', () => {
  const config = configWith((next) => {
    next.agents.agy.model = 'gemini-helium-medium';
    next.council = {
      ...DEFAULT_COUNCIL,
      lineups: [
        { id: 'mine', label: '내 조합', models: { claude: 'opus', codex: 'default' }, moderatorModel: 'haiku' },
        // 모양이 틀렸거나 따로 뜻이 있는 이름은 버린다.
        { id: 'config', label: '겹치는 이름', models: {} },
        { id: 'Bad Name', label: '빈칸', models: {} },
      ],
    };
  });
  const lineup = resolve({ preset: 'mine', effort: 'high' }, { config });
  assert.deepEqual(lineup.agents, {
    claude: { model: 'opus', effort: 'high' },
    agy: { model: 'gemini-helium-high', effort: 'high' },
    codex: { model: '', effort: 'high' },
  });
  assert.deepEqual(lineup.moderator, { model: 'haiku', effort: 'high' }, '조합에 사회자 모델을 따로 둘 수 있다');
  assert.deepEqual(lineup.notes, ['AGY: "내 조합" 조합에 이 도구의 모델이 정해져 있지 않아 설정값(gemini-helium-medium)을 씁니다.']);

  const options = describeLineupOptions({ plan: PLAN, config, catalog: DEMO_MODEL_CATALOG });
  assert.deepEqual(options.presets.map((preset) => preset.id), ['config', 'mine', 'custom']);
  assert.equal(options.presets[1].text, 'Claude Code opus · AGY gemini-helium · Codex 기본 모델 · 사회자(Claude Code) haiku');
});

test('모델 조합: 사용자에게 물을 선택지를 이 회의의 자리에 맞춰 보여 준다', () => {
  const options = describeLineupOptions({ plan: PLAN, config: configWith(), catalog: DEMO_MODEL_CATALOG });

  assert.deepEqual(options.seats.map((seat) => [seat.seat, seat.agentId, seat.name]), [
    ['claude', 'claude', 'Claude Code'],
    ['agy', 'agy', 'AGY'],
    ['codex', 'codex', 'Codex'],
    ['moderator', 'claude', '사회자(Claude Code)'],
  ]);
  assert.deepEqual(options.presets.map((preset) => [preset.id, preset.label]), [
    ['config', '설정값 그대로'],
    ['light', '가볍게'],
    ['deep', '깊게'],
    ['custom', '자리마다 직접'],
  ]);
  assert.equal(options.presets[0].text, 'Claude Code 기본 모델 · AGY 기본 모델 · Codex 기본 모델 · 사회자(Claude Code) 기본 모델');
  assert.equal(options.presets[1].text, 'Claude Code haiku · AGY gemini-helium · Codex gpt-6-luna · 사회자(Claude Code) haiku');

  assert.deepEqual(options.efforts.map((effort) => effort.id), ['low', 'medium', 'high', 'xhigh', 'max', 'config']);
  assert.deepEqual(
    options.efforts.filter((effort) => effort.primary).map((effort) => effort.label),
    ['낮음', '보통', '높음', '매우 높음'],
    '선택지를 네 개까지만 보여 주는 화면에서 먼저 보여 줄 것'
  );
  assert.match(options.efforts[5].description, /Claude Code medium · AGY 기본 강도 · Codex 기본 강도 · 사회자\(Claude Code\) medium/);

  // AGY는 강도별로 따로 올라온 이름을 모델 하나로 묶고, 그 모델에 있는 강도를 함께 알려 준다.
  assert.deepEqual(options.models.agy, [
    { id: 'default', label: '그 도구의 기본 모델', efforts: [] },
    { id: 'gemini-helium', label: 'Gemini Helium (gemini-helium)', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gemini-4-neon', label: 'Gemini Neon (gemini-4-neon)', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gemini-4-carbon', label: 'Gemini Carbon (gemini-4-carbon)', efforts: ['low', 'medium', 'high'] },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon) (gemini-pro-orchestrator)', efforts: [] },
  ]);
  assert.deepEqual(options.models.codex?.map((model) => model.id), ['default', 'gpt-6.2-sol', 'gpt-6-luna']);

  // 참석하지 않는 도구의 자리와 모델은 묻지 않는다.
  const pair = describeLineupOptions({ plan: { participants: ['agy', 'agy'], moderator: 'agy' }, config: configWith(), catalog: DEMO_MODEL_CATALOG });
  assert.deepEqual(pair.seats.map((seat) => seat.seat), ['agy', 'moderator']);
  assert.deepEqual(Object.keys(pair.models), ['agy']);
});
