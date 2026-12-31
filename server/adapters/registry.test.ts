import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { ModelOption } from '../../shared/types.js';

// AGY의 모델 목록은 도구를 실행해서 받느라 몇 초가 든다. 회의를 시작하려고 고르는 동안에는 받아 둔 것을 다시 쓰는데,
// 낡은 것 · 깨진 것을 다시 쓰면 없는 모델을 고르게 되므로 어디까지 다시 쓰는지를 확인한다.

const SANDBOX = fsSync.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-registry-'));
// 받아 둔 목록은 설정 폴더에 둔다. 이 컴퓨터의 실제 설정 폴더를 건드리지 않도록 먼저 바꿔 둔다.
process.env.AICOUNCIL_DATA_DIR = SANDBOX;
const { clearModelsCache, listAgyModels, readModelsCacheFile, writeModelsCacheFile } = await import('./registry.js');

after(() => fs.rm(SANDBOX, { recursive: true, force: true }));

// 실제 AGY에는 없는 이름이다. 이 이름이 돌아오면 도구를 실행하지 않고 파일에서 읽은 것이다.
const MODELS: ModelOption[] = [
  { id: 'gemini-test-low', label: 'Gemini Test (Low) (gemini-test-low)', group: 'Gemini', efforts: ['low'] },
];
const MINUTE = 60_000;
const T = 1_800_000_000_000;

test('받아 둔 모델 목록: 10분이 지나지 않은 것만 다시 쓴다', async () => {
  const file = path.join(SANDBOX, 'fresh.json');
  await writeModelsCacheFile(file, { fetchedAt: T, models: MODELS });

  assert.deepEqual(await readModelsCacheFile(file, T + 9 * MINUTE), { fetchedAt: T, models: MODELS });
  assert.equal(await readModelsCacheFile(file, T + 10 * MINUTE), null, '10분이 지나면 다시 받는다');
  assert.equal(await readModelsCacheFile(file, T - 1), null, '시계가 뒤로 돌아가 받은 시각이 미래가 된 것은 쓰지 않는다');
});

test('받아 둔 모델 목록: 파일이 없거나 깨졌거나 비어 있으면 쓰지 않는다', async () => {
  const write = async (name: string, text: string) => {
    const file = path.join(SANDBOX, name);
    await fs.writeFile(file, text, 'utf8');
    return file;
  };

  assert.equal(await readModelsCacheFile(path.join(SANDBOX, 'none.json'), T), null);
  assert.equal(await readModelsCacheFile(await write('broken.json', '{"fetchedAt": 18'), T), null);
  assert.equal(
    await readModelsCacheFile(await write('empty.json', JSON.stringify({ fetchedAt: T, models: [] })), T),
    null,
    '빈 목록은 받는 데 실패했던 흔적일 수 있어 다시 받는다'
  );
  assert.equal(
    await readModelsCacheFile(await write('shape.json', JSON.stringify({ fetchedAt: T, models: [{ id: 7 }, null] })), T),
    null
  );
});

test('AGY 모델 목록: 방금 받아 둔 것이 있으면 도구를 다시 실행하지 않는다', async () => {
  await writeModelsCacheFile(path.join(SANDBOX, 'agy-models-cache.json'), { fetchedAt: Date.now(), models: MODELS });
  clearModelsCache();

  assert.deepEqual(await listAgyModels(), MODELS, '명령줄 도구처럼 새로 뜬 프로세스도 받아 둔 목록을 쓴다');
});
