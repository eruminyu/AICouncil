# AICouncil

> Windows 로컬 환경에서 복수의 AI CLI(**Claude Code CLI · AGY CLI · Codex CLI**)를 역할 분리 기반으로 협업시키는 초경량 로컬 웹 오케스트레이터

복사·붙여넣기 없이 한 화면에서 **기획/설계 토론**부터 **태스크 단위 구현 + 자동 교차 검수**까지 연결할 수 있습니다. 별도 API 키나 클라우드 서버 없이, PC에 이미 설치·로그인된 로컬 CLI 세션을 그대로 사용합니다.

---

## 왜 만들었나요?

- 기획·아키텍처·코드 리뷰를 할 때 서로 다른 AI(예: **초안 설계자** vs **레드팀 비평가**)로 교차 검증하면 퀄리티가 크게 올라갑니다.
- 하지만 두 창을 오가며 복붙하기 번거롭고, 같은 폴더를 동시에 수정하면 충돌 위험이 있으며, 역할을 나눠주지 않으면 둘 다 비슷한 답변만 하게 됩니다.
- **AICouncil**은 하나의 턴제 엔진 위에 **토론 모드(Read-Only)**와 **제작·검수 루프 모드(Single-Writer)**를 올려, 기획부터 구현 검수까지 마크다운 파일로 깔끔하게 이어줍니다.

---

## 핵심 기능

### 1. Mode 1 — 기획 · 설계 토론 (`Debate`)
- **역할 분리 핑퐁**: `초안 설계자(A)` ↔ `레드팀 비평가(B)`가 구조화된 반박 템플릿(치명적 허점 / 숨은 가정 / 과설계 지적 / 구체 대안)으로 교차 토론
- **원본 파일 안전 격리**: 토론 중에는 프로젝트 폴더의 참고 문서를 핀(Pin)해 읽을 수만 있고, **원본 파일 쓰기는 원천 차단(Read-Only)**
- **Human-in-the-loop**: 매 라운드 중간 개입 코멘트 주입, 원할 때만 **`+ Codex 1턴 추가검토`** 호출 가능
- **기획 확정**: 토론 합의안을 실제 제작에 바로 투입할 수 있는 **`SPEC.md`**와 **`TASKS.md`** 체크리스트로 자동 정리

### 2. Mode 2 — 태스크 단위 제작 · 교차검수 루프 (`Build & Review`)
- **Single-Writer 원칙**: 오직 **Worker 1명**만 작업 폴더를 수정하고, **Reviewer**는 읽기 전용으로만 동작해 파일 충돌을 원천 차단
- **체크리스트 단위 자동 검수**: `TASKS.md`의 태스크 1개가 끝날 때마다 변경분(Diff)과 선택적 검증 명령(`npm test`, `dotnet build` 등) 결과를 추출해 Reviewer가 구조화된 JSON 판정(`PASS` / `MINOR_FIX` / `BLOCKER`) 수행
- **Git + 비-Git 로컬 문서 폴더 모두 지원**:
  - Git 저장소와 비-Git 기획/문서 폴더를 자동 감지
  - 작업 직전 경량 스냅샷을 캡처해 **Unified Diff 자동 생성** 및 **1클릭 롤백** 제공

### 3. 실전 편의 기능
- **⚡ 반자동 / 🛡️ 안전 모드 실시간 스위치**:
  - **반자동 ON (기본)**: 토론 N라운드 자동 완주, 검수 `MINOR_FIX` 최대 2회 자동 수정·재검수 후 보고 (`BLOCKER`는 항상 즉시 정지)
  - **안전 모드**: 매 라운드·매 태스크 검수마다 정지하고 사용자 승인 대기 (실행 중에도 즉시 전환 가능)
- **🚀 1회성 울트라 부스트 (`Ultra Boost`)**:
  - 중요한 1라운드나 고난도 태스크 1회에만 켜서 사용 (전송 즉시 자동 OFF로 쿼터 낭비 방지)
  - `Claude` (`ultracode` + `xhigh`), `AGY` (`max` 심층 분석), `Codex` (`ultra`) 자동 매핑
- **실시간 활동 로그 & 경과 타이머**: 응답 대기 중 초기화 · 추론 토큰 · 도구 호출(`Read`/`Grep` 등) · 경과 시간을 실시간 표시
- **동적 CLI · 모델 자동 탐색**: 설치된 CLI만 최초 실행 시 자동 활성화되며, 각 로컬 CLI의 최신 모델 목록과 추론 강도(Effort)를 드롭다운으로 제공

---

## 작업 흐름

```text
[Mode 1: 기획 · 토론 (Read-Only)]
  안건 + 참고 파일 Pin
    → AI A(초안) ↔ AI B(레드팀 반박)
    → 사용자 중간 개입 / 선택적 3번째 AI 1턴 검토
    → [SPEC.md + TASKS.md 확정]
              │
              ▼
[Mode 2: 제작 · 교차검수 (Single-Writer)]
  TASKS.md에서 미완료 태스크 1개 선택
    → Worker(쓰기 O) 구현 → (선택) 빌드/테스트 커맨드 실행
    → 스냅샷 기반 증분 Diff 자동 추출
    → Reviewer(읽기 전용) 판정: PASS / MINOR_FIX / BLOCKER
    → 반자동 진행 또는 Human Gate 승인 / 수정 지시 / 1클릭 롤백
```

---

## 사전 준비 (Prerequisites)

- **OS**: Windows 10 / 11
- **런타임**: [Node.js](https://nodejs.org/) v20 이상 (npm 포함)
- **로컬 AI CLI (아래 중 2개 이상 설치 및 로그인 완료)**:
  - **Claude Code CLI** (`claude`) — 설치 및 로그인 완료, 최신 버전 권장 (`claude update`)
  - **AGY CLI** (`agy`) — Antigravity CLI 설치 및 로그인 완료
  - **Codex CLI** (`codex`, 선택) — OpenAI Codex CLI 설치 및 `codex login` 완료 *(사용하지 않을 경우 설정에서 OFF 가능)*

> **보안 및 프라이버시**: AICouncil 서버는 `127.0.0.1:3847` 로컬 루프백에만 바인딩되며 외부로 데이터를 전송하지 않습니다. 모든 AI 호출은 사용자 PC에 설치된 로컬 CLI를 통해 직접 실행됩니다.

---

## 빠른 시작 (Quick Start)

### 1. 저장소 클론
```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
```

### 2. 원클릭 실행 (최초 실행 시 자동 `npm install` + 빌드)
탐색기에서 아래 배치 파일 중 하나를 더블클릭하세요:
- **`start-council-app.bat`** *(추천)*: 백그라운드 서버 실행 + Microsoft Edge 앱 창 모드(`--app`)로 데스크톱 앱처럼 실행
- **`start-council.bat`**: 콘솔 창에서 서버 실행 + 기본 브라우저(`http://127.0.0.1:3847`) 열기

또는 터미널에서 직접 실행할 수도 있습니다:
```powershell
npm install
npm run build
npm start
```

개발 모드(서버 + Vite 프론트엔드 핫 리로드):
```powershell
npm run dev
```
- 개발 UI: `http://localhost:5173` / 프로덕션 UI: `http://127.0.0.1:3847`

---

## 사용 방법 요약

1. **폴더 열기**: 상단 **폴더 선택** 버튼으로 작업할 프로젝트 폴더(Git 저장소 또는 로컬 문서 폴더)를 엽니다.
2. **CLI 및 모델 확인**: 우측 상단 **설정**에서 사용할 CLI ON/OFF(예: Codex 선택 활성화), 모델, 추론 강도(Effort), 역할 프리셋을 확인합니다. *(변경 즉시 `data/config.json`에 자동 저장됩니다.)*
3. **세션 생성 & 토론 (Mode 1)**: 좌측 **새 세션**을 만들고 안건 입력 + 참고 파일 체크(Pin) 후 토론을 시작합니다.
4. **기획 확정 → 제작 · 검수 (Mode 2)**: 방향이 잡히면 **`SPEC + TASKS로 확정`**을 눌러 문서를 검토·수정한 뒤 **제작 · 검수** 탭에서 태스크 단위 자동 검수 루프를 실행합니다.

---

## 생성되는 파일 구조 (DB 없음)

AICouncil은 별도 DB를 두지 않으며, 작업 대상 프로젝트 폴더 내부에 `.ai-council/` 디렉터리만 생성해 모든 결과를 마크다운으로 보관합니다. *(Git 프로젝트라면 `.gitignore`에 `.ai-council/` 추가를 권장합니다.)*

```text
<작업 프로젝트 폴더>/
└── .ai-council/
    ├── sessions/
    │   └── 2026-11-27-170000_세션제목/
    │       ├── session.json          # 세션 상태
    │       ├── transcript.md         # 전체 토론 원문
    │       ├── SPEC.md               # 확정 기획서
    │       ├── TASKS.md              # 실행 체크리스트 (- [ ] / - [x])
    │       └── reviews/
    │           └── T1_try1.md        # 태스크별 Diff 요약 + Reviewer 판정
    └── .snapshots/                   # 증분 Diff 추출 및 1클릭 롤백용 스냅샷
```

개인 앱 설정(선택한 모델, 역할 프리셋, 최근 폴더)은 AICouncil 폴더 안의 `data/config.json`에 로컬 저장되며 Git에는 포함되지 않습니다.

---

## 문제 해결

- **CLI가 `미감지`로 표시될 때**: 해당 CLI가 `PATH`에 등록되어 있는지 PowerShell에서 `where.exe claude`, `where.exe agy`, `where.exe codex`로 확인한 뒤, AICouncil 서버를 재시작하거나 **설정 → CLI · 모델 새로고침**을 눌러주세요.
- **CLI 옵션 오류가 날 때**: `claude update`, `agy update`, `codex update`로 로컬 CLI를 최신 버전으로 업데이트하세요.
- **포트를 바꾸고 싶을 때**: 실행 전 환경 변수 `PORT=4000` 등을 지정해 서버를 실행할 수 있습니다.

---

## License

MIT License — 자세한 내용은 [LICENSE](LICENSE)를 참고하세요.
