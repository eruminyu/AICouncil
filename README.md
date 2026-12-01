# AICouncil

> **Claude Code · AGY · Codex**를 복사·붙여넣기 없이 한 화면에서 팀처럼 협업시키는 로컬 & 원격 멀티-AI 오케스트레이터 데스크톱 앱

- **별도 API 키 / 추가 결제 없음**: 이미 PC에 설치·로그인해 둔 로컬 AI CLI 세션을 그대로 사용합니다.
- **클라우드 저장소 없음**: 모든 기획서·인수인계서·스냅샷은 내 작업 폴더 안의 `.ai-council/`에 마크다운으로만 보관됩니다.
- **Windows 단독 실행 앱(`.exe`) 제공**: Node.js를 설치하지 않아도 다운로드 후 더블클릭으로 바로 실행할 수 있습니다.

---

## 한눈에 보는 3가지 협업 모드

| 모드 | 언제 쓰나요? | 핵심 특징 |
|---|---|---|
| **🔁 핸드오프 · 릴레이 (`Relay`)** | 여러 AI에게 바통을 넘기며 설계 → 구현 → 리뷰를 이어갈 때 | Claude·AGY·Codex 순서/인원/권한(`Write`/`Read-Only`) 자유 조합, 매 턴 **`HANDOFF.md` 자동 갱신**, 파일 변경 **Diff & 1클릭 롤백** |
| **💬 기획 · 토론 (`Debate`)** | 구현 전에 아키텍처·기획 허점을 교차 검증할 때 | `초안 설계자` ↔ `레드팀 비평가` 핑퐁, **원본 파일 쓰기 원천 차단(Read-Only)**, 합의안을 **`SPEC.md` + `TASKS.md`**로 확정 |
| **🔨 제작 · 검수 (`Build & Review`)** | 확정된 체크리스트(`TASKS.md`)를 태스크 1개씩 안전하게 구현·검수할 때 | **Single-Writer**(Worker 1명만 수정) + 읽기 전용 Reviewer 자동 판정(`PASS` / `MINOR_FIX` / `BLOCKER`), 반자동/안전 모드 전환 |

```text
[1. 기획 · 토론 (Read-Only)]           [또는 바로 시작: 핸드오프 · 릴레이]
  초안 설계자(A) ↔ 레드팀 비평가(B)       Claude(설계) ➔ AGY(구현) ➔ Codex(리뷰)
       │                                      │
       ▼ (SPEC.md + TASKS.md 확정)            ▼ (매 턴 HANDOFF.md 자동 갱신)
[2. 제작 · 검수 (Single-Writer)]        [스냅샷 Diff 확인 · 1클릭 롤백 · PM 개입]
  Worker 구현 → 빌드/테스트 → Reviewer 판정 → 승인 또는 자동 재수정
```

---

## 빠른 시작 (처음 사용하시는 분)

### 1단계. AI CLI 준비 (최소 1개, 교차 협업은 2개 이상 권장)
AICouncil은 PC에 설치된 로컬 AI CLI를 실행합니다. 사용하실 CLI가 설치·로그인되어 있으면 됩니다.
- **Claude Code CLI** (`claude`) — 설치 후 로그인
- **AGY CLI** (`agy`) — Antigravity CLI 설치 후 로그인
- **Codex CLI** (`codex`, 선택) — 설치 후 `codex login` *(미설치 시 설정에서 OFF 가능)*

> 터미널에서 `claude --version`, `agy --version`, `codex --version` 중 하나 이상이 정상 출력되면 준비 완료입니다.

### 2단계. 단독 앱 다운로드 & 실행 (Windows — Node.js 불필요)
1. **[GitHub Releases 최신 버전](https://github.com/eruminyu/AICouncil/releases/latest)** 에서 **`AICouncil-1.0.1-Portable-x64.exe`** 를 다운로드합니다.
2. 다운로드한 `.exe` 파일을 원하는 폴더에 두고 **더블클릭**해 실행합니다. *(별도 설치 과정 없이 바로 앱 창이 열립니다.)*
   - *Windows SmartScreen 안내*: 개인 오픈소스 앱(코드 서명 미적용)이므로 최초 1회 *"Windows의 PC 보호"* 팝업이 뜰 수 있습니다. **`추가 정보` → `실행`**을 누르시면 정상 실행됩니다.
   - 앱 실행 중 시스템 트레이(우측 하단 아이콘)에서 **트레이로 숨기기(원격 서버 유지)** / **브라우저로 열기** / **설정 폴더 열기**를 사용할 수 있습니다.

> **Linux / macOS 사용자** 또는 **소스로 직접 실행**하려면 아래 [개발자용 실행 방법](#개발자용-소스-실행-및-직접-빌드)을 참고하세요.

---

## 처음 실행 후 3분 따라하기

1. **작업 폴더 열기**: 상단 **`폴더 선택`**을 눌러 작업할 프로젝트 폴더를 엽니다. *(Git 저장소와 일반 로컬 문서 폴더 모두 지원합니다.)*
2. **CLI 및 모델 확인**: 우측 상단 **`설정`**에서 자동 감지된 CLI(`CLAUDE`, `AGY`, `CODEX`)와 원하는 모델·추론 강도(`Effort`)를 확인합니다.
3. **새 세션 만들기**: 좌측 **`+ 새 세션`** 버튼을 눌러 세션 제목을 입력합니다.
4. **협업 시작**:
   - **핸드오프 · 릴레이**: 상단 `파이프라인 편집`에서 AI 순서/역할을 고르고, 개발 과제를 적은 뒤 **`1턴 진행`** 또는 **`1사이클 릴레이`** 클릭!
   - **기획 · 토론**: 안건을 적고 좌측에서 참고 파일을 체크(Pin)한 뒤 **`토론 시작`** 클릭 → 방향이 잡히면 **`SPEC + TASKS로 확정`** → **`제작 · 검수`** 탭으로 바로 이어서 구현!
5. **되돌리기(롤백)**: Write 권한 에이전트가 파일을 수정한 턴에는 항상 **`롤백`** 버튼이 생깁니다. 결과가 마음에 들지 않으면 1클릭으로 해당 턴 직전 파일 상태로 복원됩니다.

---

## 알아두면 편한 실전 기능

### 1. 통합 `/` 슬래시 명령어 & 로컬 스킬 자동 인식
릴레이·토론·검수 하단 입력창에 **`/`** 를 입력하거나 좌측 **`/` 버튼**을 누르면 명령어 자동완성 팝업이 열립니다.

| 명령어 | 동작 | 적용 엔진 |
|---|---|---|
| `/plan [주제]` | 파일 수정 전 아키텍처·변경 파일·리스크·단계별 계획 먼저 수립 | Claude · AGY · Codex 공통 |
| `/boost [지시]` | 1회성 **Ultra Boost** 자동 ON + 최고 강도 심층 분석·검증 | Claude · AGY · Codex 공통 |
| `/review [대상]` | 최근 변경점·코드를 버그·보안·회귀 관점에서 비판적 리뷰 | Claude · AGY · Codex 공통 |
| `/grill [안건]` | 구현 전 애매한 요구사항·설계 결정을 우선순위 질문으로 정리 | Claude · AGY · Codex 공통 |
| `/goal [목표]` | 구현부터 빌드·테스트 통과까지 완료 기준 완주 지시 | Claude · AGY · Codex 공통 |
| `/fix [증상]` | 근본 원인 추적 후 최소 범위 수정 및 회귀 검증 | Claude · AGY · Codex 공통 |
| `/refactor [대상]` | 외부 동작 보존 리팩토링 및 구조 정리 | Claude · AGY · Codex 공통 |
| `/handoff` | 현재까지의 맥락을 압축해 `HANDOFF.md` 핵심 인수인계서로 정리 | 릴레이 모드 |
| `/ps [명령]` · `/cmd [명령]` | 하단 **PowerShell / CMD** 콘솔을 열고 즉시 명령 실행 | 즉시 쉘 실행 |
| `/next` · `/cycle` · `/note` | 다음 1턴 실행 / 1사이클 릴레이 / PM 메모만 기록 | 릴레이 모드 |
| `/usage` | 모델별 실시간 토큰·호출 수·비용 대시보드 열기 | 공통 |
| `/settings` | 에이전트·모델 설정 모달 열기 | 공통 |

- **로컬·전역 커스텀 스킬 자동 등록**: 아래 폴더에 만들어 둔 `.md` 명령어와 `SKILL.md` 스킬을 자동으로 스캔해 `/` 메뉴에 띄워주며, 어떤 AI 차례든 동일하게 실행할 수 있습니다.
  - 프로젝트: `.claude/commands/`, `.claude/skills/`, `.agents/skills/`, `.agent/workflows/`
  - 전역: `~/.claude/commands/`, `~/.claude/skills/`, `~/.gemini/antigravity/skills/`, `~/.codex/skills/`

### 2. 페이지 내장 `PowerShell / CMD` 콘솔 (`Ctrl+` `)
- 상단 **`PowerShell / CMD`** 버튼(Linux/macOS는 **`쉘 콘솔`**) 또는 단축키 **`Ctrl+` `** 으로 어느 화면에서든 하단 콘솔을 열고 닫을 수 있습니다.
- Windows에서는 헤더에서 **PowerShell ↔ CMD**를 클릭 한 번으로 전환할 수 있으며, `cd` 폴더 이동이 다음 명령에도 유지됩니다.
- 빌드 실행, `git status` / `git diff`, 테스트 실행 등을 별도 터미널 창을 띄우지 않고 한 화면에서 처리할 수 있습니다.

### 3. 다른 PC·태블릿에서 원격 접속하기 (Tailscale 보안 연결)
- PC에 [Tailscale](https://tailscale.com/)이 켜져 있으면, AICouncil이 `127.0.0.1:3847` 외에 **Tailscale 전용 IP(`100.x.x.x:3847`)** 에만 추가 바인딩합니다. *(일반 공용 Wi-Fi / LAN에는 포트를 열지 않습니다.)*
- 상단 **`Tailscale`** 버튼을 눌러 원격 주소(`MagicDNS`)와 **접속 토큰**을 확인한 뒤, 다른 PC(Linux/macOS/Windows)나 태블릿 브라우저에서 접속하면 토큰 1회 입력 후 동일하게 제어할 수 있습니다.

---

## 내 데이터와 개인정보는 어디에 저장되나요?

- **배포 파일(`.exe`) 및 Git 저장소에는 개인 설정·대화 기록이 절대 포함되지 않습니다.**
- **앱 개인 설정** (선택한 모델, 최근 폴더, 원격 접속 토큰):
  - 단독 앱(`.exe`) 실행 시: `%APPDATA%\AICouncil\config.json` (트레이 메뉴 → `설정 폴더 열기`로 바로 확인 가능)
  - 소스 실행 시: `<AICouncil 폴더>/data/config.json` (`.gitignore` 제외)
- **세션 대화 · 기획서 · 인수인계서 · 롤백 스냅샷**:
  - 작업 중인 프로젝트 폴더 내부의 `.ai-council/` 폴더에만 마크다운으로 저장됩니다. *(Git 프로젝트라면 `.gitignore`에 `.ai-council/` 추가를 권장합니다.)*

```text
<작업 프로젝트 폴더>/
└── .ai-council/
    ├── sessions/
    │   └── 2026-12-01-150000_세션제목/
    │       ├── session.json          # 세션 상태
    │       ├── HANDOFF.md            # 릴레이 인수인계서
    │       ├── relay_history.md      # 릴레이 전체 이력
    │       ├── transcript.md         # 토론 원문
    │       ├── SPEC.md               # 확정 기획서
    │       ├── TASKS.md              # 실행 체크리스트
    │       └── reviews/
    │           └── T1_try1.md        # 태스크별 Diff + Reviewer 판정
    └── .snapshots/                   # 증분 Diff 추출 & 1클릭 롤백 스냅샷
```

---

## 개발자용: 소스 실행 및 직접 빌드

> 요구 사항: [Node.js](https://nodejs.org/) v20 이상

```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
npm install
```

### 웹 서버 / 개발 모드 실행
```powershell
npm run dev                  # 개발 모드 (서버 + Vite 핫 리로드: http://localhost:5173)
npm run build && npm start   # 프로덕션 웹 서버 (http://127.0.0.1:3847 + Tailscale 자동 바인딩)
```
- **Windows 원클릭 스크립트**: `start-council-app.bat` (Edge 앱 창) / `start-council.bat` / `start-council-remote.bat`
- **Linux / macOS 스크립트**: `./start-council.sh` (`--local-only`로 로컬 전용, `--remote`로 전체 인터페이스 바인딩)

### Electron 단독 앱 직접 실행 & 패키징
```powershell
npm run electron:start       # 빌드 후 Electron 창으로 바로 실행
npm run dist:win             # Windows 무설치 단일 실행파일 생성 (release/AICouncil-*-Portable-x64.exe)
npm run dist:win:setup       # Windows 설치형 인스톨러 생성 (release/AICouncil-*-Setup-x64.exe)
```

---

## 자주 묻는 질문 (FAQ)

- **Q. 설정에서 CLI가 `미감지`로 표시돼요.**  
  하단 `PowerShell / CMD` 콘솔에서 `where claude`, `where agy`, `where codex`로 PATH 등록 여부를 확인한 뒤, 우측 상단 **설정 → CLI · 모델 새로고침**을 눌러주세요.
- **Q. 이미 웹 서버(3847 포트)가 켜져 있는데 단독 앱을 또 켜면 충돌하나요?**  
  단독 앱은 `3847` 포트가 이미 사용 중이면 자동으로 빈 로컬 포트로 우회 실행되어 충돌하지 않습니다.
- **Q. CLI 옵션 오류가 나요.**  
  `claude update`, `agy update`, `codex update`로 로컬 CLI를 최신 버전으로 업데이트해 주세요.

---

## License

MIT License — 자세한 내용은 [LICENSE](LICENSE)를 참고하세요.
