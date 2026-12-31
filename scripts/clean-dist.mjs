// 단독 앱을 묶기 전에 서버 빌드 결과(dist/server)를 비운다.
// tsc는 원본에서 지워진 파일의 예전 빌드 결과를 치우지 않아서, 그대로 두면 이미 없앤 기능의 코드가 앱에 같이 묶인다.
// dist/web 은 Vite가 빌드할 때마다 스스로 비우므로 건드리지 않는다.
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
rmSync(join(root, 'dist', 'server'), { recursive: true, force: true });
