#!/usr/bin/env node
// 회의 도구(server/cli.ts)를 파일 하나로 묶어 스킬 폴더에 넣는다: skills/ai-council/scripts/aicouncil.mjs
//
// 스킬 폴더만 복사해 가도 바로 쓸 수 있게 하려는 것이다. 회의 도구는 Node 기본 기능만 쓰므로 묶으면 혼자 돈다.
// 저장소를 통째로 받아 빌드하는 길은 의존성이 180MB쯤 되는데(대부분 화면이 있는 앱용), 스킬만 쓰는 사람에게는 필요 없는 짐이다.
//
// 묶은 파일은 저장소에 커밋해 둔다. 그래서 지켜야 할 것이 둘이다.
//  - 같은 소스에서는 언제 어디서 묶어도 같은 글자가 나와야 한다. 시각 · 커밋 번호 · 절대 경로를 넣지 않고, esbuild 버전을 고정해 둔다.
//  - 소스를 고치고 다시 묶지 않으면 낡은 도구가 배포된다. scripts/build-skill.test.mjs 가 그 차이를 잡는다.
//
// 읽을 수 있게 줄이지(minify) 않는다. 받는 사람이 자기 컴퓨터에서 도는 파일을 확인할 수 있어야 한다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..');
export const BUNDLE_PATH = path.join(REPO_ROOT, 'skills', 'ai-council', 'scripts', 'aicouncil.mjs');

const BANNER = [
  '// 생성된 파일입니다. 직접 고치지 마세요.',
  '// AICouncil 회의 도구(server/cli.ts)를 파일 하나로 묶은 것입니다 — https://github.com/eruminyu/AICouncil',
  '// 다시 만들기: 저장소에서 `npm run build:skill`',
].join('\n');

/**
 * 묶은 결과를 돌려준다. 파일에는 쓰지 않는다.
 * text: 묶은 파일의 글자 · imports: 묶음이 실행 중에 바깥에서 불러오는 모듈 이름(Node 기본 기능뿐이어야 한다)
 */
export async function bundleSkillCli() {
  // 의존성을 받기 전에도 이 파일을 불러올 수 있게(설치 스크립트가 경로 상수를 가져다 쓴다) 여기서 불러온다.
  const { build } = await import('esbuild');
  const result = await build({
    absWorkingDir: REPO_ROOT,
    entryPoints: ['server/cli.ts'],
    outfile: 'skills/ai-council/scripts/aicouncil.mjs',
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'warning',
    metafile: true,
    banner: { js: BANNER },
    // 묶음이라는 표시. 설정 폴더를 저장소가 아닌 사용자 폴더에 잡게 한다(server/config.ts).
    define: { 'process.env.AICOUNCIL_BUNDLED': '"1"' },
  });
  const imports = Object.values(result.metafile.outputs).flatMap((output) => output.imports.map((item) => item.path));
  return { text: result.outputFiles[0].text, imports: [...new Set(imports)].sort() };
}

/** 줄바꿈만 다른 것은 같은 것으로 본다. 체크아웃 설정에 따라 CRLF로 풀릴 수 있어서다. */
export const normalizeEol = (text) => text.replace(/\r\n/g, '\n');

export function readCommittedBundle() {
  try {
    return normalizeEol(fs.readFileSync(BUNDLE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

async function main(argv) {
  const check = argv.includes('--check');
  const { text: fresh } = await bundleSkillCli();
  const current = readCommittedBundle();
  const rel = path.relative(REPO_ROOT, BUNDLE_PATH).replace(/\\/g, '/');
  if (current === fresh) {
    console.log(`${rel}: 이미 최신입니다 (${Math.round(Buffer.byteLength(fresh) / 1024)}KB).`);
    return 0;
  }
  if (check) {
    console.error(`${rel} 이 소스와 다릅니다. "npm run build:skill" 을 실행해 다시 묶고 함께 커밋해 주세요.`);
    return 1;
  }
  fs.mkdirSync(path.dirname(BUNDLE_PATH), { recursive: true });
  fs.writeFileSync(BUNDLE_PATH, fresh, 'utf8');
  console.log(`${rel}: 다시 묶었습니다 (${Math.round(Buffer.byteLength(fresh) / 1024)}KB).`);
  return 0;
}

// 다른 스크립트(테스트 · 설치)가 불러다 쓸 때는 아무것도 실행하지 않는다.
function isMain() {
  if (!process.argv[1]) return false;
  const real = (target) => {
    let resolved;
    try {
      resolved = fs.realpathSync(target);
    } catch {
      resolved = path.resolve(target);
    }
    // Windows에서는 드라이브 글자의 대소문자가 실행 방법에 따라 달라진다.
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return real(process.argv[1]) === real(fileURLToPath(import.meta.url));
}

if (isMain()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  );
}
