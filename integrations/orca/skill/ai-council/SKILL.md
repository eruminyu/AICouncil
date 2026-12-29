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

## 명령

모든 명령은 아래로 시작한다. `--json` 을 붙이면 결과가 JSON 한 덩어리로 나온다(진행 로그는 표준 오류).

```
{{AICOUNCIL_CLI}} <명령> ...
```

끝난 뒤의 상태 코드: `0` 정상 · `1` 실패 · `2` 명령을 잘못 씀 · `3` 기다리는 시간이 다 됨(같은 명령을 다시 실행하면 이어서 기다린다).
전체 사용법은 `{{AICOUNCIL_CLI}} --help` 로 볼 수 있다.

아래 명령에서 `<id>` 는 회의를 시작할 때 받은 `sessionId`, `<프로젝트>` 는 사용자가 작업 중인 프로젝트의 최상위 폴더다.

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

### 2. 시작

먼저 사용자에게 **어떤 종류의 회의를 어떤 안건으로 여는지 한 줄로 알린다.** 답을 기다리지 않고 바로 시작한다.

```
{{AICOUNCIL_CLI}} council start --kind <review|discuss> --title "<짧은 제목>" --agenda-file "<안건 파일>" --file <문서 경로> --project "<프로젝트>" --detach --json
```

- `--title` 은 안건을 스무 자 안팎으로 줄인 이름이다. 회의 목록과 문서 제목에 쓰인다(예: "자동 저장 시점 정하기").
- `--file` 은 프로젝트 폴더 기준 경로이고 여러 번 쓸 수 있다. 문서 검토에는 검토할 문서를 반드시 넣는다. 자유 회의에서도 사용자가 가리킨 문서나 코드가 있으면 넣는다. 사용자가 가리키지 않은 파일은 넣지 않는다(참석자는 필요하면 프로젝트의 다른 파일을 읽기 전용으로 볼 수 있다).
- 회의 기록은 프로젝트 폴더 안의 `.ai-council/` 에 쌓인다.
- 참석자와 사회자는 사용자가 정해 둔 설정을 따른다. 사용자가 따로 말할 때만 `--participants claude,codex` · `--moderator claude` 로 바꾼다.
- 결과의 `sessionId` 를 기억한다.

### 3. 확인 지점 ① 초기 플랜 — 여기서 반드시 멈춘다

```
{{AICOUNCIL_CLI}} council wait --session <id> --until brief --timeout-sec 100 --project "<프로젝트>" --json
```

상태 코드가 `3` 이면 같은 명령을 다시 실행한다. `phase` 가 `awaiting_brief` 가 되면 사회자가 쓴 목적서(무엇을 다루고 무엇을 다루지 않을지 적은 한 장짜리 문서)가 준비된 것이다. 내용을 읽는다.

```
{{AICOUNCIL_CLI}} council show --session <id> --part brief --project "<프로젝트>" --json
```

사용자에게 보여 줄 것:
1. 목적서 문서 — 아래 "문서 보여 주기" 참고(`--checkpoint plan`).
2. 쉬운 말 요약 서너 줄 — 결과의 `brief` 에서 `plainSummary`, 다루는 것(`inScope`), 다루지 않는 것(`outOfScope`), 답할 질문(`questions`)을 옮긴다.
3. `missingInfo` 가 있으면 "사회자가 추측하지 않고 비워 둔 정보"로 따로 묻는다.

그리고 **승인 · 고치기 · 그만두기** 가운데 고르게 하고 답을 기다린다(객관식으로 묻는 도구가 있으면 그것으로, 없으면 번호를 붙인 목록으로). 사용자의 답 없이 승인하지 않는다.
사용자가 처음부터 "확인 없이 끝까지 해 줘"라고 했다면 2번에서 `--auto-approve` 를 붙이고 이 단계를 건너뛴다. 건너뛰는 것은 묻는 일뿐이다. 목적서 문서(`--checkpoint plan`)는 4번에서 중간 요약과 함께 보여 준다.

사용자의 답에 따라:

```
승인      {{AICOUNCIL_CLI}} council continue --session <id> --project "<프로젝트>" --detach --json
고치기    {{AICOUNCIL_CLI}} council revise --session <id> --note-file "<고칠 내용 파일>" --project "<프로젝트>" --detach --json
그만두기  {{AICOUNCIL_CLI}} council abort --session <id> --project "<프로젝트>" --json
```

- 승인하면서 보탤 말이 있으면 `continue` 에 `--note-file "<파일>"` 을 붙인다.
- 고치기는 사용자가 말한 고칠 내용을 그대로 파일에 적어 넘긴다. 그 뒤 이 3번을 처음부터 다시 한다(기다리기 → 읽기 → 보여 주기 → 묻기). 다시 보여 줄 때는 무엇이 바뀌었는지 먼저 짚는다.

### 4. 확인 지점 ② 중간 요약 — 알리고 계속 간다

```
{{AICOUNCIL_CLI}} council wait --session <id> --until midpoint --timeout-sec 100 --project "<프로젝트>" --json
{{AICOUNCIL_CLI}} council show --session <id> --part midpoint --project "<프로젝트>" --json
```

참석자들이 각자 의견을 냈고 사회자가 겹치는 것을 합쳐 목록으로 만든 시점이다. 문서(`--checkpoint midpoint`)와 함께, `midSummary.plainSummary` 와 쟁점 목록(`issues` 의 제목 · 상태)을 두세 줄로 알린다. 3번을 건너뛰었다면 목적서 문서(`--checkpoint plan`)도 여기서 함께 보여 준다.

- 사용자에게 묻지 않는다. **다음 명령을 실행하기 전에 알리는 글을 먼저 쓰고**(도구 사이에 쓴 글도 사용자에게 보인다), 바로 5번으로 간다. 그럴 수 없는 환경이면 최종 답의 앞부분에 넣는다.
- 기다리기가 끝났을 때 `phase` 가 이미 그다음 단계(짧은 문답 · 결론)일 수 있다. 정상이다.
- 이 뒤로는 도구가 결론까지 혼자 진행한다.

### 5. 확인 지점 ③ 최종 요약

```
{{AICOUNCIL_CLI}} council wait --session <id> --until done --timeout-sec 100 --project "<프로젝트>" --json
{{AICOUNCIL_CLI}} council show --session <id> --part final --project "<프로젝트>" --json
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
{{AICOUNCIL_CLI}} council report --session <id> --variant embed --checkpoint <plan|midpoint|final> --project "<프로젝트>" --json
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
| `phase` 가 `error` | `error` 의 내용을 사용자에게 그대로 전한다. 같은 단계부터 다시 하려면 3번의 승인 명령(`council continue`)을 쓴다. |
| `phase` 가 `aborted` | 멈춘 회의다. 같은 목적서로 다시 하려면 `council continue`. |
| 명령 자체가 실행되지 않음 | `{{AICOUNCIL_CLI}} doctor --json` 으로 Node · 설치된 AI CLI · 설정을 확인한다. `cli.js` 가 없다면 `{{AICOUNCIL_HOME}}` 에서 `npm run build` 가 필요하다. |
| 참석자가 2명 미만이라는 오류 | AICouncil 설정에서 AI CLI를 2개 이상 켜야 한다고 알린다. |
| `show --part` 결과의 한글이 깨져 보임 | 같은 명령에 `--ascii` 를 붙여 다시 실행한다(한글이 `\uXXXX` 로 나온다). |

## 사용량

회의 한 번은 AI를 여러 번 부른다: 사회자 3번(목적서 · 정리 · 결론) + 참석자마다 의견 1번 + 짧은 문답(참석자마다 많아야 2번). 참석자가 3명이면 6~12번이고, 목적서를 다시 쓰게 하면 그때마다 1번이 더 든다.
실측(2026-12-29, 가장 싼 모델 3종, 참석자 3명): 문서 검토 6번 · 95초 · 약 21만 토큰 / 자유 회의 7~9번 · 98~136초 · 약 18만~28만 토큰. 상위 모델에서는 시간과 사용량이 더 든다(미실측).
그래서 사소한 질문에는 회의를 열지 않는다. 사용자가 회의를 요청했거나, 여러 관점의 교차 확인이 값을 하는 결정일 때만 연다.
