import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionState } from '../../shared/types.js';
import { getSessionDir, loadSession, saveSession } from '../workspace/files.js';
import { eventBus } from './bus.js';

// Keeps a single live in-memory reference per active session so UI toggles
// (such as switching 안전 <-> 반자동 mid-run) take effect immediately without disk races.
const liveSessions = new Map<string, SessionState>();

// 이 프로세스가 마지막으로 읽거나 쓴 session.json의 수정 시각.
// 명령줄 · Orca에서 돌린 회의는 다른 프로세스가 같은 파일을 고치므로, 디스크 쪽이 더 새로우면 다시 읽는다.
const syncedMtime = new Map<string, number>();

function makeKey(projectPath: string, sessionId: string): string {
  return `${projectPath.toLowerCase()}::${sessionId}`;
}

async function readMtime(projectPath: string, sessionId: string): Promise<number | null> {
  try {
    const stat = await fs.stat(path.join(getSessionDir(projectPath, sessionId), 'session.json'));
    return stat.mtimeMs;
  } catch {
    return null;
  }
}

export async function getLiveSession(
  projectPath: string,
  sessionId: string
): Promise<SessionState> {
  const key = makeKey(projectPath, sessionId);
  const cached = liveSessions.get(key);
  if (cached) {
    // 이 프로세스가 실행 중인 세션은 메모리 쪽이 항상 최신이다(실행 도중 디스크로 되돌아가면 안 된다).
    if (eventBus.isRunning(sessionId)) return cached;
    const mtime = await readMtime(projectPath, sessionId);
    const known = syncedMtime.get(key);
    if (mtime === null || (known !== undefined && mtime <= known)) return cached;
    try {
      const reloaded = await loadSession(projectPath, sessionId);
      liveSessions.set(key, reloaded);
      syncedMtime.set(key, mtime);
      return reloaded;
    } catch {
      // 다른 프로세스가 쓰는 도중이라 읽기에 실패했을 수 있다. 가진 것을 그대로 주고 다음 요청에서 다시 본다.
      return cached;
    }
  }
  const mtime = await readMtime(projectPath, sessionId);
  const loaded = await loadSession(projectPath, sessionId);
  liveSessions.set(key, loaded);
  if (mtime !== null) syncedMtime.set(key, mtime);
  return loaded;
}

/**
 * 캐시를 믿지 않고 디스크의 내용으로 다시 읽는다.
 * 다른 프로세스가 방금 끝내며 남긴 저장을 놓치면 안 되는 판단(멈춘 실행 정리 등) 직전에 쓴다.
 */
export async function reloadLiveSession(
  projectPath: string,
  sessionId: string
): Promise<SessionState> {
  const key = makeKey(projectPath, sessionId);
  const cached = liveSessions.get(key);
  if (cached && eventBus.isRunning(sessionId)) return cached;
  const mtime = await readMtime(projectPath, sessionId);
  const loaded = await loadSession(projectPath, sessionId);
  liveSessions.set(key, loaded);
  if (mtime !== null) syncedMtime.set(key, mtime);
  return loaded;
}

export function setLiveSession(session: SessionState): void {
  liveSessions.set(makeKey(session.projectPath, session.id), session);
}

export async function persistLiveSession(session: SessionState): Promise<void> {
  setLiveSession(session);
  await saveSession(session);
  const mtime = await readMtime(session.projectPath, session.id);
  if (mtime !== null) syncedMtime.set(makeKey(session.projectPath, session.id), mtime);
}

export function evictLiveSession(projectPath: string, sessionId: string): void {
  const key = makeKey(projectPath, sessionId);
  liveSessions.delete(key);
  syncedMtime.delete(key);
}
