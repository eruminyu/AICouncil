import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export interface GitWorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isMain: boolean;
  bare?: boolean;
}

export async function listGitWorktrees(repoPath: string): Promise<GitWorktreeInfo[]> {
  const resolved = path.resolve(repoPath);
  const { stdout } = await execFileAsync(
    'git',
    ['-C', resolved, 'worktree', 'list', '--porcelain'],
    { windowsHide: true, timeout: 10_000 }
  );

  const blocks = stdout.trim().split(/\r?\n\r?\n/);
  const result: GitWorktreeInfo[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split(/\r?\n/);
    let wtPath = '';
    let head = '';
    let branch = '';
    let bare = false;

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        wtPath = line.slice('worktree '.length).trim();
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim().slice(0, 8);
      } else if (line.startsWith('branch ')) {
        branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
      } else if (line === 'bare') {
        bare = true;
      } else if (line === 'detached') {
        branch = '(detached)';
      }
    }

    if (wtPath) {
      result.push({
        path: path.resolve(wtPath),
        head,
        branch: branch || '(unknown)',
        isMain: i === 0,
        bare,
      });
    }
  }
  return result;
}

export async function createGitWorktree(params: {
  repoPath: string;
  branch: string;
  targetDir?: string;
  baseRef?: string;
}): Promise<GitWorktreeInfo> {
  const repo = path.resolve(params.repoPath);
  const branch = params.branch.trim();
  if (!branch || /[\s~^:?*[\]\\]/.test(branch)) {
    throw new Error('유효한 Git 브랜치 이름을 입력해 주세요.');
  }

  const safeFolder = branch.replace(/[/\\]+/g, '-');
  const dest = params.targetDir?.trim()
    ? path.resolve(params.targetDir.trim())
    : path.join(path.dirname(repo), `${path.basename(repo)}-${safeFolder}`);

  // Check if branch already exists locally
  let branchExists = false;
  try {
    await execFileAsync(
      'git',
      ['-C', repo, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      { windowsHide: true }
    );
    branchExists = true;
  } catch {
    branchExists = false;
  }

  const args = branchExists
    ? ['-C', repo, 'worktree', 'add', dest, branch]
    : ['-C', repo, 'worktree', 'add', '-b', branch, dest, params.baseRef?.trim() || 'HEAD'];

  await execFileAsync('git', args, { windowsHide: true, timeout: 30_000 });

  const all = await listGitWorktrees(repo);
  const created = all.find((w) => w.path.toLowerCase() === dest.toLowerCase());
  return created || { path: dest, head: '', branch, isMain: false };
}

export async function removeGitWorktree(params: {
  repoPath: string;
  worktreePath: string;
  force?: boolean;
}): Promise<void> {
  const repo = path.resolve(params.repoPath);
  const args = ['-C', repo, 'worktree', 'remove'];
  if (params.force) args.push('--force');
  args.push(path.resolve(params.worktreePath));
  await execFileAsync('git', args, { windowsHide: true, timeout: 20_000 });
}
