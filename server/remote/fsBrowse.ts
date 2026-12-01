import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BrowseDirResult, DirEntry } from '../../shared/types.js';

const ROOT_SENTINEL = '__ROOT__';

async function hasGitEntry(dirPath: string): Promise<boolean> {
  try {
    await fs.access(path.join(dirPath, '.git'));
    return true;
  } catch {
    return false;
  }
}

async function listWindowsDrives(): Promise<DirEntry[]> {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const checks = await Promise.all(
    letters.map(async (letter) => {
      const root = `${letter}:\\`;
      try {
        await fs.access(root);
        return { name: `${letter}:`, path: root, isGitRepo: false };
      } catch {
        return null;
      }
    })
  );
  return checks.filter((x): x is DirEntry => x !== null);
}

export async function browseDirectory(requestedPath?: string): Promise<BrowseDirResult> {
  const homePath = os.homedir();
  const raw = (requestedPath || '').trim();

  if (process.platform === 'win32' && raw === ROOT_SENTINEL) {
    const drives = await listWindowsDrives();
    return {
      platform: process.platform,
      currentPath: ROOT_SENTINEL,
      parentPath: null,
      homePath,
      entries: drives,
      isRoot: true,
    };
  }

  const target = path.resolve(raw || homePath);
  const stat = await fs.stat(target).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`폴더를 열 수 없습니다: ${target}`);
  }

  const dirents = await fs.readdir(target, { withFileTypes: true }).catch(() => []);
  const dirNames = dirents
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => name !== '$RECYCLE.BIN' && name !== 'System Volume Information')
    .sort((a, b) => {
      const aHidden = a.startsWith('.');
      const bHidden = b.startsWith('.');
      if (aHidden !== bHidden) return aHidden ? 1 : -1;
      return a.localeCompare(b);
    })
    .slice(0, 300);

  const entries: DirEntry[] = await Promise.all(
    dirNames.map(async (name) => {
      const fullPath = path.join(target, name);
      return {
        name,
        path: fullPath,
        isGitRepo: await hasGitEntry(fullPath),
      };
    })
  );

  const parsed = path.parse(target);
  const isFilesystemRoot = target === parsed.root;
  const parentPath = isFilesystemRoot
    ? process.platform === 'win32'
      ? ROOT_SENTINEL
      : null
    : path.dirname(target);

  return {
    platform: process.platform,
    currentPath: target,
    parentPath,
    homePath,
    entries,
    isRoot: false,
  };
}
