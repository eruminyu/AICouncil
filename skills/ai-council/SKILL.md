---
name: ai-council
description: >-
  여러 AI(Claude Code · AGY · Codex)를 한 회의에 앉혀 문서 · 계획 · 설계를 교차 검토하거나 선택지를 비교하게 하는
  AICouncil 회의를 연다. 사회자 AI가 범위를 지키며 진행하고, 초기 플랜 · 중간 요약 · 최종 요약 문서를 남긴다.
  사용자가 "회의 열어 줘", "AI 회의", "의견 검토", "교차 검토", "다른 AI들 의견도 들어 보자", "세 모델한테 물어봐",
  "이 문서 · 계획 · TASKS가 맞는지 검토시켜 줘", "어느 쪽이 나은지 의견 모아 줘", "council", "ai-council",
  "$ai-council" 이라고 할 때 쓴다. 혼자 답하면 되는 질문이나 구현 요청에는 쓰지 않는다.
---

# AI 회의 (AICouncil) 진행

여러 AI CLI를 한 회의에 앉히고, 사회자 AI가 범위를 지키며 진행하게 하는 도구다.
당신은 참석자가 아니라 **회의를 열고, 확인 지점마다 사용자에게 결과를 보여 주는 진행 담당**이다.
누가 무엇을 말했고 무엇이 정해졌는지는 도구가 만든다. 당신의 의견을 섞거나 결과를 고쳐 쓰지 않는다.

<!-- aicouncil:setup:start -->
## 먼저 확인 — 명령의 경로

이 스킬은 폴더만으로 동작한다. 회의 도구가 이 글과 같은 폴더의 `scripts/aicouncil.mjs` 에 들어 있어서, Node.js 20 이상만 있으면 따로 설치할 것이 없다.

- 아래 명령의 `<스킬 폴더>` 는 **이 `SKILL.md` 가 있는 폴더의 절대 경로**다. 명령을 실행할 때 실제 경로로 바꿔 쓴다.
- 이 컴퓨터에서 처음 쓰는 것이면 회의를 열기 전에 한 번 점검한다: `node "<스킬 폴더>/scripts/aicouncil.mjs" doctor --json`. `ok` 가 `false` 면 아직 회의를 열 수 없다. 회의에는 설치하고 로그인해 둔 AI 명령줄 도구(`claude` · `agy` · `codex`)가 2개 이상 필요하다. 무엇이 모자란지 사용자에게 알리고 멈춘다(이 도구들의 설치와 로그인은 사용자가 한다).
- 화면이 있는 앱이나 Orca 사이드바 패널까지 쓰려면 저장소를 받아 설치한다: https://github.com/eruminyu/AICouncil 의 `AGENTS.md`.
<!-- aicouncil:setup:end -->

## 명령

모든 명령은 아래로 시작한다. `--json` 을 붙이면 결과가 JSON 한 덩어리로 나온다(진행 로그는 표준 오류).

```
node "<스킬 폴더>/scripts/aicouncil.mjs" <명령> ...
```

끝난 뒤의 상태 코드: `0` 정상 · `1` 실패 · `2` 명령을 잘못 씀 · `3` 기다리는 시간이 다 됨(같은 명령을 다시 실행하면 이어서 기다린다).
전체 사용법은 `node "<스킬 폴더>/scripts/aicouncil.mjs" --help` 로 볼 수 있다.

아래 명령에서 `<id>` 는 회의를 시작할 때 받은 `sessionId`, `<프로젝트>` 는 사용자가 작업 중인 프로젝트의 최상위 폴더다. 어느 프로젝트의 회의인지 알 수 없으면(프로젝트 폴더에서 열린 대화가 아니면) 사용자에게 묻는다.

기다리는 명령(`council wait`)은 `--timeout-sec` 에 적은 시간만큼 붙잡혀 있다. 명령 실행 도구에 제한 시간을 정할 수 있으면 그보다 20초 넉넉하게 잡는다. 도구가 더 짧게 끊는 환경이면 `--timeout-sec` 를 그보다 작게 줄여 여러 번 부른다.

### 회의를 띄우는 방식: `--detach` 와 `--hold`

회의는 몇 분이 걸린다. 그래서 회의를 띄우는 명령(`start` · `continue` · `revise`)은 띄워 놓고 결과를 바로 주고, 그 뒤는 `wait` 로 나눠 기다린다. 띄우는 방식은 둘이고 **당신이 쓰는 명령 실행 도구에 따라 고른다.** 아래 진행 순서의 예시는 `--detach` 로 적혀 있다.

| 방식 | 동작 | 쓰는 곳 |
|---|---|---|
| `--detach` | 회의를 돌리는 프로그램을 따로 떼어 놓고, 명령은 바로 끝난다. | Claude Code · Codex. 그 밖의 환경에서도 먼저 이것으로 해 본다. |
| `--hold` | 결과는 바로 출력하지만, 명령은 회의가 멈출 때(확인 대기 · 완료 · 오류)까지 끝나지 않는다. | **Antigravity(AGY).** 명령이 끝나는 순간 그 명령이 띄운 프로그램까지 함께 끝내기 때문에, `--detach` 로 띄운 회의가 몇 초 만에 죽는다. |

당신이 Antigravity(AGY)라면 처음부터 아래 예시의 `--detach` 를 모두 `--hold` 로 바꿔 쓴다. `--hold` 를 쓸 때는:

- 그 명령을 **끝나기를 기다리지 않게** 실행한다. 실행 도구의 백그라운드 기능을 쓴다(Antigravity: `run_command` 의 `WaitMsBeforeAsync` 를 `5000` 으로 둔다. 5초 뒤 백그라운드 작업으로 넘어가고, 그때 돌려받는 출력에 결과 JSON이 들어 있다).
- 결과 JSON을 받지 못했으면 `council list --project "<프로젝트>" --json` 의 맨 위 회의가 방금 띄운 것이다.
- 띄워 둔 명령은 건드리지 않는다(끝내면 회의도 멈춘다). 진행 상황은 아래 순서대로 `wait` 로 본다.

`wait` · `status` 결과에 `runnerLost: true` 가 있으면 회의를 돌리던 프로그램이 사라진 것이다. `--detach` 가 통하지 않는 환경이라는 뜻이므로, 사용자에게 묻지 않고 결과의 `hint` 에 적힌 대로 `--hold` 로 다시 띄운 뒤 이 대화에서는 계속 `--hold` 를 쓴다. `--hold` 로 띄웠는데도 그러면 사용자에게 알린다.

## 진행 순서

### 1. 회의 종류와 안건 정하기

| 종류 | 언제 | `--kind` |
|---|---|---|
| 문서 검토 | 이미 있는 문서 · 계획 · 태스크 목록 · 코드가 맞는지 점검할 때 | `review` |
| 자유 회의 | 여러 방법 중 하나를 고르거나 아이디어를 모을 때 | `discuss` |

- 어느 쪽인지 알 수 없으면 사용자에게 한 번만 묻는다.
- 안건은 **사용자의 말을 그대로** 옮긴다("확인해 봐"를 "다시 설계해 줘"로 바꾸지 않는다). 보태는 것은 대상 파일 경로와, 사용자가 이 대화에서 이미 말한 조건뿐이다. 당신의 의견이나 새 요구를 넣지 않는다.
- 회의를 어떻게 진행할지에 대한 말("확인 없이 끝까지 해 줘", "Codex는 빼고")은 안건이 아니라 진행 지시다. 안건 파일에 넣지 않고 명령의 선택 항목으로 옮긴다.
- 안건은 UTF-8 글 파일로 저장해 넘긴다(여러 줄 한글을 명령줄에 직접 쓰면 깨지기 쉽다). 둘 곳: 환경 변수 `ORCA_CHAT_SCRATCH_DIR` 이 있으면 그 폴더, 없으면 시스템 임시 폴더. 프로젝트 폴더 안에는 두지 않는다.
- 한 회의에는 주제 하나만 올린다.

### 2. 모델과 추론 강도를 묻고 시작한다 — 묻기 전에는 시작하지 않는다

회의에 쓸 **모델 조합**과 **추론 강도**(AI가 답하기 전에 얼마나 깊이 생각하게 할지)는 **회의마다 사용자가 정한다.** 당신이 대신 고르지 않는다. 설정값이나 지난 회의에서 쓴 값으로 넘어가지도 않는다. 이 둘이 없으면 도구가 회의를 시작하지 않는다(`needsLineup: true` 로 돌려보낸다).

**① 고를 수 있는 것을 받는다.**

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council lineup --json
```

사용자가 참석자나 사회자를 따로 말했다면 여기에도 같은 `--participants` · `--moderator` 를 붙인다(누가 앉느냐에 따라 선택지의 내용이 달라진다). 결과에서 쓰는 칸:

| 칸 | 내용 |
|---|---|
| `presets` | 모델 조합. `id`(명령에 적는 이름) · `label` · `description` · `text`(이 회의의 자리마다 어떤 모델이 되는지) |
| `efforts` | 추론 강도. `id` · `label` · `description` · `primary` |
| `seats` · `models` | "자리마다 직접"을 골랐을 때 물을 자리와, 도구마다 고를 수 있는 모델 |

**② 사용자에게 두 가지를 묻고, 답을 기다린다.** 객관식으로 묻는 도구가 있으면 그것으로(두 질문을 한 번에), 없으면 번호를 붙인 목록으로 묻는다.

1. **어떤 모델 조합으로 진행할까요?** — `presets` 를 받은 순서대로 보여 준다. 선택지마다 `label` 과 `text` 를 함께 적는다(예: "가볍게 — Claude Code haiku · AGY gemini-helium · Codex gpt-6-luna · 사회자(Claude Code) haiku").
2. **추론 강도는 어느 정도로 할까요?** — `efforts` 를 받은 순서대로 보여 준다.

- 선택지를 네 개까지만 보여 줄 수 있는 도구라면 앞에서부터 네 개를 보여 주고(강도는 `primary` 가 `true` 인 네 개), 나머지는 직접 적어서 고를 수 있다고 질문에 함께 적는다(강도의 나머지: `max` 최대 · `config` 설정값 그대로).
- 사용자가 **이번 회의를 요청하면서** 이미 말한 것은 다시 묻지 않는다("가볍게, 낮은 강도로 열어 줘" → 둘 다 묻지 않는다. "깊게 돌려 줘" → 강도만 묻는다). 말하지 않은 것은 반드시 묻는다. 지난 회의에서 고른 값은 이번 회의의 답이 아니다.
- "확인 없이 끝까지 해 줘"는 3번의 목적서 확인을 건너뛰라는 말이다. 이 질문은 건너뛰지 않는다.
- "자리마다 직접"(`custom`)을 골랐으면 `seats` 의 자리마다 모델을 하나씩 더 묻는다. 선택지는 그 자리의 도구(`agentId`)에 해당하는 `models` 목록이다. 맨 앞의 `default` 는 그 도구의 기본 모델이다.
- 사용자가 조합은 고르되 한 자리만 다르게 말했으면(예: "깊게로 하되 사회자는 haiku") 조합은 그대로 두고 그 자리만 아래의 `--seat` 로 바꾼다.
- "가볍게 · 깊게"에 들어 있는 모델 자체를 바꾸고 싶다고 하면, 결과의 `configPath` 가 설정 파일이고 그 안의 `council.lineups` 가 조합 목록이다. 그 값만 고친다.

**③ 고른 값으로 시작한다.** 시작하기 전에 어떤 종류의 회의를 어떤 안건으로, 어떤 조합 · 강도로 여는지 한 줄로 알린다.

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council start --kind <review|discuss> --title "<짧은 제목>" --agenda-file "<안건 파일>" --file <문서 경로> --lineup <조합 id> --effort <강도 id> --project "<프로젝트>" --detach --json
```

- `--lineup` 에는 고른 조합의 `id` 를, `--effort` 에는 고른 강도의 `id` 를 적는다.
- 한 자리만 따로 정할 때는 `--seat <자리>=<모델>` 을 붙인다(여러 번 쓸 수 있다). 자리는 `seats` 의 `seat` 값(`claude` · `agy` · `codex` · `moderator`)이다. 그 자리의 강도까지 따로 정하려면 `--seat codex=gpt-6.2-sol@high` 처럼 `@강도` 를 붙인다. `custom` 을 골랐으면 모든 자리에 `--seat` 가 있어야 한다.
- 결과의 `lineup.text` 가 자리마다 실제로 쓰는 모델과 강도다. **사용자에게 그대로 전한다.** `lineup.notes` 에 글이 있으면 고른 대로 맞추지 못한 것이 있다는 뜻이므로(그 모델이 받지 않는 강도를 가까운 값으로 바꿨다 등) 빠짐없이 함께 전한다.
- `--title` 은 안건을 스무 자 안팎으로 줄인 이름이다. 회의 목록과 문서 제목에 쓰인다(예: "자동 저장 시점 정하기").
- `--file` 은 프로젝트 폴더 기준 경로이고 여러 번 쓸 수 있다. 문서 검토에는 검토할 문서를 반드시 넣는다. 자유 회의에서도 사용자가 가리킨 문서나 코드가 있으면 넣는다. 사용자가 가리키지 않은 파일은 넣지 않는다(참석자는 필요하면 프로젝트의 다른 파일을 읽기 전용으로 볼 수 있다).
- 회의 기록은 프로젝트 폴더 안의 `.ai-council/` 에 쌓인다.
- 누가 참석하고 누가 사회를 보는지는 사용자가 정해 둔 설정을 따른다. 사용자가 따로 말할 때만 `--participants claude,codex` · `--moderator claude` 로 바꾼다(①의 `council lineup` 에도 똑같이 붙인다).
- 설정을 바꾸고 싶다고 하면 `doctor --json` 결과의 `configPath` 가 설정 파일의 위치다. 위치만 알려 주고, 파일의 내용을 통째로 출력하지 않는다(원격 접속 토큰이 들어 있을 수 있다).
- 결과의 `sessionId` 를 기억한다.

### 3. 확인 지점 ① 초기 플랜 — 여기서 반드시 멈춘다

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council wait --session <id> --until brief --timeout-sec 100 --project "<프로젝트>" --json
```

상태 코드가 `3` 이면 같은 명령을 다시 실행한다. `phase` 가 `awaiting_brief` 가 되면 사회자가 쓴 목적서(무엇을 다루고 무엇을 다루지 않을지 적은 한 장짜리 문서)가 준비된 것이다. 내용을 읽는다.

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council show --session <id> --part brief --project "<프로젝트>" --json
```

사용자에게 보여 줄 것:
1. 목적서 문서 — 아래 "문서 보여 주기" 참고(`--checkpoint plan`).
2. 쉬운 말 요약 서너 줄 — 결과의 `brief` 에서 `plainSummary`, 다루는 것(`inScope`), 다루지 않는 것(`outOfScope`), 답할 질문(`questions`)을 옮긴다.
3. `missingInfo` 가 있으면 "사회자가 추측하지 않고 비워 둔 정보"로 따로 묻는다.
4. 이 회의가 쓰는 모델 — 결과의 `lineup.text` 한 줄. 승인하면 이 모델과 강도로 끝까지 진행한다.

그리고 **승인 · 고치기 · 그만두기** 가운데 고르게 하고 답을 기다린다(객관식으로 묻는 도구가 있으면 그것으로, 없으면 번호를 붙인 목록으로). 사용자의 답 없이 승인하지 않는다.
사용자가 처음부터 "확인 없이 끝까지 해 줘"라고 했다면 2번에서 `--auto-approve` 를 붙이고 이 단계를 건너뛴다. 건너뛰는 것은 묻는 일뿐이다. 목적서 문서(`--checkpoint plan`)는 4번에서 중간 요약과 함께 보여 준다.

사용자의 답에 따라:

```
승인      node "<스킬 폴더>/scripts/aicouncil.mjs" council continue --session <id> --project "<프로젝트>" --detach --json
고치기    node "<스킬 폴더>/scripts/aicouncil.mjs" council revise --session <id> --note-file "<고칠 내용 파일>" --project "<프로젝트>" --detach --json
그만두기  node "<스킬 폴더>/scripts/aicouncil.mjs" council abort --session <id> --project "<프로젝트>" --json
```

- 승인하면서 보탤 말이 있으면 `continue` 에 `--note-file "<파일>"` 을 붙인다.
- 고치기는 사용자가 말한 고칠 내용을 그대로 파일에 적어 넘긴다. 그 뒤 이 3번을 처음부터 다시 한다(기다리기 → 읽기 → 보여 주기 → 묻기). 다시 보여 줄 때는 무엇이 바뀌었는지 먼저 짚는다.

### 4. 확인 지점 ② 중간 요약 — 알리고 계속 간다

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council wait --session <id> --until midpoint --timeout-sec 100 --project "<프로젝트>" --json
node "<스킬 폴더>/scripts/aicouncil.mjs" council show --session <id> --part midpoint --project "<프로젝트>" --json
```

참석자들이 각자 의견을 냈고 사회자가 겹치는 것을 합쳐 목록으로 만든 시점이다. 문서(`--checkpoint midpoint`)와 함께, `midSummary.plainSummary` 와 쟁점 목록(`issues` 의 제목 · 상태)을 두세 줄로 알린다. 3번을 건너뛰었다면 목적서 문서(`--checkpoint plan`)도 여기서 함께 보여 준다.

- 사용자에게 묻지 않는다. **다음 명령을 실행하기 전에 알리는 글을 먼저 쓰고**(도구 사이에 쓴 글도 사용자에게 보인다), 바로 5번으로 간다. 그럴 수 없는 환경이면 최종 답의 앞부분에 넣는다.
- 기다리기가 끝났을 때 `phase` 가 이미 그다음 단계(짧은 문답 · 결론)일 수 있다. 정상이다.
- 이 뒤로는 도구가 결론까지 혼자 진행한다.

### 5. 확인 지점 ③ 최종 요약

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council wait --session <id> --until done --timeout-sec 100 --project "<프로젝트>" --json
node "<스킬 폴더>/scripts/aicouncil.mjs" council show --session <id> --part final --project "<프로젝트>" --json
```

`phase` 가 `done` 이면 결과의 `final` 을 읽어 다음을 전한다.
1. 최종 문서(`--checkpoint final`).
2. `plainSummary` — 도구가 쓴 문장을 그대로 옮긴다.
3. 질문별 답(`answers`), 정해진 것(`decisions`), 할 일(`actionItems`).
4. **직접 정하셔야 할 것**(`userDecisions`) — 하나씩, 선택지(`options[].label`)마다 누가 지지했는지(`supporters`, 비어 있으면 "지지한 참석자 없음")와 그 선택지의 근거(`reason`)를 붙여 고르게 한다(객관식 도구가 있으면 그것으로, 없으면 번호 목록으로). 사회자의 권고(`recommendation`)가 있으면 권고라고 밝히고 함께 보여 준다. 비어 있으면 따로 묻지 않는다.

- `answers` 의 `confidence` 는 근거가 확인된 정도다. `high` 높음 · `medium` 보통 · `low` 낮음으로 답 옆에 적는다.
- 사용자가 고른 답은 회의 기록에 다시 들어가지 않는다. 무엇을 골랐는지 한 줄로 확인해 주고, 반영하라고 하면 그때 반영한다.

`--part` 를 붙인 결과에는 참석자가 이름으로 적혀 있다. `ready` 가 `false` 면 아직 그 단계에 이르지 않은 것이다.

## 문서 보여 주기

Orca 대화 안이라면(`ORCA_CHAT_SCRATCH_DIR` 이 있음):

```
node "<스킬 폴더>/scripts/aicouncil.mjs" council report --session <id> --variant embed --checkpoint <plan|midpoint|final> --project "<프로젝트>" --json
```

결과의 `directive` 값(`::orca-visual{...}`)을 답의 한 줄에 그대로, 코드 블록 밖에 쓴다. 그러면 문서가 대화 안에 그려진다.

Orca 밖이라면 `council status --session <id> --project "<프로젝트>" --json` 결과의 `paths.checkpoints.plan` · `midpoint` · `final` (브라우저로 여는 HTML 파일)과 `paths.markdown` 의 위치를 알려 준다.

문서에는 쉬운 말 요약과 용어 풀이가 이미 들어 있다. 당신이 덧붙이는 글도 전문용어를 쓰면 한 번은 풀어 쓴다.

## 결과를 다루는 규칙

- 회의 결론을 **문서나 코드에 알아서 반영하지 않는다.** 사용자가 반영하라고 하면 그때 한다.
- "직접 정하셔야 할 것"은 사용자의 결정이다. 사회자의 권고가 있어도 대신 고르지 않는다.
- 도구가 '기각' · '보류' · '차선' · '미확인'으로 둔 항목을 할 일처럼 전하지 않는다.
- 제작 · 검수 탭에서 이어서 만들고 싶다고 하면 `council export-tasks --session <id> --project "<프로젝트>" --json` 으로 TASKS.md · SPEC.md 를 만든다(요청이 있을 때만).
- 지난 회의는 `council list --project "<프로젝트>" --json` 으로 찾고 `council status` · `council show` 로 다시 본다.

## 문제가 생겼을 때

| 증상 | 할 일 |
|---|---|
| 상태 코드 `3`, `timedOut: true` | 고장이 아니다. 같은 `wait` 를 다시 실행한다. |
| `ok: false` 와 `busy: true` | 그 회의가 이미 진행 중이다. `wait` 로 기다린다. |
| `ok: false` 와 `needsLineup: true` | 모델 조합이나 추론 강도 없이 시작하려 한 것이다(`missing` 에 빠진 것이 적혀 있다). 2번대로 사용자에게 묻고, 답을 받아 `--lineup` · `--effort` 를 붙여 다시 실행한다. 대신 골라서 다시 실행하지 않는다. |
| "모델 조합을 찾지 못했습니다" · "알 수 없는 추론 강도입니다" | 이름을 잘못 적은 것이다. `council lineup --json` 의 `presets` · `efforts` 에 있는 `id` 를 적는다. |
| `runnerLost: true` | 고장이 아니라 띄우는 방식이 이 환경과 맞지 않은 것이다. 위 "회의를 띄우는 방식"대로 `--hold` 로 다시 띄운다. |
| `phase` 가 `error` (그 밖의 경우) | `error` 의 내용을 사용자에게 그대로 전한다. 같은 단계부터 다시 하려면 3번의 승인 명령(`council continue`)을 쓴다. |
| `phase` 가 `aborted` | 멈춘 회의다. 같은 목적서로 다시 하려면 `council continue`. |
| 명령 자체가 실행되지 않음 | `node --version` 이 20 이상인지 본다. 회의 도구 파일(`<스킬 폴더>/scripts/aicouncil.mjs`)이 그 자리에 없다면 스킬이 옮겨졌거나 일부만 복사된 것이다. 사용자에게 알리고 스킬을 다시 설치한다(https://github.com/eruminyu/AICouncil 의 README. 저장소를 받아 설치했던 경우라면 그 폴더에서 `npm run setup`). 파일이 있는데도 안 되면 `node "<스킬 폴더>/scripts/aicouncil.mjs" doctor --json` 으로 설치된 AI CLI와 설정을 확인한다. |
| 참석자가 2명 이상이어야 한다는 오류 | `doctor --json` 으로 어느 AI CLI가 설치되지 않았거나 설정에서 꺼져 있는지 확인해 알린다. 회의에는 설치되어 있고 켜진 AI CLI가 2개 이상 필요하다. |
| `show --part` · `council lineup` 결과의 한글이 깨져 보임 | 같은 명령에 `--ascii` 를 붙여 다시 실행한다(한글이 `\uXXXX` 로 나온다). |

## 사용량

회의 한 번은 AI를 여러 번 부른다: 사회자 3번(목적서 · 정리 · 결론) + 참석자마다 의견 1번 + 짧은 문답(참석자마다 많아야 2번). 참석자가 3명이면 6~12번이고, 목적서를 다시 쓰게 하면 그때마다 1번이 더 든다.
실측(2026-12-29, 가장 싼 모델 3종, 참석자 3명): 문서 검토 6~9번 · 95~154초 · 약 21만~40만 토큰 / 자유 회의 7~9번 · 98~136초 · 약 18만~28만 토큰. 상위 모델이나 높은 추론 강도에서는 시간과 사용량이 더 든다(미실측). 그래서 모델 조합과 추론 강도를 회의마다 사용자가 고른다.
그래서 사소한 질문에는 회의를 열지 않는다. 사용자가 회의를 요청했거나, 여러 관점의 교차 확인이 값을 하는 결정일 때만 연다.
