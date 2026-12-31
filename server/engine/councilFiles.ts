import fs from 'node:fs/promises';
import path from 'node:path';
import type { CouncilCheckpoint, CouncilFile, SessionState } from '../../shared/types.js';
import { isCouncilActivePhase } from '../../shared/councilLabels.js';
import { renderCouncilMarkdown, renderCouncilReport, type CouncilReportInput } from '../report/councilReport.js';
import { getSessionDir, writeFileAtomic } from '../workspace/files.js';

// 회의가 세션 폴더에 남기는 파일들.
//
//   council.json   회의 상태만 담은 작은 파일. 명령줄 · Orca 패널이 읽는 약속된 모양(CouncilFile)이다.
//                  session.json은 릴레이 기록 때문에 수 MB가 될 수 있어 밖에서 자주 읽기에 맞지 않다.
//   COUNCIL.md     에이전트와 사람이 읽는 요약
//   report.html    항상 최신 상태로 덮어쓰는 보고서
//   checkpoints/   초기 플랜 · 중간 요약 · 최종 요약 시점에 고정해 두는 사본 (브라우저용 .html + 대화에 끼워 넣는 .embed.html)
//   run.lock       실행 중 표시(다른 프로세스가 같은 회의를 동시에 돌리지 못하게)
//   abort.flag     다른 프로세스가 남기는 중단 요청

const CHECKPOINT_FILE: Record<CouncilCheckpoint, string> = {
  plan: '1-plan.html',
  midpoint: '2-midpoint.html',
  final: '3-final.html',
};

// 진행 중인 보고서를 열어 둔 브라우저가 스스로 새로고침하는 주기. 읽는 도중 화면이 자주 바뀌지 않을 만큼 길게.
const REPORT_REFRESH_SEC = 10;

export function councilPaths(projectPath: string, sessionId: string) {
  const dir = getSessionDir(projectPath, sessionId);
  return {
    dir,
    councilJson: path.join(dir, 'council.json'),
    markdown: path.join(dir, 'COUNCIL.md'),
    report: path.join(dir, 'report.html'),
    checkpoint: (key: CouncilCheckpoint) => path.join(dir, 'checkpoints', CHECKPOINT_FILE[key]),
    /** 같은 시점을 대화 화면(Orca)에 끼워 넣는 모양으로 그린 사본. */
    checkpointEmbed: (key: CouncilCheckpoint) => path.join(dir, 'checkpoints', CHECKPOINT_FILE[key].replace(/\.html$/, '.embed.html')),
    lock: path.join(dir, 'run.lock'),
    abortFlag: path.join(dir, 'abort.flag'),
    runLog: path.join(dir, 'run.log'),
  };
}

export function toReportInput(session: SessionState): CouncilReportInput | null {
  if (!session.council) return null;
  return {
    sessionId: session.id,
    title: session.title,
    agenda: session.agenda,
    projectPath: session.projectPath,
    pinnedFiles: session.pinnedFiles,
    council: session.council,
  };
}

/** 보고서 파일의 경로를 회의 상태에 적어 둔다. session.json에 같이 저장되도록 저장 전에 부른다. */
export function stampReportPaths(session: SessionState, checkpoint?: CouncilCheckpoint): void {
  const council = session.council;
  if (!council) return;
  const paths = councilPaths(session.projectPath, session.id);
  council.reportPath = paths.report;
  if (checkpoint) council.checkpoints[checkpoint] = paths.checkpoint(checkpoint);
}

export async function writeCouncilArtifacts(session: SessionState, checkpoint?: CouncilCheckpoint): Promise<void> {
  const input = toReportInput(session);
  if (!input) return;
  const paths = councilPaths(session.projectPath, session.id);
  await fs.mkdir(paths.dir, { recursive: true });

  if (checkpoint) {
    await fs.mkdir(path.dirname(paths.checkpoint(checkpoint)), { recursive: true });
    await writeFileAtomic(
      paths.checkpoint(checkpoint),
      renderCouncilReport(input, { variant: 'standalone', upTo: checkpoint })
    );
    // 대화에 끼워 넣는 모양도 지금 그려 둔다. 나중에 다시 그리면 그사이 바뀐 쟁점 상태가 들어가
    // "중간 요약 시점의 사본"이라고 적힌 문서에 끝난 뒤의 상태가 보이게 된다.
    await writeFileAtomic(
      paths.checkpointEmbed(checkpoint),
      renderCouncilReport(input, { variant: 'embed', upTo: checkpoint })
    );
  }

  await writeFileAtomic(
    paths.report,
    renderCouncilReport(input, {
      variant: 'standalone',
      autoRefreshSec: isCouncilActivePhase(input.council.phase) ? REPORT_REFRESH_SEC : 0,
    })
  );
  await writeFileAtomic(paths.markdown, renderCouncilMarkdown(input));

  const file: CouncilFile = {
    version: 1,
    sessionId: session.id,
    title: session.title,
    agenda: session.agenda,
    projectPath: session.projectPath,
    pinnedFiles: session.pinnedFiles,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage,
    updatedAt: session.updatedAt,
    council: input.council,
  };
  await writeFileAtomic(paths.councilJson, JSON.stringify(file, null, 2));
}

export async function readCouncilFile(projectPath: string, sessionId: string): Promise<CouncilFile | null> {
  const file = councilPaths(projectPath, sessionId).councilJson;
  // 쓰는 쪽이 이름을 바꾸는 찰나에 읽으면 실패할 수 있어 한 번 더 본다.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as CouncilFile;
      if (parsed && typeof parsed === 'object' && parsed.council) return parsed;
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
  return null;
}

// ── 실행 잠금 · 중단 요청 ────────────────────────────────────────────────────

interface RunLock {
  pid: number;
  startedAt: string;
  heartbeatAt: string;
}

const HEARTBEAT_MS = 4000;
// 살아 있는 실행은 4초마다 시각을 갱신한다. 이보다 오래 멈춰 있으면 비정상 종료로 본다.
const STALE_MS = 20_000;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM은 "있지만 건드릴 권한이 없다"는 뜻이므로 살아 있는 것으로 본다.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function readLock(lockPath: string): Promise<RunLock | null> {
  // 실행 쪽이 4초마다 이 파일을 덮어쓴다. 그 찰나에 읽으면 빈 내용이 보일 수 있는데, 이를 "잠금 없음"으로
  // 받아들이면 멀쩡히 도는 회의를 멈춘 것으로 처리하게 되므로 파일이 있는 한 몇 번 더 읽어 본다.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const parsed = JSON.parse(await fs.readFile(lockPath, 'utf8')) as RunLock;
      if (typeof parsed?.pid === 'number') return parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

function isLive(lock: RunLock): boolean {
  const beat = Date.parse(lock.heartbeatAt);
  return Number.isFinite(beat) && Date.now() - beat < STALE_MS && isProcessAlive(lock.pid);
}

/** 이 프로세스가 아닌 다른 프로세스(명령줄 실행 등)가 이 회의를 돌리고 있는가. */
export async function isRunningElsewhere(projectPath: string, sessionId: string): Promise<boolean> {
  const lock = await readLock(councilPaths(projectPath, sessionId).lock);
  return Boolean(lock && lock.pid !== process.pid && isLive(lock));
}

export class CouncilBusyError extends Error {}

/** 요청 내용이 잘못됐을 때(안건 없음, 참석자 부족, 모델 조합을 정하지 않음 등). HTTP에서는 400으로 돌려준다. */
export class CouncilInputError extends Error {}

/**
 * 실행 잠금을 잡고, 잡고 있는 동안 주기적으로 살아 있음을 알리면서 중단 요청 파일을 살핀다.
 * 돌려주는 함수를 부르면 잠금을 푼다.
 */
export async function holdRunLock(
  projectPath: string,
  sessionId: string,
  onAbortRequested: () => void
): Promise<() => Promise<void>> {
  const paths = councilPaths(projectPath, sessionId);
  await fs.mkdir(paths.dir, { recursive: true });

  const startedAt = new Date().toISOString();
  const body = (): string =>
    JSON.stringify({ pid: process.pid, startedAt, heartbeatAt: new Date().toISOString() } satisfies RunLock);

  for (let attempt = 0; ; attempt += 1) {
    try {
      // 'wx': 이미 있으면 실패한다. 두 프로세스가 동시에 시작해도 한쪽만 잡는다.
      await fs.writeFile(paths.lock, body(), { encoding: 'utf8', flag: 'wx' });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 2) throw err;
      const existing = await readLock(paths.lock);
      if (existing && existing.pid !== process.pid && isLive(existing)) {
        throw new CouncilBusyError('다른 곳에서 이 회의가 이미 진행 중입니다.');
      }
      await fs.rm(paths.lock, { force: true });
    }
  }
  // 지난 실행에 남은 중단 요청이 새 실행을 바로 멈추지 않게 치운다.
  await fs.rm(paths.abortFlag, { force: true }).catch(() => {});

  const timer = setInterval(() => {
    void (async () => {
      try {
        await fs.writeFile(paths.lock, body(), 'utf8');
        await fs.access(paths.abortFlag);
        await fs.rm(paths.abortFlag, { force: true });
        onAbortRequested();
      } catch {
        // 중단 요청 파일이 없는 것이 보통이다.
      }
    })();
  }, HEARTBEAT_MS);
  timer.unref();

  return async () => {
    clearInterval(timer);
    const current = await readLock(paths.lock);
    if (!current || current.pid === process.pid) {
      await fs.rm(paths.lock, { force: true }).catch(() => {});
    }
  };
}

/** 다른 프로세스가 돌리는 회의에 중단을 요청한다. 실행 쪽이 몇 초 안에 알아채고 멈춘다. */
export async function requestAbortElsewhere(projectPath: string, sessionId: string): Promise<void> {
  const paths = councilPaths(projectPath, sessionId);
  await fs.mkdir(paths.dir, { recursive: true });
  await fs.writeFile(paths.abortFlag, new Date().toISOString(), 'utf8');
}
