import test from 'node:test';
import assert from 'node:assert/strict';
import { codexEffortArgs, detectCodexEffortFlag } from './codexEffort.js';

const NEW_HELP = [
  'Run Codex non-interactively',
  '',
  'Options:',
  '  -c, --config <key=value>',
  '          Deprecated. Override a legacy configuration key.',
  '      --effort <LEVEL>',
  '          Reasoning effort for the conversation (for example, high).',
].join('\n');

const OLD_HELP = [
  'Run Codex non-interactively',
  '',
  'Options:',
  '  -c, --config <key=value>',
  '          Override a configuration value. See the docs for --effort-like keys.',
  '  -m, --model <MODEL>',
].join('\n');

test('추론 강도는 새 Codex에 --effort 로, 옛 Codex에 -c 로 넘긴다', () => {
  assert.deepEqual(codexEffortArgs('high', true), ['--effort', 'high']);
  assert.deepEqual(codexEffortArgs('high', false), ['-c', 'model_reasoning_effort="high"']);
  assert.deepEqual(codexEffortArgs('', true), [], '강도가 비어 있으면 Codex의 기본 강도에 맡긴다');
  assert.deepEqual(codexEffortArgs('', false), []);
});

test('--effort 를 받는지는 도움말의 옵션 줄로 가린다', async () => {
  assert.equal(await detectCodexEffortFlag('fake-codex-new', async () => NEW_HELP), true);
  assert.equal(await detectCodexEffortFlag('fake-codex-short', async () => '  -e, --effort <LEVEL>\n'), true);
  assert.equal(
    await detectCodexEffortFlag('fake-codex-old', async () => OLD_HELP),
    false,
    '설명 글 속에 --effort 라는 글자가 있어도 옵션 줄이 아니면 받는 것으로 치지 않는다'
  );
});

test('도움말은 한 번만 읽고, 읽지 못한 것은 기억하지 않는다', async () => {
  let calls = 0;
  const reader = async () => {
    calls += 1;
    return NEW_HELP;
  };
  await detectCodexEffortFlag('fake-codex-cache', reader);
  await detectCodexEffortFlag('fake-codex-cache', reader);
  assert.equal(calls, 1);

  let attempts = 0;
  const flaky = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('잠깐 실패');
    return NEW_HELP;
  };
  assert.equal(await detectCodexEffortFlag('fake-codex-flaky', flaky), false, '읽지 못하면 지금도 통하는 옛 방식으로 간다');
  assert.equal(await detectCodexEffortFlag('fake-codex-flaky', flaky), true, '다음 호출에서 다시 확인한다');
  assert.equal(attempts, 2);
});
