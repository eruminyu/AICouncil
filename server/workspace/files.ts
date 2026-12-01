import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  BuildAttempt,
  DebateTurn,
  FileNode,
  ProjectInfo,
  SessionState,
  SessionSummary,
} from '../../shared/types.js';

const execFileAsync = promisify(execFile);

export const COUNCIL_DIR_NAME = '.ai-council';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'bin',
  'obj',
  'Library',
  'Temp',
  'Logs',
  COUNCIL_DIR_NAME,
]);

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

export async function inspectProject(projectPath: string): Promise<ProjectInfo> {
  const resolved = path.resolve(projectPath);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`유효한 디렉터리가 아닙니다: ${resolved}`);
  }

  let isGitRepo = false;
  let gitBranch: string | undefined;
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', resolved, 'rev-parse', '--is-inside-work-tree'],
      { windowsHide: true }
    );
    if (stdout.trim() === 'true') {
      isGitRepo = true;
      const br = await execFileAsync(
        'git',
        ['-C', resolved, 'rev-parse', '--abbrev-ref', 'HEAD'],
        { windowsHide: true }
      ).catch(() => ({ stdout: '' }));
      gitBranch = br.stdout.trim() || undefined;
    }
  } catch {
    isGitRepo = false;
  }

  return {
    rootPath: resolved,
    name: path.basename(resolved) || resolved,
    isGitRepo,
    gitBranch,
  };
}

export async function scanProjectTree(
  projectPath: string,
  maxDepth = 4,
  maxNodes = 400
): Promise<FileNode[]> {
  let count = 0;

  async function walk(dir: string, relBase: string, depth: number): Promise<FileNode[]> {
    if (depth > maxDepth || count >= maxNodes) return [];
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const nodes: FileNode[] = [];
    for (const entry of entries) {
      if (count >= maxNodes) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        count++;
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        const children = await walk(path.join(dir, entry.name), rel, depth + 1);
        nodes.push({ name: entry.name, path: rel, type: 'dir', children });
      } else if (entry.isFile()) {
        count++;
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        const st = await fs.stat(path.join(dir, entry.name)).catch(() => null);
        nodes.push({ name: entry.name, path: rel, type: 'file', size: st?.size });
      }
    }
    return nodes;
  }

  return walk(path.resolve(projectPath), '', 0);
}

export async function readPinnedFiles(
  projectPath: string,
  pinnedFiles: string[],
  maxBytesPerFile = 64_000,
  maxTotalBytes = 180_000
): Promise<Array<{ path: string; content: string; truncated: boolean }>> {
  const root = path.resolve(projectPath);
  const results: Array<{ path: string; content: string; truncated: boolean }> = [];
  let totalBytes = 0;

  for (const rel of pinnedFiles) {
    if (totalBytes >= maxTotalBytes) break;
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root)) continue; // path traversal guard
    try {
      const buf = await fs.readFile(abs);
      // Skip likely binary files
      if (buf.subarray(0, 512).includes(0)) continue;
      const limit = Math.min(maxBytesPerFile, maxTotalBytes - totalBytes);
      const truncated = buf.byteLength > limit;
      const slice = truncated ? buf.subarray(0, limit) : buf;
      totalBytes += slice.byteLength;
      results.push({
        path: rel,
        content: slice.toString('utf8'),
        truncated,
      });
    } catch {
      // Ignore unreadable or removed files
    }
  }
  return results;
}

export function getSessionDir(projectPath: string, sessionId: string): string {
  return path.join(path.resolve(projectPath), COUNCIL_DIR_NAME, 'sessions', sessionId);
}

export function makeSessionId(title: string): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const slug = title
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return slug ? `${stamp}_${slug}` : `${stamp}_session`;
}

export async function listSessions(projectPath: string): Promise<SessionSummary[]> {
  const sessionsRoot = path.join(path.resolve(projectPath), COUNCIL_DIR_NAME, 'sessions');
  let dirs;
  try {
    dirs = await fs.readdir(sessionsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const summaries: SessionSummary[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const metaPath = path.join(sessionsRoot, d.name, 'session.json');
    try {
      const raw = await fs.readFile(metaPath, 'utf8');
      const s = JSON.parse(raw) as SessionState;
      summaries.push({
        id: s.id,
        title: s.title,
        mode: s.mode,
        runStatus: s.runStatus,
        updatedAt: s.updatedAt,
        turnCount: s.turns.length,
        relayTurnCount: Array.isArray(s.relayTurns) ? s.relayTurns.length : 0,
        tasksDone: s.tasks.filter((t) => t.completed).length,
        tasksTotal: s.tasks.length,
      });
    } catch {
      // ignore corrupted entry
    }
  }

  summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return summaries;
}

export async function loadSession(projectPath: string, sessionId: string): Promise<SessionState> {
  const dir = getSessionDir(projectPath, sessionId);
  const raw = await fs.readFile(path.join(dir, 'session.json'), 'utf8');
  const state = JSON.parse(raw) as SessionState;

  // Also refresh SPEC.md, TASKS.md, and HANDOFF.md if user edited them directly in IDE
  const spec = await fs.readFile(path.join(dir, 'SPEC.md'), 'utf8').catch(() => null);
  if (spec !== null) state.specMarkdown = spec;
  const tasksMd = await fs.readFile(path.join(dir, 'TASKS.md'), 'utf8').catch(() => null);
  if (tasksMd !== null) state.tasksMarkdown = tasksMd;
  const handoffMd = await fs.readFile(path.join(dir, 'HANDOFF.md'), 'utf8').catch(() => null);
  if (handoffMd !== null) state.handoffMarkdown = handoffMd;

  return state;
}

function renderTranscriptMarkdown(session: SessionState): string {
  const lines: string[] = [
    `# ${session.title}`,
    '',
    `- **프로젝트**: \`${session.projectPath}\``,
    `- **에이전트**: A=\`${session.agentA}\`, B=\`${session.agentB}\``,
    `- **역할 프리셋**: \`${session.rolePresetId}\``,
    `- **생성 시각**: ${session.createdAt}`,
    `- **최근 갱신**: ${session.updatedAt}`,
    '',
    '## 안건 (Agenda)',
    '',
    session.agenda || '(미입력)',
    '',
  ];

  if (session.pinnedFiles.length > 0) {
    lines.push('## 참고 파일 (Pinned Context)', '');
    for (const f of session.pinnedFiles) {
      lines.push(`- \`${f}\``);
    }
    lines.push('');
  }

  lines.push('---', '', '## 토론 기록', '');

  for (const turn of session.turns as DebateTurn[]) {
    const tag = turn.agentId ? `${turn.roleLabel} (${turn.agentId})` : turn.roleLabel;
    const ultraMark = turn.ultraBoost ? ' [ULTRA]' : '';
    lines.push(`### [Round ${turn.round}] ${tag}${ultraMark}`);
    lines.push(`> 시각: ${turn.createdAt} · 상태: ${turn.status}`);
    lines.push('');
    lines.push(turn.content || '(내용 없음)');
    lines.push('', '---', '');
  }

  return lines.join('\n');
}

function renderReviewMarkdown(attempt: BuildAttempt): string {
  const lines: string[] = [
    `# [${attempt.taskId}] ${attempt.taskTitle} (시도 #${attempt.attempt})${attempt.ultraBoost ? ' [ULTRA]' : ''}`,
    '',
    `- **Worker**: \`${attempt.workerAgentId}\``,
    `- **Reviewer**: \`${attempt.reviewerAgentId}\``,
    `- **상태**: \`${attempt.status}\``,
    `- **판정**: \`${attempt.verdict?.verdict ?? 'N/A'}\` (스펙 정합성: \`${attempt.verdict?.specAlignment ?? 'N/A'}\`)`,
    `- **시각**: ${attempt.createdAt}`,
    '',
  ];

  if (attempt.verdict) {
    lines.push('## Reviewer 요약', '', attempt.verdict.summary, '');
    if (attempt.verdict.issues.length > 0) {
      lines.push('## 지적 사항', '');
      for (const issue of attempt.verdict.issues) {
        lines.push(`- **[${issue.severity.toUpperCase()}]** \`${issue.file}\`: ${issue.problem}`);
        if (issue.fixHint) lines.push(`  - 수정 힌트: ${issue.fixHint}`);
      }
      lines.push('');
    }
  }

  if (attempt.verifyCommand) {
    lines.push(
      '## 로컬 검증 커맨드',
      '',
      `\`${attempt.verifyCommand}\` (exit code: ${attempt.verifyExitCode ?? 'N/A'})`,
      '',
      '```text',
      attempt.verifyOutput || '(출력 없음)',
      '```',
      ''
    );
  }

  lines.push('## 변경 파일', '');
  if (attempt.diffFiles.length === 0) {
    lines.push('- 변경된 파일 없음');
  } else {
    for (const f of attempt.diffFiles) {
      lines.push(`- [${f.status}] \`${f.path}\` (+${f.additions} / -${f.deletions})`);
    }
  }
  lines.push('');

  if (attempt.diffText) {
    lines.push('## Diff', '', '```diff', attempt.diffText.slice(0, 40_000), '```', '');
  }

  return lines.join('\n');
}

function renderRelayHistoryMarkdown(session: SessionState): string {
  const lines: string[] = [
    `# ${session.title} — 핸드오프 릴레이 기록`,
    '',
    `- **프로젝트**: \`${session.projectPath}\``,
    `- **과제**: ${session.agenda || '(미입력)'}`,
    `- **최근 갱신**: ${session.updatedAt}`,
    '',
    '---',
    '',
  ];

  for (const turn of session.relayTurns ?? []) {
    const tag =
      turn.kind === 'user'
        ? '👤 사용자 (PM)'
        : `${turn.slotName} (${(turn.agentId ?? '').toUpperCase()} · ${turn.permissionMode ?? 'write'})`;
    lines.push(`### Turn #${turn.turnNumber} · ${tag}${turn.ultraBoost ? ' [ULTRA]' : ''}`);
    lines.push(`> 시각: ${turn.createdAt} · 상태: ${turn.status}`);
    lines.push('');
    lines.push(turn.content || '(내용 없음)');
    if (turn.diffFiles && turn.diffFiles.length > 0) {
      lines.push('', '**변경 파일**:');
      for (const f of turn.diffFiles) {
        lines.push(`- [${f.status}] \`${f.path}\` (+${f.additions} / -${f.deletions})`);
      }
    }
    lines.push('', '---', '');
  }

  return lines.join('\n');
}

export async function readSingleProjectFile(
  projectPath: string,
  relPath: string,
  maxBytes = 256_000
): Promise<{ path: string; content: string; truncated: boolean; size: number }> {
  const root = path.resolve(projectPath);
  const abs = path.resolve(root, relPath);
  if (!abs.startsWith(root + path.sep) && abs !== root) {
    throw new Error('프로젝트 폴더 외부 파일에는 접근할 수 없습니다.');
  }
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, 512).includes(0)) {
    throw new Error('바이너리 파일은 텍스트 뷰어로 표시할 수 없습니다.');
  }
  const truncated = buf.byteLength > maxBytes;
  const slice = truncated ? buf.subarray(0, maxBytes) : buf;
  return {
    path: relPath,
    content: slice.toString('utf8'),
    truncated,
    size: buf.byteLength,
  };
}

export async function saveSession(session: SessionState): Promise<void> {
  session.updatedAt = new Date().toISOString();
  const dir = getSessionDir(session.projectPath, session.id);
  await fs.mkdir(dir, { recursive: true });

  await fs.writeFile(path.join(dir, 'session.json'), JSON.stringify(session, null, 2), 'utf8');
  await fs.writeFile(path.join(dir, 'transcript.md'), renderTranscriptMarkdown(session), 'utf8');

  if (session.specMarkdown.trim()) {
    await fs.writeFile(path.join(dir, 'SPEC.md'), session.specMarkdown, 'utf8');
  }
  if (session.tasksMarkdown.trim()) {
    await fs.writeFile(path.join(dir, 'TASKS.md'), session.tasksMarkdown, 'utf8');
  }
  if (session.handoffMarkdown?.trim()) {
    await fs.writeFile(path.join(dir, 'HANDOFF.md'), session.handoffMarkdown, 'utf8');
  }
  if (session.relayTurns && session.relayTurns.length > 0) {
    await fs.writeFile(path.join(dir, 'relay_history.md'), renderRelayHistoryMarkdown(session), 'utf8');
  }
}

export async function saveBuildReviewArtifact(
  projectPath: string,
  sessionId: string,
  attempt: BuildAttempt
): Promise<void> {
  const reviewsDir = path.join(getSessionDir(projectPath, sessionId), 'reviews');
  await fs.mkdir(reviewsDir, { recursive: true });
  const fileName = `${attempt.taskId}_try${attempt.attempt}.md`;
  await fs.writeFile(path.join(reviewsDir, fileName), renderReviewMarkdown(attempt), 'utf8');
}

export async function deleteSession(projectPath: string, sessionId: string): Promise<void> {
  const dir = getSessionDir(projectPath, sessionId);
  await fs.rm(dir, { recursive: true, force: true });
}
