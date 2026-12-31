# AI 회의 — Orca 사이드바 패널

AICouncil 회의를 Orca 오른쪽 사이드바에서 보고 조작합니다. 회의 자체는 AICouncil 명령줄 도구가 돌리고, 이 플러그인은 그 도구를 불러 결과를 보여 줍니다.

Orca에 불러오는 방법과 허용하게 되는 접근 범위는 [`../README.md`](../README.md#3-사이드바-패널) 에 있습니다. 말로 회의를 여는 스킬과 전담 봇도 그 문서에서 안내합니다.

## 준비

- AICouncil 폴더에서 `npm run build` 를 한 번 실행해 둡니다. Node.js가 PATH에 있어야 합니다.
- 패널이 여는 회의는 Orca를 실행한 환경에서 돕니다. AI CLI(`claude` · `agy` · `codex`)의 로그인과 PATH가 그 환경에서 보여야 합니다.
- 회의 도구는 다음 순서로 찾습니다: 설정의 "회의 도구 위치" → 이 폴더 기준 `../../../dist/server/server/cli.js` → PATH의 `aicouncil`.
- 플러그인이 AICouncil 폴더 밖으로 복사되어 설치되면 두 번째 방법으로는 찾지 못합니다. 패널에 "회의 도구를 찾지 못했습니다"가 나오면 설정에 위치를 적어 주세요.

## 개발

```sh
orca plugin types .      # 처음 한 번: 타입 파일(.orca/types) 만들기
npx tsc -p .
orca plugin test .       # 가짜 CLI를 쓰므로 AI를 부르지 않습니다
orca plugin check .
```

`src/panel.tsx`(화면) → `src/worker.ts`(요청 처리) → `src/cli.ts`(CLI 찾기 · 실행) 순서로 이어지고, 주고받는 모양은 `src/protocol.ts` 에 있습니다.

새 회의 화면은 회의마다 모델 조합과 추론 강도를 고르게 합니다. 고를 수 있는 값과 "이렇게 시작합니다" 미리 보기는 패널이 계산하지 않고 회의 도구(`council lineup`)에서 받아 옵니다 — 실제 시작과 같은 계산이어야 보여 준 것과 다른 모델로 열리지 않기 때문입니다. 미리 골라 두는 값이나 지난 회의의 값을 채워 넣지 않습니다.
