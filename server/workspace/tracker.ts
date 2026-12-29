import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DiffFileSummary } from '../../shared/types.js';
import { createUnifiedDiff } from '../utils/diff.js';
import { COUNCIL_DIR_NAME, ensureCouncilRoot, toPosix } from './files.js';

const execFileAsync = promisify(execFile);

export interface SnapshotCapture {
  snapshotId: string;
  isGit: boolean;
  createdAt: string;
}

export interface DiffResult {
  files: DiffFileSummary[];
  diffText: string;
}

export interface WorkspaceTracker {
  isGit: boolean;
  captureBefore(label: string): Promise<SnapshotCapture>;
  computeDiff(before: SnapshotCapture): Promise<DiffResult>;
  rollback(before: SnapshotCapture): Promise<void>;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
  'bin',
  'obj',
  'Library',
  'Temp',
  COUNCIL_DIR_NAME,
]);

const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

interface FileRecord {
  hash: string;
  size: number;
}

type Manifest = Record<string, FileRecord>;

async function scanTextFiles(rootPath: string): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();

  async function walk(dir: string, relBase: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const nextRel = relBase ? `${relBase}/${entry.name}` : entry.name;
        await walk(path.join(dir, entry.name), nextRel);
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const st = await fs.stat(abs).catch(() => null);
        if (!st || st.size > MAX_SNAPSHOT_FILE_BYTES) continue;
        const buf = await fs.readFile(abs).catch(() => null);
        if (!buf) continue;
        // Skip binary files
        if (buf.subarray(0, 512).includes(0)) continue;
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        result.set(rel, buf);
      }
    }
  }

  await walk(path.resolve(rootPath), '');
  return result;
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * SnapshotTracker works identically for both non-Git local document folders
 * AND dirty Git repositories (so it cleanly isolates ONLY what the Worker changed
 * during THIS single task attempt, without mixing in the user's pre-existing uncommitted work!).
 */
export class SnapshotTracker implements WorkspaceTracker {
  public readonly isGit: boolean;
  private readonly rootPath: string;
  private readonly snapshotsRoot: string;

  constructor(rootPath: string, isGit: boolean) {
    this.rootPath = path.resolve(rootPath);
    this.isGit = isGit;
    this.snapshotsRoot = path.join(this.rootPath, COUNCIL_DIR_NAME, '.snapshots');
  }

  private getSnapshotDir(snapshotId: string): string {
    return path.join(this.snapshotsRoot, snapshotId);
  }

  async captureBefore(label: string): Promise<SnapshotCapture> {
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
    const snapshotId = `${Date.now()}_${safeLabel}`;
    const snapDir = this.getSnapshotDir(snapshotId);
    const filesDir = path.join(snapDir, 'files');
    await ensureCouncilRoot(this.rootPath);
    await fs.mkdir(filesDir, { recursive: true });

    const files = await scanTextFiles(this.rootPath);
    const manifest: Manifest = {};

    for (const [rel, buf] of files.entries()) {
      manifest[rel] = { hash: sha256(buf), size: buf.byteLength };
      const dst = path.join(filesDir, ...rel.split('/'));
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.writeFile(dst, buf);
    }

    await fs.writeFile(
      path.join(snapDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    return {
      snapshotId,
      isGit: this.isGit,
      createdAt: new Date().toISOString(),
    };
  }

  async computeDiff(before: SnapshotCapture): Promise<DiffResult> {
    const snapDir = this.getSnapshotDir(before.snapshotId);
    const filesDir = path.join(snapDir, 'files');
    const rawManifest = await fs.readFile(path.join(snapDir, 'manifest.json'), 'utf8');
    const beforeManifest = JSON.parse(rawManifest) as Manifest;

    const afterFiles = await scanTextFiles(this.rootPath);
    const allPaths = new Set<string>([
      ...Object.keys(beforeManifest),
      ...afterFiles.keys(),
    ]);

    const sortedPaths = Array.from(allPaths).sort();
    const summaries: DiffFileSummary[] = [];
    const diffChunks: string[] = [];

    for (const rel of sortedPaths) {
      const prevMeta = beforeManifest[rel];
      const nextBuf = afterFiles.get(rel);

      if (!prevMeta && nextBuf) {
        const nextText = nextBuf.toString('utf8');
        const { diff, additions, deletions } = createUnifiedDiff(rel, null, nextText);
        summaries.push({ path: rel, status: 'added', additions, deletions });
        if (diff) diffChunks.push(diff);
      } else if (prevMeta && !nextBuf) {
        const prevText = await fs
          .readFile(path.join(filesDir, ...rel.split('/')), 'utf8')
          .catch(() => '');
        const { diff, additions, deletions } = createUnifiedDiff(rel, prevText, null);
        summaries.push({ path: rel, status: 'deleted', additions, deletions });
        if (diff) diffChunks.push(diff);
      } else if (prevMeta && nextBuf) {
        const nextHash = sha256(nextBuf);
        if (nextHash !== prevMeta.hash) {
          const prevText = await fs
            .readFile(path.join(filesDir, ...rel.split('/')), 'utf8')
            .catch(() => '');
          const nextText = nextBuf.toString('utf8');
          const { diff, additions, deletions } = createUnifiedDiff(rel, prevText, nextText);
          summaries.push({ path: rel, status: 'modified', additions, deletions });
          if (diff) diffChunks.push(diff);
        }
      }
    }

    return {
      files: summaries,
      diffText: diffChunks.join('\n\n'),
    };
  }

  async rollback(before: SnapshotCapture): Promise<void> {
    const snapDir = this.getSnapshotDir(before.snapshotId);
    const filesDir = path.join(snapDir, 'files');
    const rawManifest = await fs.readFile(path.join(snapDir, 'manifest.json'), 'utf8');
    const beforeManifest = JSON.parse(rawManifest) as Manifest;

    const currentFiles = await scanTextFiles(this.rootPath);

    // 1. Delete newly added files
    for (const rel of currentFiles.keys()) {
      if (!beforeManifest[rel]) {
        const target = path.join(this.rootPath, ...rel.split('/'));
        await fs.rm(target, { force: true }).catch(() => {});
      }
    }

    // 2. Restore modified or deleted files
    for (const [rel, meta] of Object.entries(beforeManifest)) {
      const curBuf = currentFiles.get(rel);
      if (!curBuf || sha256(curBuf) !== meta.hash) {
        const src = path.join(filesDir, ...rel.split('/'));
        const dst = path.join(this.rootPath, ...rel.split('/'));
        await fs.mkdir(path.dirname(dst), { recursive: true });
        await fs.copyFile(src, dst);
      }
    }
  }
}

/**
 * Git-aware wrapper: uses SnapshotTracker to cleanly capture ONLY the incremental delta
 * of a single Worker task (even if the user already had uncommitted local edits),
 * while also exposing Git status summary when inside a Git repo.
 */
export async function getGitStatusSummary(rootPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', path.resolve(rootPath), 'status', '--short'],
      { windowsHide: true }
    );
    return toPosix(stdout.trim());
  } catch {
    return '';
  }
}

export function createWorkspaceTracker(rootPath: string, isGit: boolean): WorkspaceTracker {
  return new SnapshotTracker(rootPath, isGit);
}
