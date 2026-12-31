import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Response } from 'express';
import type { AgentId, CouncilIssue, CouncilLineup, CouncilState, SessionState } from '../../shared/types.js';
import { getAdapter, setAdapterForTesting } from '../adapters/registry.js';
import { eventBus } from './bus.js';
import {
  CouncilBusyError,
  CouncilInputError,
  abortCouncil,
  continueCouncil,
  councilPaths,
  exportCouncilTasks,
  getCouncilSnapshot,
  reviseCouncilBrief,
  startCouncil,
} from './council.js';
import { readCouncilFile } from './councilFiles.js';
import { createSession } from './sessions.js';
import { persistLiveSession } from './store.js';
import {
  DEMO_AGENDA,
  DEMO_LINEUP,
  DEMO_PLAN_DOC,
  demoReviewScript,
  installFakeAgents,
  issueIdsByTitle,
  repliesByTitle,
  type FakeAgents,
  type FakeScript,
} from './testing/fakeAgents.js';

// 회의 엔진을 가짜 참석자로 처음부터 끝까지 돌려 보는 테스트.
// 실제 CLI는 부르지 않는다. 사용자의 설정 · 사용량 기록도 건드리지 않도록 데이터 폴더를 임시 폴더로 돌린다
// (설정은 불러올 때가 아니라 쓸 때 읽으므로 여기서 정해도 늦지 않다).
const SANDBOX = fsSync.mkdtempSync(path.join(os.tmpdir(), 'aicouncil-test-'));
process.env.AICOUNCIL_DATA_DIR = path.join(SANDBOX, 'data');
fsSync.mkdirSync(process.env.AICOUNCIL_DATA_DIR, { recursive: true });
fsSync.writeFileSync(
  path.join(process.env.AICOUNCIL_DATA_DIR, 'config.json'),
  JSON.stringify({ agents: { claude: { enabled: true }, agy: { enabled: true }, codex: { enabled: true } } }),
  'utf8'
);

after(async () => {
  await fs.rm(SANDBOX, { recursive: true, force: true });
});

let projectSeq = 0;

async function makeProject(): Promise<string> {
  projectSeq += 1;
  const dir = path.join(SANDBOX, `project-${projectSeq}`);
  await fs.mkdir(path.join(dir, 'docs'), { recursive: true });
  await fs.writeFile(path.join(dir, 'docs', 'save-plan.md'), DEMO_PLAN_DOC, 'utf8');
  return dir;
}

async function newSession(projectPath: string, agenda = DEMO_AGENDA): Promise<SessionState> {
  return createSession({ projectPath, title: '저장 계획 검토', agenda, mode: 'council', pinnedFiles: ['docs/save-plan.md'] });
}

async function withFakes<T>(
  script: FakeScript,
  body: (fakes: FakeAgents) => Promise<T>,
  options: { delayMs?: number } = {}
): Promise<T> {
  const fakes = installFakeAgents(script, options);
  try {
    return await body(fakes);
  } finally {
    fakes.restore();
  }
}

const exists = (target: string) =>
  fs.access(target).then(
    () => true,
    () => false
  );

function councilOf(session: SessionState): CouncilState {
  assert.ok(session.council, '회의 상태가 있어야 한다');
  return session.council;
}

function issueByTitle(council: CouncilState, title: string): CouncilIssue {
  const issue = council.issues.find((item) => item.title === title);
  assert.ok(issue, `쟁점이 있어야 한다: ${title}`);
  return issue;
}

const sorted = (items: string[]) => [...items].sort();

/** 목적서 확인까지 간 뒤 승인해서 끝까지 돌린다. */
async function runToEnd(projectPath: string, sessionId: string): Promise<SessionState> {
  await (await startCouncil({ projectPath, sessionId, kind: 'review', lineup: DEMO_LINEUP })).finished;
  return (await continueCouncil({ projectPath, sessionId })).finished;
}

test('문서 검토: 목적서 확인에서 멈추고, 승인하면 정해진 호출 수 안에서 결론까지 간다', async () => {
  await withFakes(demoReviewScript(), async (fakes) => {
    const project = await makeProject();
    const session = await newSession(project);
    const paths = councilPaths(project, session.id);

    const gate = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
    const atGate = councilOf(gate);
    assert.equal(atGate.phase, 'awaiting_brief');
    assert.equal(gate.runStatus, 'paused_gate');
    assert.equal(atGate.brief?.approved, false);
    assert.deepEqual(fakes.trace(), ['claude:brief'], '확인 전에는 사회자만 한 번 부른다');
    assert.ok(await exists(paths.checkpoint('plan')), '초기 플랜 사본이 있어야 한다');
    assert.ok(!(await exists(paths.checkpoint('midpoint'))));
    assert.ok(!(await exists(paths.lock)), '멈춘 뒤에는 실행 잠금이 풀려 있어야 한다');

    const resumed = await continueCouncil({
      projectPath: project,
      sessionId: session.id,
      brief: { outOfScope: ['불러오기 기능 설계', '성능 최적화'] },
      userNote: '속도 얘기는 빼 주세요.',
    });
    const done = await resumed.finished;
    const council = councilOf(done);

    assert.equal(council.phase, 'done');
    assert.equal(done.runStatus, 'completed');
    assert.equal(council.brief?.approved, true);
    assert.deepEqual(council.brief?.outOfScope, ['불러오기 기능 설계', '성능 최적화'], '확인 단계에서 고친 범위가 반영된다');
    assert.equal(council.brief?.userNote, '속도 얘기는 빼 주세요.');

    // 호출: 사회자 3번(목적서 · 정리 · 결론) + 검토 3 + 확인 3 + 되묻기 1. 쟁점이 5건이어도 쟁점 수만큼 늘지 않는다.
    assert.deepEqual(
      sorted(fakes.trace()),
      sorted([
        'claude:brief',
        'claude:review',
        'agy:review',
        'codex:review',
        'claude:triage',
        'claude:verify',
        'agy:verify',
        'codex:verify',
        'codex:raiser',
        'claude:final',
      ])
    );
    assert.equal(council.stats.calls, 10);
    assert.equal(council.stats.totalTokens, 1000);

    // 사회자가 지어낸 쟁점은 장부에 없다.
    assert.equal(council.issues.length, 5);
    assert.ok(!council.issues.some((issue) => issue.title.includes('불러오기')));

    const merged = issueByTitle(council, '저장 실패 시 복구 절차 없음');
    assert.equal(merged.status, 'confirmed');
    assert.deepEqual(sorted(merged.raisedBy), ['p1', 'p2'], '두 참석자의 같은 지적이 하나로 합쳐진다');
    assert.deepEqual(merged.stances, [], '둘이 지적한 것은 문답 없이 확인됨이다');

    assert.equal(issueByTitle(council, '용어가 두 가지로 쓰임').status, 'minor');

    const dropped = issueByTitle(council, '저장 속도 목표 없음');
    assert.equal(dropped.status, 'dropped', '반대가 더 많으면 기각');
    assert.ok(!dropped.stances.some((stance) => stance.round === 2), '결과가 바뀔 수 없는 쟁점은 되묻지 않는다');

    const tie = issueByTitle(council, '완료 기준이 자동 검사가 아님');
    assert.equal(tie.status, 'needs_user', '찬반이 같으면 사용자에게 넘긴다');
    assert.equal(tie.severity, 'blocker');
    assert.equal(council.issues[0].id, tie.id, '가장 중요한 쟁점이 맨 앞에 온다');

    const dissent = issueByTitle(council, '버튼 비활성화 조건이 모호함');
    assert.equal(dissent.status, 'confirmed');
    assert.match(dissent.resolution ?? '', /반대 의견이 남아/);

    // 결론: 장부에 근거가 없는 것은 걸러지고, 빠진 것은 채워진다.
    const final = council.final;
    assert.ok(final);
    assert.deepEqual(
      final.actionItems.map((item) => item.issueId),
      [merged.id, dissent.id],
      '기각된 쟁점 · 장부에 없는 할 일은 빠지고, 결론에서 빠뜨린 확인됨 쟁점은 들어간다'
    );
    assert.deepEqual(final.decisions, ['저장은 임시 파일에 쓴 뒤 이름을 바꾸는 순서로 한다.']);
    assert.equal(final.userDecisions.length, 1);
    assert.equal(final.userDecisions[0].issueId, tie.id);
    assert.deepEqual(final.userDecisions[0].options.map((option) => option.supporters), [['p3'], ['p1']]);
    assert.equal(final.answers.length, 2);

    // 남는 파일: 세 시점의 사본, 최신 보고서, 요약 문서, 밖에서 읽는 council.json
    for (const key of ['plan', 'midpoint', 'final'] as const) {
      assert.ok(await exists(paths.checkpoint(key)), `${key} 사본`);
      assert.equal(council.checkpoints[key], paths.checkpoint(key));
    }
    const report = await fs.readFile(paths.report, 'utf8');
    assert.ok(!report.includes('http-equiv="refresh"'), '끝난 보고서는 스스로 새로고침하지 않는다');
    assert.match(await fs.readFile(paths.markdown, 'utf8'), /직접 정하셔야 할 것/);
    const file = await readCouncilFile(project, session.id);
    assert.equal(file?.council.phase, 'done');
    assert.equal(file?.runStatus, 'completed');
    assert.ok(!(await exists(paths.lock)));
  });
});

test('지적이 하나도 없으면 정리 · 문답 없이 "문제 없음"으로 끝난다', async () => {
  const noFindings = { overall: '문제 없음', findings: [] };
  const script = demoReviewScript();
  script.claude = {
    ...script.claude,
    review: noFindings,
    final: {
      plainSummary: '세 참석자 모두 문제를 찾지 못했습니다.',
      answers: [],
      decisions: [{ text: '지어낸 결정', issueId: 'I1' }],
      actionItems: [{ text: '지어낸 할 일', issueId: 'I1', doneWhen: '' }],
      userDecisions: [],
      glossary: [],
    },
  };
  script.agy = { review: noFindings };
  script.codex = { review: noFindings };

  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const session = await newSession(project);
    const done = await (
      await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', autoApproveBrief: true, lineup: DEMO_LINEUP })
    ).finished;
    const council = councilOf(done);

    assert.equal(council.phase, 'done');
    assert.deepEqual(sorted(fakes.trace()), sorted(['claude:brief', 'claude:review', 'agy:review', 'codex:review', 'claude:final']));
    assert.deepEqual(council.issues, []);
    assert.deepEqual(council.final?.actionItems, [], '쟁점이 없는데 할 일이 생기지 않는다');
    assert.deepEqual(council.final?.decisions, []);
    assert.match(council.midSummary?.plainSummary ?? '', /찾지 못했습니다/);
  });
});

test('참석자 한 명이 실패해도 회의는 이어지고, 전원 실패하면 오류로 멈췄다가 다시 진행할 수 있다', async () => {
  const project = await makeProject();
  const session = await newSession(project);

  const oneDown = demoReviewScript();
  oneDown.codex = { ...oneDown.codex, review: new Error('rate limit exceeded') };
  await withFakes(oneDown, async () => {
    const done = await runToEnd(project, session.id);
    const council = councilOf(done);
    assert.equal(council.phase, 'done');
    const failed = council.participants.find((p) => p.id === 'p3');
    assert.equal(failed?.status, 'failed');
    assert.match(failed?.error ?? '', /사용 한도/);
    assert.ok(!council.findings.some((finding) => finding.participantId === 'p3'));
    assert.ok(
      council.issues.every((issue) => !issue.askWhom.includes('p3')),
      '의견을 내지 못한 참석자에게는 확인을 맡기지 않는다'
    );
  });

  const allDown = demoReviewScript();
  for (const agent of ['claude', 'agy', 'codex'] as const) allDown[agent] = { ...allDown[agent], review: new Error('boom') };
  const other = await newSession(project);
  await withFakes(allDown, async () => {
    const stopped = await runToEnd(project, other.id);
    const council = councilOf(stopped);
    assert.equal(council.phase, 'error');
    assert.equal(stopped.runStatus, 'error');
    assert.match(council.error ?? '', /참석자가 모두/);
    assert.ok(council.brief?.approved, '목적서는 남아 있어 다시 진행할 수 있다');
  });

  await withFakes(demoReviewScript(), async (fakes) => {
    const retried = await (await continueCouncil({ projectPath: project, sessionId: other.id })).finished;
    assert.equal(councilOf(retried).phase, 'done');
    assert.ok(!fakes.trace().includes('claude:brief'), '다시 진행할 때 목적서는 새로 쓰지 않는다');
    assert.equal(councilOf(retried).error, undefined);
  });
});

test('사회자가 실패하면 다른 도구가 이어받고, 모두 실패하면 안건을 옮긴 목적서로 반드시 확인을 받는다', async () => {
  const project = await makeProject();

  const takeover = demoReviewScript();
  const brief = takeover.claude?.brief;
  takeover.claude = { ...takeover.claude, brief: new Error('You have hit your usage limit') };
  takeover.agy = { ...takeover.agy, brief };
  await withFakes(takeover, async (fakes) => {
    const session = await newSession(project);
    const gate = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
    const council = councilOf(gate);
    assert.deepEqual(fakes.trace(), ['claude:brief', 'agy:brief']);
    assert.equal(council.moderator.agentId, 'agy', '남은 회의의 사회도 이어받은 쪽이 맡는다');
    assert.equal(council.brief?.goal, 'docs/save-plan.md 가 지금 구현 상태와 맞는지 확인한다.');
  });

  const none = demoReviewScript();
  none.claude = { ...none.claude, brief: new Error('down') };
  none.agy = { ...none.agy, brief: new Error('down') };
  await withFakes(none, async (fakes) => {
    const session = await newSession(project);
    const gate = await (
      await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', autoApproveBrief: true, lineup: DEMO_LINEUP })
    ).finished;
    const council = councilOf(gate);
    assert.equal(council.phase, 'awaiting_brief', '사회자가 쓰지 못한 목적서는 자동 승인하지 않는다');
    assert.equal(council.brief?.goal, DEMO_AGENDA);
    assert.ok(!fakes.trace().some((call) => call.endsWith(':review')));
  });
});

test('사회자가 정리와 결론을 쓰지 못해도 규칙만으로 끝까지 간다', async () => {
  const script = demoReviewScript();
  // 두 명이 각자 하나씩만 지적하게 해서, 합치지 않고 옮긴 쟁점의 문답 대본을 단순하게 둔다.
  script.claude = {
    ...script.claude,
    review: {
      overall: '한 가지가 빠졌습니다.',
      findings: [{ title: '실패 처리 없음', detail: '실패하면 파일이 깨진다.', evidence: 'docs/save-plan.md 1번', suggestion: '임시 파일을 쓴다.', severity: 'major' }],
    },
    triage: new Error('down'),
    final: new Error('down'),
    verify: repliesByTitle({}),
  };
  script.agy = { review: { overall: '문제 없음', findings: [] }, triage: new Error('down'), final: new Error('down'), verify: repliesByTitle({ '실패 처리 없음': { stance: 'agree' } }) };
  script.codex = { review: { overall: '문제 없음', findings: [] }, verify: repliesByTitle({ '실패 처리 없음': { stance: 'agree' } }) };

  await withFakes(script, async () => {
    const project = await makeProject();
    const session = await newSession(project);
    const done = await runToEnd(project, session.id);
    const council = councilOf(done);
    assert.equal(council.phase, 'done');
    assert.equal(issueByTitle(council, '실패 처리 없음').status, 'confirmed');
    assert.deepEqual(council.final?.actionItems, [{ text: '임시 파일을 쓴다.', issueId: 'I1' }]);
    assert.ok(council.log.some((entry) => entry.kind === 'warn' && entry.text.includes('쟁점 장부만으로')));
  });
});

test('형식이 틀린 답은 형식만 한 번 다시 맞추게 하고, 한도 안내문 · 빈 답은 의견으로 받지 않는다', async () => {
  const script = demoReviewScript();
  const agyReview = script.agy?.review;
  script.agy = { ...script.agy, review: '검토 결과를 말씀드리면, 실패 처리가 빠져 있고 속도 기준도 없습니다.', repair: agyReview };
  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const session = await newSession(project);
    const done = await runToEnd(project, session.id);
    assert.equal(fakes.trace().filter((call) => call === 'agy:repair').length, 1);
    assert.equal(councilOf(done).participants.find((p) => p.id === 'p2')?.status, 'done');
    assert.equal(councilOf(done).findings.filter((finding) => finding.participantId === 'p2').length, 2);
  });

  const limited = demoReviewScript();
  limited.agy = { ...limited.agy, review: 'You have hit your usage limit. Try again at 6pm.' };
  // CLI가 오류를 JSON으로 돌려준 경우와, 형식은 맞지만 아무것도 적지 않은 경우.
  limited.codex = { ...limited.codex, review: { overall: '', findings: [] } };
  limited.claude = { ...limited.claude, review: { type: 'error', error: { message: 'internal error' } }, repair: { type: 'error' } };
  await withFakes(limited, async (fakes) => {
    const project = await makeProject();
    const session = await newSession(project);
    const stopped = await runToEnd(project, session.id);
    const council = councilOf(stopped);
    assert.ok(!fakes.trace().includes('agy:repair'), '한도에 걸린 답은 형식 복구를 시도하지 않는다');
    assert.match(council.participants.find((p) => p.id === 'p2')?.error ?? '', /사용 한도/);
    assert.match(council.participants.find((p) => p.id === 'p3')?.error ?? '', /빈 답/);
    assert.match(council.participants.find((p) => p.id === 'p1')?.error ?? '', /형식/);
    assert.equal(council.phase, 'error', '아무도 의견을 내지 못했는데 "문제 없음"으로 끝나면 안 된다');
  });
});

test('중단하면 진행 중이던 호출을 멈추고, 같은 목적서로 다시 진행할 수 있다', async () => {
  const project = await makeProject();
  const session = await newSession(project);

  await withFakes(
    demoReviewScript(),
    async () => {
      await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
      const run = await continueCouncil({ projectPath: project, sessionId: session.id });

      // 실행 중에는 같은 세션을 또 돌릴 수 없다.
      await assert.rejects(continueCouncil({ projectPath: project, sessionId: session.id }), CouncilBusyError);
      await assert.rejects(startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP }), CouncilBusyError);
      assert.equal((await getCouncilSnapshot({ projectPath: project, sessionId: session.id })).running, true);

      assert.equal(await abortCouncil({ sessionId: session.id }), true);
      const stopped = await run.finished;
      const council = councilOf(stopped);
      assert.equal(council.phase, 'aborted');
      assert.equal(stopped.runStatus, 'idle');
      assert.ok(council.participants.every((p) => p.status !== 'working'), '멈춘 뒤 "진행 중"으로 남은 참석자가 없다');
      assert.ok(!(await exists(councilPaths(project, session.id).lock)));
      assert.equal((await getCouncilSnapshot({ projectPath: project, sessionId: session.id })).running, false);
    },
    { delayMs: 150 }
  );

  await withFakes(demoReviewScript(), async () => {
    const done = await (await continueCouncil({ projectPath: project, sessionId: session.id })).finished;
    assert.equal(councilOf(done).phase, 'done');
  });
});

test('승인 · 다시 쓰기 · 재시도는 시작을 알리는 첫 저장부터 진행 단계로 보이고, 재시도는 앞선 중간 요약을 남기지 않는다', async () => {
  const project = await makeProject();
  const session = await newSession(project);
  const paths = councilPaths(project, session.id);

  // 저장할 때마다 화면으로 나가는 알림을 그 순간의 모습으로 받아 둔다(저장 내용과 같은 상태다).
  // 명령줄의 wait · Orca 패널은 "시작됨" 응답을 받자마자 상태를 읽으므로 첫 저장이 옛 단계면 잘못 돌아간다.
  const seen: Array<{ phase: string; runStatus: string; midpoint: boolean; issues: number }> = [];
  const listener = {
    write(chunk: string) {
      const event = JSON.parse(chunk.slice('data: '.length));
      if (event.type === 'council_updated') {
        seen.push({
          phase: event.council.phase,
          runStatus: event.runStatus,
          midpoint: Boolean(event.council.checkpoints.midpoint),
          issues: event.council.issues.length,
        });
      }
      return true;
    },
  } as unknown as Response;
  eventBus.subscribe(session.id, listener);

  try {
    await withFakes(
      demoReviewScript(),
      async () => {
        await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;

        seen.length = 0;
        const revising = await reviseCouncilBrief({ projectPath: project, sessionId: session.id, userNote: '버튼 동작은 빼 주세요' });
        assert.deepEqual([seen[0].phase, seen[0].runStatus], ['briefing', 'running'], '다시 쓰기는 첫 저장부터 "작성 중"이다');
        assert.equal(councilOf(await revising.finished).phase, 'awaiting_brief');

        seen.length = 0;
        const run = await continueCouncil({ projectPath: project, sessionId: session.id });
        assert.deepEqual([seen[0].phase, seen[0].runStatus], ['reviewing', 'running'], '승인은 첫 저장부터 "검토 중"이다');

        // 중간 요약이 나온 뒤(문답 · 결론 단계)에 멈춘다.
        const council = councilOf(run.session);
        while (!council.checkpoints.midpoint) await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(await abortCouncil({ sessionId: session.id }), true);
        const stopped = councilOf(await run.finished);
        assert.equal(stopped.phase, 'aborted');
        assert.ok(stopped.issues.length > 0);
        assert.ok(await exists(paths.checkpoint('midpoint')));

        seen.length = 0;
        const retry = await continueCouncil({ projectPath: project, sessionId: session.id });
        assert.deepEqual(
          seen[0],
          { phase: 'reviewing', runStatus: 'running', midpoint: false, issues: 0 },
          '재시도의 첫 저장에 앞선 시도의 쟁점 · 중간 요약이 남아 있으면 wait --until midpoint 가 바로 돌아가 버린다'
        );
        const done = councilOf(await retry.finished);
        assert.equal(done.phase, 'done');
        assert.equal(done.checkpoints.midpoint, paths.checkpoint('midpoint'), '이번 시도의 중간 요약이 다시 남는다');
        assert.ok(await exists(paths.checkpoint('midpoint')));
      },
      { delayMs: 60 }
    );
  } finally {
    eventBus.unsubscribe(session.id, listener);
  }
});

test('목적서 확인 단계에서 다시 쓰게 하거나 그만둘 수 있다', async () => {
  const script = demoReviewScript();
  const original = script.claude?.brief as Record<string, unknown>;
  let briefCalls = 0;
  script.claude = {
    ...script.claude,
    brief: (call) => {
      briefCalls += 1;
      if (briefCalls === 1) return original;
      assert.ok(call.request.prompt.includes('버튼 동작은 빼 주세요'), '수정 요청이 사회자에게 전달된다');
      assert.ok(call.request.prompt.includes('[직전에 쓴 목적서]'));
      return { ...original, inScope: ['docs/save-plan.md 의 1번 항목'] };
    },
  };

  await withFakes(script, async () => {
    const project = await makeProject();
    const session = await newSession(project);
    await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;

    await assert.rejects(reviseCouncilBrief({ projectPath: project, sessionId: session.id, userNote: '  ' }), CouncilInputError);
    const revised = await (
      await reviseCouncilBrief({ projectPath: project, sessionId: session.id, userNote: '버튼 동작은 빼 주세요' })
    ).finished;
    const council = councilOf(revised);
    assert.equal(council.phase, 'awaiting_brief', '다시 쓴 목적서도 확인을 받는다');
    assert.deepEqual(council.brief?.inScope, ['docs/save-plan.md 의 1번 항목']);
    assert.equal(council.brief?.approved, false);

    assert.equal(await abortCouncil({ projectPath: project, sessionId: session.id }), true);
    const snapshot = await getCouncilSnapshot({ projectPath: project, sessionId: session.id });
    assert.equal(snapshot.council?.phase, 'aborted');
    assert.equal(snapshot.runStatus, 'idle');
    await assert.rejects(
      reviseCouncilBrief({ projectPath: project, sessionId: session.id, userNote: '다시' }),
      CouncilInputError,
      '확인 단계가 아니면 다시 쓰게 할 수 없다'
    );
  });
});

test('시작 조건이 안 맞으면 회의를 열지 않는다', async () => {
  await withFakes(demoReviewScript(), async (fakes) => {
    const project = await makeProject();
    const empty = await newSession(project, '   ');
    await assert.rejects(startCouncil({ projectPath: project, sessionId: empty.id, kind: 'review', lineup: DEMO_LINEUP }), CouncilInputError);

    const session = await newSession(project);
    await assert.rejects(
      startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', participantAgentIds: ['claude'], lineup: DEMO_LINEUP }),
      /2명 이상/
    );
    await assert.rejects(
      startCouncil({ projectPath: project, sessionId: session.id, kind: 'vote' as never, lineup: DEMO_LINEUP }),
      CouncilInputError
    );
    await assert.rejects(continueCouncil({ projectPath: project, sessionId: session.id }), /진행한 회의가 없습니다/);

    // 모델과 추론 강도는 회의마다 사용자가 정한다. 어느 입구(명령줄 · 앱 · 패널)로 들어와도 엔진이 마지막에 막는다.
    await assert.rejects(
      startCouncil({ projectPath: project, sessionId: session.id, kind: 'review' } as never),
      (err: unknown) => err instanceof CouncilInputError && /모델 조합과 추론 강도를 정해야 회의를 시작할 수 있습니다/.test(err.message)
    );
    // 앉는 도구의 자리가 빠진 조합도 받지 않는다(빠진 자리를 설정값으로 몰래 채우지 않는다).
    await assert.rejects(
      startCouncil({
        projectPath: project,
        sessionId: session.id,
        kind: 'review',
        lineup: { ...DEMO_LINEUP, agents: { claude: DEMO_LINEUP.agents.claude, agy: DEMO_LINEUP.agents.agy } },
      }),
      /Codex에 쓸 모델과 추론 강도가 정해지지 않았습니다/
    );
    await assert.rejects(
      startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: { ...DEMO_LINEUP, moderator: undefined as never } }),
      /사회자\(Claude Code\)에 쓸 모델과 추론 강도가 정해지지 않았습니다/
    );
    assert.deepEqual(fakes.trace(), [], '조건이 안 맞으면 AI를 한 번도 부르지 않는다');
    assert.ok(!(await exists(councilPaths(project, session.id).lock)));
  });
});

test('고른 모델 · 추론 강도는 빈 값까지 그대로 넘기고, 사회를 이어받는 쪽도 고른 모델만 쓴다', async () => {
  // 참석자인 Claude Code와 사회자인 Claude Code는 서로 다른 자리다. 강도를 비운 것은 "그 도구의 기본값"을 고른 것이다.
  const lineup: CouncilLineup = {
    preset: 'light',
    presetLabel: '가볍게',
    effort: 'low',
    effortLabel: '낮음',
    agents: {
      claude: { model: 'haiku', effort: '' },
      agy: { model: 'gemini-helium-low', effort: 'low' },
      codex: { model: '', effort: 'low' },
    },
    moderator: { model: 'opus', effort: 'max' },
    notes: ['Codex: 맞추지 못한 것이 있으면 이렇게 알립니다.'],
  };
  const seatOf = (fakes: FakeAgents, agentId: AgentId, step: string) => {
    const call = fakes.calls.find((item) => item.agentId === agentId && item.step === step);
    assert.ok(call, `호출이 있어야 한다: ${agentId}:${step}`);
    return [call.request.agentConfig.model, call.request.agentConfig.effort];
  };
  const project = await makeProject();

  await withFakes(demoReviewScript(), async (fakes) => {
    const session = await newSession(project);
    const done = await (
      await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', autoApproveBrief: true, lineup })
    ).finished;
    const council = councilOf(done);
    assert.equal(council.phase, 'done');

    assert.deepEqual(seatOf(fakes, 'claude', 'brief'), ['opus', 'max'], '사회자 자리');
    assert.deepEqual(seatOf(fakes, 'claude', 'triage'), ['opus', 'max']);
    assert.deepEqual(seatOf(fakes, 'claude', 'final'), ['opus', 'max']);
    // 이 테스트의 설정에는 Claude Code의 강도가 medium으로 들어 있다. 고른 빈 값이 그 설정값으로 되돌아가면 안 된다.
    assert.deepEqual(seatOf(fakes, 'claude', 'review'), ['haiku', ''], '참석자 자리는 고른 그대로');
    assert.deepEqual(seatOf(fakes, 'claude', 'verify'), ['haiku', '']);
    assert.deepEqual(seatOf(fakes, 'agy', 'review'), ['gemini-helium-low', 'low']);
    assert.deepEqual(seatOf(fakes, 'codex', 'review'), ['', 'low']);
    assert.deepEqual(seatOf(fakes, 'codex', 'raiser'), ['', 'low']);

    assert.deepEqual(council.lineup, lineup, '무엇을 골랐는지 회의 기록에 남는다');
    assert.deepEqual(
      [council.log[0].kind, council.log[0].text],
      ['info', '모델 조합 가볍게 · 추론 강도 낮음 — Claude Code haiku · 기본 강도 / AGY gemini-helium-low / Codex 기본 모델 · low / 사회자(Claude Code) opus · max']
    );
    assert.deepEqual([council.log[1].kind, council.log[1].text], ['warn', 'Codex: 맞추지 못한 것이 있으면 이렇게 알립니다.']);
    // 회의를 다시 읽어도 같다(파일에 남는다).
    assert.deepEqual((await readCouncilFile(project, session.id))?.council.lineup, lineup);
  });

  // 사회자가 실패하면 회의에 앉은 다른 도구가 이어받는다. 그때도 그 도구에 고른 모델 · 강도로 부른다.
  const takeover = demoReviewScript();
  const brief = takeover.claude?.brief;
  takeover.claude = { ...takeover.claude, brief: new Error('You have hit your usage limit') };
  takeover.agy = { ...takeover.agy, brief };
  await withFakes(takeover, async (fakes) => {
    const session = await newSession(project);
    const gate = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup })).finished;
    const council = councilOf(gate);
    assert.deepEqual(fakes.trace(), ['claude:brief', 'agy:brief']);
    assert.deepEqual(seatOf(fakes, 'agy', 'brief'), ['gemini-helium-low', 'low']);
    assert.deepEqual(council.moderator, { agentId: 'agy', modelOverride: 'gemini-helium-low', effortOverride: 'low' });
    assert.ok(council.log.some((entry) => entry.kind === 'warn' && entry.text === '남은 회의의 사회는 AGY(gemini-helium-low)가 맡습니다.'));
  });

  // 회의에 앉지 않은 도구는 고른 적이 없으므로 사회를 넘기지 않는다.
  const noBackup = demoReviewScript();
  noBackup.claude = { ...noBackup.claude, brief: new Error('down') };
  noBackup.agy = { ...noBackup.agy, brief };
  await withFakes(noBackup, async (fakes) => {
    const session = await newSession(project);
    const gate = await (
      await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', participantAgentIds: ['claude', 'claude'], lineup })
    ).finished;
    assert.deepEqual(fakes.trace(), ['claude:brief'], '참석자가 Claude Code뿐이면 AGY에게 넘기지 않는다');
    assert.equal(councilOf(gate).moderator.agentId, 'claude');
    assert.equal(councilOf(gate).phase, 'awaiting_brief', '사회자가 쓰지 못한 목적서는 안건을 옮겨 확인을 받는다');
  });
});

test('켜져 있어도 이 컴퓨터에 없는 도구는 기본 참석자 · 기본 사회자에서 빼고, 직접 고른 경우에만 오류로 알린다', async () => {
  // 기본 사회자(claude)가 없으면 첫 참석자인 agy가 목적서를 쓰게 되므로, agy에게 목적서 대본을 준다.
  const script = demoReviewScript();
  script.agy = { ...script.agy, brief: script.claude?.brief };

  await withFakes(script, async (fakes) => {
    const uninstall = (id: AgentId) => setAdapterForTesting(id, { ...getAdapter(id), binaryName: 'aicouncil-no-such-tool' });
    const restoreClaude = uninstall('claude');
    try {
      const project = await makeProject();
      const session = await newSession(project);

      // 사용자가 직접 고른 것은 조용히 다른 도구로 바꾸지 않는다.
      await assert.rejects(
        startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', participantAgentIds: ['claude', 'agy'], lineup: DEMO_LINEUP }),
        /참석자로 고른 .*설치되어 있지 않습니다/
      );
      await assert.rejects(
        startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', moderatorAgentId: 'claude', lineup: DEMO_LINEUP }),
        /사회자로 고른 .*설치되어 있지 않습니다/
      );
      assert.deepEqual(fakes.trace(), []);

      const gate = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
      const council = councilOf(gate);
      assert.deepEqual(
        council.participants.map((participant) => participant.agentId),
        ['agy', 'codex']
      );
      assert.equal(council.moderator.agentId, 'agy');
      assert.deepEqual(fakes.trace(), ['agy:brief']);

      // 남는 도구가 하나뿐이면 회의를 열지 않고, 왜 그런지 알려 준다.
      const restoreAgy = uninstall('agy');
      try {
        const lonely = await newSession(project);
        await assert.rejects(startCouncil({ projectPath: project, sessionId: lonely.id, kind: 'review', lineup: DEMO_LINEUP }), /2명 이상이어야 하는데.*1개뿐/);
      } finally {
        restoreAgy();
      }
    } finally {
      restoreClaude();
    }
  });
});

test('같은 도구를 여러 번 앉히면 이름에 번호가 붙고, 서로를 확인한다', async () => {
  const script: FakeScript = {
    claude: {
      brief: demoReviewScript().claude?.brief,
      review: (call) =>
        // 두 번 호출되는 같은 도구를 맡은 관점으로 가른다.
        call.request.prompt.includes('[맡은 관점] 사실 확인')
          ? { overall: '한 가지', findings: [{ title: '실패 처리 없음', detail: '깨진다', evidence: '1번 항목', suggestion: '임시 파일', severity: 'major' }] }
          : { overall: '문제 없음', findings: [] },
      triage: { plainSummary: '한 건', issues: [{ title: '실패 처리 없음', summary: '깨진다', findingIds: ['p1-F1'], category: 'check', question: '', suggestion: '', reason: '' }], glossary: [] },
      verify: repliesByTitle({ '실패 처리 없음': { stance: 'agree' } }),
      final: { plainSummary: '끝', answers: [], decisions: [], actionItems: [], userDecisions: [], glossary: [] },
    },
  };
  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const session = await newSession(project);
    const done = await (
      await startCouncil({
        projectPath: project,
        lineup: DEMO_LINEUP,
        sessionId: session.id,
        kind: 'review',
        participantAgentIds: ['claude', 'claude'],
        autoApproveBrief: true,
      })
    ).finished;
    const council = councilOf(done);
    assert.deepEqual(council.participants.map((p) => p.label), ['Claude Code 1', 'Claude Code 2']);
    assert.equal(issueByTitle(council, '실패 처리 없음').status, 'confirmed');
    assert.deepEqual(issueByTitle(council, '실패 처리 없음').stances.map((s) => s.participantId), ['p2']);
    assert.equal(fakes.trace().filter((call) => call === 'claude:verify').length, 1, '지적한 본인에게는 확인을 맡기지 않는다');
  });
});

const DISCUSS_BRIEF = (question: string) => ({
  plainSummary: '방식을 고릅니다.',
  goal: '방식을 고른다.',
  inScope: ['방식'],
  outOfScope: [],
  questions: [question],
  doneWhen: '',
  missingInfo: [],
  glossary: [],
});

/** 자유 회의 대본에서 쓰는 제안 한 건. 입장(stance)을 빼면 이 기능이 생기기 전의 답 형식이 된다. */
const proposes = (title: string, stance?: string, suggestion = '') => ({
  question: 1,
  title,
  detail: `${title} 설명`,
  evidence: '',
  suggestion,
  ...(stance ? { stance } : {}),
});

/** 사회자의 정리: 묶기만 하고, 분류는 실제 사회자가 틀렸던 값(confirmed)을 일부러 준다. */
const bundles = (...groups: Array<[string, string[]]>) => ({
  plainSummary: '제안을 정리했습니다.',
  issues: groups.map(([title, findingIds]) => ({ title, summary: `${title} 요약`, findingIds, category: 'confirmed', question: '', suggestion: '', reason: '' })),
  glossary: [],
});

const EMPTY_FINAL = { plainSummary: '정리했습니다.', answers: [], decisions: [], actionItems: [], userDecisions: [], glossary: [] };

async function runDiscuss(project: string, agenda: string): Promise<{ council: CouncilState; sessionId: string }> {
  const session = await newSession(project, agenda);
  const done = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'discuss', autoApproveBrief: true, lineup: DEMO_LINEUP })).finished;
  return { council: councilOf(done), sessionId: session.id };
}

const promptOf = (fakes: FakeAgents, agentId: string, step: string) => {
  const call = fakes.calls.find((item) => item.agentId === agentId && item.step === step);
  assert.ok(call, `호출이 있어야 한다: ${agentId}:${step}`);
  return call.request.prompt;
};

test('자유 회의: 제안을 모으고, 아직 입장을 밝히지 않은 참석자에게만 찬반을 물어 머릿수로 가른다', async () => {
  const script: FakeScript = {
    claude: {
      brief: DISCUSS_BRIEF('어떤 방식이 나은가?'),
      review: { overall: 'JSON을 권합니다.', findings: [proposes('JSON 파일로 저장', 'recommend', '파일이 커진다')] },
      // 둘이 같은 것을 적었다고 사회자가 '확인됨'으로 분류해도, 아직 답하지 않은 한 명에게 찬반을 묻는다.
      triage: bundles(['JSON 파일로 저장', ['p1-F1', 'p2-F1']], ['이진 파일로 저장', ['p3-F1']]),
      verify: repliesByTitle({ '이진 파일로 저장': { stance: 'disagree', reason: '고치기 어렵다' } }),
      raiser: repliesByTitle({ 'JSON 파일로 저장': { stance: 'maintain', reason: '크기는 문제가 되지 않는다' } }),
      final: { ...EMPTY_FINAL, answers: [{ question: '어떤 방식이 나은가?', answer: '2명이 JSON을 골랐습니다.', confidence: 'high' }] },
    },
    agy: {
      // 입장을 적지 않은 답(예전 형식): 첫 제안을 고른 것으로 본다.
      review: { overall: 'JSON', findings: [proposes('JSON 저장')] },
      verify: repliesByTitle({ '이진 파일로 저장': { stance: 'disagree', reason: '필요 없다' } }),
      raiser: repliesByTitle({ 'JSON 파일로 저장': { stance: 'maintain', reason: '읽을 수 있는 편이 중요하다' } }),
    },
    codex: {
      review: { overall: '이진', findings: [proposes('이진 파일로 저장', 'recommend', '읽기 어렵다')] },
      verify: repliesByTitle({ 'JSON 파일로 저장': { stance: 'disagree', reason: '파일이 너무 커진다' } }),
    },
  };
  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const { council, sessionId } = await runDiscuss(project, '저장 파일 형식을 뭐로 할지 의견을 모아 줘.');
    assert.equal(council.phase, 'done');

    const json = issueByTitle(council, 'JSON 파일로 저장');
    const binary = issueByTitle(council, '이진 파일로 저장');
    assert.deepEqual([json.pickedBy, json.raisedBy, json.opposedBy, json.askWhom], [['p1', 'p2'], ['p1', 'p2'], [], ['p3']]);
    assert.deepEqual([binary.pickedBy, binary.raisedBy, binary.opposedBy, binary.askWhom], [['p3'], ['p3'], [], ['p1', 'p2']]);
    assert.equal(json.status, 'confirmed');
    assert.equal(json.resolution, '찬성 2명 · 반대 1명으로 다수가 동의했습니다. 반대 의견이 남아 있습니다.');
    assert.deepEqual(
      json.stances.map((s) => [s.participantId, s.round, s.stance]),
      [
        ['p3', 1, 'disagree'],
        ['p1', 2, 'maintain'],
        ['p2', 2, 'maintain'],
      ],
      '반대 이유와 그에 대한 답이 기록으로 남는다'
    );
    assert.equal(binary.status, 'dropped');
    assert.equal(binary.resolution, '찬성 1명 · 반대 2명으로 다수가 반대했습니다.');

    // 호출: 사회자 3 + 제안 3 + 찬반 3 + 되묻기 2. 혼자 고른 쪽은 유지해도 결과가 같아 되묻지 않는다.
    assert.deepEqual(
      sorted(fakes.trace()),
      sorted(['claude:brief', 'claude:review', 'agy:review', 'codex:review', 'claude:triage', 'claude:verify', 'agy:verify', 'codex:verify', 'claude:raiser', 'agy:raiser', 'claude:final'])
    );

    // 찬반을 답하는 사람에게는 자기가 고른 제안을 다시 보여 주고, 제안마다 누가 골랐는지를 적어 준다.
    const asked = promptOf(fakes, 'codex', 'verify');
    assert.match(asked, /\[당신이 앞서 고른 제안\]\n- 이진 파일로 저장/);
    assert.match(asked, /### I1 JSON 파일로 저장\n- 요약: JSON 파일로 저장 요약\n- 고름: Claude Code, AGY\n/);
    assert.doesNotMatch(asked, /이진 파일로 저장 요약/, '자기가 고른 제안은 다시 묻지 않는다');
    assert.match(promptOf(fakes, 'claude', 'raiser'), /- Codex의 답: 반대 — 파일이 너무 커진다/);
    assert.match(promptOf(fakes, 'claude', 'final'), /- I1 \[지지 다수\] \(Q1의 답\) JSON 파일로 저장\n {2}요약: .+\n {2}우려: .+\n {2}고름: p1\(Claude Code\), p2\(AGY\)\n/);

    assert.deepEqual(council.final?.decisions, ['JSON 파일로 저장 (고른 참석자 2명)'], '사회자가 비워도 지지 다수 제안이 결정 사항으로 남는다');
    assert.deepEqual(council.final?.actionItems, [], '자유 회의는 지지 다수 제안을 자동으로 할 일로 만들지 않는다');
    assert.deepEqual(council.final?.userDecisions, []);

    // 중간 요약 사본은 찬반을 듣기 전의 모습이고, 자유 회의의 낱말로 적힌다.
    const midpoint = await fs.readFile(councilPaths(project, sessionId).checkpoint('midpoint'), 'utf8');
    assert.match(midpoint, /의견 듣는 중/);
    assert.doesNotMatch(midpoint, /확인 필요|지지 다수 1/, '중간 요약에 결과를 미리 적지 않는다');
  });
});

test('자유 회의: 모두가 처음부터 입장을 밝혔으면 찬반을 다시 묻지 않고, 반대를 받은 쪽만 한 번 답한다', async () => {
  const script: FakeScript = {
    claude: {
      brief: DISCUSS_BRIEF('언제 저장할까?'),
      review: { overall: '타이머', findings: [proposes('타이머 저장', 'recommend'), proposes('수동 저장', 'against', '저장을 잊으면 작업을 잃는다')] },
      triage: bundles(['타이머 저장', ['p1-F1', 'p2-F1', 'p3-F2']], ['수동 저장', ['p1-F2', 'p2-F2', 'p3-F1']]),
      raiser: repliesByTitle({ '타이머 저장': { stance: 'maintain', reason: '끊김은 줄일 수 있다' } }),
      final: (call) => {
        const ids = issueIdsByTitle(call.request.prompt);
        return {
          ...EMPTY_FINAL,
          decisions: [{ text: '타이머로 자동 저장한다.', issueId: ids.get('타이머 저장') ?? '' }],
          actionItems: [
            { text: '타이머 저장을 구현한다.', issueId: ids.get('타이머 저장') ?? '', doneWhen: '일정 간격으로 저장된다.' },
            // 기각된 제안을 근거로 한 할 일. 규칙이 걸러 내야 한다.
            { text: '저장 버튼도 만든다.', issueId: ids.get('수동 저장') ?? '', doneWhen: '버튼이 있다.' },
          ],
        };
      },
    },
    agy: {
      review: { overall: '타이머', findings: [proposes('타이머 저장', 'recommend'), proposes('수동 저장', 'against', '누르는 것을 잊는다')] },
      raiser: repliesByTitle({ '타이머 저장': { stance: 'amend', reason: '끊김은 맞는 지적이다', amendment: '입력이 멈춘 뒤에만 저장한다' } }),
    },
    codex: {
      review: { overall: '수동', findings: [proposes('수동 저장', 'recommend'), proposes('타이머 저장', 'against', '입력 중에 끊긴다')] },
    },
  };
  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const { council } = await runDiscuss(project, '저장을 언제 할지 정해 줘.');
    assert.equal(council.phase, 'done');

    const timer = issueByTitle(council, '타이머 저장');
    const manual = issueByTitle(council, '수동 저장');
    assert.deepEqual([timer.pickedBy, timer.opposedBy, timer.askWhom], [['p1', 'p2'], ['p3'], []]);
    assert.equal(timer.status, 'confirmed');
    assert.deepEqual(
      timer.stances.map((s) => [s.participantId, s.round, s.stance, s.reason]),
      [
        ['p3', 1, 'disagree', '입력 중에 끊긴다'],
        ['p1', 2, 'maintain', '끊김은 줄일 수 있다'],
        ['p2', 2, 'amend', '끊김은 맞는 지적이다'],
      ],
      '처음부터 권하지 않는다고 한 이유가 반대 기록이 되고, 지지한 쪽이 그 이유에 답한다'
    );
    assert.equal(timer.stances[2].amendment, '입력이 멈춘 뒤에만 저장한다');
    // 수동 저장은 고른 한 명이 유지해도 반대 둘을 넘지 못하므로 아무도 부르지 않고 그 자리에서 가른다.
    assert.deepEqual([manual.pickedBy, manual.opposedBy, manual.status], [['p3'], ['p1', 'p2'], 'dropped']);
    assert.equal(manual.resolution, '찬성 1명 · 반대 2명으로 다수가 반대했습니다.');

    assert.deepEqual(
      sorted(fakes.trace()),
      sorted(['claude:brief', 'claude:review', 'agy:review', 'codex:review', 'claude:triage', 'claude:raiser', 'agy:raiser', 'claude:final']),
      '새로 물어볼 사람이 없으면 찬반 차례를 건너뛴다'
    );
    const again = promptOf(fakes, 'agy', 'raiser');
    assert.match(again, /- 고름: Claude Code, AGY \/ 권하지 않음: Codex/);
    assert.match(again, /- \[Codex · 권하지 않음\] 우려: 입력 중에 끊긴다/);
    assert.match(again, /- Codex의 답: 반대 — 입력 중에 끊긴다/);
    assert.doesNotMatch(again, /수동 저장 요약/, '이미 갈린 제안은 다시 보여 주지 않는다');

    assert.deepEqual(council.final?.decisions, ['타이머로 자동 저장한다.']);
    assert.deepEqual(council.final?.actionItems.map((item) => item.text), ['타이머 저장을 구현한다.']);
  });
});

test('자유 회의: 참석자마다 다른 제안을 고르면 전부 기각으로 끝내지 않고 사용자 결정 하나로 묶는다', async () => {
  const against = (...titles: string[]) =>
    repliesByTitle(Object.fromEntries(titles.map((title) => [title, { stance: 'disagree', reason: `${title}보다 내 선택이 낫다` }])));
  const script: FakeScript = {
    claude: {
      brief: DISCUSS_BRIEF('무엇으로 저장할까?'),
      review: { overall: 'X', findings: [proposes('X 방식', 'recommend')] },
      triage: bundles(['X 방식', ['p1-F1']], ['Y 방식', ['p2-F1']], ['Z 방식', ['p3-F1']]),
      verify: against('Y 방식', 'Z 방식'),
      // 사회자는 "직접 정하셔야 한다"고만 쓰고 선택지를 비워 둔다(실제 시험에서 나온 모양).
      final: { ...EMPTY_FINAL, plainSummary: '세 참석자의 선택이 모두 달라 직접 정하셔야 합니다.' },
    },
    agy: { review: { overall: 'Y', findings: [proposes('Y 방식', 'recommend')] }, verify: against('X 방식', 'Z 방식') },
    codex: { review: { overall: 'Z', findings: [proposes('Z 방식', 'recommend')] }, verify: against('X 방식', 'Y 방식') },
  };
  await withFakes(script, async (fakes) => {
    const project = await makeProject();
    const { council } = await runDiscuss(project, '저장 방식을 정해 줘.');
    assert.equal(council.phase, 'done');
    assert.deepEqual(
      council.issues.map((issue) => [issue.title, issue.status, issue.pickedBy]),
      [
        ['X 방식', 'needs_user', ['p1']],
        ['Y 방식', 'needs_user', ['p2']],
        ['Z 방식', 'needs_user', ['p3']],
      ]
    );
    assert.match(council.issues[0].resolution ?? '', /다수의 지지를 얻은 제안이 없습니다\(이 제안을 고른 참석자 1명\)/);
    assert.equal(fakes.trace().filter((call) => call.endsWith(':raiser')).length, 0, '혼자 고른 쪽은 유지해도 결과가 같아 되묻지 않는다');
    assert.equal(fakes.trace().length, 9, '사회자 3 + 제안 3 + 찬반 3');

    assert.match(promptOf(fakes, 'claude', 'final'), /- I1 \[결정 필요\] \(Q1의 답\) X 방식/);
    assert.deepEqual(council.final?.userDecisions, [
      {
        issueId: 'I1, I2, I3',
        question: '무엇으로 저장할까? — 참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.',
        options: [
          { label: 'X 방식', supporters: ['p1'], reason: 'X 방식 요약' },
          { label: 'Y 방식', supporters: ['p2'], reason: 'Y 방식 요약' },
          { label: 'Z 방식', supporters: ['p3'], reason: 'Z 방식 요약' },
        ],
      },
    ]);
    assert.deepEqual(council.final?.decisions, []);
    assert.deepEqual(council.final?.actionItems, []);
  });
});

test('진행하던 프로그램이 죽어 남은 "진행 중" 상태는 오류로 정리하고, 살아 있는 실행은 건드리지 않는다', async () => {
  await withFakes(demoReviewScript(), async () => {
    const project = await makeProject();
    const session = await newSession(project);
    const gate = await (await startCouncil({ projectPath: project, sessionId: session.id, kind: 'review', lineup: DEMO_LINEUP })).finished;
    const paths = councilPaths(project, session.id);

    // 검토 도중 프로세스가 사라진 상황을 만든다.
    const council = councilOf(gate);
    council.phase = 'reviewing';
    council.participants[0].status = 'working';
    gate.runStatus = 'running';
    await persistLiveSession(gate);

    // 다른 프로세스가 살아서 돌리는 중이면(잠금이 살아 있으면) 그대로 둔다.
    const liveLock = { pid: process.ppid, startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() };
    await fs.writeFile(paths.lock, JSON.stringify(liveLock), 'utf8');
    const live = await getCouncilSnapshot({ projectPath: project, sessionId: session.id });
    assert.equal(live.council?.phase, 'reviewing');
    assert.equal(live.running, true);
    await assert.rejects(continueCouncil({ projectPath: project, sessionId: session.id }), CouncilBusyError);

    // 잠금의 시각이 오래 멈춰 있으면 죽은 것으로 본다.
    const staleLock = { ...liveLock, heartbeatAt: new Date(Date.now() - 60_000).toISOString() };
    await fs.writeFile(paths.lock, JSON.stringify(staleLock), 'utf8');
    const dead = await getCouncilSnapshot({ projectPath: project, sessionId: session.id });
    assert.equal(dead.council?.phase, 'error');
    assert.equal(dead.runStatus, 'error');
    assert.equal(dead.running, false);
    assert.ok(dead.council?.participants.every((p) => p.status !== 'working'));
    assert.match(dead.council?.error ?? '', /각자 검토/);

    // 정리된 뒤에는 같은 목적서로 다시 진행할 수 있다(남은 잠금 파일은 새 실행이 넘겨받는다).
    const done = await (await continueCouncil({ projectPath: project, sessionId: session.id })).finished;
    assert.equal(councilOf(done).phase, 'done');
  });
});

test('결론의 수정 목록을 TASKS로 내보내고, 원래 있던 내용은 옆에 남긴다', async () => {
  await withFakes(demoReviewScript(), async () => {
    const project = await makeProject();
    const session = await newSession(project);
    await assert.rejects(exportCouncilTasks({ projectPath: project, sessionId: session.id }), CouncilInputError);

    const done = await runToEnd(project, session.id);
    const dir = councilPaths(project, session.id).dir;
    // 사용자가 예전에 적어 둔 할 일이 있었다고 치자.
    done.tasksMarkdown = '# Tasks\n\n- [ ] [T1] 예전 할 일 | 완료기준: 예전 기준\n';
    await persistLiveSession(done);

    const exported = await exportCouncilTasks({ projectPath: project, sessionId: session.id });
    assert.equal(exported.tasks.length, 2);
    assert.match(exported.tasksMarkdown, /^- \[ \] \[T1\] 계획서 1번 항목에 .* \(쟁점 I\d\) \| 완료기준: 1번 항목에/m);
    assert.match(exported.specMarkdown, /미결 사항/);
    assert.equal(await fs.readFile(path.join(dir, 'TASKS.md'), 'utf8'), exported.tasksMarkdown);

    const backups = (await fs.readdir(dir)).filter((name) => name.startsWith('TASKS.before-'));
    assert.equal(backups.length, 1);
    assert.match(await fs.readFile(path.join(dir, backups[0]), 'utf8'), /예전 할 일/);

    await exportCouncilTasks({ projectPath: project, sessionId: session.id });
    assert.equal(
      (await fs.readdir(dir)).filter((name) => name.startsWith('TASKS.before-')).length,
      1,
      '같은 내용을 다시 내보낼 때는 사본을 또 만들지 않는다'
    );
  });
});
