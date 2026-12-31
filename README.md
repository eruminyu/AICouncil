# AICouncil

> **Claude Code · AGY · Codex**를 복사·붙여넣기 없이 한 화면에서 팀처럼 협업시키는 로컬 & 원격 멀티-AI 오케스트레이터 데스크톱 앱

- **별도 API 키 / 추가 결제 없음**: 이미 PC에 설치·로그인해 둔 로컬 AI CLI 세션을 그대로 사용합니다.
- **클라우드 저장소 없음**: 모든 기획서·인수인계서·스냅샷은 내 작업 폴더 안의 `.ai-council/`에 마크다운으로만 보관됩니다.
- **Windows 단독 실행 앱(`.exe`) 제공**: Node.js를 설치하지 않아도 다운로드 후 더블클릭으로 바로 실행할 수 있습니다.

---

## 어떤 방식으로 쓸까요?

쓰는 길이 셋이고, 미리 필요한 것과 할 수 있는 일이 다릅니다. 하나를 골라 그 절만 따라 하면 됩니다.

| 하고 싶은 것 | 고를 방식 | 미리 필요한 것 | 따라 할 곳 |
|---|---|---|---|
| 쓰고 있는 코딩 에이전트의 대화에서 말로 회의 열기 | **스킬만 설치** — 몇 초 | Git · Node.js 20 이상 · AI CLI 2개 이상 | [AI 에이전트에게 설치 맡기기](#ai-에이전트에게-설치-맡기기) |
| 화면 앱의 세 모드 · Orca 사이드바 패널 · 명령줄 도구까지 전부 | **전체 설치** — 몇 분, 약 180MB (스킬도 함께 설치됩니다) | Git · Node.js 20 이상 · AI CLI 1개 이상(회의는 2개 이상) | [전체 설치](#화면-앱--orca-사이드바-패널까지-쓰려면-전체-설치) |
| 아무것도 설치하지 않고 Windows에서 화면 앱만 실행 | **단독 앱(`.exe`)** — 내려받아 더블클릭 | AI CLI 1개 이상 (Node.js · Git 불필요) | [빠른 시작](#빠른-시작-처음-사용하시는-분) |

- AI CLI는 `claude` · `agy` · `codex` 를 말합니다. **회의는 서로 다른 AI가 확인해 주는 방식이라 2개 이상이 있어야 열리고**, 릴레이는 1개로도 시작할 수 있습니다.

---

## AI 에이전트에게 설치 맡기기

쓰고 있는 코딩 에이전트(Claude Code · Codex · Antigravity 등)의 대화창에 이 저장소 주소를 붙여 넣고 설치해 달라고 하면 됩니다.

```text
https://github.com/eruminyu/AICouncil 받아서 AI 회의 스킬을 쓸 수 있게 설치해 줘
```

주소만 붙여 넣으면 에이전트에 따라 저장소를 요약만 하거나, 설치할지 · 어떤 방식으로 설치할지 되묻기도 합니다. 그때는 "스킬만 설치해 줘"(화면 앱 · Orca 패널까지 쓸 것이면 "전체 설치해 줘")라고 답하면 됩니다.

스킬은 폴더 하나가 전부입니다. [`skills/ai-council/`](skills/ai-council) 안에 진행 순서를 적은 글(`SKILL.md`)과 회의 도구(`scripts/aicouncil.mjs`, 파일 하나)가 함께 들어 있어서, 이 폴더가 에이전트의 스킬 폴더에 놓이기만 하면 됩니다. **의존성 설치도 빌드도 없이 몇 초면 끝나고**, 그 뒤로는 **새 대화에서 "회의 열어 줘"** 라고 말하면 됩니다.

직접 하려면 두 줄입니다. 터미널을 열고(Windows는 시작 메뉴에서 `PowerShell` 이나 `터미널` 을 찾아 엽니다. macOS는 `터미널` 앱) 두 줄을 같은 자리에서 차례로 실행합니다.

```powershell
git clone --depth 1 https://github.com/eruminyu/AICouncil.git
node AICouncil/scripts/setup.mjs --skill-only
```

- 필요한 것: Git, [Node.js](https://nodejs.org/) 20 이상, 그리고 설치 · 로그인해 둔 AI CLI **2개 이상**(`claude` · `agy` · `codex` 중). 터미널에서 `git --version` · `node --version` 과 `claude --version` · `agy --version` · `codex --version` 을 실행해 버전이 나오는지로 확인합니다(Node.js는 `v20` 이상, AI CLI는 셋 중 둘 이상).
- 첫 줄은 **터미널이 지금 있는 폴더 아래에** `AICouncil` 폴더를 만들어 저장소를 받고, 둘째 줄은 이 컴퓨터에 있는 에이전트(Claude Code · Codex · Antigravity)가 읽는 곳마다 스킬을 한꺼번에 놓아 줍니다. 스킬은 받은 폴더 없이도 동작하므로, 끝나면 `AICouncil` 폴더는 지워도 됩니다. 방금 연 터미널은 보통 홈 폴더에 있으니 그대로 실행하면 되고, 작업 중인 프로젝트 폴더 안에서는 실행하지 않는 편이 좋습니다(받은 폴더가 그 프로젝트 안에 남습니다).
- 끝나면 `── 설치 요약 ──` 이 나옵니다. `AI 도구` 줄에 도구마다 ✓ · ✗ 가 붙고, "회의를 열 수 있습니다"가 나오면 준비된 것입니다. 그렇지 않을 때는 이렇게 합니다.
  - "스킬은 놓였지만 아직 회의를 열 수 없습니다": 쓸 수 있는 AI CLI가 2개 미만입니다. ✗ 가 붙은 도구를 설치 · 로그인한 뒤, 요약의 `회의 도구` 줄에 적힌 명령 끝에 `doctor` 를 붙여 다시 확인합니다. 방금 설치한 도구는 터미널을 새로 열어야 잡힙니다.
  - "같은 이름의 스킬이 이미 있고 AICouncil이 놓은 것이 아닙니다": 다른 곳에서 온 같은 이름(`ai-council`)의 스킬이 있는 것입니다. 함께 나온 폴더의 내용을 확인하고, 덮어써도 되면 둘째 줄 끝에 `--force` 를 붙여 다시 실행합니다.
  - 로그인했는지는 이 점검이 알지 못합니다. 회의에서 어느 참석자가 실패하면, 그 도구를 터미널에서 직접 실행해 로그인되어 있는지 확인합니다.
- 다른 길로 받아도 됩니다. 셋 다 스킬 폴더만 가져가는 길이고, `ai-council` 폴더가 이미 있을 때 하는 일이 서로 다릅니다.
  - 스킬 설치 도구: `npx skills add eruminyu/AICouncil -g` (`-g` 를 빼면 지금 폴더의 프로젝트에만 놓입니다). `--yes` 를 붙이면 이미 있는 같은 이름의 스킬을 묻지 않고 덮어씁니다.
  - Codex에 들어 있는 skill-installer: Codex 대화에서 `https://github.com/eruminyu/AICouncil/tree/main/skills/ai-council` 를 건네며 스킬로 설치해 달라고 합니다(`~/.codex/skills/` 에 놓입니다). `~/.codex/skills/ai-council` 이 이미 있으면 덮어쓰지 않고 멈추므로, 새 판으로 바꾸려면 그 폴더를 지운 뒤 다시 합니다.
  - 손으로: `skills/ai-council` 폴더를 에이전트의 스킬 폴더에 폴더째 복사합니다(Claude Code `~/.claude/skills/` · Codex `~/.agents/skills/` · Antigravity `~/.gemini/config/skills/`). 이미 있으면 그 폴더를 지우고 복사합니다.
  - 아래의 **전체 설치**를 해 둔 컴퓨터에서는 세 길 모두 쓰지 마세요. 스킬 폴더만 가져온 사본은 화면 앱과 다른 설정(`~/.aicouncil/config.json`)을 읽습니다. 그 사본이 설치된 스킬을 덮어쓰거나(스킬 설치 도구 · 손 복사) 옆에 하나 더 놓이면(Codex의 skill-installer), 에이전트가 그 사본으로 회의를 열 수 있습니다. 그렇게 됐다면 받아 둔 폴더에서 `npm run setup` 을 다시 실행하면 한 벌로 돌아옵니다.
- 회의 설정(참석자 · 모델 · 사회자)은 처음 쓸 때 홈 폴더의 `.aicouncil/config.json` 에 만들어집니다. 화면이 없는 방식이라, 바꾸려면 이 파일을 고칩니다.
- 새 판으로 올릴 때는 같은 두 줄을 다시 실행합니다. 전에 받은 `AICouncil` 폴더가 같은 자리에 남아 있으면 첫 줄이 `already exists` 오류로 멈추니, 그 폴더를 먼저 지웁니다. 지울 때는 `node AICouncil/scripts/setup.mjs --uninstall`(스킬과 연결만 지웁니다. 받은 폴더를 이미 지웠다면 첫 줄로 다시 받은 뒤 실행합니다).
- **에이전트라면** [AGENTS.md](AGENTS.md)를 읽어 주세요. 설치 방식을 고르는 법 · 결과를 전하는 법 · 하지 말아야 할 것이 적혀 있습니다.

| 에이전트 | 스킬이 보이는 방식 | 회의를 부르는 말 |
|---|---|---|
| Claude Code | `~/.claude/skills/ai-council` (공용 폴더로 가는 연결) | "회의 열어 줘", "이 계획서 다른 AI들한테 검토시켜 줘" |
| Codex | `~/.agents/skills/ai-council` 을 직접 읽음 | "ai-council 스킬로 회의 열어 줘"처럼 이름을 넣으면 확실합니다 |
| Antigravity (AGY) | `~/.gemini/config/skills/ai-council` (공용 폴더로 가는 연결) | "회의 열어 줘" |

### 화면 앱 · Orca 사이드바 패널까지 쓰려면 (전체 설치)

소스로 화면 앱을 실행하거나 Orca 사이드바 패널을 쓰려면 저장소를 남겨 두고 설치합니다. 의존성 설치(약 180MB) → 빌드 → 스킬 설치 → 점검을 한 번에 하고, 몇 분 걸립니다.

```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
npm run setup
```

- 필요한 것: Git, Node.js 20 이상(`npm` 은 Node.js에 함께 들어 있습니다), 설치 · 로그인해 둔 AI CLI. `git --version` · `node --version` 으로 확인합니다. 회의(대화 · Orca 패널 · 명령줄 어느 쪽이든)에는 AI CLI가 2개 이상 있어야 하고, 화면 앱의 릴레이만 쓸 때는 1개로도 됩니다.
- 첫 줄은 터미널이 지금 있는 폴더 아래에 `AICouncil` 폴더를 만듭니다. 이 폴더를 계속 쓰게 되므로, 오래 둘 자리(예: 홈 폴더)에서 실행합니다.
- 이 방식에서는 스킬이 이 폴더에서 빌드한 회의 도구를 부르고, 화면 앱과 같은 설정(`data/config.json`)을 씁니다. 그래서 받은 폴더를 지우거나 옮기면 안 됩니다. 옮겼다면 그 폴더에서 `npm run setup` 을 다시 실행하면 됩니다.
- 화면 앱은 설치가 끝난 뒤 이 폴더에서 `npm start` 로 서버를 띄우고 브라우저에서 `http://127.0.0.1:3847` 을 엽니다(Windows에서는 `start-council-app.bat` 을 더블클릭하면 서버와 앱 창을 함께 띄워 줍니다). 개발 모드와 Electron 창은 아래 [개발자용](#개발자용-소스-실행-및-직접-빌드)에 있고, 거기 적힌 `npm install` 은 다시 하지 않아도 됩니다.
- 새 판으로 올릴 때는 `git pull` 후 `npm run setup`, 지울 때는 `npm run setup -- --uninstall`(스킬과 연결만 지웁니다).

---

## 한눈에 보는 3가지 협업 모드

| 모드 | 언제 쓰나요? | 핵심 특징 |
|---|---|---|
| **🔁 핸드오프 · 릴레이 (`Relay`)** | 여러 AI에게 바통을 넘기며 설계 → 구현 → 리뷰를 이어갈 때 | Claude·AGY·Codex 순서/인원/권한(`Write`/`Read-Only`) 자유 조합, 매 턴 **`HANDOFF.md` 자동 갱신**, 파일 변경 **Diff & 1클릭 롤백** |
| **💬 회의 (`Council`)** | 구현 전에 문서·계획의 허점을 교차 검토하거나, 여러 방법 중 하나를 골라야 할 때 | **사회자 AI**가 범위를 정해 진행, 참석 AI들은 서로의 답을 보지 않고 각자 의견 → 갈리는 것만 **짧은 문답**으로 확인, **초기 플랜 · 중간 요약 · 최종 요약** 문서 자동 생성, **원본 파일 쓰기 차단(Read-Only)** |
| **🔨 제작 · 검수 (`Build & Review`)** | 확정된 체크리스트(`TASKS.md`)를 태스크 1개씩 안전하게 구현·검수할 때 | **Single-Writer**(Worker 1명만 수정) + 읽기 전용 Reviewer 자동 판정(`PASS` / `MINOR_FIX` / `BLOCKER`), 반자동/안전 모드 전환 |

```text
[1. 회의 (Read-Only)]                    [또는 바로 시작: 핸드오프 · 릴레이]
  사회자: 목적서 → 사용자 확인             Claude(설계) ➔ AGY(구현) ➔ Codex(리뷰)
  참석 AI: 각자 의견 → 쟁점 정리 → 짧은 문답       │
       │                                      ▼ (매 턴 HANDOFF.md 자동 갱신)
       ▼ (결론 · 할 일 → TASKS.md 내보내기)  [스냅샷 Diff 확인 · 1클릭 롤백 · PM 개입]
[2. 제작 · 검수 (Single-Writer)]
  Worker 구현 → 빌드/테스트 → Reviewer 판정 → 승인 또는 자동 재수정
```

---

## 빠른 시작 (처음 사용하시는 분)

### 1단계. AI CLI 준비 (최소 1개, 회의는 2개 이상)
AICouncil은 PC에 설치된 로컬 AI CLI를 실행합니다. 사용하실 CLI가 설치·로그인되어 있으면 됩니다.
- **Claude Code CLI** (`claude`) — 설치 후 로그인
- **AGY CLI** (`agy`) — Antigravity CLI 설치 후 로그인
- **Codex CLI** (`codex`, 선택) — 설치 후 `codex login` *(미설치 시 설정에서 OFF 가능)*

> 터미널(Windows는 시작 메뉴에서 `PowerShell` 이나 `터미널` 을 찾아 엽니다. macOS는 `터미널` 앱)에서 `claude --version`, `agy --version`, `codex --version` 중 하나 이상이 버전을 출력하면 준비 완료입니다. 릴레이는 1개로도 시작할 수 있고, **회의는 2개 이상**이 있어야 열립니다.

### 2단계. 단독 앱 다운로드 & 실행 (Windows — Node.js 불필요)
1. **[GitHub Releases 최신 버전](https://github.com/eruminyu/AICouncil/releases/latest)** 에서 **`AICouncil-1.1.0-Portable-x64.exe`** 를 다운로드합니다. *(회의 모드는 v1.1.0부터 들어 있습니다. 예전 판을 쓰고 있다면 새로 받아 주세요.)*
2. 다운로드한 `.exe` 파일을 원하는 폴더에 두고 **더블클릭**해 실행합니다. *(별도 설치 과정 없이 바로 앱 창이 열립니다.)*
   - *Windows SmartScreen 안내*: 개인 오픈소스 앱(코드 서명 미적용)이므로 최초 1회 *"Windows의 PC 보호"* 팝업이 뜰 수 있습니다. **`추가 정보` → `실행`**을 누르시면 정상 실행됩니다. `실행` 버튼은 `추가 정보`를 눌러야 나타납니다. 눌러도 나타나지 않으면 회사 · 학교에서 관리하는 PC의 보안 정책이 경고를 건너뛰지 못하게 막아 둔 것이니, PC 관리자에게 문의하거나 아래 개발자용 방법으로 소스에서 실행하세요.
   - 앱 실행 중 시스템 트레이(우측 하단 아이콘)에서 **트레이로 숨기기(원격 서버 유지)** / **브라우저로 열기** / **설정 폴더 열기**를 사용할 수 있습니다.

> **Linux / macOS 사용자** 또는 **소스로 직접 실행**하려면 아래 [개발자용 실행 방법](#개발자용-소스-실행-및-직접-빌드)을 참고하세요.

---

## 처음 실행 후 3분 따라하기

1. **작업 폴더 열기**: 상단 **`폴더 선택`**을 눌러 작업할 프로젝트 폴더를 엽니다. *(Git 저장소와 일반 로컬 문서 폴더 모두 지원합니다.)*
2. **CLI 및 모델 확인**: 우측 상단 **`설정`**에서 자동 감지된 CLI(`CLAUDE`, `AGY`, `CODEX`)와 원하는 모델·추론 강도(`Effort`)를 확인합니다.
3. **새 세션 만들기**: 좌측 **`+ 새 세션`** 버튼을 눌러 세션 제목을 입력합니다.
4. **협업 시작**:
   - **핸드오프 · 릴레이**: 상단 `파이프라인 편집`에서 AI 순서/역할을 고르고, 개발 과제를 적은 뒤 **`1턴 진행`** 또는 **`1사이클 릴레이`** 클릭!
   - **회의**: `회의 종류`(문서 검토 / 자유 회의)를 고르고 안건을 적은 뒤(검토할 문서는 좌측 파일 목록에서 핀으로 지정) **`모델 조합`** 과 **`추론 강도`** 를 고르고 **`회의 시작`** 클릭 *(고르는 칸은 v1.1.0 실행 파일에는 없습니다. 소스로 실행하면 보입니다)* → 사회자가 쓴 목적서를 읽고 **`승인하고 진행`** → 결론이 나오면 **`보고서 열기`**로 확인하고, 이어서 만들려면 **`TASKS로 내보내기`** → **`제작 · 검수`** 탭에서 구현!
5. **되돌리기(롤백)**: Write 권한 에이전트가 파일을 수정한 턴에는 항상 **`롤백`** 버튼이 생깁니다. 결과가 마음에 들지 않으면 1클릭으로 해당 턴 직전 파일 상태로 복원됩니다.

---

## 회의 모드 한눈에

토론이 산으로 가지 않도록 **흐름 · 횟수 · 끝나는 조건은 프로그램이 정하고, AI는 정해진 칸만 채웁니다.**

| 단계 | 누가 | 무엇을 |
|---|---|---|
| ① 목적서 | 사회자 AI | 이번 회의에서 다룰 것 · 다루지 않을 것 · 답할 질문을 한 장으로 정리 → **사용자가 확인**(승인 / 고치기 / 그만두기) |
| ② 각자 의견 | 참석 AI 전원 | 서로의 답을 보지 않고 동시에 검토 (문서 검토는 지적, 자유 회의는 제안과 입장) |
| ③ 쟁점 정리 | 사회자 AI + 프로그램 | 겹치는 의견을 합쳐 쟁점 목록으로 만들고, 범위 밖은 보류 → **중간 요약** |
| ④ 짧은 문답 | 참석 AI | 확인이 필요한 쟁점에만, 아직 입장을 내지 않은 참석자에게 한 번(반대가 결과를 바꿀 수 있을 때만 한 번 더). 합의 여부는 AI에게 묻지 않고 머릿수로 판정 |
| ⑤ 결론 | 사회자 AI + 프로그램 | 정해진 것 · 할 일 · **직접 정하셔야 할 것** → **최종 요약** |

- **회의 종류**: `문서 검토`(있는 문서의 사실 오류 · 빠진 것 · 모순 찾기) / `자유 회의`(질문에 대한 제안을 모으고, 누가 무엇을 골랐는지 정리)
- **AI를 부르는 횟수가 정해져 있습니다**: 참석자 3명이면 6~12번(사회자 3 + 의견 3 + 문답 0~6). 같은 쟁점을 끝없이 주고받지 않습니다.
- **회의마다 모델과 추론 강도를 직접 고릅니다**: `모델 조합`(설정값 그대로 / 가볍게 / 깊게 / 자리마다 직접)과 `추론 강도`(낮음 · 보통 · 높음 · 매우 높음 · 최대 / 설정값 그대로)를 고르기 전에는 회의가 열리지 않습니다. 앱 · 명령줄 · 에이전트 스킬 · Orca 패널 어디서 열어도 같습니다. 고른 값이 자리(참석자 · 사회자)마다 어떤 모델이 되는지와 고른 대로 맞추지 못한 것을 시작 전에 보여 주고, 보고서에도 남깁니다. *(추론 강도: AI가 답하기 전에 얼마나 오래 생각하는지. 높을수록 느리고 사용량이 늘어납니다.)*
- **확인 지점마다 문서가 생깁니다**: 쉬운 말 요약과 용어 풀이가 들어간 `초기 플랜` · `중간 요약` · `최종 요약`(HTML), 전체 보고서 `report.html`, 마크다운 `COUNCIL.md`.
- **회의는 원본 파일을 고치지 않습니다.** 결론을 반영할지는 사용자가 정하고, 할 일은 `TASKS.md`로 내보내 **제작 · 검수** 탭에서 이어 갈 수 있습니다.
- 이전 버전의 `기획 · 토론` 기록은 회의 탭 아래 `예전 토론 기록 (읽기 전용)`에서 볼 수 있습니다.

### 명령줄에서 회의 열기

앱을 띄우지 않고도 회의를 열 수 있습니다. *(단독 실행 앱 `.exe`에는 명령줄 도구가 들어 있지 않습니다.)*

```powershell
# 전체 설치를 했다면 (저장소 폴더에서)
node dist/server/server/cli.js doctor      # Node · AI CLI · 설정 확인
node dist/server/server/cli.js council lineup   # 고를 수 있는 모델 조합 · 추론 강도 보기
node dist/server/server/cli.js council start --kind review --lineup light --effort medium --agenda "이 계획서가 앞뒤가 맞는지 봐 주세요" --file docs/plan.md --project C:\내\프로젝트
node dist/server/server/cli.js --help      # 전체 사용법

# 스킬만 설치했다면 스킬 폴더의 회의 도구로 같은 명령을 씁니다
node "$HOME/.agents/skills/ai-council/scripts/aicouncil.mjs" doctor
```

- 전체 설치에서는 `bin\aicouncil.cmd`(PowerShell · CMD) · `bin/aicouncil`(Git Bash)로도 같은 명령을 쓸 수 있습니다.
- `--lineup`(모델 조합)과 `--effort`(추론 강도)는 **반드시 적어야 합니다.** 빠지면 회의를 열지 않고 무엇이 빠졌는지 알려 줍니다.
  - 조합: `config`(설정값 그대로) · 저장해 둔 조합의 이름(처음에는 `light` 가볍게 · `deep` 깊게) · `custom`(자리마다 직접)
  - 강도: `low` · `medium` · `high` · `xhigh` · `max` · `config`(설정값 그대로)
  - 한 자리만 따로 정하려면 `--seat codex=gpt-6.2-sol@high` 처럼 덧붙입니다(자리: `claude` · `agy` · `codex` · `moderator`). `council lineup --lineup light --effort high` 처럼 부르면 시작하지 않고 결과만 미리 봅니다.
  - 모델이 고른 강도를 받지 않으면 가장 가까운 낮은 강도로 맞추고, 그 사실을 알립니다. 조용히 바꾸지 않습니다.
- 조합에 들어가는 모델은 설정 파일의 `council.lineups` 에서 바꾸거나 더합니다(적어 두면 그 목록이 기본 조합을 대신합니다). 설정 파일의 위치는 `council lineup` 이 알려 줍니다.
  ```json
  "council": {
    "lineups": [
      { "id": "light", "label": "가볍게", "models": { "claude": "haiku", "agy": "gemini-helium-low", "codex": "gpt-6-luna" } },
      { "id": "deep", "label": "깊게", "models": { "claude": "opus", "agy": "gemini-4-neon-high", "codex": "gpt-6.2-sol" }, "moderatorModel": "fable" }
    ]
  }
  ```
  `moderatorModel` 은 사회자에게만 다른 모델을 쓰고 싶을 때 적습니다(없으면 사회자 도구의 조합 모델을 씁니다).
- 회의 기록은 앱과 같은 `.ai-council/` 폴더에 쌓입니다. 모델 · 참석자 설정은 전체 설치에서는 `<AICouncil 폴더>/data/config.json`, 스킬만 설치했을 때는 홈 폴더의 `.aicouncil/config.json` 을 따릅니다(`doctor` 가 어느 파일인지 알려 줍니다).

### Orca에서 쓰기

Orca를 쓰신다면 대화에서 말로 회의를 열거나(위에서 설치한 스킬), 회의만 맡는 봇을 두거나, 사이드바 패널로 볼 수 있습니다. 패널은 전체 설치를 한 뒤 Orca 안의 대화 상대에게 "AI 회의 패널 켜 줘"라고 하면 됩니다(무엇을 허용하는지 보여 주고, 승인한다고 답해야 켭니다). 봇을 어떤 모델로 만들지와 패널의 자세한 내용은 **[integrations/orca/README.md](integrations/orca/README.md)** 를 참고하세요.

---

## 알아두면 편한 실전 기능

### 1. 통합 `/` 슬래시 명령어 & 로컬 스킬 자동 인식
릴레이·검수 하단 입력창에 **`/`** 를 입력하거나 좌측 **`/` 버튼**을 누르면 명령어 자동완성 팝업이 열립니다.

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
  - 단독 앱(`.exe`) 실행 시: `%APPDATA%\ai-council\config.json` (트레이 메뉴 → `설정 폴더 열기`로 바로 확인 가능)
  - 소스 실행 시: `<AICouncil 폴더>/data/config.json` (`.gitignore` 제외)
  - AI 회의 스킬만 설치했을 때: 홈 폴더의 `.aicouncil/config.json` (회의 설정만 들어 있습니다)
- **세션 대화 · 기획서 · 인수인계서 · 롤백 스냅샷**:
  - 작업 중인 프로젝트 폴더 내부의 `.ai-council/` 폴더에만 저장됩니다. 이 폴더를 새로 만들 때 그 안에 `.gitignore`(`*`)를 함께 넣어, 기록이 프로젝트의 Git에 섞이지 않게 합니다. *(이전 버전에서 이미 만들어진 `.ai-council/` 폴더는 건드리지 않으므로, 그런 프로젝트는 `.gitignore`에 `.ai-council/` 추가를 권장합니다.)*

```text
<작업 프로젝트 폴더>/
└── .ai-council/
    ├── sessions/
    │   └── 20261201-150000_세션제목/
    │       ├── session.json          # 세션 상태
    │       ├── HANDOFF.md            # 릴레이 인수인계서
    │       ├── relay_history.md      # 릴레이 전체 이력
    │       ├── council.json          # 회의 상태 (목적서 · 의견 · 쟁점 · 결론)
    │       ├── COUNCIL.md            # 회의 요약 (마크다운)
    │       ├── report.html           # 회의 보고서 (브라우저로 열기)
    │       ├── checkpoints/          # 1-plan.html · 2-midpoint.html · 3-final.html
    │       ├── run.log               # 회의 진행 로그
    │       ├── SPEC.md               # 확정 기획서
    │       ├── TASKS.md              # 실행 체크리스트
    │       └── reviews/
    │           └── T1_try1.md        # 태스크별 Diff + Reviewer 판정
    └── .snapshots/                   # 증분 Diff 추출 & 1클릭 롤백 스냅샷
```

---

## 개발자용: 소스 실행 및 직접 빌드

> 요구 사항: Git, [Node.js](https://nodejs.org/) v20 이상 (`git --version` · `node --version` 으로 확인)

```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
npm install
```

위의 [전체 설치](#화면-앱--orca-사이드바-패널까지-쓰려면-전체-설치)(`npm run setup`)를 이미 했다면 이 세 줄은 건너뜁니다. `npm run setup` 은 의존성 설치 · 빌드 · 스킬 설치 · 점검을 한 번에 하고, `npm install` 은 의존성만 받습니다(빌드와 스킬 설치는 하지 않습니다).

### 웹 서버 / 개발 모드 실행
```powershell
# 개발 모드 (서버 + Vite 핫 리로드: http://localhost:5173)
npm run dev

# 프로덕션 웹 서버 (http://127.0.0.1:3847 + Tailscale 자동 바인딩) — 두 줄을 차례로 실행
npm run build
npm start
```
- **Windows 원클릭 스크립트**: `start-council-app.bat` (Edge 앱 창) / `start-council.bat` / `start-council-remote.bat`
- **Linux / macOS 스크립트**: `./start-council.sh` (`--local-only`로 로컬 전용, `--remote`로 전체 인터페이스 바인딩)
- **회의 도구를 고쳤다면**: `server/` 나 `shared/` 를 고친 뒤에는 `npm run build:skill` 로 스킬 폴더의 회의 도구(`skills/ai-council/scripts/aicouncil.mjs`)를 다시 묶어 함께 커밋합니다. 스킬 폴더만 받아 가는 사람은 이 파일을 실행하기 때문입니다. 잊으면 `npm test` 가 알려 줍니다.

### Electron 단독 앱 직접 실행 & 패키징
```powershell
npm run electron:start       # 빌드 후 Electron 창으로 바로 실행
npm run dist:win             # Windows 무설치 단일 실행파일 생성 (release/AICouncil-*-Portable-x64.exe)
npm run dist:win:setup       # Windows 설치형 인스톨러 생성 (release/AICouncil-*-Setup-x64.exe)
```

---

## 자주 묻는 질문 (FAQ)

- **Q. 설정에서 CLI가 `미감지`로 표시돼요.**  
  하단 `PowerShell / CMD` 콘솔에서 `where.exe claude`, `where.exe agy`, `where.exe codex`(macOS · Linux의 `쉘 콘솔`에서는 `which claude` 처럼)를 실행해 경로가 나오는지로 PATH 등록 여부를 확인한 뒤, 우측 상단 **설정 → CLI · 모델 새로고침**을 눌러주세요. PowerShell에서 `.exe` 를 빼고 `where claude` 라고 하면 다른 명령으로 읽혀, 등록되어 있어도 아무것도 나오지 않습니다.
- **Q. 이미 웹 서버(3847 포트)가 켜져 있는데 단독 앱을 또 켜면 충돌하나요?**  
  단독 앱은 `3847` 포트가 이미 사용 중이면 자동으로 빈 로컬 포트로 우회 실행되어 충돌하지 않습니다.
- **Q. CLI 옵션 오류가 나요.**  
  `claude update`, `agy update`, `codex update`로 로컬 CLI를 최신 버전으로 업데이트해 주세요.

---

## License

MIT License — 자세한 내용은 [LICENSE](LICENSE)를 참고하세요.
