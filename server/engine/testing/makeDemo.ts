import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { continueCouncil, startCouncil } from '../council.js';
import { createSession } from '../sessions.js';
import { DEMO_AGENDA, DEMO_LINEUP, DEMO_PLAN_DOC, demoReviewScript, installFakeAgents, type FakeScript } from './fakeAgents.js';

// AI를 부르지 않고 회의 표본을 만든다: 화면 · 보고서 · Orca 패널을 사용량 없이 미리 보기 위한 것이다.
//   npx tsx server/engine/testing/makeDemo.ts <만들 폴더>
// 지정한 폴더를 작은 프로젝트로 꾸미고 그 안에 "끝난 회의 / 목적서 확인을 기다리는 회의 / 오류로 멈춘 회의"를 남긴다.

async function main(): Promise<void> {
  const target = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'aicouncil-test-demo'));
  // 가짜 호출이 사용자의 실제 사용량 통계 · 설정에 섞이지 않게 데이터 폴더를 따로 둔다.
  process.env.AICOUNCIL_DATA_DIR = path.join(target, '.demo-data');

  await fs.mkdir(path.join(target, 'docs'), { recursive: true });
  await fs.writeFile(path.join(target, 'docs', 'save-plan.md'), DEMO_PLAN_DOC, 'utf8');

  const open = (title: string, agenda = DEMO_AGENDA) =>
    createSession({ projectPath: target, title, agenda, mode: 'council', pinnedFiles: ['docs/save-plan.md'] });

  const run = async (script: FakeScript, body: () => Promise<void>) => {
    const fakes = installFakeAgents(script);
    try {
      await body();
    } finally {
      fakes.restore();
    }
  };

  const made: Array<{ id: string; phase: string }> = [];

  await run(demoReviewScript(), async () => {
    const session = await open('저장 계획 검토 (끝난 회의)');
    await (await startCouncil({ projectPath: target, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
    const done = await (await continueCouncil({ projectPath: target, sessionId: session.id })).finished;
    made.push({ id: done.id, phase: done.council?.phase ?? '?' });
  });

  await run(demoReviewScript(), async () => {
    const session = await open('저장 계획 검토 (목적서 확인 대기)');
    const gate = await (await startCouncil({ projectPath: target, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
    made.push({ id: gate.id, phase: gate.council?.phase ?? '?' });
  });

  const broken = demoReviewScript();
  for (const agent of ['claude', 'agy', 'codex'] as const) {
    broken[agent] = { ...broken[agent], review: new Error('usage limit reached — try again later') };
  }
  await run(broken, async () => {
    const session = await open('저장 계획 검토 (오류로 멈춤)');
    const failed = await (
      await startCouncil({ projectPath: target, sessionId: session.id, kind: 'review', autoApproveBrief: true, lineup: DEMO_LINEUP })
    ).finished;
    made.push({ id: failed.id, phase: failed.council?.phase ?? '?' });
  });

  console.log(JSON.stringify({ projectPath: target, sessions: made }, null, 2));
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
