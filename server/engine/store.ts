import type { SessionState } from '../../shared/types.js';
import { loadSession, saveSession } from '../workspace/files.js';

// Keeps a single live in-memory reference per active session so UI toggles
// (such as switching 안전 <-> 반자동 mid-run) take effect immediately without disk races.
const liveSessions = new Map<string, SessionState>();

function makeKey(projectPath: string, sessionId: string): string {
  return `${projectPath.toLowerCase()}::${sessionId}`;
}

export async function getLiveSession(
  projectPath: string,
  sessionId: string
): Promise<SessionState> {
  const key = makeKey(projectPath, sessionId);
  const cached = liveSessions.get(key);
  if (cached) return cached;
  const loaded = await loadSession(projectPath, sessionId);
  liveSessions.set(key, loaded);
  return loaded;
}

export function setLiveSession(session: SessionState): void {
  liveSessions.set(makeKey(session.projectPath, session.id), session);
}

export async function persistLiveSession(session: SessionState): Promise<void> {
  setLiveSession(session);
  await saveSession(session);
}

export function evictLiveSession(projectPath: string, sessionId: string): void {
  liveSessions.delete(makeKey(projectPath, sessionId));
}
