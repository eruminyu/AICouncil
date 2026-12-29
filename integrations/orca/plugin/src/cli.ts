/// <reference types="node" />
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import type { Failure, Result } from './protocol'

const BUILT_CLI = ['dist', 'server', 'server', 'cli.js']

export function failure(reason: Failure['reason'], message: string): Failure {
  return { ok: false, reason, message }
}

/**
 * PATH의 aicouncil 실행 파일에서 진짜 cli.js를 찾는다. Windows의 .cmd는 셸을 거쳐야만 실행되는데,
 * 그러면 폴더 이름의 괄호 · & 같은 글자가 명령으로 해석될 수 있어 node로 직접 부른다.
 */
function cliBehindLauncher(launcher: string): string | null {
  const real = realpathSync(launcher)
  if (real.endsWith('.js')) return real
  const dir = dirname(real)
  const candidates = [
    join(dir, '..', ...BUILT_CLI), // 저장소의 bin 폴더
    join(dir, 'node_modules', 'ai-council', ...BUILT_CLI) // npm이 만든 전역 실행 파일
  ]
  return candidates.find((file) => existsSync(file)) ?? null
}

export function locateCli(options: {
  setting: string
  pluginRoot: string
  pathEnv: string
}): Result<{ cli: string }> {
  // 탐색기의 "경로로 복사"는 따옴표를 붙여 준다.
  const setting = options.setting.trim().replace(/^"(.*)"$/, '$1')
  if (setting) {
    // 직접 적은 위치가 틀렸을 때 조용히 다른 것을 쓰면 왜 다른 버전이 도는지 알 수 없다.
    return existsSync(setting)
      ? { ok: true, cli: setting }
      : failure('cli_missing', `설정에 적힌 위치에 파일이 없습니다: ${setting}`)
  }

  const bundled = resolve(options.pluginRoot, '..', '..', '..', ...BUILT_CLI)
  if (existsSync(bundled)) return { ok: true, cli: bundled }

  for (const dir of options.pathEnv.split(delimiter).filter(Boolean)) {
    for (const name of ['aicouncil', 'aicouncil.cmd']) {
      const launcher = join(dir, name)
      const cli = existsSync(launcher) ? cliBehindLauncher(launcher) : null
      if (cli) return { ok: true, cli }
    }
  }
  return failure('cli_missing', '회의를 돌리는 도구(AICouncil)를 찾지 못했습니다.')
}

/**
 * Orca가 플러그인 워커를 띄우려고 넣은 값들. 물려주면 회의가 부르는 AI 도구까지 닿는데,
 * Electron · Bun으로 만든 도구는 이 값을 보면 자기 자신이 아니라 빈 실행기로 동작한다.
 */
export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.BUN_BE_BUN
  delete env.BUN_OPTIONS
  return env
}

export function runCli<T>(cli: string, args: string[], timeoutMs: number): Promise<Result<T>> {
  return new Promise((done) => {
    // 워커 자신의 실행 파일은 Orca나 Bun일 수 있어 process.execPath를 쓰지 않는다.
    execFile(
      'node',
      [cli, 'council', ...args, '--json'],
      { env: childEnv(), windowsHide: true, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT') {
          done(failure('node_missing', 'Node.js를 찾지 못했습니다. Node.js를 설치한 뒤 Orca를 다시 켜 주세요.'))
          return
        }
        if (error?.killed) {
          done(failure('failed', '회의 도구가 제때 답하지 않았습니다. 잠시 뒤 다시 시도해 주세요.'))
          return
        }
        try {
          const answer = JSON.parse(stdout) as { ok: boolean; error?: string }
          done(
            answer.ok
              ? (answer as { ok: true } & T)
              : failure('failed', answer.error || '회의 도구가 이유를 알리지 않고 실패했습니다.')
          )
        } catch {
          const reason = (stderr.trim() || error?.message || '빈 답').slice(0, 500)
          done(failure('failed', `회의 도구의 답을 읽지 못했습니다: ${reason}`))
        }
      }
    )
  })
}
