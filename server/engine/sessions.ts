import fs from 'node:fs/promises';
import path from 'node:path';
import type { AgentId, SessionMode, SessionState } from '../../shared/types.js';
import { loadConfig } from '../config.js';
import { getSessionDir, inspectProject, makeSessionId, toPosix } from '../workspace/files.js';
import { ensureRelayInitialized } from './relay.js';
import { persistLiveSession } from './store.js';

export interface CreateSessionParams {
  projectPath: string;
  title?: string;
  agenda?: string;
  rolePresetId?: string;
  agentA?: AgentId;
  agentB?: AgentId;
  mode?: SessionMode;
  pinnedFiles?: string[];
  /** 세션 폴더 이름에 제목 대신 쓸 낱말. 명령줄처럼 이름을 다시 입력해야 하는 곳에서 영문 · 숫자로만 된 이름이 필요할 때. */
  idSlug?: string;
}

/**
 * 세션을 새로 만들어 저장한다.
 * 앱(HTTP)과 명령줄이 서로 다른 초기값으로 세션을 만들면 한쪽에서 만든 세션이 다른 쪽에서 열리지 않을 수 있어 한곳에 둔다.
 */
export async function createSession(params: CreateSessionParams): Promise<SessionState> {
  const project = await inspectProject(params.projectPath);
  const config = await loadConfig();
  const title = (params.title || '새 핸드오프 세션').trim();
  const now = new Date().toISOString();
  const agentA: AgentId = params.agentA ?? 'claude';
  const agentB: AgentId = params.agentB ?? 'agy';

  // 세션 이름은 초 단위 시각 + 제목이라, 같은 제목으로 같은 초에 두 번 만들면 겹친다(명령줄로 연달아 시작할 때).
  // 겹치면 먼저 만든 세션을 덮어쓰게 되므로 뒤에 번호를 붙여 피한다.
  const baseId = makeSessionId(params.idSlug?.trim() || title);
  let id = baseId;
  for (let n = 2; await exists(getSessionDir(project.rootPath, id)); n += 1) id = `${baseId}-${n}`;

  const session: SessionState = {
    id,
    title,
    projectPath: project.rootPath,
    isGitRepo: project.isGitRepo,
    mode: params.mode || 'relay',
    automationMode: 'semi-auto',
    rolePresetId: params.rolePresetId || config.rolePresets[0]?.id || 'general-design',
    agentA,
    agentB,
    workerAgent: agentA,
    reviewerAgent: agentB,
    agenda: params.agenda || '',
    pinnedFiles: params.pinnedFiles ?? [],
    verifyCommand: '',
    semiAutoRounds: config.defaultDebateRounds,
    maxRetries: config.maxAutoRetries,
    currentRound: 0,
    runStatus: 'idle',
    turns: [],
    specMarkdown: '',
    tasksMarkdown: '',
    tasks: [],
    buildAttempts: [],
    createdAt: now,
    updatedAt: now,
  };

  ensureRelayInitialized(session, config);
  await persistLiveSession(session);
  return session;
}

async function exists(target: string): Promise<boolean> {
  return fs.access(target).then(
    () => true,
    () => false
  );
}

/**
 * 명령줄로 받은 파일 경로를 세션이 쓰는 모양(프로젝트 폴더 기준 상대 경로, `/` 구분)으로 바꾼다.
 * 프로젝트 밖이거나 없는 파일은 조용히 빼지 않고 따로 돌려준다 — 검토 대상이 빠진 채 회의가 도는 것을
 * 사용자가 모르면 "검토했다"는 결과를 잘못 믿게 된다.
 */
export async function resolvePinnedFiles(
  projectPath: string,
  files: string[],
  baseDir = process.cwd()
): Promise<{ pinned: string[]; rejected: Array<{ file: string; reason: string }> }> {
  const root = path.resolve(projectPath);
  const pinned: string[] = [];
  const rejected: Array<{ file: string; reason: string }> = [];

  for (const file of files) {
    const raw = file.trim();
    if (!raw) continue;
    // 프로젝트 기준 경로를 먼저 보고, 없으면 명령을 실행한 위치 기준으로 본다.
    const candidates = path.isAbsolute(raw) ? [raw] : [path.resolve(root, raw), path.resolve(baseDir, raw)];
    let found: string | null = null;
    let anyInside = false;
    for (const abs of candidates) {
      const rel = path.relative(root, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      anyInside = true;
      const stat = await fs.stat(abs).catch(() => null);
      if (stat?.isFile()) {
        found = toPosix(rel);
        break;
      }
    }
    if (found) {
      if (!pinned.includes(found)) pinned.push(found);
    } else {
      rejected.push({ file: raw, reason: anyInside ? '파일을 찾지 못했습니다' : '프로젝트 폴더 밖의 파일입니다' });
    }
  }
  return { pinned, rejected };
}
