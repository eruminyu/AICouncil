import os from 'node:os';
import { killProcessTree, spawnCrossPlatform } from '../utils/windows.js';

const effortFlagSupport = new Map<string, Promise<boolean>>();

/** `codex exec --help` 가 내는 글. 15초 안에 끝나지 않으면 실패로 친다. */
function readCodexExecHelp(binary: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawnCrossPlatform({ binary, args: ['exec', '--help'], cwd: os.tmpdir() });
    let text = '';
    const timer = setTimeout(() => {
      void killProcessTree(child);
      reject(new Error('codex exec --help 가 제때 끝나지 않았습니다.'));
    }, 15_000);
    child.stdout?.on('data', (d: Buffer) => {
      text += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      text += d.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(text);
    });
    child.stdin?.end();
  });
}

/**
 * 이 Codex가 `--effort` 를 받는지 도움말로 확인한다(프로그램이 사는 동안 한 번).
 *
 * 새 Codex는 `-c` 로 넘기던 옛 방식을 곧 없앤다고 경고하고, `--effort` 를 모르는 옛 Codex는 그 인자를 보면
 * 실행 자체를 거절한다. 어느 버전부터 바뀌었는지 밖에서 알 길이 없어, 버전 번호가 아니라 도움말로 가린다.
 */
export function detectCodexEffortFlag(
  binary: string,
  readHelp: (binary: string) => Promise<string> = readCodexExecHelp
): Promise<boolean> {
  let pending = effortFlagSupport.get(binary);
  if (!pending) {
    pending = readHelp(binary).then(
      (help) => /^\s*(-\w,\s+)?--effort\b/m.test(help),
      () => {
        // 확인하지 못한 것은 기억하지 않는다. 이번 호출은 지금도 통하는 옛 방식으로 가고, 다음 호출에서 다시 본다.
        effortFlagSupport.delete(binary);
        return false;
      }
    );
    effortFlagSupport.set(binary, pending);
  }
  return pending;
}

/** 추론 강도를 Codex에 넘기는 인자. 강도가 비어 있으면 아무것도 붙이지 않는다(Codex의 기본 강도). */
export function codexEffortArgs(effort: string, supportsEffortFlag: boolean): string[] {
  if (!effort) return [];
  return supportsEffortFlag ? ['--effort', effort] : ['-c', `model_reasoning_effort="${effort}"`];
}
