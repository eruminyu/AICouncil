# AICouncil

[한국어](README.md) · **English**

> A local & remote multi-AI orchestrator desktop app that makes **Claude Code · AGY · Codex** work together like a team on one screen, with no copy-and-paste between them.

This page is an English translation of the [Korean README](README.md). The app's screens, the skill's instructions, and the documents a council writes are in Korean. Where the two pages differ, the Korean one is right.

- **No separate API key, no extra billing**: it uses the local AI CLI sessions you have already installed and logged in to on your PC.
- **No cloud storage**: every spec, handoff note, and snapshot is kept only as Markdown in `.ai-council/` inside your working folder.
- **A standalone Windows app (`.exe`) is provided**: download it and double-click. Node.js is not needed.
- **It launches the AI CLIs without permission prompts**: to run them behind the screen, it uses each CLI's option that skips permission checks. [Permissions and security](#permissions-and-security) states plainly what the program enforces and what is only a request to the AI. Please read it before use.
- **Verified on Windows only**: it was checked on two Windows PCs. Scripts and code for macOS and Linux are included, but they have not actually been run there (unverified).

![The screen after a council finishes: stage tracker, conclusion, decisions left to you, issue table](docs/images/council-result.png)

*The screen after a council finishes. Every screenshot on this page was taken with fake test participants and sample material; none of it is real AI output. The UI is in Korean.*

---

## Which way should I use it?

There are three ways to use it. They need different things up front and can do different things. Pick one and follow only that section.

| What you want | Choose | What you need first | Where to go |
|---|---|---|---|
| Open a council by asking, inside the coding agent you already use | **Skill-only install** — a few seconds | Git · Node.js 20 or later · 2 or more AI CLIs | [Let an AI agent install it](#let-an-ai-agent-install-it) |
| Everything: the three modes of the screen app · the Orca sidebar panel · the command-line tool | **Full install** — a few minutes, about 180 MB (the skill is installed too) | Git · Node.js 20 or later · 1 or more AI CLIs (2 or more for a council) | [Full install](#full-install-screen-app-and-orca-sidebar-panel) |
| Just run the screen app on Windows without installing anything | **Standalone app (`.exe`)** — download and double-click | 1 or more AI CLIs (no Node.js or Git) | [Quick start](#quick-start) |

- "AI CLI" means `claude` · `agy` · `codex`. **A council works by having different AIs check each other, so it needs 2 or more**; a relay can start with 1.

---

## Let an AI agent install it

Paste this repository's address into the chat of the coding agent you use (Claude Code · Codex · Antigravity, etc.) and ask it to install.

```text
Get https://github.com/eruminyu/AICouncil and install it so I can use the AI council skill
```

If you paste only the address, some agents just summarize the repository, or ask whether and how to install. Answer "install the skill only" (or "do the full install" if you also want the screen app and the Orca panel).

The skill is a single folder. [`skills/ai-council/`](skills/ai-council) holds the instructions (`SKILL.md`) and the council tool (`scripts/aicouncil.mjs`, one file), so all that has to happen is for this folder to land in the agent's skills folder. **There is no dependency install and no build; it takes a few seconds.** After that, start **a new conversation and ask it to open a council**.

To do it yourself, it is two lines. Open a terminal (on Windows, find `PowerShell` or `Terminal` in the Start menu; on macOS, the `Terminal` app) and run the two lines in the same place, one after the other.

```powershell
git clone --depth 1 https://github.com/eruminyu/AICouncil.git
node AICouncil/scripts/setup.mjs --skill-only
```

- You need: Git, [Node.js](https://nodejs.org/) 20 or later, and **2 or more** AI CLIs installed and logged in (`claude` · `agy` · `codex`). Check by running `git --version` · `node --version` and `claude --version` · `agy --version` · `codex --version` in a terminal and seeing version numbers (`v20` or later for Node.js; two or more of the three AI CLIs).
- The first line creates an `AICouncil` folder **under the folder the terminal is currently in** and downloads the repository. The second line places the skill, in one go, wherever the agents on this computer (Claude Code · Codex · Antigravity) read skills from. The skill works without the downloaded folder, so you may delete `AICouncil` afterwards. A freshly opened terminal is usually in your home folder, so just run it there; it is better not to run it inside a project you are working on (the downloaded folder would be left inside that project).
- When it finishes, a summary (`── 설치 요약 ──`) is printed. The `AI 도구` line marks each tool with ✓ or ✗, and "회의를 열 수 있습니다" ("you can open a council") means you are ready. Otherwise:
  - "스킬은 놓였지만 아직 회의를 열 수 없습니다" (the skill is placed but a council cannot be opened yet): fewer than 2 AI CLIs are usable. Install and log in to the tools marked ✗, then check again by adding `doctor` to the end of the command shown on the `회의 도구` line of the summary. A tool you just installed is only picked up by a newly opened terminal.
  - "같은 이름의 스킬이 이미 있고 AICouncil이 놓은 것이 아닙니다" (a skill with the same name already exists and was not placed by AICouncil): there is a skill called `ai-council` from somewhere else. Look at the folder it names, and if overwriting is fine, run the second line again with `--force` at the end.
  - This check cannot tell whether you are logged in. If a participant fails during a council, run that tool directly in a terminal and see whether it is logged in.
- There are other ways to get it. All three take only the skill folder, and they behave differently when an `ai-council` folder already exists.
  - A skill installer: `npx skills add eruminyu/AICouncil -g` (without `-g` it is placed only in the project in the current folder). With `--yes` it overwrites an existing skill of the same name without asking.
  - The skill-installer built into Codex: in a Codex chat, hand it `https://github.com/eruminyu/AICouncil/tree/main/skills/ai-council` and ask it to install that as a skill (it goes to `~/.codex/skills/`). If `~/.codex/skills/ai-council` already exists it stops without overwriting, so to move to a new version, delete that folder and do it again.
  - By hand: copy the whole `skills/ai-council` folder into the agent's skills folder (Claude Code `~/.claude/skills/` · Codex `~/.agents/skills/` · Antigravity `~/.gemini/config/skills/`). If it already exists, delete that folder first.
  - Do not use any of these three on a computer where you did the **full install** below. A copy made from the skill folder alone reads a different config (`~/.aicouncil/config.json`) from the screen app. If such a copy overwrites the installed skill (skill installer · hand copy) or lands next to it (Codex's skill-installer), an agent may open councils with that copy. If that happened, running `npm run setup` again in the downloaded folder brings it back to one copy.
- The council config (participants · models · moderator) is created in `.aicouncil/config.json` in your home folder on first use. This way of using it has no screen, so to change it you edit that file.
- To move to a new version, run the same two lines again. If the `AICouncil` folder from last time is still there, the first line stops with an `already exists` error, so delete that folder first. To remove: `node AICouncil/scripts/setup.mjs --uninstall` (it removes only the skill and its links; if you already deleted the downloaded folder, download it again with the first line and then run this).
- **If you are an agent**, read [AGENTS.md](AGENTS.md). It covers how to choose the install method, how to report the result, and what not to do. (It is written in Korean.)

| Agent | How it sees the skill | What to say |
|---|---|---|
| Claude Code | `~/.claude/skills/ai-council` (a link to the shared folder) | "회의 열어 줘" (open a council), "이 계획서 다른 AI들한테 검토시켜 줘" (have the other AIs review this plan) |
| Codex | reads `~/.agents/skills/ai-council` directly | Naming the skill is the reliable way: "ai-council 스킬로 회의 열어 줘" (open a council with the ai-council skill) |
| Antigravity (AGY) | `~/.gemini/config/skills/ai-council` (a link to the shared folder) | "회의 열어 줘" |

These phrases were checked in Korean. Asking in English was not checked separately; if the agent does not pick the skill up, name it explicitly ("open a council with the ai-council skill").

### Full install: screen app and Orca sidebar panel

To run the screen app from source or to use the Orca sidebar panel, keep the repository and install it. Dependency install (about 180 MB) → build → skill install → check all happen in one go and take a few minutes.

```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
npm run setup
```

- You need: Git, Node.js 20 or later (`npm` comes with Node.js), and AI CLIs installed and logged in. Check with `git --version` · `node --version`. A council (in a chat · in the Orca panel · on the command line) needs 2 or more AI CLIs; using only the relay in the screen app works with 1.
- The first line creates an `AICouncil` folder under the folder the terminal is in. You will keep using this folder, so run it somewhere it can stay (for example, your home folder).
- With this method the skill calls the council tool built in this folder and shares the screen app's config (`data/config.json`). So do not delete or move the downloaded folder. If you moved it, run `npm run setup` again in that folder.
- For the screen app, after the install run `npm start` in this folder to start the server and open `http://127.0.0.1:3847` in a browser (on Windows, double-clicking `start-council-app.bat` starts the server and an app window together). Dev mode and the Electron window are under [For developers](#for-developers-run-from-source-and-build) below; you do not need to repeat the `npm install` written there.
- To move to a new version: `git pull` and then `npm run setup`. To remove: `npm run setup -- --uninstall` (it removes only the skill and its links).

---

## Three collaboration modes at a glance

| Mode | When to use it | Key features |
|---|---|---|
| **🔁 Handoff · Relay (`Relay`)** | When you pass the baton between several AIs for design → implementation → review | Any order / headcount / permission (`Write`/`Read-Only`) of Claude · AGY · Codex, **`HANDOFF.md` updated automatically** every turn, file changes shown as a **diff with one-click rollback** |
| **💬 Council (`Council`)** | Before implementing, when you want documents and plans cross-checked for holes, or have to choose one of several approaches | A **moderator AI** sets the scope and runs the meeting; the participant AIs give their opinions without seeing each other's answers → only what they disagree on is settled with a **short Q&A**; **initial plan · midpoint summary · final summary** documents are generated automatically; it **runs read-only** (see [Permissions and security](#permissions-and-security) for how far that is enforced) |
| **🔨 Build & Review (`Build & Review`)** | When you implement and verify a settled checklist (`TASKS.md`) safely, one task at a time | **Single writer** (only one Worker edits) + automatic verdict from a read-only Reviewer (`PASS` / `MINOR_FIX` / `BLOCKER`), switchable between semi-automatic and safe mode |

```text
[1. Council (Read-Only)]                     [or start right away: Handoff · Relay]
  Moderator: brief → user confirms             Claude (design) ➔ AGY (build) ➔ Codex (review)
  Participants: opinions → issues → short Q&A        │
       │                                       ▼ (HANDOFF.md updated every turn)
       ▼ (conclusion · to-dos → export TASKS.md)  [snapshot diff · one-click rollback · PM steps in]
[2. Build & Review (Single-Writer)]
  Worker implements → build/test → Reviewer verdict → approve or automatic rework
```

---

## Quick start

### Step 1. Get the AI CLIs ready (at least 1; 2 or more for a council)
AICouncil runs the local AI CLIs installed on your PC. The ones you want to use need to be installed and logged in.
- **Claude Code CLI** (`claude`) — install, then log in
- **AGY CLI** (`agy`) — install the Antigravity CLI, then log in
- **Codex CLI** (`codex`, optional) — install, then `codex login` *(if not installed, it can be turned OFF in settings)*

> In a terminal (on Windows, find `PowerShell` or `Terminal` in the Start menu; on macOS, the `Terminal` app), you are ready if at least one of `claude --version`, `agy --version`, `codex --version` prints a version. A relay can start with 1; **a council needs 2 or more**.

### Step 2. Download and run the standalone app (Windows — no Node.js)
1. From the **[latest GitHub Release](https://github.com/eruminyu/AICouncil/releases/latest)**, download **`AICouncil-1.2.1-Portable-x64.exe`**. *(Council mode is included from v1.1.0, the fields for choosing a lineup and reasoning effort per council from v1.2.0, and the check that blocks requests from other websites from v1.2.1. If you are on an older version, please download the new one.)*
2. Put the downloaded `.exe` in any folder and **double-click** it. *(The app window opens without a separate installation.)*
   - *Windows SmartScreen*: this is a personal open-source app (not code-signed), so a *"Windows protected your PC"* popup may appear the first time. Click **`More info` → `Run anyway`**. The `Run anyway` button only appears after you click `More info`. If it still does not appear, the security policy of a PC managed by your company or school is preventing the warning from being skipped; ask the PC administrator, or run from source as described in the developer section below.
   - While the app is running, the system tray icon (bottom right) offers **hide to tray (keeps the remote server running)** / **open in browser** / **open config folder**.

> **Linux / macOS users**, or anyone who wants to **run from source**, see [For developers](#for-developers-run-from-source-and-build) below. It has not yet been actually verified on macOS or Linux (unverified).

---

## Your first 3 minutes

The button names below are as they appear on screen (in Korean), with their meaning in parentheses.

1. **Open a working folder**: click **`폴더 선택`** (Choose folder) at the top and open the project folder to work in. *(Both Git repositories and plain local document folders are supported.)*
2. **Check CLIs and models**: in **`설정`** (Settings) at the top right, check the automatically detected CLIs (`CLAUDE`, `AGY`, `CODEX`) and the model and reasoning effort (`Effort`) you want.
3. **Create a session**: click **`+ 새 세션`** (New session) on the left and enter a session title.
4. **Start collaborating**:
   - **Handoff · Relay**: choose the AI order and roles in `파이프라인 편집` (Edit pipeline) at the top, write the development task, then click **`1턴 진행`** (Run 1 turn) or **`1사이클 릴레이`** (Relay 1 cycle).
   - **Council**: choose the `회의 종류` (council kind: document review / free council), write the agenda (pin the documents to review in the file list on the left), choose **`모델 조합`** (lineup) and **`추론 강도`** (reasoning effort), and click **`회의 시작`** (Start council) → read the brief the moderator wrote and click **`승인하고 진행`** (Approve and continue) → when the conclusion is out, check it with **`보고서 열기`** (Open report), and to go on and build it, **`TASKS로 내보내기`** (Export to TASKS) → implement in the **`제작 · 검수`** (Build & Review) tab.
5. **Rollback**: a turn in which an agent with Write permission edited files always gets a **`롤백`** (Rollback) button. If you do not like the result, one click restores the files to the state just before that turn.

---

## Council mode at a glance

So that the discussion does not wander, **the flow, the number of calls, and the ending condition are decided by the program, and the AIs only fill in fixed slots.**

| Stage | Who | What |
|---|---|---|
| ① Brief | Moderator AI | Puts what this council will cover · will not cover · the questions to answer on one page → **the user confirms** (approve / revise / stop) |
| ② Opinions | All participant AIs | Review at the same time without seeing each other's answers (findings for a document review; proposals and positions for a free council) |
| ③ Issues | Moderator AI + program | Merge overlapping opinions into an issue list and set aside what is out of scope → **midpoint summary** |
| ④ Short Q&A | Participant AIs | Only on issues that need checking, once, to participants who have not yet taken a position (once more only when an objection could change the outcome). Whether there is agreement is decided by head count, not by asking an AI |
| ⑤ Conclusion | Moderator AI + program | What was decided · to-dos · **what you have to decide yourself** → **final summary** |

- **Council kinds**: `문서 검토` (document review: find factual errors · omissions · contradictions in an existing document) / `자유 회의` (free council: gather proposals for a question and lay out who chose what)
- **The number of AI calls is fixed**: with 3 participants, 6 to 12 calls (moderator 3 + opinions 3 + Q&A 0–6). The same issue is not passed back and forth forever.
- **You choose the models and reasoning effort for every council**: a council does not open until you choose a `모델 조합` (lineup: as configured / light / deep / per seat) and a `추론 강도` (reasoning effort: low · medium · high · very high · max / as configured). This is the same whether you open it from the app · the command line · the agent skill · the Orca panel. Before starting, it shows which model each seat (participants · moderator) gets and anything it could not match to your choice, and the same is recorded in the report. *(Reasoning effort: how long the AI thinks before answering. Higher is slower and uses more of your quota.)*
- **A document is produced at every checkpoint**: `initial plan` · `midpoint summary` · `final summary` (HTML) with a plain-language summary and a glossary, the full report `report.html`, and Markdown `COUNCIL.md`.
- **A council runs read-only.** The Claude Code seat is given no tool that edits files or runs commands at all (the program blocks it). The AGY · Codex seats get a rule attached to the request saying "do not modify files" (a request to the AI, not something the program blocks — see [Permissions and security](#permissions-and-security)). Whether to apply the conclusion is up to you; the to-dos can be exported to `TASKS.md` and continued in the **Build & Review** tab.
- Records of the `기획 · 토론` (plan · debate) mode from earlier versions can be viewed under the council tab in `예전 토론 기록 (읽기 전용)` (old debate records, read-only).

| At the start: choosing a lineup and reasoning effort | Afterwards: the report opened in a browser |
|---|---|
| ![Council start screen: choosing a lineup and reasoning effort previews which model each seat gets](docs/images/council-start.png) | ![Council report: plain-language summary, answers per question, decisions, list of edits to apply, decisions left to you](docs/images/council-report.png) |

*Sample screens (fake participants · sample material).*

### Opening a council from the command line

You can open a council without starting the app. *(The standalone `.exe` does not contain the command-line tool.)*

```powershell
# If you did the full install (in the repository folder)
node dist/server/server/cli.js doctor      # check Node · AI CLIs · config
node dist/server/server/cli.js council lineup   # see the lineups and reasoning efforts you can choose
node dist/server/server/cli.js council start --kind review --lineup light --effort medium --agenda "Check whether this plan is consistent" --file docs/plan.md --project C:\my\project
node dist/server/server/cli.js --help      # full usage

# If you installed the skill only, use the council tool in the skill folder with the same commands
node "$HOME/.agents/skills/ai-council/scripts/aicouncil.mjs" doctor
```

- With the full install, `bin\aicouncil.cmd` (PowerShell · CMD) and `bin/aicouncil` (Git Bash) run the same commands.
- `--lineup` and `--effort` **are required.** Without them the council is not opened, and you are told what is missing.
  - Lineup: `config` (as configured) · the name of a saved lineup (at first `light` and `deep`) · `custom` (per seat)
  - Effort: `low` · `medium` · `high` · `xhigh` · `max` · `config` (as configured)
  - To set a single seat separately, add something like `--seat codex=gpt-6.2-sol@high` (seats: `claude` · `agy` · `codex` · `moderator`). Calling `council lineup --lineup light --effort high` previews the result without starting.
  - If a model does not accept the chosen effort, the closest lower effort is used and you are told. It is never changed silently.
- The models in a lineup are changed or added in `council.lineups` in the config file (if you write it, that list replaces the default lineups). `council lineup` tells you where the config file is.
  ```json
  "council": {
    "lineups": [
      { "id": "light", "label": "가볍게", "models": { "claude": "haiku", "agy": "gemini-helium-low", "codex": "gpt-6-luna" } },
      { "id": "deep", "label": "깊게", "models": { "claude": "opus", "agy": "gemini-4-neon-high", "codex": "gpt-6.2-sol" }, "moderatorModel": "fable" }
    ]
  }
  ```
  Write `moderatorModel` only when you want a different model for the moderator (without it, the lineup's model for the moderator's tool is used).
- Council records accumulate in the same `.ai-council/` folder the app uses. Model and participant settings follow `<AICouncil folder>/data/config.json` with the full install, and `.aicouncil/config.json` in your home folder with the skill-only install (`doctor` tells you which file).

### Using it in Orca

If you use Orca, you can open a council by asking in a chat (the skill installed above), keep a bot that only handles councils, or watch it in a sidebar panel. For the panel, do the full install and then tell your chat partner in Orca "AI 회의 패널 켜 줘" (turn on the AI council panel); it shows what will be allowed and turns it on only after you say you approve. For which model to build the bot with and the details of the panel, see **[integrations/orca/README.md](integrations/orca/README.md)** (in Korean).

---

## Handy features

### 1. Unified `/` slash commands and automatic pickup of local skills
Type **`/`** in the input box at the bottom of the relay and review screens, or click the **`/` button** on the left, to open a command autocomplete popup.

| Command | What it does | Applies to |
|---|---|---|
| `/plan [topic]` | Draw up the architecture · files to change · risks · step-by-step plan before editing files | Claude · AGY · Codex |
| `/boost [instruction]` | One-off **Ultra Boost** ON + deepest analysis and verification | Claude · AGY · Codex |
| `/review [target]` | Critically review recent changes and code for bugs · security · regressions | Claude · AGY · Codex |
| `/grill [agenda]` | Turn vague requirements and design decisions into prioritized questions before implementing | Claude · AGY · Codex |
| `/goal [goal]` | Instruct it to go all the way from implementation to passing build and tests | Claude · AGY · Codex |
| `/fix [symptom]` | Trace the root cause, fix with the smallest scope, verify against regressions | Claude · AGY · Codex |
| `/refactor [target]` | Refactor and tidy the structure while preserving external behavior | Claude · AGY · Codex |
| `/handoff` | Compress the context so far into the key handoff note `HANDOFF.md` | Relay mode |
| `/ps [command]` · `/cmd [command]` | Open the **PowerShell / CMD** console at the bottom and run the command immediately | Immediate shell execution |
| `/next` · `/cycle` · `/note` | Run the next turn / relay one cycle / record a PM note only | Relay mode |
| `/usage` | Open the dashboard of live tokens · call counts · cost per model | All |
| `/settings` | Open the agent and model settings dialog | All |

- **Local and global custom skills are registered automatically**: `.md` commands and `SKILL.md` skills in the folders below are scanned and shown in the `/` menu, and run the same way whichever AI's turn it is.
  - Project: `.claude/commands/`, `.claude/skills/`, `.agents/skills/`, `.agent/workflows/`
  - Global: `~/.claude/commands/`, `~/.claude/skills/`, `~/.gemini/antigravity/skills/`, `~/.codex/skills/`

### 2. Built-in `PowerShell / CMD` console (`Ctrl+` `)
- The **`PowerShell / CMD`** button at the top (**`쉘 콘솔`**, shell console, on Linux/macOS) or the shortcut **`Ctrl+` `** opens and closes the bottom console from any screen.
- On Windows you can switch **PowerShell ↔ CMD** with one click in the header, and a `cd` carries over to the next command.
- Running builds, `git status` / `git diff`, tests and so on can be done on one screen without a separate terminal window.

### 3. Remote access from another PC or tablet (over Tailscale)
- If [Tailscale](https://tailscale.com/) is running on the PC, AICouncil additionally binds only to the **Tailscale-only IP (`100.x.x.x:3847`)** besides `127.0.0.1:3847`. *(It does not open the port on ordinary public Wi-Fi / LAN.)*
- Click the **`Tailscale`** button at the top to see the remote address (`MagicDNS`) and the **access token**; then connect from a browser on another PC (Linux/macOS/Windows) or a tablet, enter the token once, and control it the same way.
- **Treat the access token like a password.** Through this server you can do everything the screen does, including running commands. Whose requests the server accepts is described in [The local server the screen app opens](#the-local-server-the-screen-app-opens).

---

## Permissions and security

Two things to know before you use it, stated as they are.

### What permissions do the AI CLIs run with?

AICouncil launches the AI CLIs with **the option that skips permission checks**. A CLI running behind the screen has nobody to answer "may I run this command?" and stops there, and it also has to be able to read reference material outside the project (engine and SDK sources, for example). As a result, a launched AI can read files and run commands **with your account's permissions, even outside the project folder**.

| AI CLI | Option it is launched with | How a `read-only` seat is kept read-only |
|---|---|---|
| Claude Code (`claude`) | `--dangerously-skip-permissions` | **The program blocks it.** The usable tools are reduced with `--tools`, and connected MCP servers (external tools attached to the AI CLI) are turned off |
| AGY (`agy`) | `--dangerously-skip-permissions` | **The AI is asked.** A rule saying "do not modify files" is put in front of the request |
| Codex (`codex`) | `--dangerously-bypass-approvals-and-sandbox` | **The AI is asked.** Same as above |

AGY and Codex have sandbox options too, but they are not used at the moment. That is a choice made so that reference material outside the project can be read and a headless run is not cut off at a permission question.

What actually holds for each seat:

| Seat | Claude Code | AGY · Codex |
|---|---|---|
| **Council** participants · moderator | **Blocked.** It gets only the read and search tools (`Read` · `Glob` · `Grep`), or no tools at all. It cannot modify files or run commands | **Request.** It is given the rule not to modify files, but the program cannot stop it from breaking that rule |
| The `Read-Only` seat in a **relay**, the Reviewer in **Build & Review** | **Partly blocked.** The file-editing tools are removed, but running commands (`Bash` · `PowerShell`) stays open. Changing files through a command is not prevented | **Request** |
| The `Write` seat in a **relay**, the Worker in **Build & Review** | **Unrestricted.** This is the seat that edits project files directly and runs commands | **Unrestricted** |

So this is how we recommend using it:

- **Open it only on folders whose contents you know.** While reading the text in a folder, an AI may follow sentences in it as if they were instructions. Do not download a repository of unknown origin and hand it over as is.
- **Use it on a folder under Git.** After a council you can check with `git status` that no file changed. What the `Write` seat of a relay changed can be restored from the snapshot taken every turn (`롤백`, rollback).
- **What an AI reads goes to that AI's service.** AICouncil itself has no feature that sends records anywhere (no auto-update, no usage statistics). But a launched AI CLI sends the file contents it reads to its own service, just as when you use that CLI directly.

### The local server the screen app opens

The screen app (the standalone `.exe` · `npm start` · `npm run dev`) starts a small web server inside this PC to show its screen. **The agent skill · the command-line tool · the Orca panel do not start a server, so this section does not concern them.**

- **Addresses it opens**: `127.0.0.1:3847` (reachable only from inside this PC) and, if Tailscale is running, the Tailscale-only IP (`100.x.x.x`). It does not open toward public Wi-Fi or the office network. If you deliberately start it with the `--remote` option (for example `./start-council.sh --remote`), it opens on every network. Other devices still need the token then, but use that only on a network you trust.
- **Whose requests it accepts**: requests from inside this PC without a token; requests from other devices only when the access token matches.
- **What can be done through this server**: everything the screen does. Command execution in the built-in console, reading project files, and running AIs all go through it.
- **Other websites cannot call this server**: to stop another web page opened in the browser from quietly sending requests to `127.0.0.1:3847`, requests that come from a page that is not the AICouncil screen are refused. Requests that got in by faking the address name (the trick called DNS rebinding) are asked for the token even though they come from the same PC.

> **If you are on v1.2.0 or earlier, please move to a new version.** v1.0.0 through v1.2.0 lack the last check above. The server in those versions also accepts requests from other websites, so if you open a malicious web page in a browser on the same PC while the app is running, that page can send commands to the app (unless the browser happens to block it). It is blocked from v1.2.1. With the released v1.2.0 executable we reproduced a web page at another address actually running a command and reading the settings, and confirmed that the same attempt is blocked with the v1.2.1 executable. If you run from source, `git pull` and run `npm run setup` again.

---

## Where is my data stored?

- **The distributed file (`.exe`) and the Git repository never contain personal settings or conversation records.**
- **App settings** (chosen models, recent folders, remote access token):
  - When running the standalone app (`.exe`): `%APPDATA%\ai-council\config.json` (tray menu → `설정 폴더 열기`, open config folder, takes you straight there)
  - When running from source: `<AICouncil folder>/data/config.json` (excluded by `.gitignore`)
  - When only the AI council skill is installed: `.aicouncil/config.json` in your home folder (it holds council settings only)
- **Session conversations · specs · handoff notes · rollback snapshots**:
  - Stored only in the `.ai-council/` folder inside the project folder you are working on. When this folder is first created, a `.gitignore` (`*`) is put inside it so the records do not get mixed into the project's Git. *(An `.ai-council/` folder already created by an earlier version is left untouched, so for such projects adding `.ai-council/` to `.gitignore` is recommended.)*

```text
<your project folder>/
└── .ai-council/
    ├── sessions/
    │   └── 20261201-150000_session-title/
    │       ├── session.json          # session state
    │       ├── HANDOFF.md            # relay handoff note
    │       ├── relay_history.md      # full relay history
    │       ├── council.json          # council state (brief · opinions · issues · conclusion)
    │       ├── COUNCIL.md            # council summary (Markdown)
    │       ├── report.html           # council report (open in a browser)
    │       ├── checkpoints/          # 1-plan.html · 2-midpoint.html · 3-final.html
    │       ├── run.log               # council progress log
    │       ├── SPEC.md               # settled spec
    │       ├── TASKS.md              # execution checklist
    │       └── reviews/
    │           └── T1_try1.md        # per-task diff + Reviewer verdict
    └── .snapshots/                   # snapshots for incremental diffs and one-click rollback
```

---

## For developers: run from source and build

> Requirements: Git, [Node.js](https://nodejs.org/) v20 or later (check with `git --version` · `node --version`)

```powershell
git clone https://github.com/eruminyu/AICouncil.git
cd AICouncil
npm install
```

If you already did the [full install](#full-install-screen-app-and-orca-sidebar-panel) (`npm run setup`) above, skip these three lines. `npm run setup` does dependency install · build · skill install · check in one go; `npm install` only fetches dependencies (no build, no skill install).

### Web server / dev mode
```powershell
# Dev mode (server + Vite hot reload: http://localhost:5173)
npm run dev

# Production web server (http://127.0.0.1:3847 + automatic Tailscale binding) — run the two lines in order
npm run build
npm start
```
- **Windows one-click scripts**: `start-council-app.bat` (Edge app window) / `start-council.bat` / `start-council-remote.bat`
- **Linux / macOS script**: `./start-council.sh` (`--local-only` for local only, `--remote` to bind all interfaces)
- **Requests from the dev screen (5173) are accepted only in dev mode**: `npm run dev` starts the server with `--dev-ui` so that it accepts requests from the Vite screen. A built server (`npm start` · the start scripts) and the executable do not. If you start the server and Vite separately, add `--dev-ui` on the server side.
- **If you changed the council tool**: after editing `server/` or `shared/`, rebuild the council tool in the skill folder (`skills/ai-council/scripts/aicouncil.mjs`) with `npm run build:skill` and commit it together. People who take only the skill folder run this file. If you forget, `npm test` tells you.

### Running and packaging the Electron standalone app
```powershell
npm run electron:start       # build, then run straight away in an Electron window
npm run dist:win             # build a no-install single executable for Windows (release/AICouncil-*-Portable-x64.exe)
npm run dist:win:setup       # build a Windows installer (release/AICouncil-*-Setup-x64.exe)
```

---

## FAQ

- **Q. A CLI shows as `미감지` (not detected) in settings.**  
  In the bottom `PowerShell / CMD` console, run `where.exe claude`, `where.exe agy`, `where.exe codex` (on macOS · Linux, `which claude` and so on in the shell console) and see whether a path is printed, to check that it is on PATH. Then click **설정 → CLI · 모델 새로고침** (Settings → Refresh CLIs · models) at the top right. In PowerShell, `where claude` without `.exe` is read as a different command and prints nothing even when the CLI is registered.
- **Q. A web server is already running on port 3847. Does starting the standalone app as well cause a conflict?**  
  If port `3847` is already in use, the standalone app automatically falls back to a free local port, so there is no conflict.
- **Q. I get a CLI option error.**  
  Update your local CLIs to the latest version with `claude update`, `agy update`, `codex update`.

---

## License

MIT License — see [LICENSE](LICENSE).
