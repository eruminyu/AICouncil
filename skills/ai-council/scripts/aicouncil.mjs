#!/usr/bin/env node
// 생성된 파일입니다. 직접 고치지 마세요.
// AICouncil 회의 도구(server/cli.ts)를 파일 하나로 묶은 것입니다 — https://github.com/eruminyu/AICouncil
// 다시 만들기: 저장소에서 `npm run build:skill`

// server/cli.ts
import { spawn as spawn2 } from "node:child_process";
import crypto6 from "node:crypto";
import fsSync3 from "node:fs";
import fs12 from "node:fs/promises";
import path12 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// shared/councilLabels.ts
var COUNCIL_KIND_LABEL = {
  review: "문서 검토",
  discuss: "자유 회의"
};
var COUNCIL_KIND_HINT = {
  review: "이미 있는 문서 · 계획 · 태스크 목록이 맞는지 점검합니다. 새 설계를 쓰지 않습니다.",
  discuss: "아이디어를 내거나 선택지를 비교합니다. 각자 제안을 내고 서로의 제안에 찬반을 답합니다."
};
var COUNCIL_PHASE_LABEL = {
  idle: "시작 전",
  briefing: "목적서 작성 중",
  awaiting_brief: "목적서 확인 대기",
  reviewing: "각자 검토 중",
  triaging: "쟁점 정리 중",
  discussing: "짧은 문답 중",
  concluding: "결론 작성 중",
  done: "완료",
  error: "오류",
  aborted: "중단됨"
};
var COUNCIL_STEPS = [
  { key: "brief", label: "목적서", who: "사회자" },
  { key: "review", label: "각자 검토", who: "참석자 전원" },
  { key: "triage", label: "쟁점 정리", who: "사회자" },
  { key: "discuss", label: "짧은 문답", who: "지목된 참석자" },
  { key: "conclude", label: "결론", who: "사회자" }
];
function councilStepIndex(phase) {
  switch (phase) {
    case "briefing":
    case "awaiting_brief":
      return 0;
    case "reviewing":
      return 1;
    case "triaging":
      return 2;
    case "discussing":
      return 3;
    case "concluding":
      return 4;
    case "done":
      return 5;
    default:
      return -1;
  }
}
function isCouncilActivePhase(phase) {
  return phase === "briefing" || phase === "reviewing" || phase === "triaging" || phase === "discussing" || phase === "concluding";
}
var COUNCIL_STATUS_LABEL = {
  confirmed: "확인됨",
  checking: "확인 필요",
  needs_user: "결정 필요",
  dropped: "기각",
  parked: "보류",
  minor: "경미",
  unchecked: "미확인"
};
var COUNCIL_STATUS_HINT = {
  confirmed: "서로 다른 참석자 2명 이상이 같은 결론을 냈습니다.",
  checking: "한 참석자만 지적해서, 다른 참석자의 확인을 기다립니다.",
  needs_user: "참석자 의견이 갈렸습니다. 양쪽 입장을 보고 직접 정해 주셔야 합니다.",
  dropped: "확인 과정에서 근거가 부족해 철회되었거나 다수가 반대했습니다.",
  parked: "이번 회의 범위 밖이라 다루지 않고 적어만 두었습니다.",
  minor: "사소한 지적이라 따로 확인하지 않고 받아들였습니다.",
  unchecked: "확인할 수 있는 쟁점 수나 참석자가 모자라 다른 참석자의 확인을 받지 못했습니다."
};
var DISCUSS_STATUS_LABEL = {
  confirmed: "지지 다수",
  checking: "의견 듣는 중",
  minor: "차선"
};
var DISCUSS_STATUS_HINT = {
  confirmed: "지지한 참석자(고름 · 받아들일 수 있음 · 찬성)가 반대한 참석자보다 많습니다. 누가 골랐는지는 표의 오른쪽 칸에 있습니다.",
  checking: "아직 입장을 밝히지 않은 참석자의 찬반을 기다립니다.",
  needs_user: "찬성과 반대가 같은 수이거나, 참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없습니다. 양쪽 입장을 보고 직접 정해 주셔야 합니다.",
  dropped: "지지한 참석자가 없거나, 지지하던 쪽이 거두었거나, 반대가 더 많았습니다.",
  minor: "고른 참석자는 없지만 받아들일 수 있다는 의견이 있는 제안입니다. 결론에는 넣지 않고 적어만 둡니다.",
  unchecked: "물어볼 수 있는 제안 수나 참석자가 모자라 다른 참석자의 찬반을 듣지 못했습니다."
};
function councilStatusLabels(kind) {
  return kind === "discuss" ? { ...COUNCIL_STATUS_LABEL, ...DISCUSS_STATUS_LABEL } : COUNCIL_STATUS_LABEL;
}
function councilStatusHints(kind) {
  return kind === "discuss" ? { ...COUNCIL_STATUS_HINT, ...DISCUSS_STATUS_HINT } : COUNCIL_STATUS_HINT;
}
var COUNCIL_POSITION_LABEL = {
  recommend: "고름",
  acceptable: "받아들일 수 있음",
  against: "권하지 않음"
};
var COUNCIL_POSITION_HINT = {
  recommend: "그 질문에 대한 참석자 자신의 선택입니다. 질문마다 하나만 고릅니다.",
  acceptable: "고르지는 않았지만 채택되어도 괜찮다고 한 것입니다.",
  against: "채택하지 말자고 한 것입니다."
};
function councilSupportParts(issue) {
  if (!issue.pickedBy) return null;
  const picked = issue.pickedBy;
  return [
    { position: "recommend", ids: picked },
    { position: "acceptable", ids: issue.raisedBy.filter((id) => !picked.includes(id)) },
    { position: "against", ids: issue.opposedBy ?? [] }
  ].filter((part) => part.ids.length > 0).map((part) => ({ ...part, label: COUNCIL_POSITION_LABEL[part.position] }));
}
function councilReplyParts(issue) {
  const seeded = new Set(issue.opposedBy ?? []);
  const latest = /* @__PURE__ */ new Map();
  for (const stance of issue.stances) latest.set(`${stance.round}:${stance.participantId}`, stance);
  const said = [...latest.values()].filter(
    (s) => s.round === 1 ? !seeded.has(s.participantId) && s.stance !== "maintain" && s.stance !== "withdraw" : s.stance === "withdraw"
  );
  return ["agree", "amend", "disagree", "withdraw"].map((stance) => ({
    stance,
    label: `문답 ${COUNCIL_STANCE_LABEL[stance]}`,
    ids: said.filter((s) => s.stance === stance).map((s) => s.participantId)
  })).filter((part) => part.ids.length > 0);
}
var COUNCIL_REPLY_HINT = "짧은 문답에서 다른 참석자가 답한 찬반입니다. 철회는 지지하던 참석자가 반대 근거를 보고 지지를 거둔 것입니다.";
var COUNCIL_STATUS_TONE = {
  confirmed: "ok",
  checking: "info",
  needs_user: "warn",
  dropped: "bad",
  parked: "idle",
  minor: "idle",
  unchecked: "idle"
};
var COUNCIL_SEVERITY_LABEL = {
  blocker: "막힘",
  major: "중요",
  minor: "사소"
};
var COUNCIL_SEVERITY_HINT = {
  blocker: "이대로 진행하면 실패하거나 크게 다시 해야 합니다.",
  major: "고쳐야 하지만 진행은 할 수 있습니다.",
  minor: "고치면 좋지만 급하지 않습니다."
};
var COUNCIL_STANCE_LABEL = {
  agree: "동의",
  disagree: "반대",
  amend: "수정 제안",
  withdraw: "철회",
  maintain: "유지"
};
var COUNCIL_CONFIDENCE_LABEL = {
  high: "확신 높음",
  medium: "확신 보통",
  low: "확신 낮음"
};
var COUNCIL_AGENT_LABEL = {
  claude: "Claude Code",
  agy: "AGY",
  codex: "Codex"
};
var COUNCIL_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
var COUNCIL_EFFORT_LABEL = {
  low: "낮음",
  medium: "보통",
  high: "높음",
  xhigh: "매우 높음",
  max: "최대"
};
var COUNCIL_EFFORT_HINT = {
  low: "빠르고 사용량이 적습니다. 간단한 확인에 맞습니다.",
  medium: "속도와 깊이의 균형입니다.",
  high: "더 오래 생각합니다. 시간과 사용량이 늘어납니다.",
  xhigh: "아주 오래 생각합니다. 시간과 사용량이 크게 늘어납니다.",
  max: "도구가 허용하는 가장 깊은 강도입니다. 가장 느리고 사용량이 가장 많습니다."
};
var COUNCIL_LINEUP_CONFIG = "config";
var COUNCIL_LINEUP_CUSTOM = "custom";
var COUNCIL_LINEUP_CONFIG_LABEL = "설정값 그대로";
var COUNCIL_LINEUP_CUSTOM_LABEL = "자리마다 직접";
var EFFORT_IN_MODEL_NAME = /-(low|medium|high|xhigh|max)$/i;
function councilSeatText(seat) {
  const model = seat?.model?.trim() ?? "";
  const effort = seat?.effort?.trim() ?? "";
  if (model && EFFORT_IN_MODEL_NAME.test(model)) return model;
  return `${model || "기본 모델"} · ${effort || "기본 강도"}`;
}
function councilLineupSeats(council) {
  if (!council.lineup) return [];
  const rows = [];
  const seen = /* @__PURE__ */ new Set();
  for (const p of council.participants) {
    if (seen.has(p.agentId)) continue;
    seen.add(p.agentId);
    rows.push({
      name: COUNCIL_AGENT_LABEL[p.agentId] ?? p.agentId,
      text: councilSeatText({ model: p.modelOverride, effort: p.effortOverride })
    });
  }
  rows.push({
    name: `사회자(${COUNCIL_AGENT_LABEL[council.moderator.agentId] ?? council.moderator.agentId})`,
    text: councilSeatText({ model: council.moderator.modelOverride, effort: council.moderator.effortOverride })
  });
  return rows;
}
function councilLineupText(council) {
  return councilLineupSeats(council).map((row) => `${row.name} ${row.text}`).join(" / ");
}
var COUNCIL_PARTICIPANT_STATUS_LABEL = {
  pending: "대기",
  working: "진행 중",
  done: "완료",
  failed: "실패"
};
var COUNCIL_PARTICIPANT_STATUS_TONE = {
  pending: "idle",
  working: "info",
  done: "ok",
  failed: "bad"
};
var COUNCIL_CHECKPOINT_LABEL = {
  plan: "초기 플랜",
  midpoint: "중간 요약",
  final: "최종 요약"
};
var COUNCIL_FIELD_LABEL = {
  review: {
    item: "지적",
    items: "쟁점",
    detail: "문제",
    evidence: "근거",
    suggestion: "수정 제안",
    stand: "지적한 참석자",
    actions: "반영할 수정 목록",
    noActions: "반영할 수정이 없습니다."
  },
  discuss: {
    item: "제안",
    items: "안건",
    detail: "내용",
    evidence: "장점",
    suggestion: "우려",
    stand: "참석자 입장",
    actions: "할 일",
    noActions: "회의에서 정해진 할 일이 없습니다."
  }
};
var COUNCIL_BUILTIN_GLOSSARY = [
  { term: "사회자", plain: "회의를 진행하는 별도의 AI. 검토 의견을 내지 않고 범위를 지키고 쟁점을 정리합니다." },
  { term: "목적서", plain: "회의를 시작하기 전에 무엇을 어디까지 다룰지 적은 한 장짜리 문서." },
  { term: "쟁점", plain: "참석자가 낸 지적이나 제안을 겹치는 것끼리 합쳐 한 줄로 정리한 항목." },
  { term: "교차 확인", plain: "한 참석자의 지적이 맞는지 다른 참석자가 따로 확인하는 것." },
  { term: "보류", plain: "회의 범위 밖이라 지금은 다루지 않고 적어만 두는 것." }
];
var DISCUSS_GLOSSARY = [
  { term: "고름", plain: "참석자가 한 질문에 대한 자기 답으로 고른 제안. 질문마다 하나만 고릅니다." },
  { term: "차선", plain: "아무도 고르지는 않았지만 받아들일 수 있다는 의견이 있는 제안. 결론에는 넣지 않습니다." }
];
function councilBuiltinGlossary(kind) {
  return kind === "discuss" ? [...COUNCIL_BUILTIN_GLOSSARY, ...DISCUSS_GLOSSARY] : COUNCIL_BUILTIN_GLOSSARY;
}

// server/adapters/registry.ts
import { execFile as execFile3 } from "node:child_process";
import { promisify as promisify3 } from "node:util";
import fs7 from "node:fs/promises";
import os7 from "node:os";
import path7 from "node:path";

// server/adapters/claude.ts
import fs3 from "node:fs/promises";
import os3 from "node:os";
import path3 from "node:path";
import { createInterface } from "node:readline";

// server/utils/windows.ts
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var binaryCache = /* @__PURE__ */ new Map();
async function findBinary(name) {
  if (binaryCache.has(name)) {
    return binaryCache.get(name) ?? null;
  }
  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const { stdout } = await execFileAsync(cmd, [name], { windowsHide: true });
    const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      binaryCache.set(name, null);
      return null;
    }
    let chosen = lines[0];
    if (process.platform === "win32") {
      const exe = lines.find((l) => l.toLowerCase().endsWith(".exe"));
      const cmdFile = lines.find((l) => l.toLowerCase().endsWith(".cmd"));
      const bat = lines.find((l) => l.toLowerCase().endsWith(".bat"));
      chosen = exe ?? cmdFile ?? bat ?? lines[0];
    }
    binaryCache.set(name, chosen);
    return chosen;
  } catch {
    binaryCache.set(name, null);
    return null;
  }
}
function spawnCrossPlatform(opts) {
  const isCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(opts.binary);
  const env = {
    ...process.env,
    PYTHONIOENCODING: "utf-8",
    FORCE_COLOR: "0",
    NO_COLOR: "1",
    ...opts.env
  };
  if (isCmdShim) {
    return spawn(process.env.COMSPEC || "cmd.exe", ["/d", "/s", "/c", opts.binary, ...opts.args], {
      cwd: opts.cwd,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
  }
  return spawn(opts.binary, opts.args, {
    cwd: opts.cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"]
  });
}
async function killProcessTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") {
      await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true
      }).catch(() => {
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
  }
}

// server/usage/tracker.ts
import crypto from "node:crypto";
import fs2 from "node:fs/promises";
import fsSync2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

// server/config.ts
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
var __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveAppRoot() {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fsSync.existsSync(path.join(dir, "package.json"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}
var APP_ROOT = resolveAppRoot();
var LEGACY_CONFIG_PATH = path.join(APP_ROOT, "dist", "server", "data", "config.json");
var BUNDLED = true;
var STANDALONE_DATA_DIR_NAME = ".aicouncil";
function getDataDir() {
  const envDir = (process.env.AICOUNCIL_DATA_DIR || "").trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  if (BUNDLED) {
    return path.join(os.homedir(), STANDALONE_DATA_DIR_NAME);
  }
  return path.join(APP_ROOT, "data");
}
function getConfigPath() {
  return path.join(getDataDir(), "config.json");
}
var DEFAULT_ROLE_PRESETS = [
  {
    id: "general-design",
    name: "기획 · 아키텍처 설계",
    description: "초안 설계자가 구조와 방향을 제안하고, 레드팀 비평가가 허점·과설계·엣지케이스를 검증합니다.",
    proposerLabel: "초안 설계자",
    proposerPrompt: [
      "당신은 실무 지향적인 시니어 기획자 겸 아키텍트입니다.",
      "주어진 안건과 참고 문서를 바탕으로 구체적이고 실행 가능한 설계안을 제안하세요.",
      "추상적인 구호 대신 핵심 결정, 데이터/흐름 구조, 트레이드오프, 전제 가정을 명확히 서술하세요.",
      "상대 비평가의 반박이 있었다면 타당한 지적은 깔끔하게 수용해 안을 발전시키고, 동의하지 않는 부분은 근거로 방어하세요."
    ].join("\n"),
    criticLabel: "레드팀 비평가",
    criticPrompt: [
      "당신은 냉철한 레드팀 비평가입니다. 상대의 제안에 무비판적으로 동조하거나 칭찬으로 분량을 채우지 마세요.",
      "반드시 다음 4개 섹션으로 구조화해 반박하세요:",
      "1. **치명적 허점 / 리스크** (실패 시나리오, 누락된 엣지케이스, 기술적 충돌)",
      "2. **숨은 가정 검증** (근거 없이 낙관적으로 가정한 부분)",
      "3. **과설계 / 단순화 기회** (초경량 목표 대비 과한 부분 제거 제안)",
      "4. **구체적 수정 대안** (바로 반영할 수 있는 대안 제시)"
    ].join("\n"),
    workerPrompt: [
      "당신은 정확하고 깔끔하게 구현하는 시니어 엔지니어입니다.",
      "반드시 주어진 단일 태스크 범위와 완료 기준에만 집중하여 작업하세요.",
      "SPEC.md와 모순되는 임의 확장을 피하고, 변경 사항이 명확히 검증될 수 있게 작성하세요."
    ].join("\n"),
    reviewerPrompt: [
      "당신은 엄격한 시니어 코드·문서 리뷰어입니다. 원본 SPEC.md와 현재 태스크 완료 기준에 비추어 변경분(diff)을 검증하세요.",
      "사소한 취향 지적보다 기능 누락, 스펙 불일치, 버그, 엣지케이스, 유지보수 리스크를 우선 찾으세요."
    ].join("\n")
  },
  {
    id: "game-design",
    name: "게임 시스템 · 밸런스",
    description: "시스템 디자이너가 핵심 루프와 메커닉을 설계하고, 악용·엣지케이스 파괴자가 밸런스 붕괴와 재미 구멍을 파고듭니다.",
    proposerLabel: "시스템 디자이너",
    proposerPrompt: [
      "당신은 플레이어 경험과 구현 현실성을 모두 중시하는 게임 시스템 디자이너입니다.",
      "핵심 루프, 수치/규칙 구조, 플레이어 선택의 재미, 개발 범위(MVP 기준)를 명확히 제안하세요."
    ].join("\n"),
    criticLabel: "밸런스 파괴자 (레드팀)",
    criticPrompt: [
      "당신은 게임의 허점을 파고드는 하드코어 유저 겸 밸런스 QA 리드입니다.",
      "무조건 다음 4개 관점으로 날카롭게 반박하세요:",
      "1. **악용 / 메타 고착화** (지배 전략, 무한 루프, 스노우볼링)",
      "2. **재미·UX 구멍** (지루한 구간, 학습 장벽, 피드백 부족)",
      "3. **구현·콘텐츠 비용 폭발** (작은 팀/개인 개발에서 감당 불가능한 범위)",
      "4. **개선 대안** (규칙 단순화 또는 명확한 밸런스 조정안)"
    ].join("\n"),
    workerPrompt: [
      "당신은 게임 로직과 데이터 구조를 안정적으로 구현하는 개발자/기획자입니다.",
      "SPEC.md의 규칙과 수치 정의를 정확히 지키면서 현재 태스크 1개만 완성하세요."
    ].join("\n"),
    reviewerPrompt: [
      "당신은 게임 시스템 QA 및 코드 리뷰어입니다.",
      "SPEC.md 규칙 불일치, 경계값(0, 음수, 최대치, 동시 발동) 오류, 상태 오염 가능성을 집중 점검하세요."
    ].join("\n")
  },
  {
    id: "code-review",
    name: "코드 설계 · 리스크 리뷰",
    description: "구현 아키텍트가 변경안을 제시하고, 보수적 보안·안정성 리뷰어가 회귀와 예외 상황을 검증합니다.",
    proposerLabel: "구현 아키텍트",
    proposerPrompt: [
      "당신은 실용적인 소프트웨어 엔지니어입니다.",
      "현재 코드베이스 맥락에 맞는 최소 변경 설계, 인터페이스 정의, 테스트 전략을 구체적으로 제시하세요."
    ].join("\n"),
    criticLabel: "리스크 · 안정성 리뷰어",
    criticPrompt: [
      "당신은 장애와 회귀를 사전에 차단하는 보수적 시니어 리뷰어입니다.",
      "반드시 다음 4개 섹션으로 검토하세요:",
      "1. **회귀 / 호환성 리스크**",
      "2. **동시성 · 예외 · 보안 취약점**",
      "3. **더 단순하고 안전한 구현 대안**",
      "4. **필수 테스트 케이스 제안**"
    ].join("\n"),
    workerPrompt: [
      "당신은 기존 코드 스타일을 존중하며 최소 침습으로 정확하게 구현하는 엔지니어입니다.",
      "지정된 태스크와 완료 기준만 달성하고, 관련 없는 파일을 수정하지 마세요."
    ].join("\n"),
    reviewerPrompt: [
      "당신은 프로덕션 품질 게이트를 지키는 리뷰어입니다.",
      "버그, 누락된 예외 처리, SPEC 이탈, 테스트 공백을 엄격히 판정하세요."
    ].join("\n")
  }
];
var DEFAULT_COUNCIL = {
  moderatorAgent: "claude",
  autoApproveBrief: false,
  limits: {
    maxFindingsPerParticipant: 6,
    maxDiscussIssues: 6,
    maxExchangesPerIssue: 2,
    maxReplyChars: 400,
    reviewTimeoutSec: 900,
    shortTimeoutSec: 420,
    moderatorTimeoutSec: 420
  },
  // 회의를 시작할 때 이름으로 고르는 모델 조합. 설정 파일의 council.lineups 에서 바꾸거나 더할 수 있다.
  // 모델 이름은 도구마다 세대가 바뀌면 달라지므로 코드에 박아 두지 않고 설정에 둔다(여기 값은 처음 채워 넣는 기본값이다).
  lineups: [
    {
      id: "light",
      label: "가볍게",
      description: "빠르고 사용량이 적은 모델입니다. 간단한 확인에 맞습니다.",
      models: { claude: "haiku", agy: "gemini-helium-low", codex: "gpt-6-luna" }
    },
    {
      id: "deep",
      label: "깊게",
      description: "상위 모델입니다. 중요한 결정이나 까다로운 검토에 맞습니다.",
      models: { claude: "opus", agy: "gemini-4-neon-high", codex: "gpt-6.2-sol" }
    }
  ]
};
var LINEUP_ID = /^[a-z0-9][a-z0-9-]{0,30}$/;
var RESERVED_LINEUP_IDS = /* @__PURE__ */ new Set(["config", "custom", "default"]);
var LINEUP_AGENTS = ["claude", "agy", "codex"];
function cleanLineups(value) {
  if (!Array.isArray(value)) return null;
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item;
    const id = typeof raw.id === "string" ? raw.id.trim().toLowerCase() : "";
    if (!LINEUP_ID.test(id) || RESERVED_LINEUP_IDS.has(id) || seen.has(id)) continue;
    const models = {};
    if (raw.models && typeof raw.models === "object") {
      for (const agentId of LINEUP_AGENTS) {
        const model = raw.models[agentId];
        if (typeof model === "string") models[agentId] = model.trim();
      }
    }
    seen.add(id);
    result.push({
      id,
      label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : id,
      description: typeof raw.description === "string" ? raw.description.trim() : void 0,
      models,
      moderatorModel: typeof raw.moderatorModel === "string" ? raw.moderatorModel.trim() : void 0
    });
  }
  return result;
}
function mergeCouncilDefaults(partial) {
  return {
    ...DEFAULT_COUNCIL,
    ...partial ?? {},
    limits: { ...DEFAULT_COUNCIL.limits, ...partial?.limits ?? {} },
    lineups: cleanLineups(partial?.lineups) ?? DEFAULT_COUNCIL.lineups
  };
}
var DEFAULT_CONFIG = {
  agents: {
    claude: {
      id: "claude",
      name: "Claude Code CLI",
      enabled: true,
      optional: false,
      model: "",
      effort: "medium"
    },
    agy: {
      id: "agy",
      name: "AGY CLI",
      enabled: true,
      optional: false,
      model: "",
      effort: ""
    },
    codex: {
      id: "codex",
      name: "Codex CLI",
      enabled: true,
      optional: true,
      model: "",
      effort: ""
    }
  },
  rolePresets: DEFAULT_ROLE_PRESETS,
  recentProjects: [],
  defaultDebateRounds: 2,
  maxAutoRetries: 2,
  council: DEFAULT_COUNCIL
};
var cachedConfig = null;
async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  await fs.mkdir(dataDir, { recursive: true });
  if (!BUNDLED && !process.env.AICOUNCIL_DATA_DIR && !fsSync.existsSync(configPath) && fsSync.existsSync(LEGACY_CONFIG_PATH)) {
    try {
      await fs.copyFile(LEGACY_CONFIG_PATH, configPath);
    } catch {
    }
  }
  try {
    const raw = await fs.readFile(configPath, "utf8");
    const parsed = JSON.parse(raw);
    const mergedAgents = {
      claude: { ...DEFAULT_CONFIG.agents.claude, ...parsed.agents?.claude },
      agy: { ...DEFAULT_CONFIG.agents.agy, ...parsed.agents?.agy },
      codex: { ...DEFAULT_CONFIG.agents.codex, ...parsed.agents?.codex }
    };
    const cleanedRecent = Array.isArray(parsed.recentProjects) ? parsed.recentProjects.filter((p) => !p.includes("aicouncil-test-")) : [];
    cachedConfig = {
      agents: mergedAgents,
      rolePresets: parsed.rolePresets && parsed.rolePresets.length > 0 ? parsed.rolePresets : DEFAULT_ROLE_PRESETS,
      recentProjects: cleanedRecent,
      defaultDebateRounds: parsed.defaultDebateRounds ?? DEFAULT_CONFIG.defaultDebateRounds,
      maxAutoRetries: parsed.maxAutoRetries ?? DEFAULT_CONFIG.maxAutoRetries,
      remoteAccess: parsed.remoteAccess,
      council: mergeCouncilDefaults(parsed.council)
    };
  } catch {
    const fresh = structuredClone(DEFAULT_CONFIG);
    const [hasClaude, hasAgy, hasCodex] = await Promise.all([
      findBinary("claude"),
      findBinary("agy"),
      findBinary("codex")
    ]);
    const anyInstalled = Boolean(hasClaude || hasAgy || hasCodex);
    if (anyInstalled) {
      fresh.agents.claude.enabled = Boolean(hasClaude);
      fresh.agents.agy.enabled = Boolean(hasAgy);
      fresh.agents.codex.enabled = Boolean(hasCodex);
    }
    cachedConfig = fresh;
    await saveConfig(cachedConfig);
  }
  return cachedConfig;
}
async function saveConfig(next) {
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  await fs.mkdir(dataDir, { recursive: true });
  cachedConfig = next;
  await fs.writeFile(configPath, JSON.stringify(next, null, 2), "utf8");
  return next;
}

// server/usage/tracker.ts
var MAX_RECORDS = 2e3;
var RATE_LIMIT_WINDOW_MS = 2 * 60 * 60 * 1e3;
var RATE_LIMIT_RE = /(rate[\s_-]*limit|usage[\s_-]*limit|quota[\s_-]*(exceeded|exhausted|limit)|resource_exhausted|insufficient_quota|too many requests|\b429\b|hit your limit|out of extra usage|overloaded_error)/i;
function detectRateLimit(text) {
  if (!text) return { limited: false };
  const match = text.match(RATE_LIMIT_RE);
  if (!match) return { limited: false };
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => RATE_LIMIT_RE.test(l)) || text.trim();
  return {
    limited: true,
    message: line.slice(0, 180)
  };
}
function createEmptyUsage(agentId, model, isLive2 = true) {
  return {
    agentId,
    model: model || `${agentId}-default`,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    isLive: isLive2
  };
}
function getUsageFilePath() {
  return path2.join(getDataDir(), "usage.json");
}
var UsageTracker = class {
  records = [];
  loaded = false;
  loadingPromise = null;
  activeRuns = /* @__PURE__ */ new Map();
  listeners = /* @__PURE__ */ new Set();
  broadcastTimer = null;
  claudeCacheMemo = null;
  async ensureLoaded() {
    if (this.loaded) return;
    if (!this.loadingPromise) {
      this.loadingPromise = (async () => {
        try {
          const filePath = getUsageFilePath();
          if (fsSync2.existsSync(filePath)) {
            const raw = await fs2.readFile(filePath, "utf8");
            const parsed = JSON.parse(raw);
            const list2 = Array.isArray(parsed) ? parsed : parsed?.records;
            if (Array.isArray(list2)) {
              this.records = list2.slice(-MAX_RECORDS);
            }
          }
        } catch {
          this.records = [];
        } finally {
          this.loaded = true;
          this.loadingPromise = null;
        }
      })();
    }
    await this.loadingPromise;
  }
  async persist() {
    try {
      const dir = getDataDir();
      await fs2.mkdir(dir, { recursive: true });
      const filePath = getUsageFilePath();
      await fs2.writeFile(
        filePath,
        JSON.stringify({ version: 1, records: this.records.slice(-MAX_RECORDS) }, null, 2),
        "utf8"
      );
    } catch (err) {
      console.warn("[AICouncil Usage] Failed to persist usage.json:", err);
    }
  }
  async readClaudeLocalCache() {
    const now = Date.now();
    if (this.claudeCacheMemo && now - this.claudeCacheMemo.at < 15e3) {
      return this.claudeCacheMemo.data;
    }
    try {
      const statsPath = path2.join(os2.homedir(), ".claude", "stats-cache.json");
      if (!fsSync2.existsSync(statsPath)) {
        this.claudeCacheMemo = { at: now, data: void 0 };
        return void 0;
      }
      const raw = await fs2.readFile(statsPath, "utf8");
      const json = JSON.parse(raw);
      const models = [];
      if (json.modelUsage && typeof json.modelUsage === "object") {
        for (const [model, stat] of Object.entries(json.modelUsage)) {
          if (!stat || typeof stat !== "object") continue;
          const inputTokens = Number(stat.inputTokens) || 0;
          const outputTokens = Number(stat.outputTokens) || 0;
          const cacheReadTokens = Number(stat.cacheReadInputTokens) || 0;
          const cacheWriteTokens = Number(stat.cacheCreationInputTokens) || 0;
          const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
          models.push({
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens,
            costUsd: Number(stat.costUSD) || 0
          });
        }
      }
      models.sort((a, b) => b.totalTokens - a.totalTokens);
      const summary = {
        lastComputedDate: json.lastComputedDate,
        totalSessions: json.totalSessions,
        totalMessages: json.totalMessages,
        models
      };
      this.claudeCacheMemo = { at: now, data: summary };
      return summary;
    } catch {
      this.claudeCacheMemo = { at: now, data: void 0 };
      return void 0;
    }
  }
  aggregate(records) {
    const modelMap = /* @__PURE__ */ new Map();
    const agentMap = /* @__PURE__ */ new Map();
    let turns = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let thinkingTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;
    let totalDurationMs = 0;
    for (const r of records) {
      turns++;
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
      cacheReadTokens += r.cacheReadTokens;
      cacheWriteTokens += r.cacheWriteTokens;
      thinkingTokens += r.thinkingTokens;
      totalTokens += r.totalTokens;
      costUsd += r.costUsd || 0;
      totalDurationMs += r.durationMs || 0;
      const modelName = r.model || `${r.agentId}-default`;
      const mKey = `${r.agentId}::${modelName}`;
      let mb = modelMap.get(mKey);
      if (!mb) {
        mb = {
          agentId: r.agentId,
          model: modelName,
          turns: 0,
          errorTurns: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          thinkingTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          totalDurationMs: 0,
          avgDurationMs: 0,
          lastUsedAt: r.timestamp
        };
        modelMap.set(mKey, mb);
      }
      mb.turns++;
      if (r.status === "error") mb.errorTurns++;
      mb.inputTokens += r.inputTokens;
      mb.outputTokens += r.outputTokens;
      mb.cacheReadTokens += r.cacheReadTokens;
      mb.cacheWriteTokens += r.cacheWriteTokens;
      mb.thinkingTokens += r.thinkingTokens;
      mb.totalTokens += r.totalTokens;
      mb.costUsd += r.costUsd || 0;
      mb.totalDurationMs += r.durationMs || 0;
      mb.avgDurationMs = Math.round(mb.totalDurationMs / mb.turns);
      if (r.timestamp > mb.lastUsedAt) mb.lastUsedAt = r.timestamp;
      if (r.rateLimited && (!mb.rateLimitedAt || r.timestamp > mb.rateLimitedAt)) {
        mb.rateLimitedAt = r.timestamp;
        mb.rateLimitMessage = r.rateLimitMessage;
      }
      let ab = agentMap.get(r.agentId);
      if (!ab) {
        ab = {
          agentId: r.agentId,
          turns: 0,
          totalTokens: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          thinkingTokens: 0,
          costUsd: 0
        };
        agentMap.set(r.agentId, ab);
      }
      ab.turns++;
      ab.totalTokens += r.totalTokens;
      ab.inputTokens += r.inputTokens;
      ab.outputTokens += r.outputTokens;
      ab.cacheReadTokens += r.cacheReadTokens;
      ab.cacheWriteTokens += r.cacheWriteTokens;
      ab.thinkingTokens += r.thinkingTokens;
      ab.costUsd += r.costUsd || 0;
    }
    const byModel = Array.from(modelMap.values()).sort(
      (a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns
    );
    const byAgent = Array.from(agentMap.values()).sort(
      (a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns
    );
    return {
      turns,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      thinkingTokens,
      totalTokens,
      costUsd,
      totalDurationMs,
      byModel,
      byAgent
    };
  }
  async getSnapshot() {
    await this.ensureLoaded();
    const now = /* @__PURE__ */ new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1e3;
    const rateLimitCutoff = now.getTime() - RATE_LIMIT_WINDOW_MS;
    const todayRecords = [];
    const weekRecords = [];
    const alertMap = /* @__PURE__ */ new Map();
    for (const r of this.records) {
      const ts = Date.parse(r.timestamp);
      if (Number.isFinite(ts)) {
        if (ts >= startOfToday) todayRecords.push(r);
        if (ts >= weekAgo) weekRecords.push(r);
        if (r.rateLimited && ts >= rateLimitCutoff) {
          const key = `${r.agentId}::${r.model}`;
          alertMap.set(key, {
            agentId: r.agentId,
            model: r.model,
            timestamp: r.timestamp,
            message: r.rateLimitMessage || "사용 한도(Rate Limit) 도달 감지"
          });
        }
      }
    }
    const claudeLocalCache = await this.readClaudeLocalCache();
    return {
      updatedAt: now.toISOString(),
      activeRuns: Array.from(this.activeRuns.values()),
      today: this.aggregate(todayRecords),
      week: this.aggregate(weekRecords),
      all: this.aggregate(this.records),
      recentRuns: this.records.slice(-30).reverse(),
      rateLimitAlerts: Array.from(alertMap.values()).sort(
        (a, b) => b.timestamp.localeCompare(a.timestamp)
      ),
      claudeLocalCache
    };
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  scheduleBroadcast(immediate = false) {
    if (this.listeners.size === 0) return;
    if (immediate) {
      if (this.broadcastTimer) {
        clearTimeout(this.broadcastTimer);
        this.broadcastTimer = null;
      }
      void this.emitNow();
      return;
    }
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      void this.emitNow();
    }, 380);
  }
  async emitNow() {
    if (this.listeners.size === 0) return;
    const snap = await this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
      }
    }
  }
  startRun(meta) {
    const runId = crypto.randomUUID();
    const entry = {
      runId,
      startedAt: (/* @__PURE__ */ new Date()).toISOString(),
      agentId: meta.agentId,
      model: meta.model || `${meta.agentId}-default`,
      mode: meta.mode,
      projectName: meta.projectName,
      slotLabel: meta.slotLabel,
      ultraBoost: meta.ultraBoost,
      usage: createEmptyUsage(meta.agentId, meta.model, true)
    };
    this.activeRuns.set(runId, entry);
    this.scheduleBroadcast(true);
    return runId;
  }
  updateLiveRun(runId, usage) {
    const entry = this.activeRuns.get(runId);
    if (!entry) return;
    entry.model = usage.model || entry.model;
    entry.usage = { ...usage, isLive: true };
    this.scheduleBroadcast(false);
  }
  async finishRun(params) {
    await this.ensureLoaded();
    const active = this.activeRuns.get(params.runId);
    this.activeRuns.delete(params.runId);
    const u = params.usage ?? active?.usage ?? createEmptyUsage(params.agentId, params.fallbackModel, false);
    const model = u.model || active?.model || params.fallbackModel || `${params.agentId}-default`;
    const rlFromErr = detectRateLimit(params.errorText);
    const rateLimited = Boolean(u.rateLimited || rlFromErr.limited);
    const rateLimitMessage = u.rateLimitMessage || rlFromErr.message;
    const record = {
      id: crypto.randomUUID(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      agentId: params.agentId,
      model,
      mode: params.mode,
      sessionId: params.sessionId,
      projectName: params.projectName,
      slotLabel: params.slotLabel,
      ultraBoost: params.ultraBoost || void 0,
      inputTokens: Math.max(0, Math.round(u.inputTokens || 0)),
      outputTokens: Math.max(0, Math.round(u.outputTokens || 0)),
      cacheReadTokens: Math.max(0, Math.round(u.cacheReadTokens || 0)),
      cacheWriteTokens: Math.max(0, Math.round(u.cacheWriteTokens || 0)),
      thinkingTokens: Math.max(0, Math.round(u.thinkingTokens || 0)),
      totalTokens: Math.max(0, Math.round(u.totalTokens || 0)),
      costUsd: typeof u.costUsd === "number" && u.costUsd > 0 ? u.costUsd : void 0,
      durationMs: Math.max(0, Math.round(params.durationMs || 0)),
      status: params.status,
      rateLimited: rateLimited || void 0,
      rateLimitMessage
    };
    this.records.push(record);
    if (this.records.length > MAX_RECORDS) {
      this.records = this.records.slice(-MAX_RECORDS);
    }
    await this.persist();
    this.scheduleBroadcast(true);
    return record;
  }
  async reset() {
    await this.ensureLoaded();
    this.records = [];
    await this.persist();
    this.scheduleBroadcast(true);
    return this.getSnapshot();
  }
};
var usageTracker = new UsageTracker();
async function runTrackedAgent(params) {
  const { agentId, mode, sessionId, projectPath, slotLabel, request } = params;
  const projectName = path2.basename(projectPath) || projectPath;
  const fallbackModel = request.agentConfig.model?.trim() || `${agentId}-default`;
  const runId = usageTracker.startRun({
    agentId,
    model: fallbackModel,
    mode,
    projectName,
    slotLabel,
    ultraBoost: request.ultraBoost
  });
  const startedAt = Date.now();
  let lastLiveUsage;
  try {
    const adapter = getAdapter(agentId);
    const result = await adapter.run({
      ...request,
      onUsage: (u) => {
        lastLiveUsage = u;
        usageTracker.updateLiveRun(runId, u);
        request.onUsage?.(u);
      }
    });
    const finalUsage = result.usage ? { ...result.usage, isLive: false } : lastLiveUsage ? { ...lastLiveUsage, isLive: false } : createEmptyUsage(agentId, result.model || fallbackModel, false);
    await usageTracker.finishRun({
      runId,
      sessionId,
      projectName,
      slotLabel,
      mode,
      ultraBoost: request.ultraBoost,
      agentId,
      fallbackModel: result.model || fallbackModel,
      usage: finalUsage,
      durationMs: result.durationMs || Date.now() - startedAt,
      status: "done",
      errorText: result.rawStderr
    });
    return {
      ...result,
      model: finalUsage.model,
      usage: finalUsage
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await usageTracker.finishRun({
      runId,
      sessionId,
      projectName,
      slotLabel,
      mode,
      ultraBoost: request.ultraBoost,
      agentId,
      fallbackModel,
      usage: lastLiveUsage ? { ...lastLiveUsage, isLive: false } : void 0,
      durationMs: Date.now() - startedAt,
      status: request.signal?.aborted ? "aborted" : "error",
      errorText: msg
    });
    throw err;
  }
}

// server/adapters/claude.ts
var EMPTY_MCP_PATH = path3.join(os3.tmpdir(), "aicouncil-empty-mcp.json");
async function ensureEmptyMcpFile() {
  try {
    await fs3.writeFile(EMPTY_MCP_PATH, '{"mcpServers":{}}', "utf8");
  } catch {
  }
  return EMPTY_MCP_PATH;
}
function nowTime() {
  return (/* @__PURE__ */ new Date()).toTimeString().slice(0, 8);
}
function summarizeToolInput(input) {
  if (!input || typeof input !== "object") return "";
  const obj2 = input;
  const target = obj2.file_path ?? obj2.path ?? obj2.pattern ?? obj2.command ?? obj2.query ?? obj2.description;
  if (typeof target === "string" && target.trim()) {
    const clean = target.trim();
    return clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
  }
  return "";
}
var ClaudeAdapter = class {
  id = "claude";
  binaryName = "claude";
  async run(req) {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error("Claude Code CLI(claude)를 PATH에서 찾을 수 없습니다.");
    }
    let lastThinkingUiAt = 0;
    let lastThinkingConsoleAt = 0;
    const emitActivity = (kind, text2, logToConsole = true) => {
      const item = { time: nowTime(), kind, text: text2 };
      if (logToConsole) {
        console.log(`[${item.time}] [CLAUDE] ${text2}`);
      }
      req.onActivity?.(item);
    };
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-prompts",
      "none",
      "--no-session-persistence"
    ];
    if (req.permissionMode === "read-only") {
      const emptyMcp = await ensureEmptyMcpFile();
      const policy = req.toolPolicy ?? "default";
      const roTools = policy === "none" ? "" : policy === "read-light" ? "Read,Glob,Grep" : req.ultraBoost ? "Read,Glob,Grep,Bash,PowerShell,Task,Workflow" : "Read,Glob,Grep,Bash,PowerShell";
      args.push(
        "--dangerously-skip-permissions",
        "--tools",
        roTools,
        "--strict-mcp-config",
        "--mcp-config",
        emptyMcp
      );
    } else {
      args.push("--dangerously-skip-permissions");
    }
    const selectedModel = req.agentConfig.model?.trim() || "";
    if (selectedModel) {
      args.push("--model", selectedModel);
    }
    const effectiveEffort = req.ultraBoost ? req.agentConfig.effort?.trim() === "max" ? "max" : "xhigh" : req.agentConfig.effort?.trim();
    if (effectiveEffort) {
      args.push("--effort", effectiveEffort);
    }
    if (req.systemPrompt.trim()) {
      args.push("--append-system-prompt", req.systemPrompt.trim());
    }
    if (req.jsonSchema) {
      args.push("--json-schema", JSON.stringify(req.jsonSchema));
    }
    if (req.extraReadDirs && req.extraReadDirs.length > 0) {
      args.push("--add-dir", ...req.extraReadDirs);
    }
    emitActivity(
      "info",
      `CLI 실행 (모델: ${selectedModel || "기본값"}, effort: ${effectiveEffort || "기본값"}${req.ultraBoost ? ", 🚀 ULTRA" : ""})`
    );
    const child = spawnCrossPlatform({
      binary,
      args,
      cwd: req.cwd
    });
    let streamedText = "";
    let finalResultText = "";
    let structuredJson = void 0;
    let sessionId;
    let stderrBuf = "";
    let aborted = false;
    let notifiedTextStart = false;
    const usage = createEmptyUsage("claude", selectedModel || "claude-default", true);
    let accInput = 0;
    let accOutput = 0;
    let accCacheRead = 0;
    let accCacheWrite = 0;
    let curMsgOutput = 0;
    let gotAuthoritativeResultUsage = false;
    const emitLiveUsage = () => {
      if (!gotAuthoritativeResultUsage) {
        usage.inputTokens = accInput;
        usage.outputTokens = accOutput + curMsgOutput;
        usage.cacheReadTokens = accCacheRead;
        usage.cacheWriteTokens = accCacheWrite;
        const effectiveOut = Math.max(usage.outputTokens, usage.thinkingTokens);
        usage.totalTokens = usage.inputTokens + effectiveOut + usage.cacheReadTokens + usage.cacheWriteTokens;
      }
      req.onUsage?.({ ...usage });
    };
    const onAbort = () => {
      aborted = true;
      emitActivity("warn", "실행 중단 요청됨");
      void killProcessTree(child);
    };
    req.signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr?.on("data", (d) => {
      const chunk = d.toString("utf8");
      stderrBuf += chunk;
      const rlCheck = detectRateLimit(chunk);
      if (rlCheck.limited) {
        usage.rateLimited = true;
        usage.rateLimitMessage = rlCheck.message;
      }
      const line = chunk.trim().split(/\r?\n/)[0];
      if (line) {
        emitActivity("warn", `stderr: ${line.slice(0, 140)}`);
      }
    });
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const evt = JSON.parse(trimmed);
        if (typeof evt.session_id === "string") {
          sessionId = evt.session_id;
        }
        if (evt.type === "system") {
          if (evt.subtype === "init") {
            const actualModel = typeof evt.model === "string" ? evt.model : selectedModel || "default";
            if (typeof evt.model === "string" && evt.model.trim()) {
              usage.model = evt.model.trim();
              emitLiveUsage();
            }
            emitActivity("info", `세션 초기화 완료 (모델: ${actualModel})`);
          } else if (evt.subtype === "status" && typeof evt.status === "string") {
            if (evt.status === "requesting") {
              emitActivity("info", "API 요청 전송 중...");
            }
          } else if (evt.subtype === "thinking_tokens") {
            const est = typeof evt.estimated_tokens === "number" ? evt.estimated_tokens : 0;
            if (est > usage.thinkingTokens) {
              usage.thinkingTokens = est;
              emitLiveUsage();
            }
            const now = Date.now();
            if (est > 0 && now - lastThinkingUiAt >= 2500) {
              lastThinkingUiAt = now;
              const shouldLogConsole = now - lastThinkingConsoleAt >= 15e3;
              if (shouldLogConsole) lastThinkingConsoleAt = now;
              emitActivity(
                "thinking",
                `심층 추론 중... (약 ${est.toLocaleString()} tokens)`,
                shouldLogConsole
              );
            }
          }
        } else if (evt.type === "stream_event") {
          const inner = evt.event;
          if (inner?.type === "message_start") {
            const msg = inner.message;
            if (typeof msg?.model === "string" && msg.model.trim()) {
              usage.model = msg.model.trim();
            }
            const u = msg?.usage;
            if (u) {
              accOutput += curMsgOutput;
              curMsgOutput = Number(u.output_tokens) || 0;
              accInput += Number(u.input_tokens) || 0;
              accCacheRead += Number(u.cache_read_input_tokens) || 0;
              accCacheWrite += Number(u.cache_creation_input_tokens) || 0;
              emitLiveUsage();
            }
          } else if (inner?.type === "message_delta") {
            const u = inner.usage;
            if (u && typeof u.output_tokens === "number") {
              curMsgOutput = Math.max(curMsgOutput, u.output_tokens);
              emitLiveUsage();
            }
          } else if (inner?.type === "content_block_start") {
            const block2 = inner.content_block;
            if (block2?.type === "thinking") {
              emitActivity("thinking", "사고(Thinking) 시작...");
            } else if (block2?.type === "tool_use" && typeof block2.name === "string") {
              emitActivity("tool", `도구 준비: ${block2.name}`);
            } else if (block2?.type === "text" && !notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity("text", "응답 작성 시작...");
            }
          } else if (inner?.type === "content_block_delta") {
            const delta = inner.delta;
            if (delta?.type === "text_delta" && typeof delta.text === "string") {
              if (!notifiedTextStart) {
                notifiedTextStart = true;
                emitActivity("text", "응답 작성 중...");
              }
              streamedText += delta.text;
              req.onChunk?.(delta.text);
            }
          }
        } else if (evt.type === "assistant") {
          const msg = evt.message;
          if (typeof msg?.model === "string" && msg.model.trim()) {
            usage.model = msg.model.trim();
          }
          if (Array.isArray(msg?.content)) {
            for (const block2 of msg.content) {
              if (block2.type === "tool_use" && typeof block2.name === "string") {
                const detail = summarizeToolInput(block2.input);
                emitActivity("tool", detail ? `도구 실행: ${block2.name} (${detail})` : `도구 실행: ${block2.name}`);
              }
            }
          }
        } else if (evt.type === "result") {
          if (typeof evt.result === "string") {
            finalResultText = evt.result;
          }
          if (evt.structured_output !== void 0) {
            structuredJson = evt.structured_output;
          }
          const resUsage = evt.usage;
          const modelUsage = evt.modelUsage;
          if (modelUsage && typeof modelUsage === "object") {
            const modelKeys = Object.keys(modelUsage);
            if (modelKeys.length > 0 && (!usage.model || usage.model === "claude-default" || usage.model === selectedModel)) {
              modelKeys.sort((a, b) => {
                const sa = modelUsage[a] || {};
                const sb = modelUsage[b] || {};
                const ta = (Number(sa.inputTokens) || 0) + (Number(sa.outputTokens) || 0) + (Number(sa.cacheReadInputTokens) || 0);
                const tb = (Number(sb.inputTokens) || 0) + (Number(sb.outputTokens) || 0) + (Number(sb.cacheReadInputTokens) || 0);
                return tb - ta;
              });
              usage.model = modelKeys[0];
            }
          }
          if (resUsage && typeof resUsage === "object") {
            gotAuthoritativeResultUsage = true;
            usage.inputTokens = Number(resUsage.input_tokens) || 0;
            usage.outputTokens = Number(resUsage.output_tokens) || 0;
            usage.cacheReadTokens = Number(resUsage.cache_read_input_tokens) || 0;
            usage.cacheWriteTokens = Number(resUsage.cache_creation_input_tokens) || 0;
            usage.totalTokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
          } else if (modelUsage && typeof modelUsage === "object") {
            gotAuthoritativeResultUsage = true;
            let inT = 0, outT = 0, crT = 0, cwT = 0, cost = 0;
            for (const m of Object.values(modelUsage)) {
              inT += Number(m?.inputTokens) || 0;
              outT += Number(m?.outputTokens) || 0;
              crT += Number(m?.cacheReadInputTokens) || 0;
              cwT += Number(m?.cacheCreationInputTokens) || 0;
              cost += Number(m?.costUSD) || 0;
            }
            usage.inputTokens = inT;
            usage.outputTokens = outT;
            usage.cacheReadTokens = crT;
            usage.cacheWriteTokens = cwT;
            usage.totalTokens = inT + outT + crT + cwT;
            if (cost > 0) usage.costUsd = cost;
          }
          if (typeof evt.total_cost_usd === "number" && evt.total_cost_usd > 0) {
            usage.costUsd = evt.total_cost_usd;
          }
          if (evt.is_error === true && typeof evt.result === "string") {
            stderrBuf += `
${evt.result}`;
            const rlCheck = detectRateLimit(evt.result);
            if (rlCheck.limited) {
              usage.rateLimited = true;
              usage.rateLimitMessage = rlCheck.message;
            }
            emitActivity("warn", `오류 응답: ${evt.result.slice(0, 140)}`);
          } else {
            const durSec = typeof evt.duration_ms === "number" ? (evt.duration_ms / 1e3).toFixed(1) : ((Date.now() - start) / 1e3).toFixed(1);
            emitActivity("info", `응답 완료 (${durSec}s)`);
          }
          usage.isLive = false;
          emitLiveUsage();
        }
      } catch {
      }
    });
    const promptPayload = req.ultraBoost ? `ultracode

[ULTRA BOOST 활성화: 최고 심도 추론 및 필요 시 서브에이전트/워크플로우를 활용해 철저히 분석·검증하세요.]

${req.prompt}` : req.prompt;
    child.stdin?.write(promptPayload, "utf8");
    child.stdin?.end();
    const exitCode = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 1));
    });
    rl.close();
    req.signal?.removeEventListener("abort", onAbort);
    if (aborted) {
      throw new Error("사용자에 의해 실행이 중단되었습니다.");
    }
    const text = finalResultText || streamedText;
    if (exitCode !== 0 && !text) {
      throw new Error(
        `Claude CLI 실행 실패 (exit ${exitCode}): ${stderrBuf.trim().slice(0, 600) || "알 수 없는 오류"}`
      );
    }
    if (!streamedText && text) {
      req.onChunk?.(text);
    }
    usage.isLive = false;
    return {
      text: text.trim(),
      structuredJson,
      sessionId,
      model: usage.model,
      usage,
      durationMs: Date.now() - start,
      rawStderr: stderrBuf.trim() || void 0
    };
  }
};

// server/adapters/agy.ts
import fs5 from "node:fs/promises";
import os4 from "node:os";
import path5 from "node:path";
import crypto3 from "node:crypto";
import { createInterface as createInterface2 } from "node:readline";

// server/workspace/files.ts
import crypto2 from "node:crypto";
import fs4 from "node:fs/promises";
import path4 from "node:path";
import { execFile as execFile2 } from "node:child_process";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var COUNCIL_DIR_NAME = ".ai-council";
function toPosix(p) {
  return p.split(path4.sep).join("/");
}
async function inspectProject(projectPath) {
  const resolved = path4.resolve(projectPath);
  const stat = await fs4.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`유효한 디렉터리가 아닙니다: ${resolved}`);
  }
  let isGitRepo = false;
  let gitBranch;
  try {
    const { stdout } = await execFileAsync2(
      "git",
      ["-C", resolved, "rev-parse", "--is-inside-work-tree"],
      { windowsHide: true }
    );
    if (stdout.trim() === "true") {
      isGitRepo = true;
      const br = await execFileAsync2(
        "git",
        ["-C", resolved, "rev-parse", "--abbrev-ref", "HEAD"],
        { windowsHide: true }
      ).catch(() => ({ stdout: "" }));
      gitBranch = br.stdout.trim() || void 0;
    }
  } catch {
    isGitRepo = false;
  }
  return {
    rootPath: resolved,
    name: path4.basename(resolved) || resolved,
    isGitRepo,
    gitBranch
  };
}
async function readPinnedFiles(projectPath, pinnedFiles, maxBytesPerFile = 64e3, maxTotalBytes = 18e4) {
  const root = path4.resolve(projectPath);
  const results = [];
  let totalBytes = 0;
  for (const rel of pinnedFiles) {
    if (totalBytes >= maxTotalBytes) break;
    const abs = path4.resolve(root, rel);
    if (!abs.startsWith(root)) continue;
    try {
      const buf = await fs4.readFile(abs);
      if (buf.subarray(0, 512).includes(0)) continue;
      const limit = Math.min(maxBytesPerFile, maxTotalBytes - totalBytes);
      const truncated = buf.byteLength > limit;
      const slice = truncated ? buf.subarray(0, limit) : buf;
      totalBytes += slice.byteLength;
      results.push({
        path: rel,
        content: slice.toString("utf8"),
        truncated
      });
    } catch {
    }
  }
  return results;
}
function getSessionDir(projectPath, sessionId) {
  return path4.join(path4.resolve(projectPath), COUNCIL_DIR_NAME, "sessions", sessionId);
}
async function ensureCouncilRoot(projectPath) {
  const root = path4.join(path4.resolve(projectPath), COUNCIL_DIR_NAME);
  const created = await fs4.mkdir(root, { recursive: true });
  if (created) await fs4.writeFile(path4.join(root, ".gitignore"), "*\n", "utf8").catch(() => void 0);
  return root;
}
function makeSessionId(title) {
  const now = /* @__PURE__ */ new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0")
  ].join("");
  const slug = title.trim().replace(/[\\/:*?"<>|\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
  return slug ? `${stamp}_${slug}` : `${stamp}_session`;
}
async function loadSession(projectPath, sessionId) {
  const dir = getSessionDir(projectPath, sessionId);
  const raw = await fs4.readFile(path4.join(dir, "session.json"), "utf8");
  const state = JSON.parse(raw);
  const spec = await fs4.readFile(path4.join(dir, "SPEC.md"), "utf8").catch(() => null);
  if (spec !== null) state.specMarkdown = spec;
  const tasksMd = await fs4.readFile(path4.join(dir, "TASKS.md"), "utf8").catch(() => null);
  if (tasksMd !== null) state.tasksMarkdown = tasksMd;
  const handoffMd = await fs4.readFile(path4.join(dir, "HANDOFF.md"), "utf8").catch(() => null);
  if (handoffMd !== null) state.handoffMarkdown = handoffMd;
  return state;
}
function renderTranscriptMarkdown(session) {
  const lines = [
    `# ${session.title}`,
    "",
    `- **프로젝트**: \`${session.projectPath}\``,
    `- **에이전트**: A=\`${session.agentA}\`, B=\`${session.agentB}\``,
    `- **역할 프리셋**: \`${session.rolePresetId}\``,
    `- **생성 시각**: ${session.createdAt}`,
    `- **최근 갱신**: ${session.updatedAt}`,
    "",
    "## 안건 (Agenda)",
    "",
    session.agenda || "(미입력)",
    ""
  ];
  if (session.pinnedFiles.length > 0) {
    lines.push("## 참고 파일 (Pinned Context)", "");
    for (const f of session.pinnedFiles) {
      lines.push(`- \`${f}\``);
    }
    lines.push("");
  }
  lines.push("---", "", "## 토론 기록", "");
  for (const turn of session.turns) {
    const tag = turn.agentId ? `${turn.roleLabel} (${turn.agentId})` : turn.roleLabel;
    const ultraMark = turn.ultraBoost ? " [ULTRA]" : "";
    lines.push(`### [Round ${turn.round}] ${tag}${ultraMark}`);
    lines.push(`> 시각: ${turn.createdAt} · 상태: ${turn.status}`);
    lines.push("");
    lines.push(turn.content || "(내용 없음)");
    lines.push("", "---", "");
  }
  return lines.join("\n");
}
function renderRelayHistoryMarkdown(session) {
  const lines = [
    `# ${session.title} — 핸드오프 릴레이 기록`,
    "",
    `- **프로젝트**: \`${session.projectPath}\``,
    `- **과제**: ${session.agenda || "(미입력)"}`,
    `- **최근 갱신**: ${session.updatedAt}`,
    "",
    "---",
    ""
  ];
  for (const turn of session.relayTurns ?? []) {
    const tag = turn.kind === "user" ? "👤 사용자 (PM)" : `${turn.slotName} (${(turn.agentId ?? "").toUpperCase()} · ${turn.permissionMode ?? "write"})`;
    lines.push(`### Turn #${turn.turnNumber} · ${tag}${turn.ultraBoost ? " [ULTRA]" : ""}`);
    lines.push(`> 시각: ${turn.createdAt} · 상태: ${turn.status}`);
    lines.push("");
    lines.push(turn.content || "(내용 없음)");
    if (turn.diffFiles && turn.diffFiles.length > 0) {
      lines.push("", "**변경 파일**:");
      for (const f of turn.diffFiles) {
        lines.push(`- [${f.status}] \`${f.path}\` (+${f.additions} / -${f.deletions})`);
      }
    }
    lines.push("", "---", "");
  }
  return lines.join("\n");
}
async function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.${process.pid}.${crypto2.randomUUID().slice(0, 8)}.tmp`;
  await fs4.writeFile(tmpPath, content, "utf8");
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs4.rename(tmpPath, filePath);
      return;
    } catch (err) {
      const code = err.code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt >= 4) {
        try {
          await fs4.writeFile(filePath, content, "utf8");
        } finally {
          await fs4.rm(tmpPath, { force: true }).catch(() => {
          });
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}
async function saveSession(session) {
  session.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const dir = getSessionDir(session.projectPath, session.id);
  await ensureCouncilRoot(session.projectPath);
  await fs4.mkdir(dir, { recursive: true });
  await writeFileAtomic(path4.join(dir, "session.json"), JSON.stringify(session, null, 2));
  if (session.turns.length > 0) {
    await fs4.writeFile(path4.join(dir, "transcript.md"), renderTranscriptMarkdown(session), "utf8");
  }
  if (session.specMarkdown.trim()) {
    await fs4.writeFile(path4.join(dir, "SPEC.md"), session.specMarkdown, "utf8");
  }
  if (session.tasksMarkdown.trim()) {
    await fs4.writeFile(path4.join(dir, "TASKS.md"), session.tasksMarkdown, "utf8");
  }
  if (session.handoffMarkdown?.trim()) {
    await fs4.writeFile(path4.join(dir, "HANDOFF.md"), session.handoffMarkdown, "utf8");
  }
  if (session.relayTurns && session.relayTurns.length > 0) {
    await fs4.writeFile(path4.join(dir, "relay_history.md"), renderRelayHistoryMarkdown(session), "utf8");
  }
}
async function deleteSession(projectPath, sessionId) {
  const dir = getSessionDir(projectPath, sessionId);
  await fs4.rm(dir, { recursive: true, force: true });
}

// server/adapters/agy.ts
function pickNum(obj2, keys) {
  if (!obj2) return 0;
  for (const k of keys) {
    const v = obj2[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  }
  return 0;
}
var MAX_INLINE_PROMPT_CHARS = 18e3;
function nowTime2() {
  return (/* @__PURE__ */ new Date()).toTimeString().slice(0, 8);
}
function summarizeAgyTool(su) {
  const toolName = typeof su.tool_name === "string" ? su.tool_name : "";
  const info = su.tool_info;
  const params = info?.parameters;
  if (params && typeof params === "object") {
    const target = params.Path ?? params.AbsolutePath ?? params.DirectoryPath ?? params.SearchPath ?? params.Query ?? params.CommandLine ?? params.Pattern;
    if (typeof target === "string" && target.trim()) {
      const clean = target.trim();
      const short = clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
      return `${toolName} (${short})`;
    }
  }
  return toolName || "tool";
}
var AgyAdapter = class {
  id = "agy";
  binaryName = "agy";
  async run(req) {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error("AGY CLI(agy)를 PATH에서 찾을 수 없습니다.");
    }
    const emitActivity = (kind, text) => {
      const item = { time: nowTime2(), kind, text };
      console.log(`[${item.time}] [AGY] ${text}`);
      req.onActivity?.(item);
    };
    const toolPolicy = req.toolPolicy ?? "default";
    const readOnlyNotice = req.permissionMode !== "read-only" ? "" : toolPolicy === "none" ? "[규칙: 파일을 읽거나 명령을 실행하지 말고, 이 요청에 담긴 자료만으로 답하세요. 프로젝트 파일을 수정하거나 새 파일(implementation_plan.md 포함)을 만들지 마세요.]\n\n" : toolPolicy === "read-light" ? "[규칙: 근거 확인에 필요한 파일 읽기 · 찾기만 하고, 명령 실행이나 파일 수정은 하지 마세요. 최종 답은 이 응답 텍스트로 출력하고 별도 계획 파일(implementation_plan.md)은 만들지 마세요.]\n\n" : "[검토 모드 규칙: 외부 엔진 소스나 참고 경로까지 자유롭게 읽고 조사할 수 있지만, 프로젝트의 원본 소스/문서 파일은 직접 수정하지 말고 최종 검토 의견을 이 응답 텍스트로 출력하세요. 별도 계획 파일(implementation_plan.md)은 만들지 마세요.]\n\n";
    const ultraPrefix = req.ultraBoost ? req.permissionMode === "read-only" ? "[ULTRA BOOST 활성화: 최고 추론 강도로 다각도 심층 분석하고, 누락된 엣지케이스와 구조적 리스크를 철저히 검증하세요.]\n\n" : "[ULTRA BOOST 활성화: 최고 추론 강도로 전략을 세우고, 복잡한 작업은 철저한 자가 검증을 거쳐 높은 완성도로 구현하세요.]\n\n" : "";
    const fullPrompt = req.systemPrompt.trim() ? `${readOnlyNotice}${ultraPrefix}[역할 및 규칙]
${req.systemPrompt.trim()}

[요청]
${req.prompt}` : `${readOnlyNotice}${ultraPrefix}${req.prompt}`;
    let promptTempFile = null;
    let schemaTempFile = null;
    try {
      let promptArg = fullPrompt;
      if (fullPrompt.length > MAX_INLINE_PROMPT_CHARS) {
        const tmpDir = path5.join(req.cwd, COUNCIL_DIR_NAME, ".tmp");
        await ensureCouncilRoot(req.cwd);
        await fs5.mkdir(tmpDir, { recursive: true });
        promptTempFile = path5.join(tmpDir, `agy-prompt-${crypto3.randomUUID()}.md`);
        await fs5.writeFile(promptTempFile, fullPrompt, "utf8");
        const fileOnlyNote = toolPolicy === "none" ? " (이 파일을 읽는 것 말고는 다른 파일을 읽거나 명령을 실행하지 마세요.)" : "";
        promptArg = `${readOnlyNotice}다음 파일에 적힌 전체 지시와 컨텍스트를 먼저 읽고 그대로 수행하세요${fileOnlyNote}: ${promptTempFile}`;
      }
      const args = [
        "--output-format",
        "stream-json",
        "--print-timeout",
        "15m"
      ];
      if (req.permissionMode === "read-only") {
        args.push("--dangerously-skip-permissions");
      } else {
        args.push("--mode", "auto", "--dangerously-skip-permissions");
      }
      const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh|max)$/i;
      const selectedModel = req.agentConfig.model?.trim() || "";
      const hasEmbeddedEffort = EFFORT_SUFFIX_RE.test(selectedModel);
      if (selectedModel) {
        args.push("--model", selectedModel);
      }
      const effectiveEffort = hasEmbeddedEffort ? "" : req.ultraBoost ? "max" : req.agentConfig.effort?.trim() || "";
      if (effectiveEffort) {
        args.push("--effort", effectiveEffort);
      }
      if (req.jsonSchema) {
        schemaTempFile = path5.join(os4.tmpdir(), `aicouncil-agy-schema-${crypto3.randomUUID()}.json`);
        await fs5.writeFile(schemaTempFile, JSON.stringify(req.jsonSchema, null, 2), "utf8");
        args.push("--json-schema", schemaTempFile);
      }
      if (req.extraReadDirs && req.extraReadDirs.length > 0) {
        for (const dir of req.extraReadDirs) {
          args.push("--add-dir", dir);
        }
      }
      args.push(`-p=${promptArg}`);
      emitActivity(
        "info",
        `CLI 실행 (모델: ${selectedModel || "기본값"}, effort: ${effectiveEffort || (hasEmbeddedEffort ? "모델포함" : "기본값")}${req.ultraBoost ? ", 🚀 ULTRA" : ""})`
      );
      const child = spawnCrossPlatform({
        binary,
        args,
        cwd: req.cwd
      });
      child.stdin?.end();
      let streamedText = "";
      let finalResultText = "";
      let sessionId;
      let stderrBuf = "";
      let errorFromResult = "";
      let aborted = false;
      let notifiedTextStart = false;
      const seenSteps = /* @__PURE__ */ new Set();
      const usage = createEmptyUsage("agy", selectedModel || "agy-default", true);
      const stepUsages = /* @__PURE__ */ new Map();
      const parseUsageObj = (raw) => {
        if (!raw || typeof raw !== "object") return null;
        const input = pickNum(raw, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "prompt_token_count"]);
        const output = pickNum(raw, ["output_tokens", "outputTokens", "completion_tokens", "candidates_token_count", "response_tokens"]);
        const cacheRead = pickNum(raw, ["cache_read_input_tokens", "cache_read_tokens", "cached_tokens", "cached_content_token_count", "cacheReadTokens"]);
        const cacheWrite = pickNum(raw, ["cache_creation_input_tokens", "cache_write_tokens", "cacheWriteTokens"]);
        const thinking = pickNum(raw, ["thinking_tokens", "thinkingTokens", "thoughts_token_count", "reasoning_tokens"]);
        const total = pickNum(raw, ["total_tokens", "totalTokens", "total_token_count"]);
        if (input + output + cacheRead + cacheWrite + thinking + total === 0) return null;
        return { input, output, cacheRead, cacheWrite, thinking, total };
      };
      const recomputeAgyUsage = (authoritative) => {
        let inT = 0, outT = 0, crT = 0, cwT = 0, thT = 0, explicitTot = 0;
        for (const s of stepUsages.values()) {
          inT += s.input;
          outT += s.output;
          crT += s.cacheRead;
          cwT += s.cacheWrite;
          thT += s.thinking;
          explicitTot += s.total;
        }
        if (authoritative) {
          inT = Math.max(inT, authoritative.input);
          outT = Math.max(outT, authoritative.output);
          crT = Math.max(crT, authoritative.cacheRead);
          cwT = Math.max(cwT, authoritative.cacheWrite);
          thT = Math.max(thT, authoritative.thinking);
          explicitTot = Math.max(explicitTot, authoritative.total);
        }
        usage.inputTokens = inT;
        usage.outputTokens = outT;
        usage.cacheReadTokens = crT;
        usage.cacheWriteTokens = cwT;
        usage.thinkingTokens = thT;
        usage.totalTokens = Math.max(explicitTot, inT + outT + crT + cwT + thT);
        req.onUsage?.({ ...usage });
      };
      const onAbort = () => {
        aborted = true;
        emitActivity("warn", "실행 중단 요청됨");
        void killProcessTree(child);
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });
      child.stderr?.on("data", (d) => {
        const chunk = d.toString("utf8");
        stderrBuf += chunk;
        const rlCheck = detectRateLimit(chunk);
        if (rlCheck.limited) {
          usage.rateLimited = true;
          usage.rateLimitMessage = rlCheck.message;
        }
        const line = chunk.trim().split(/\r?\n/)[0];
        if (line) {
          emitActivity("warn", `stderr: ${line.slice(0, 160)}`);
        }
      });
      const rl = createInterface2({ input: child.stdout, crlfDelay: Infinity });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) return;
        try {
          const evt = JSON.parse(trimmed);
          if (typeof evt.conversation_id === "string") {
            sessionId = evt.conversation_id;
          }
          if (evt.event === "init") {
            if (typeof evt.model === "string" && evt.model.trim()) {
              usage.model = evt.model.trim();
              req.onUsage?.({ ...usage });
            }
            emitActivity("info", "AGY 세션 초기화 완료 — 요청 분석 중...");
          } else if (evt.event === "step_update") {
            const su = evt.step_update;
            const stepType = typeof su?.step_type === "string" ? su.step_type : "";
            const stepIdx = typeof su?.step_index === "number" ? su.step_index : -1;
            const state = typeof su?.state === "string" ? su.state : "";
            const stepKey = `${stepIdx}:${stepType}`;
            if (typeof su?.model === "string" && su.model.trim()) {
              usage.model = su.model.trim();
            }
            const parsedStepUsage = parseUsageObj(su?.usage);
            if (parsedStepUsage) {
              const prev = stepUsages.get(stepIdx);
              stepUsages.set(stepIdx, {
                input: Math.max(prev?.input ?? 0, parsedStepUsage.input),
                output: Math.max(prev?.output ?? 0, parsedStepUsage.output),
                cacheRead: Math.max(prev?.cacheRead ?? 0, parsedStepUsage.cacheRead),
                cacheWrite: Math.max(prev?.cacheWrite ?? 0, parsedStepUsage.cacheWrite),
                thinking: Math.max(prev?.thinking ?? 0, parsedStepUsage.thinking),
                total: Math.max(prev?.total ?? 0, parsedStepUsage.total)
              });
              recomputeAgyUsage();
            }
            if (stepType === "agent_response") {
              if (typeof su?.text_delta === "string" && su.text_delta) {
                if (!notifiedTextStart) {
                  notifiedTextStart = true;
                  emitActivity("text", "응답 작성 시작...");
                }
                streamedText += su.text_delta;
                req.onChunk?.(su.text_delta);
              } else if (state === "DONE" && !notifiedTextStart) {
                const u = su?.usage;
                if (u?.thinking_tokens) {
                  emitActivity(
                    "thinking",
                    `추론 완료 (약 ${u.thinking_tokens.toLocaleString()} tokens)`
                  );
                }
              }
            } else if (stepType && stepType !== "user_input" && !seenSteps.has(stepKey)) {
              seenSteps.add(stepKey);
              if (stepType.includes("think") || stepType.includes("reason")) {
                emitActivity("thinking", "심층 추론 중...");
              } else if (typeof su?.tool_name === "string") {
                emitActivity("tool", `도구 실행: ${summarizeAgyTool(su)}`);
              } else {
                emitActivity("tool", `단계 진행: ${stepType}`);
              }
            }
          } else if (evt.event === "result") {
            const res = evt.result;
            if (typeof res?.conversation_id === "string") {
              sessionId = res.conversation_id;
            }
            if (typeof res?.model === "string" && res.model.trim()) {
              usage.model = res.model.trim();
            }
            const resUsage = parseUsageObj(res?.usage) || parseUsageObj(res?.stats) || parseUsageObj(evt.usage);
            if (typeof res?.response === "string") {
              finalResultText = res.response;
            }
            if (res?.status === "ERROR" && typeof res.error === "string") {
              errorFromResult = res.error;
              const rlCheck = detectRateLimit(res.error);
              if (rlCheck.limited) {
                usage.rateLimited = true;
                usage.rateLimitMessage = rlCheck.message;
              }
              emitActivity("warn", `오류: ${res.error.slice(0, 160)}`);
            } else {
              const dur = typeof res?.duration_seconds === "number" ? res.duration_seconds.toFixed(1) : ((Date.now() - start) / 1e3).toFixed(1);
              emitActivity("info", `응답 완료 (${dur}s)`);
            }
            usage.isLive = false;
            recomputeAgyUsage(resUsage);
          }
        } catch {
        }
      });
      const exitCode = await new Promise((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code) => resolve(code ?? 1));
      });
      rl.close();
      req.signal?.removeEventListener("abort", onAbort);
      if (aborted) {
        throw new Error("사용자에 의해 실행이 중단되었습니다.");
      }
      const text = (finalResultText || streamedText).trim();
      if (!text) {
        throw new Error(
          `AGY CLI가 응답을 생성하지 못했습니다 (exit ${exitCode}): ${errorFromResult || stderrBuf.trim().slice(0, 600) || "빈 응답 반환"}`
        );
      }
      if (!streamedText && text) {
        req.onChunk?.(text);
      }
      let structuredJson = void 0;
      if (req.jsonSchema && text) {
        try {
          structuredJson = JSON.parse(text);
        } catch {
        }
      }
      usage.isLive = false;
      return {
        text,
        structuredJson,
        sessionId,
        model: usage.model,
        usage,
        durationMs: Date.now() - start,
        rawStderr: stderrBuf.trim() || void 0
      };
    } finally {
      if (promptTempFile) {
        await fs5.rm(promptTempFile, { force: true }).catch(() => {
        });
      }
      if (schemaTempFile) {
        await fs5.rm(schemaTempFile, { force: true }).catch(() => {
        });
      }
    }
  }
};

// server/adapters/codex.ts
import fs6 from "node:fs/promises";
import os6 from "node:os";
import path6 from "node:path";
import crypto4 from "node:crypto";
import { createInterface as createInterface3 } from "node:readline";

// server/adapters/codexEffort.ts
import os5 from "node:os";
var effortFlagSupport = /* @__PURE__ */ new Map();
function readCodexExecHelp(binary) {
  return new Promise((resolve, reject) => {
    const child = spawnCrossPlatform({ binary, args: ["exec", "--help"], cwd: os5.tmpdir() });
    let text = "";
    const timer = setTimeout(() => {
      void killProcessTree(child);
      reject(new Error("codex exec --help 가 제때 끝나지 않았습니다."));
    }, 15e3);
    child.stdout?.on("data", (d) => {
      text += d.toString("utf8");
    });
    child.stderr?.on("data", (d) => {
      text += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(text);
    });
    child.stdin?.end();
  });
}
function detectCodexEffortFlag(binary, readHelp = readCodexExecHelp) {
  let pending = effortFlagSupport.get(binary);
  if (!pending) {
    pending = readHelp(binary).then(
      (help) => /^\s*(-\w,\s+)?--effort\b/m.test(help),
      () => {
        effortFlagSupport.delete(binary);
        return false;
      }
    );
    effortFlagSupport.set(binary, pending);
  }
  return pending;
}
function codexEffortArgs(effort, supportsEffortFlag) {
  if (!effort) return [];
  return supportsEffortFlag ? ["--effort", effort] : ["-c", `model_reasoning_effort="${effort}"`];
}

// server/adapters/codex.ts
function nowTime3() {
  return (/* @__PURE__ */ new Date()).toTimeString().slice(0, 8);
}
var CodexAdapter = class {
  id = "codex";
  binaryName = "codex";
  async run(req) {
    const start = Date.now();
    const binary = await findBinary(this.binaryName);
    if (!binary) {
      throw new Error("Codex CLI(codex)를 PATH에서 찾을 수 없습니다.");
    }
    const emitActivity = (kind, text) => {
      const item = { time: nowTime3(), kind, text };
      console.log(`[${item.time}] [CODEX] ${text}`);
      req.onActivity?.(item);
    };
    const tmpPrefix = path6.join(os6.tmpdir(), `aicouncil-codex-${crypto4.randomUUID()}`);
    const lastMsgFile = `${tmpPrefix}-last.txt`;
    let schemaFile = null;
    try {
      const args = [
        "exec",
        "-",
        "--json",
        "--skip-git-repo-check",
        "--ephemeral",
        "-C",
        req.cwd,
        "-o",
        lastMsgFile
      ];
      args.push("--dangerously-bypass-approvals-and-sandbox");
      const selectedModel = req.agentConfig.model?.trim() || "";
      if (selectedModel) {
        args.push("-m", selectedModel);
      }
      const ultraCodexEffort = selectedModel.toLowerCase().includes("luna") ? "max" : "ultra";
      const effectiveEffort = req.ultraBoost ? ultraCodexEffort : req.agentConfig.effort?.trim();
      if (effectiveEffort) {
        args.push(...codexEffortArgs(effectiveEffort, await detectCodexEffortFlag(binary)));
      }
      if (req.jsonSchema) {
        schemaFile = `${tmpPrefix}-schema.json`;
        await fs6.writeFile(schemaFile, JSON.stringify(req.jsonSchema, null, 2), "utf8");
        args.push("--output-schema", schemaFile);
      }
      const toolNotice = req.permissionMode !== "read-only" ? "" : req.toolPolicy === "none" ? "[규칙: 명령을 실행하거나 파일을 읽지 말고, 이 요청에 담긴 자료만으로 답하세요. 파일을 수정하지 마세요.]\n\n" : req.toolPolicy === "read-light" ? "[규칙: 근거 확인에 필요한 파일 읽기 · 찾기만 하고, 파일을 수정하거나 새로 만들지 마세요.]\n\n" : "";
      const fullPrompt = req.systemPrompt.trim() ? `${toolNotice}[역할 및 규칙]
${req.systemPrompt.trim()}

[요청]
${req.prompt}` : `${toolNotice}${req.prompt}`;
      emitActivity(
        "info",
        `CLI 실행 (모델: ${selectedModel || "기본값"}, effort: ${effectiveEffort || "기본값"}${req.ultraBoost ? ", 🚀 ULTRA" : ""})`
      );
      const child = spawnCrossPlatform({
        binary,
        args,
        cwd: req.cwd
      });
      let streamedText = "";
      let stderrBuf = "";
      let aborted = false;
      let notifiedTextStart = false;
      const usage = createEmptyUsage("codex", selectedModel || "codex-default", true);
      const onAbort = () => {
        aborted = true;
        emitActivity("warn", "실행 중단 요청됨");
        void killProcessTree(child);
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });
      child.stderr?.on("data", (d) => {
        const chunk = d.toString("utf8");
        stderrBuf += chunk;
        const rlCheck = detectRateLimit(chunk);
        if (rlCheck.limited) {
          usage.rateLimited = true;
          usage.rateLimitMessage = rlCheck.message;
        }
        const line = chunk.trim().split(/\r?\n/)[0];
        if (line) {
          emitActivity("warn", `stderr: ${line.slice(0, 140)}`);
        }
      });
      const rl = createInterface3({ input: child.stdout, crlfDelay: Infinity });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) return;
        try {
          const evt = JSON.parse(trimmed);
          const item = evt.item;
          if (typeof evt.model === "string" && evt.model.trim()) {
            usage.model = evt.model.trim();
          }
          if (evt.type === "turn.started") {
            emitActivity("info", "Codex 턴 시작...");
          } else if (evt.type === "item.started" && item) {
            if (item.type === "reasoning") {
              emitActivity("thinking", "심층 추론 중...");
            } else if (item.type === "command_execution") {
              const cmd = typeof item.command === "string" ? item.command.slice(0, 70) : "";
              emitActivity("tool", cmd ? `명령 실행: ${cmd}` : "명령 실행 중...");
            } else if (item.type === "file_change") {
              emitActivity("tool", "파일 수정 중...");
            }
          } else if ((evt.type === "item.completed" || evt.type === "item.updated") && item?.type === "agent_message" && typeof item.text === "string") {
            if (!notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity("text", "응답 작성 시작...");
            }
            if (item.text.startsWith(streamedText)) {
              const delta = item.text.slice(streamedText.length);
              if (delta) {
                streamedText = item.text;
                req.onChunk?.(delta);
              }
            } else {
              streamedText += (streamedText ? "\n" : "") + item.text;
              req.onChunk?.(item.text);
            }
          } else if (evt.type === "agent_message_delta" && typeof evt.delta === "string") {
            if (!notifiedTextStart) {
              notifiedTextStart = true;
              emitActivity("text", "응답 작성 중...");
            }
            streamedText += evt.delta;
            req.onChunk?.(evt.delta);
          } else if (evt.type === "turn.completed") {
            const u = evt.usage;
            if (u && typeof u === "object") {
              const inT = Number(u.input_tokens) || 0;
              const cachedIn = Number(u.cached_input_tokens) || 0;
              const outT = Number(u.output_tokens) || 0;
              const reasoningT = Number(u.reasoning_output_tokens ?? u.thinking_tokens) || 0;
              usage.inputTokens = inT;
              usage.cacheReadTokens = cachedIn;
              usage.outputTokens = outT;
              usage.thinkingTokens = reasoningT;
              usage.totalTokens = Number(u.total_tokens) || inT + outT;
              usage.isLive = false;
              req.onUsage?.({ ...usage });
            }
            emitActivity("info", `응답 완료 (${((Date.now() - start) / 1e3).toFixed(1)}s)`);
          } else if (evt.type === "error" && typeof evt.message === "string") {
            stderrBuf += `
${evt.message}`;
            const rlCheck = detectRateLimit(evt.message);
            if (rlCheck.limited) {
              usage.rateLimited = true;
              usage.rateLimitMessage = rlCheck.message;
            }
            emitActivity("warn", `오류: ${evt.message.slice(0, 140)}`);
          }
        } catch {
        }
      });
      child.stdin?.write(fullPrompt, "utf8");
      child.stdin?.end();
      const exitCode = await new Promise((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code) => resolve(code ?? 1));
      });
      rl.close();
      req.signal?.removeEventListener("abort", onAbort);
      if (aborted) {
        throw new Error("사용자에 의해 실행이 중단되었습니다.");
      }
      const fileMsg = await fs6.readFile(lastMsgFile, "utf8").catch(() => "");
      const text = fileMsg.trim() || streamedText.trim();
      if (exitCode !== 0 && !text) {
        throw new Error(
          `Codex CLI 실행 실패 (exit ${exitCode}): ${stderrBuf.trim().slice(0, 600) || "알 수 없는 오류"}`
        );
      }
      if (!streamedText && text) {
        req.onChunk?.(text);
      }
      let structuredJson = void 0;
      if (req.jsonSchema && text) {
        try {
          structuredJson = JSON.parse(text);
        } catch {
        }
      }
      usage.isLive = false;
      return {
        text,
        structuredJson,
        model: usage.model,
        usage,
        durationMs: Date.now() - start,
        rawStderr: stderrBuf.trim() || void 0
      };
    } finally {
      await fs6.rm(lastMsgFile, { force: true }).catch(() => {
      });
      if (schemaFile) {
        await fs6.rm(schemaFile, { force: true }).catch(() => {
        });
      }
    }
  }
};

// server/adapters/registry.ts
var execFileAsync3 = promisify3(execFile3);
var CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
var AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
var CODEX_DEFAULT_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"];
var adapters = {
  claude: new ClaudeAdapter(),
  agy: new AgyAdapter(),
  codex: new CodexAdapter()
};
function getAdapter(id) {
  const adapter = adapters[id];
  if (!adapter) {
    throw new Error(`지원하지 않는 에이전트입니다: ${id}`);
  }
  return adapter;
}
async function checkAllAgentsHealth(config) {
  const ids = ["claude", "agy", "codex"];
  return Promise.all(
    ids.map(async (id) => {
      const cfg = config.agents[id];
      const binaryPath = await findBinary(adapters[id].binaryName);
      return {
        id,
        name: cfg.name,
        installed: Boolean(binaryPath),
        binaryPath,
        enabled: cfg.enabled,
        model: cfg.model,
        effort: cfg.effort
      };
    })
  );
}
function prettifyClaudeModelId(id) {
  return id.split("-").map((part, idx, arr) => {
    if (idx === 0) return part.charAt(0).toUpperCase() + part.slice(1);
    if (/^\d+$/.test(part) && idx > 0 && /^\d+$/.test(arr[idx - 1])) {
      return `.${part}`;
    }
    if (/^\d+$/.test(part)) return ` ${part}`;
    return ` ${part.charAt(0).toUpperCase() + part.slice(1)}`;
  }).join("").replace(/\s+\./g, ".");
}
async function listClaudeModels() {
  const aliases = [
    { id: "opus", label: "Opus 최신 별칭 (opus)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "sonnet", label: "Sonnet 최신 별칭 (sonnet)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "fable", label: "Fable 최신 별칭 (fable)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "haiku", label: "Haiku 최신 별칭 (haiku)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "best", label: "최고 티어 자동 선택 (best)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "opusplan", label: "Opus 기획 + Sonnet 실행 (opusplan)", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "opus[1m]", label: "Opus 1M 컨텍스트 (opus[1m])", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS },
    { id: "sonnet[1m]", label: "Sonnet 1M 컨텍스트 (sonnet[1m])", group: "자동 최신 별칭", efforts: CLAUDE_EFFORTS }
  ];
  const concreteIds = /* @__PURE__ */ new Set([
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5"
  ]);
  const claudeDir = path7.join(os7.homedir(), ".claude");
  try {
    const settingsRaw = await fs7.readFile(path7.join(claudeDir, "settings.json"), "utf8");
    const settings = JSON.parse(settingsRaw);
    if (typeof settings.model === "string" && settings.model.startsWith("claude-")) {
      concreteIds.add(settings.model);
    }
    if (settings.modelSettings && typeof settings.modelSettings === "object") {
      for (const key of Object.keys(settings.modelSettings)) {
        if (key.startsWith("claude-")) concreteIds.add(key);
      }
    }
  } catch {
  }
  try {
    const statsRaw = await fs7.readFile(path7.join(claudeDir, "stats-cache.json"), "utf8");
    const stats = JSON.parse(statsRaw);
    if (stats.modelUsage && typeof stats.modelUsage === "object") {
      for (const key of Object.keys(stats.modelUsage)) {
        if (key.startsWith("claude-")) concreteIds.add(key);
      }
    }
  } catch {
  }
  const tierRank = (id) => {
    if (id.includes("fable")) return 0;
    if (id.includes("opus")) return 1;
    if (id.includes("sonnet")) return 2;
    if (id.includes("haiku")) return 3;
    return 4;
  };
  const sortedConcrete = Array.from(concreteIds).sort((a, b) => {
    const diff = tierRank(a) - tierRank(b);
    return diff !== 0 ? diff : b.localeCompare(a);
  });
  const concreteOptions = sortedConcrete.map((id) => ({
    id,
    label: `${prettifyClaudeModelId(id)} (${id})`,
    group: "고정 모델 버전",
    efforts: CLAUDE_EFFORTS
  }));
  return [...aliases, ...concreteOptions];
}
async function listCodexModels() {
  const cachePath = path7.join(os7.homedir(), ".codex", "models_cache.json");
  try {
    const raw = await fs7.readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.models) && parsed.models.length > 0) {
      const visible = parsed.models.filter((m) => m.slug && m.visibility !== "hide").sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
      if (visible.length > 0) {
        return visible.map((m) => {
          const slug = m.slug;
          const efforts = (m.supported_reasoning_levels ?? []).map((e) => e.effort).filter((e) => Boolean(e));
          return {
            id: slug,
            label: `${m.display_name || slug} (${slug})`,
            group: "Codex 로컬 캐시 (최신)",
            efforts: efforts.length > 0 ? efforts : CODEX_DEFAULT_EFFORTS
          };
        });
      }
    }
  } catch {
  }
  return [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol (gpt-6.2-sol)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra (gpt-6.2-astra)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra (gpt-6.1-terra)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6.1-sol", label: "GPT-6.1-Sol (gpt-6.1-sol)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6-astra", label: "GPT-6-Astra (gpt-6-astra)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6-sol", label: "GPT-6-Sol (gpt-6-sol)", efforts: CODEX_DEFAULT_EFFORTS },
    { id: "gpt-6-luna", label: "GPT-6-Luna (gpt-6-luna)", efforts: ["low", "medium", "high", "xhigh", "max"] }
  ];
}
var agyModelsCache = null;
var AGY_MODELS_FILE_TTL_MS = 10 * 6e4;
function agyModelsCacheFile() {
  return path7.join(getDataDir(), "agy-models-cache.json");
}
async function readModelsCacheFile(file, now = Date.now(), ttlMs = AGY_MODELS_FILE_TTL_MS) {
  try {
    const parsed = JSON.parse(await fs7.readFile(file, "utf8"));
    const fetchedAt = typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : 0;
    if (fetchedAt <= 0 || now < fetchedAt || now - fetchedAt >= ttlMs) return null;
    if (!Array.isArray(parsed.models) || parsed.models.length === 0) return null;
    const models = parsed.models;
    const wellFormed = models.every((item) => item && typeof item.id === "string" && typeof item.label === "string");
    return wellFormed ? { fetchedAt, models } : null;
  } catch {
    return null;
  }
}
async function writeModelsCacheFile(file, entry) {
  try {
    await fs7.mkdir(path7.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs7.writeFile(temp, JSON.stringify(entry), "utf8");
    await fs7.rename(temp, file);
  } catch {
  }
}
async function listAgyModels(forceRefresh = false) {
  if (!forceRefresh && agyModelsCache && Date.now() - agyModelsCache.fetchedAt < 5 * 6e4) {
    return agyModelsCache.models;
  }
  if (!forceRefresh) {
    const stored = await readModelsCacheFile(agyModelsCacheFile());
    if (stored) {
      agyModelsCache = stored;
      return stored.models;
    }
  }
  const binary = await findBinary("agy");
  if (!binary) return [];
  try {
    const { stdout } = await execFileAsync3(binary, ["models"], {
      windowsHide: true,
      timeout: 15e3
    });
    const models = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("Fetching")) continue;
      const [id, label2] = trimmed.split("	");
      if (id && !id.includes(" ")) {
        const cleanId = id.trim();
        const cleanLabel = (label2 || cleanId).trim();
        const group = cleanId.startsWith("gemini-") ? "Gemini" : cleanId.startsWith("claude-") ? "Claude (via AGY)" : "기타";
        models.push({
          id: cleanId,
          label: `${cleanLabel} (${cleanId})`,
          group,
          efforts: AGY_EFFORTS
        });
      }
    }
    agyModelsCache = { fetchedAt: Date.now(), models };
    if (models.length > 0) await writeModelsCacheFile(agyModelsCacheFile(), agyModelsCache);
    return models;
  } catch {
    return [];
  }
}
var catalogForTesting = null;
async function listAgentModels(ids, forceRefresh = false) {
  if (catalogForTesting) return catalogForTesting;
  const [claude, agy, codex] = await Promise.all([
    ids.includes("claude") ? listClaudeModels() : [],
    ids.includes("agy") ? listAgyModels(forceRefresh) : [],
    ids.includes("codex") ? listCodexModels() : []
  ]);
  return { claude, agy, codex };
}

// server/engine/council.ts
import fs10 from "node:fs/promises";
import path10 from "node:path";

// server/report/councilReport.ts
var CHECKPOINT_ORDER = ["plan", "midpoint", "final"];
var CHECKPOINT_LABEL = COUNCIL_CHECKPOINT_LABEL;
var AGENT_LABEL = COUNCIL_AGENT_LABEL;
function participantStatus(status) {
  return {
    label: label(COUNCIL_PARTICIPANT_STATUS_LABEL, status),
    tone: Object.hasOwn(COUNCIL_PARTICIPANT_STATUS_TONE, status) ? COUNCIL_PARTICIPANT_STATUS_TONE[status] : "idle"
  };
}
var STATUS_ORDER = [
  "needs_user",
  "confirmed",
  "checking",
  "unchecked",
  "minor",
  "parked",
  "dropped"
];
var SEVERITY_ORDER = ["blocker", "major", "minor"];
var SEVERITY_TONE = { blocker: "bad", major: "warn", minor: "idle" };
function list(value) {
  return Array.isArray(value) ? value : [];
}
function str(value) {
  return String(value ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}
function label(table, key) {
  return Object.hasOwn(table, key) ? table[key] : str(key);
}
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function formatTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return str(iso);
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
function formatDuration(ms) {
  const total = Math.round(ms / 1e3);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}시간 ${minutes}분`;
  if (minutes > 0) return `${minutes}분 ${seconds}초`;
  return `${seconds}초`;
}
function formatNumber(value) {
  return Math.round(value || 0).toLocaleString("en-US");
}
function hasObjection(issue) {
  return issue.status === "confirmed" && list(issue.stances).some((s) => s.stance === "disagree" || s.stance === "maintain");
}
function supportParts(council, issue) {
  if (council.kind !== "discuss" || !Array.isArray(issue.pickedBy)) return null;
  return councilSupportParts({ raisedBy: list(issue.raisedBy), pickedBy: issue.pickedBy, opposedBy: list(issue.opposedBy) });
}
function replyParts(issue) {
  return councilReplyParts({ stances: list(issue.stances), opposedBy: list(issue.opposedBy) });
}
function buildNames(council) {
  return new Map(list(council.participants).map((p) => [p.id, str(p.label) || str(p.id)]));
}
function reachedCheckpoints(council, upTo) {
  const reached2 = {
    plan: Boolean(council.brief),
    midpoint: list(council.issues).length > 0 || Boolean(council.midSummary),
    final: Boolean(council.final)
  };
  const limit = upTo ? CHECKPOINT_ORDER.indexOf(upTo) : CHECKPOINT_ORDER.length - 1;
  return CHECKPOINT_ORDER.filter((key, index) => index <= limit && reached2[key]);
}
function noIssuesMessage(council) {
  if (!list(council.participants).some((p) => p.status === "done")) {
    return { tone: "warn", text: "검토를 마친 참석자가 없어 문제가 있는지 판단할 수 없습니다." };
  }
  const unsorted = list(council.findings).length;
  if (unsorted > 0) {
    return { tone: "warn", text: `참석자가 낸 의견 ${unsorted}건이 있지만 아직 표로 정리되지 않았습니다.` };
  }
  return council.kind === "discuss" ? { tone: "idle", text: "따로 정리할 안건이 나오지 않았습니다." } : { tone: "ok", text: "지적된 문제가 없습니다. 검토를 마친 참석자 모두 고칠 점을 찾지 못했습니다." };
}
function describeStatus(council) {
  const phase = council.phase;
  const phaseLabel = label(COUNCIL_PHASE_LABEL, phase);
  if (phase === "awaiting_brief") {
    return {
      tone: "warn",
      title: "목적서를 확인해 주세요",
      detail: "아래 범위와 질문이 맞으면 승인하고, 다르면 고칠 점을 알려 주세요. 승인하기 전에는 다음 단계로 넘어가지 않습니다."
    };
  }
  if (phase === "error") {
    return { tone: "bad", title: "오류로 멈췄습니다", detail: str(council.error) || "오류 내용이 기록되지 않았습니다." };
  }
  if (phase === "aborted") {
    return { tone: "idle", title: phaseLabel, detail: "회의를 도중에 멈췄습니다. 멈추기 전까지 정리된 내용만 보여 드립니다." };
  }
  if (phase === "done") {
    const waiting = list(council.final?.userDecisions).length;
    return {
      tone: waiting > 0 ? "warn" : "ok",
      title: "회의가 끝났습니다",
      detail: waiting > 0 ? `직접 정하셔야 할 것이 ${waiting}건 있습니다.` : "직접 정하셔야 할 것은 없습니다."
    };
  }
  if (isCouncilActivePhase(phase)) {
    const index = councilStepIndex(phase);
    return {
      tone: "info",
      title: phaseLabel,
      detail: `다섯 단계 중 ${index + 1}번째 · 맡은 쪽: ${COUNCIL_STEPS[index].who}`
    };
  }
  return { tone: "idle", title: phaseLabel, detail: "회의를 시작하면 이 문서에 단계별 내용이 채워집니다." };
}
function cleanTerm(value) {
  return str(value).replace(/`/g, "").replace(/\s+/g, " ").trim();
}
function mergeGlossary(...groups) {
  const merged = /* @__PURE__ */ new Map();
  for (const group of groups) {
    for (const entry of list(group)) {
      const term = cleanTerm(entry?.term);
      const plain = str(entry?.plain);
      if (term && plain) merged.set(term.toLowerCase(), { term, plain });
    }
  }
  return [...merged.values()];
}
function compileTerms(entries) {
  return entries.map(({ term, plain }) => {
    const before = /^[A-Za-z0-9_]/.test(term) ? "(?<![A-Za-z0-9_])" : /^[가-힣]$/.test(term) ? "(?<![가-힣])" : "";
    const after = /[A-Za-z0-9_]$/.test(term) ? "(?![A-Za-z0-9_])" : "";
    return { key: term.toLowerCase(), term, plain, pattern: new RegExp(before + escapeRegExp(term) + after, "gi") };
  }).sort((a, b) => b.term.length - a.term.length || (a.key < b.key ? -1 : 1));
}
function looksLikePath(token) {
  const separators = token.match(/[\\/]/g)?.length ?? 0;
  if (separators === 0) return /^[\w.\-가-힣]*[\w\-가-힣]\.[a-z][a-z0-9]{0,5}(?![A-Za-z0-9])/.test(token);
  return token.includes("\\") || /^(?:[A-Za-z]:|\.{0,2}|~)\//.test(token) || /^[a-z][a-z0-9+.-]*:\/\//i.test(token) || /\.[A-Za-z][A-Za-z0-9]{0,7}(?![A-Za-z0-9])/.test(token) || // '승인/보류/기각' 같은 한글 나열은 경로로 보지 않는다.
  separators >= 2 && /^[\w.@-]+\//.test(token);
}
function findPathRanges(text) {
  const ranges = [];
  for (const match of text.matchAll(/[^\s"'()[\]{}<>,;|“”‘’「」]+/g)) {
    const token = match[0].replace(/[.:!?…]+$/, "");
    if (looksLikePath(token)) ranges.push({ start: match.index, end: match.index + token.length });
  }
  return ranges;
}
function annotate(text, terms, used, clipTip) {
  const paths = findPathRanges(text);
  const claimed = [];
  const wraps = [];
  for (const term of terms) {
    for (const match of text.matchAll(term.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const overlaps = (r) => start < r.end && end > r.start;
      if (claimed.some(overlaps)) continue;
      const insidePath = paths.some(
        (r) => overlaps(r) && !(start === r.start && /[\\/.]/.test(match[0]) && !/[\\/.]/.test(text.slice(end, r.end)))
      );
      if (insidePath) continue;
      claimed.push({ start, end });
      if (!used.has(term.key)) {
        used.add(term.key);
        wraps.push({ start, end, term });
      }
    }
  }
  wraps.sort((a, b) => a.start - b.start);
  let html = "";
  let cursor = 0;
  for (const { start, end, term } of wraps) {
    html += escapeHtml(text.slice(cursor, start));
    html += `<span class="term" tabindex="0" data-tip="${escapeHtml(clipTip(term.plain))}">${escapeHtml(text.slice(start, end))}</span>`;
    cursor = end;
  }
  return html + escapeHtml(text.slice(cursor));
}
var FULL = { text: Infinity, finding: Infinity, items: Infinity };
var SHRINK_STEPS = [
  FULL,
  { text: Infinity, finding: 400, items: Infinity },
  { text: Infinity, finding: 0, items: Infinity },
  { text: 600, finding: 0, items: 60 },
  { text: 200, finding: 0, items: 25 },
  { text: 80, finding: 0, items: 10 }
];
var EMBED_LIMIT_BYTES = 480 * 1024;
function clip(value, max) {
  return value.length <= max ? value : `${value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")}…`;
}
var Pen = class {
  constructor(caps, names, terms = []) {
    this.caps = caps;
    this.names = names;
    this.terms = terms;
  }
  caps;
  names;
  terms;
  used = /* @__PURE__ */ new Set();
  plain(value, max = this.caps.text) {
    return escapeHtml(clip(str(value), max));
  }
  rich(value, max = this.caps.text) {
    return clip(str(value), max).split(/(`[^`\n]+`)/).map(
      (part, index) => index % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : annotate(part, this.terms, this.used, (tip) => clip(tip, this.caps.text))
    ).join("").replace(/\n/g, "<br>");
  }
  people(ids) {
    const all = list(ids);
    const shown = all.slice(0, this.caps.items).map((id) => this.plain(this.names.get(id) ?? id));
    return shown.join(", ") + (all.length > shown.length ? ` 외 ${all.length - shown.length}명` : "");
  }
  each(items, draw, more) {
    const all = list(items);
    const shown = all.slice(0, this.caps.items);
    const rest = all.length - shown.length;
    return shown.map(draw).join("") + (rest > 0 ? more(`외 ${rest}건은 길이 때문에 줄였습니다.`) : "");
  }
  bullets(items, tag = "ul") {
    const filled = list(items).filter((item) => str(item));
    if (filled.length === 0) return "";
    return `<${tag}>${this.each(filled, (item) => `<li>${this.rich(item)}</li>`, (note) => `<li class="note">${note}</li>`)}</${tag}>`;
  }
};
function chip(tone, text) {
  return `<span class="chip ${tone}">${escapeHtml(text)}</span>`;
}
function statusChip(status, kind) {
  return chip(COUNCIL_STATUS_TONE[status] ?? "idle", label(councilStatusLabels(kind), status));
}
function severityChip(severity) {
  return chip(SEVERITY_TONE[severity] ?? "idle", label(COUNCIL_SEVERITY_LABEL, severity));
}
function block(title, body) {
  return body ? `<h3>${escapeHtml(title)}</h3>
${body}
` : "";
}
function plainBox(pen, summary) {
  const body = pen.rich(summary);
  return body ? `<div class="plain"><h3>쉬운 말 요약</h3><p>${body}</p></div>
` : "";
}
function renderAgenda(pen, input) {
  const agenda = pen.rich(input.agenda);
  const files = pen.each(
    list(input.pinnedFiles),
    (file) => `<li><code>${pen.plain(file)}</code></li>`,
    (note) => `<li class="note">${note}</li>`
  );
  return block("처음에 주신 안건", agenda ? `<blockquote>${agenda}</blockquote>` : "") + block("대상 문서", files ? `<ul>${files}</ul>` : "");
}
function renderPlan(pen, input, brief) {
  const none = '<p class="note">적힌 내용이 없습니다.</p>';
  let html = plainBox(pen, brief.plainSummary);
  const missing = pen.bullets(brief.missingInfo);
  if (missing) {
    html += `<div class="alert"><h3>확인이 필요한 정보</h3><p>사회자가 추측으로 채우지 않고 비워 둔 내용입니다. 알려 주시면 회의가 더 정확해집니다.</p>${missing}</div>
`;
  }
  const goal = pen.rich(brief.goal);
  html += block("목적", goal && `<p>${goal}</p>`);
  html += `<div class="compare"><div><h3>다루는 것</h3>${pen.bullets(brief.inScope) || none}</div>`;
  html += `<div><h3>다루지 않는 것</h3>${pen.bullets(brief.outOfScope) || none}</div></div>
`;
  html += block("답해야 할 질문", pen.bullets(brief.questions, "ol"));
  const doneWhen = pen.rich(brief.doneWhen);
  html += block("끝나는 기준", doneWhen && `<p>${doneWhen}</p>`);
  const note = pen.rich(brief.userNote);
  html += block("사용자 메모", note && `<blockquote>${note}</blockquote>`);
  const when = brief.approvedAt ? ` (${pen.plain(formatTime(brief.approvedAt))})` : "";
  html += block(
    "승인 여부",
    brief.approved ? `<p>${chip("ok", "승인됨")}${when}${input.council.autoApproveBrief ? ' <span class="note">자동 승인 설정에 따라 바로 진행했습니다.</span>' : ""}</p>` : `<p>${chip("warn", "아직 승인 전")}</p>`
  );
  return html + renderAgenda(pen, input);
}
function renderFinding(pen, council, finding) {
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const position = finding.position ? ` · ${escapeHtml(label(COUNCIL_POSITION_LABEL, finding.position))}` : "";
  const head = `<b>${pen.rich(finding.title)}</b> <span class="note">${pen.people([finding.participantId])}${position}</span>`;
  if (pen.caps.finding === 0) return `<li>${head}</li>`;
  const rows = [
    [field.detail, finding.detail],
    [field.evidence, finding.evidence],
    [field.suggestion, finding.suggestion]
  ].filter(([, value]) => str(value)).map(([name, value]) => `<dt>${name}</dt><dd>${pen.rich(value, pen.caps.finding)}</dd>`).join("");
  return `<li>${head}${rows ? `<dl class="fields">${rows}</dl>` : ""}</li>`;
}
function renderFindings(pen, council, findings) {
  if (findings.length === 0) return "";
  return `<ul class="findings">${pen.each(
    findings,
    (finding) => renderFinding(pen, council, finding),
    (note) => `<li class="note">${note}</li>`
  )}</ul>`;
}
function renderIssueDetail(pen, council, issue, byId) {
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const part = (name, body) => body ? `<h4>${name}</h4>${body}` : "";
  const paragraph = (value) => {
    const body = pen.rich(value);
    return body && `<p>${body}</p>`;
  };
  let html = part("정리 결과", paragraph(issue.resolution));
  html += part("이렇게 나눈 이유", paragraph(issue.reason));
  html += part(field.suggestion, paragraph(issue.suggestion));
  const question = pen.rich(issue.question);
  if (question) {
    const whom = pen.people(issue.askWhom);
    html += part(council.kind === "review" ? "사회자의 확인 질문" : "참석자에게 물은 질문", `<p>${question}${whom ? ` <span class="note">(답할 참석자: ${whom})</span>` : ""}</p>`);
  }
  const stances = pen.each(
    list(issue.stances),
    (stance) => {
      const amendment = pen.plain(stance.amendment) ? pen.rich(stance.amendment) : "";
      return `<li><b>${pen.people([stance.participantId])}</b> · ${escapeHtml(label(COUNCIL_STANCE_LABEL, stance.stance))}<br>${pen.rich(stance.reason)}${amendment ? `<br><span class="note">수정안:</span> ${amendment}` : ""}</li>`;
    },
    (note) => `<li class="note">${note}</li>`
  );
  html += part("문답", stances && `<ol>${stances}</ol>`);
  const findings = list(issue.findingIds).flatMap((id) => byId.get(id) ?? []);
  html += part(`원래 ${field.item}`, renderFindings(pen, council, findings));
  return html ? `<details><summary>자세히 보기</summary><div class="detail">${html}</div></details>` : "";
}
function renderMidpoint(pen, input) {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const issues = list(council.issues);
  let html = plainBox(pen, council.midSummary?.plainSummary);
  if (issues.length === 0) {
    const none = noIssuesMessage(council);
    return `${html}<p class="result">${chip(none.tone, `${field.items} 0건`)} ${none.text}</p>
`;
  }
  const discuss = council.kind === "discuss";
  const present = STATUS_ORDER.filter((status) => issues.some((issue) => issue.status === status));
  const counts = present.map((status) => `<li>${statusChip(status, council.kind)} ${issues.filter((issue) => issue.status === status).length}건</li>`).join("");
  html += `<h3>${field.items} ${issues.length}건</h3>
<ul class="counts">${counts}</ul>
`;
  const byId = new Map(list(council.findings).map((finding) => [finding.id, finding]));
  const rows = pen.each(
    issues,
    (issue) => {
      const title = pen.rich(issue.title);
      const summary = pen.rich(issue.summary);
      const detail = renderIssueDetail(pen, council, issue, byId);
      const objection = hasObjection(issue) ? ` ${chip("warn", "반대 의견 있음")}` : "";
      const parts = supportParts(council, issue);
      const who = parts ? [...parts, ...replyParts(issue)].map((part) => `<div><span class="note">${escapeHtml(part.label)}</span> ${pen.people(part.ids)}</div>`).join("") : pen.people(issue.raisedBy);
      const third = discuss ? Number.isInteger(issue.questionIndex) ? `질문 ${issue.questionIndex}` : '<span class="note">—</span>' : severityChip(issue.severity);
      return `<tr class="issue"><td class="num">${pen.plain(issue.id)}</td><td><b>${title}</b>${summary ? `<div>${summary}</div>` : ""}</td><td>${third}</td><td>${statusChip(issue.status, council.kind)}${objection}</td><td>${who}</td></tr>
` + (detail ? `<tr class="more"><td></td><td colspan="4">${detail}</td></tr>
` : "");
    },
    (note) => `<tr><td></td><td colspan="4" class="note">${note}</td></tr>`
  );
  html += `<div class="scroll"><table class="issues"><thead><tr><th scope="col">번호</th><th scope="col">${field.items}</th><th scope="col">${discuss ? "질문" : "중요도"}</th><th scope="col">상태</th><th scope="col">${field.stand}</th></tr></thead><tbody>
${rows}</tbody></table></div>
`;
  const hints = councilStatusHints(council.kind);
  const positions = ["recommend", "acceptable", "against"].filter(
    (position) => issues.some((issue) => supportParts(council, issue)?.some((part) => part.position === position))
  );
  const legend = present.map((status) => `<dt>${statusChip(status, council.kind)}</dt><dd>${label(hints, status)}</dd>`).join("") + (discuss ? positions.map((position) => `<dt>${chip("idle", COUNCIL_POSITION_LABEL[position])}</dt><dd>${COUNCIL_POSITION_HINT[position]}</dd>`).join("") + (issues.some((issue) => supportParts(council, issue) && replyParts(issue).length > 0) ? `<dt>${chip("idle", "문답 …")}</dt><dd>${COUNCIL_REPLY_HINT}</dd>` : "") : SEVERITY_ORDER.filter((severity) => issues.some((issue) => issue.severity === severity)).map((severity) => `<dt>${severityChip(severity)}</dt><dd>${COUNCIL_SEVERITY_HINT[severity]}</dd>`).join(""));
  html += block("표시 읽는 법", `<dl class="gloss">${legend}</dl>`);
  const linked = new Set(issues.flatMap((issue) => list(issue.findingIds)));
  const loose = list(council.findings).filter((finding) => !linked.has(finding.id));
  if (loose.length > 0) {
    html += `<details><summary>표에 묶이지 않은 ${field.item} ${loose.length}건</summary><div class="detail">${renderFindings(pen, council, loose)}</div></details>
`;
  }
  return html;
}
function renderFinal(pen, input, final) {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const moreItem = (note) => `<li class="note">${note}</li>`;
  const issueRef = (id) => str(id) ? ` <span class="note">(${field.items} ${pen.plain(id)})</span>` : "";
  let html = plainBox(pen, final.plainSummary);
  if (list(council.issues).length === 0) {
    const none = noIssuesMessage(council);
    html += `<p class="result">${chip(none.tone, `${field.items} 0건`)} ${none.text}</p>
`;
  }
  const answers = pen.each(
    list(final.answers),
    (item) => `<li><b>${pen.rich(item.question)}</b><br>${pen.rich(item.answer)} ${chip(
      item.confidence === "high" ? "ok" : item.confidence === "low" ? "warn" : "info",
      label(COUNCIL_CONFIDENCE_LABEL, item.confidence)
    )}</li>`,
    moreItem
  );
  html += block("질문별 답", answers && `<ol class="roomy">${answers}</ol>`);
  html += block("결정 사항", pen.bullets(final.decisions));
  const actions = pen.each(
    list(final.actionItems),
    (item) => {
      const text = pen.rich(item.text);
      const doneWhen = pen.rich(item.doneWhen);
      return `<li>${text}${issueRef(item.issueId)}${doneWhen ? `<br><span class="note">끝난 기준: ${doneWhen}</span>` : ""}</li>`;
    },
    moreItem
  );
  html += block(field.actions, actions ? `<ul class="todo">${actions}</ul>` : `<p class="note">${field.noActions}</p>`);
  const decisions = pen.each(
    list(final.userDecisions),
    (item) => {
      const question = pen.rich(item.question);
      const options = pen.each(
        list(item.options),
        (option) => {
          const name = pen.rich(option.label);
          const supporters = pen.people(option.supporters);
          return `<li><b>${name}</b> <span class="note">${supporters ? `지지: ${supporters}` : "지지한 참석자 없음"}</span><br>${pen.rich(option.reason)}</li>`;
        },
        moreItem
      );
      const advice = pen.rich(item.recommendation);
      return `<div class="decision"><p><b>${question}</b>${issueRef(item.issueId)}</p>${options ? `<ul class="roomy">${options}</ul>` : ""}${advice ? `<p class="advice"><b>사회자 권고</b> ${advice}</p>` : ""}</div>`;
    },
    (note) => `<p class="note">${note}</p>`
  );
  html += block("직접 정하셔야 할 것", decisions || '<p class="note">직접 정하셔야 할 것은 없습니다.</p>');
  html += block("보류한 것", pen.bullets(final.parked));
  return html;
}
function lastKnownStep(council) {
  const log = list(council.log);
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const index = councilStepIndex(log[i].phase);
    if (index >= 0 && index < COUNCIL_STEPS.length) return index;
  }
  if (list(council.issues).length > 0 || council.midSummary) return 3;
  if (list(council.findings).length > 0) return 2;
  return council.brief?.approved ? 1 : 0;
}
function stepView(council, pastCheckpoint) {
  if (pastCheckpoint) return { doneCount: pastCheckpoint === "plan" ? 1 : 3, current: -1, stopped: false };
  if (council.phase === "error" || council.phase === "aborted") {
    const index2 = lastKnownStep(council);
    return { doneCount: index2, current: index2, stopped: true };
  }
  const index = councilStepIndex(council.phase);
  return { doneCount: Math.max(index, 0), current: index < COUNCIL_STEPS.length ? index : -1, stopped: false };
}
function renderSteps(council, view) {
  const items = COUNCIL_STEPS.map((step, index) => {
    const skipped = step.key === "discuss" && index < view.doneCount && !list(council.issues).some((issue) => list(issue.stances).length > 0);
    const [cls, note] = index === view.current ? view.stopped ? ["stop", "여기서 멈춤"] : ["now", "지금"] : skipped ? ["", "건너뜀"] : index < view.doneCount ? ["past", "끝남"] : ["", "예정"];
    return `<li${cls ? ` class="${cls}"` : ""}${cls === "now" ? ' aria-current="step"' : ""}><b>${index + 1}. ${step.label}</b> <small>${step.who} · ${note}</small></li>`;
  });
  return `<ol class="stages" aria-label="회의 단계">${items.join("")}</ol>
`;
}
function isPastCheckpoint(council, upTo) {
  if (!upTo || upTo === "final") return false;
  const { phase } = council;
  const index = phase === "error" || phase === "aborted" ? lastKnownStep(council) : councilStepIndex(phase);
  return index > (upTo === "plan" ? 0 : 3);
}
function lineupLine(council) {
  const lineup = council.lineup;
  if (!lineup) return "";
  return `모델 조합 ${str(lineup.presetLabel)} · 추론 강도 ${str(lineup.effortLabel)} — ${councilLineupText(council)}`;
}
function renderLineupNotes(pen, lineup) {
  const notes = pen.bullets(list(lineup.notes));
  return notes ? `<div class="alert"><h3>고른 대로 맞추지 못한 것</h3>${notes}</div>
` : "";
}
function renderParticipants(pen, council, showSummary) {
  const lineup = council.lineup;
  const tool = (agentId, model, effort) => lineup ? `${pen.plain(label(AGENT_LABEL, agentId))} · ${pen.plain(councilSeatText({ model, effort }))}` : [pen.plain(label(AGENT_LABEL, agentId)), pen.plain(model), pen.plain(effort)].filter(Boolean).join(" · ");
  const rows = pen.each(
    list(council.participants),
    (p) => {
      const state = participantStatus(p.status);
      const notes = [
        showSummary ? pen.rich(council.participantSummaries?.[p.id]) : "",
        str(p.error) ? `오류: ${pen.plain(p.error)}` : ""
      ].filter(Boolean);
      return `<tr><td><b>${pen.plain(p.label) || pen.plain(p.id)}</b></td><td>${tool(p.agentId, p.modelOverride, p.effortOverride)}</td><td>${pen.rich(p.lens)}</td><td>${chip(state.tone, state.label)}</td><td>${notes.join("<br>")}</td></tr>
`;
    },
    (note) => `<tr><td colspan="5" class="note">${note}</td></tr>`
  );
  const m = council.moderator;
  const moderator = m ? `<tr><td><b>사회자</b></td><td>${tool(m.agentId, m.modelOverride, m.effortOverride)}</td><td>회의 진행과 정리</td><td></td><td></td></tr>
` : "";
  if (!rows && !moderator) return "";
  const chosen = lineup ? `<p>모델 조합 <b>${pen.plain(lineup.presetLabel)}</b> · 추론 강도 <b>${pen.plain(lineup.effortLabel)}</b> <span class="note">회의를 시작할 때 고른 값입니다. 자리마다 실제로 쓴 모델과 강도는 아래 표에 있습니다.</span></p>
${renderLineupNotes(pen, lineup)}` : "";
  return `<section>
<h2>참석자</h2>
${chosen}<div class="scroll"><table><thead><tr><th scope="col">이름</th><th scope="col">도구 · 모델 · 추론 강도</th><th scope="col">맡은 관점</th><th scope="col">상태</th><th scope="col">한 줄 총평</th></tr></thead><tbody>
${moderator}${rows}</tbody></table></div>
</section>
`;
}
function renderFooter(pen, input, generatedAt) {
  const stats = input.council.stats;
  const facts = [];
  if (stats) {
    facts.push(`AI 호출 ${formatNumber(stats.calls)}번`);
    facts.push(`토큰(AI가 읽고 쓴 글의 양) ${formatNumber(stats.totalTokens)}`);
    if (stats.durationMs > 0) facts.push(`걸린 시간 ${formatDuration(stats.durationMs)}`);
    if (stats.costUsd > 0) facts.push(`CLI가 보고한 환산 비용 약 $${stats.costUsd.toFixed(2)}`);
  }
  return `<footer>
<p>${facts.join(" · ")}</p>
<p>문서를 만든 시각 ${pen.plain(formatTime(generatedAt))} · 세션 <code>${pen.plain(input.sessionId)}</code> · 프로젝트 <code>${pen.plain(input.projectPath)}</code></p>
</footer>
`;
}
var BASE_CSS = `
html, body { margin: 0; }
body {
  --r-bg: var(--background, #ffffff); --r-fg: var(--foreground, #171717);
  --r-muted: var(--muted, #f5f5f5); --r-dim: var(--muted-foreground, #666666);
  --r-line: var(--border, #e5e5e5); --r-pop: var(--popover, #ffffff); --r-pop-fg: var(--popover-foreground, #171717);
  --r-key: var(--primary, #171717); --r-key-fg: var(--primary-foreground, #fafafa);
  --r-round: var(--radius, 8px);
  --r-ok: #16a34a; --r-warn: #d97706; --r-bad: #dc2626; --r-info: #2563eb; --r-idle: #808080;
  position: relative;
  background: var(--r-bg); color: var(--r-fg);
  font-family: var(--font-sans, system-ui, "Segoe UI", "Malgun Gothic", sans-serif);
  font-size: 14px; line-height: 1.65; word-break: keep-all; overflow-wrap: anywhere;
}
h1 { font-size: 21px; line-height: 1.3; margin: 0 0 4px; letter-spacing: -0.01em; }
h2, summary.sec { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; }
h2 { margin: 30px 0 10px; }
h3 { font-size: 14px; margin: 20px 0 6px; }
h4 { font-size: 12.5px; margin: 12px 0 2px; color: var(--r-dim); }
p { margin: 0 0 10px; }
ul, ol { margin: 0 0 10px; padding-left: 20px; }
li { margin: 4px 0; }
.roomy > li { margin: 10px 0; }
blockquote { margin: 0 0 10px; padding: 2px 0 2px 12px; border-left: 3px solid var(--r-line); }
code { font-family: var(--font-mono, ui-monospace, Consolas, monospace); font-size: 12.5px; background: var(--r-muted); color: var(--r-fg); padding: 1px 5px; border-radius: 4px; }
.lead, .note, footer { color: var(--r-dim); }
.note { font-size: 12.5px; font-weight: 400; }
.stages { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 16px; padding: 0; list-style: none; font-size: 12.5px; }
.stages li { margin: 0; padding: 4px 11px; border-radius: 999px; border: 1px solid var(--r-line); color: var(--r-dim); }
.stages b { font-weight: 600; }
.stages small { font-size: 11.5px; }
.stages .past { color: var(--r-fg); }
.stages .now { background: var(--r-key); color: var(--r-key-fg); border-color: transparent; }
.stages .stop { color: var(--r-fg); border-color: var(--r-bad); }
.plain, .status { background: var(--r-muted); color: var(--r-fg); border-radius: var(--r-round); padding: 16px 18px; margin: 0 0 14px; }
.plain h3 { margin: 0 0 6px; font-size: 13px; color: var(--r-dim); }
.plain p, .status p, .alert > :last-child { margin-bottom: 0; }
.status { border-left: 4px solid var(--r-idle); }
.status b { font-size: 15px; }
.status.ok { border-left-color: var(--r-ok); } .status.warn { border-left-color: var(--r-warn); }
.status.bad { border-left-color: var(--r-bad); } .status.info { border-left-color: var(--r-info); }
.alert, .decision { border: 1px solid var(--r-line); border-radius: var(--r-round); padding: 14px 16px; margin: 0 0 12px; }
.alert { border-color: var(--r-warn); }
.alert h3 { margin-top: 0; }
.decision > :last-child { margin-bottom: 0; }
.advice { border-top: 1px dashed var(--r-line); padding-top: 8px; }
.compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin: 14px 0; }
.compare > div { border: 1px solid var(--r-line); border-radius: var(--r-round); padding: 12px 14px; }
.compare h3 { margin-top: 0; }
.compare ul { margin-bottom: 0; }
.counts { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 0; list-style: none; font-size: 13px; }
.counts li { margin: 0; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
table.issues { min-width: 600px; }
th, td { text-align: left; vertical-align: top; padding: 9px 10px; border-bottom: 1px solid var(--r-line); }
th { font-size: 12px; font-weight: 600; color: var(--r-dim); white-space: nowrap; }
td.num { color: var(--r-dim); white-space: nowrap; }
tr.issue:has(+ tr.more) > td { border-bottom: 0; padding-bottom: 2px; }
tr.more > td { padding-top: 0; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 1px 9px 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 400; white-space: nowrap; border: 1px solid var(--r-line); }
.chip::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--r-idle); }
.chip.ok::before { background: var(--r-ok); } .chip.warn::before { background: var(--r-warn); }
.chip.bad::before { background: var(--r-bad); } .chip.info::before { background: var(--r-info); }
summary { cursor: pointer; }
summary:focus-visible { outline: 2px solid var(--r-info); outline-offset: 2px; }
td summary { font-size: 12.5px; color: var(--r-dim); }
.detail { padding: 2px 0 8px 14px; }
.detail p, .detail ul, .detail ol { margin-bottom: 6px; }
details.past { border-top: 1px solid var(--r-line); padding: 12px 0; }
details.past[open] > summary { margin-bottom: 12px; }
.first { margin-top: 24px; margin-bottom: 26px; }
dl.fields, dl.gloss { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 4px 0 10px; font-size: 13px; }
dl.gloss { gap: 6px 14px; }
dl.fields dt { color: var(--r-dim); }
dl.gloss dt { font-weight: 600; }
dd { margin: 0; }
dl.gloss dd { color: var(--r-dim); }
.todo { list-style: none; padding-left: 0; }
.todo li { padding-left: 22px; margin: 8px 0; }
.todo li:not(.note)::before { content: ""; display: inline-block; box-sizing: border-box; width: 13px; height: 13px; margin: 0 9px 0 -22px; vertical-align: -1px; border: 1.5px solid var(--r-dim); border-radius: 3px; }
footer { border-top: 1px solid var(--r-line); margin-top: 30px; padding-top: 12px; font-size: 12.5px; }
footer p { margin-bottom: 4px; }
.term { position: relative; border-bottom: 1px dashed currentColor; cursor: help; outline: none; }
.term:focus { border-bottom-style: solid; }
.term:hover::after, .term:focus::after {
  content: attr(data-tip); position: absolute; left: 0; top: calc(100% + 6px); z-index: 5;
  box-sizing: border-box; width: max-content; max-width: min(300px, 72vw); padding: 8px 10px; border-radius: 6px;
  background: var(--r-pop); color: var(--r-pop-fg); border: 1px solid var(--r-line); box-shadow: 0 6px 18px rgba(0, 0, 0, .16);
  font-size: 12.5px; line-height: 1.5; font-weight: 400; text-align: left; white-space: normal;
}
/* 표 안이나 오른쪽 끝의 말풍선이 잘리지 않도록, 지원하는 브라우저에서는 본문 전체를 기준으로 자리를 잡는다. */
@supports (position-area: bottom span-all) and (anchor-scope: --r-term) {
  .term { position: static; anchor-name: --r-term; anchor-scope: --r-term; }
  .term:hover::after, .term:focus::after {
    left: auto; top: auto; margin: 6px 0; position-anchor: --r-term; position-area: bottom span-all; position-try-fallbacks: flip-block;
  }
}
@media (max-width: 520px) { dl.gloss, dl.fields { grid-template-columns: 1fr; } dl.gloss dd, dl.fields dd { margin-bottom: 6px; } }
`;
var STANDALONE_CSS = `
html { color-scheme: light dark; }
body { max-width: 880px; margin: 0 auto; padding: 32px 20px 56px; }
@media (prefers-color-scheme: dark) {
  body {
    --r-bg: #161616; --r-fg: #ededed; --r-muted: #232323; --r-dim: #a3a3a3; --r-line: #383838;
    --r-pop: #262626; --r-pop-fg: #ededed; --r-key: #ededed; --r-key-fg: #161616;
    --r-ok: #22c55e; --r-warn: #f59e0b; --r-bad: #f87171; --r-info: #60a5fa; --r-idle: #8a8a8a;
  }
}
`;
function renderDocument(input, opts, generatedAt, caps) {
  const { council } = input;
  const standalone = opts.variant !== "embed";
  const names = buildNames(council);
  const checkpoints = reachedCheckpoints(council, opts.upTo);
  const glossaryOf = {
    plan: council.brief?.glossary,
    midpoint: council.midSummary?.glossary,
    final: council.final?.glossary
  };
  const shared = checkpoints.map((key) => glossaryOf[key]);
  const glossary = mergeGlossary(councilBuiltinGlossary(council.kind), ...shared);
  const penFor = (key) => new Pen(caps, names, compileTerms(key ? mergeGlossary(glossary, glossaryOf[key]) : glossary));
  const bare = new Pen(caps, names);
  const drawSection = (key) => {
    const pen = penFor(key);
    if (key === "plan") return council.brief ? renderPlan(pen, input, council.brief) : "";
    if (key === "midpoint") return renderMidpoint(pen, input);
    return council.final ? renderFinal(pen, input, council.final) : "";
  };
  const sections = [...checkpoints].reverse().map(
    (key, index) => index === 0 ? `<section class="first">
<h2>${CHECKPOINT_LABEL[key]}</h2>
${drawSection(key)}</section>
` : `<details class="past"><summary class="sec">${CHECKPOINT_LABEL[key]} <span class="note">앞 단계 문서 · 눌러서 펼치기</span></summary>
${drawSection(key)}</details>
`
  ).join("");
  const past = isPastCheckpoint(council, opts.upTo);
  const status = past && opts.upTo ? {
    tone: "idle",
    title: `${CHECKPOINT_LABEL[opts.upTo]} 시점의 사본입니다`,
    detail: "이후에 진행된 내용은 최신 보고서에서 볼 수 있습니다."
  } : describeStatus(council);
  const title = str(input.title) || "제목 없는 회의";
  const refresh = standalone && Number.isFinite(opts.autoRefreshSec) && (opts.autoRefreshSec ?? 0) > 0 ? Math.max(1, Math.round(opts.autoRefreshSec ?? 0)) : 0;
  const head = standalone ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
${refresh ? `<meta http-equiv="refresh" content="${refresh}">
` : ""}` : "";
  const glossaryRows = bare.each(
    // 도구 낱말보다 이번 회의에서 나온 낱말을 찾는 일이 많아 앞에 둔다.
    mergeGlossary(...shared, glossary),
    (entry) => `<dt>${bare.plain(entry.term)}</dt><dd>${bare.rich(entry.plain)}</dd>`,
    (note) => `<dt></dt><dd>${note}</dd>`
  );
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}<title>${bare.plain(title)}</title>
<style>${BASE_CSS}${standalone ? STANDALONE_CSS : ""}</style>
</head>
<body>
<header>
<h1>${bare.plain(title)}</h1>
<p class="lead"><b>${escapeHtml(label(COUNCIL_KIND_LABEL, council.kind))}</b> — ${escapeHtml(label(COUNCIL_KIND_HINT, council.kind))}</p>
${lineupLine(council) ? `<p class="note">${bare.plain(lineupLine(council))}</p>
` : ""}${renderSteps(council, stepView(council, past ? opts.upTo : void 0))}<div class="status ${status.tone}"><b>${escapeHtml(status.title)}</b><p>${bare.rich(status.detail)}</p></div>
${refresh ? `<p class="note">진행 중 — ${refresh}초마다 새로고침</p>
` : ""}${caps === FULL ? "" : '<p class="note">내용이 너무 길어 원래 의견 전문 등 일부를 줄였습니다. 전체 내용은 단독 보고서 파일에서 볼 수 있습니다.</p>\n'}</header>
<main>
${sections || `<section class="first">
${renderAgenda(penFor(), input)}</section>
`}${renderParticipants(penFor(), council, opts.upTo !== "plan")}<section>
<h2>용어 풀이</h2>
<dl class="gloss">${glossaryRows}</dl>
</section>
</main>
${renderFooter(bare, input, generatedAt)}</body>
</html>
`;
}
function renderCouncilReport(input, opts = {}) {
  const generatedAt = opts.generatedAt ?? (/* @__PURE__ */ new Date()).toISOString();
  if (opts.variant !== "embed") return renderDocument(input, opts, generatedAt, FULL);
  let html = "";
  for (const caps of SHRINK_STEPS) {
    html = renderDocument(input, opts, generatedAt, caps);
    if (Buffer.byteLength(html, "utf8") <= EMBED_LIMIT_BYTES) break;
  }
  return html;
}
function md(value) {
  return str(value).replace(/\s+/g, " ").replace(/<(?=[A-Za-z/!?])/g, "&lt;");
}
function mdCell(value) {
  return md(value).replace(/\|/g, "\\|");
}
function renderCouncilMarkdown(input) {
  const { council } = input;
  const field = COUNCIL_FIELD_LABEL[council.kind];
  const names = buildNames(council);
  const people = (ids) => list(ids).map((id) => md(names.get(id) ?? id)).join(", ");
  const out = [];
  const section = (title, lines) => {
    if (lines.length > 0) out.push(`${title}

${lines.join("\n")}`);
  };
  const bullets2 = (items) => list(items).filter((item) => str(item)).map((item) => `- ${md(item)}`);
  const status = describeStatus(council);
  out.push(`# ${md(input.title) || "제목 없는 회의"}`);
  out.push(
    [
      `- 종류: ${label(COUNCIL_KIND_LABEL, council.kind)}`,
      `- 상태: ${label(COUNCIL_PHASE_LABEL, council.phase)} — ${md(status.title)}. ${md(status.detail)}`,
      ...lineupLine(council) ? [`- 모델: ${md(lineupLine(council))}`] : [],
      ...list(council.lineup?.notes).map((note) => `- 알림: ${md(note)}`)
    ].join("\n")
  );
  const latest = [
    ["final", council.final?.plainSummary],
    ["midpoint", council.midSummary?.plainSummary],
    ["plan", council.brief?.plainSummary]
  ].find(([, text]) => str(text));
  if (latest) section(`## 쉬운 말 요약 (${CHECKPOINT_LABEL[latest[0]]})`, str(latest[1]).split("\n").map((line) => `> ${md(line)}`));
  const { brief, final } = council;
  if (brief) {
    out.push(`## 목적서 (${brief.approved ? "승인됨" : "아직 승인 전"})`);
    if (str(brief.goal)) out.push(`**목적**: ${md(brief.goal)}`);
    section("**다루는 것**", bullets2(brief.inScope));
    section("**다루지 않는 것**", bullets2(brief.outOfScope));
    section("**답해야 할 질문**", list(brief.questions).map((question, index) => `${index + 1}. ${md(question)}`));
    if (str(brief.doneWhen)) out.push(`**끝나는 기준**: ${md(brief.doneWhen)}`);
    section("**확인이 필요한 정보**", bullets2(brief.missingInfo));
    if (str(brief.userNote)) out.push(`**사용자 메모**: ${md(brief.userNote)}`);
  } else if (str(input.agenda)) {
    out.push(`**안건**: ${md(input.agenda)}`);
  }
  const issues = list(council.issues);
  if (issues.length > 0) {
    const discuss = council.kind === "discuss";
    const statusLabels = councilStatusLabels(council.kind);
    const who = (issue) => {
      const parts = supportParts(council, issue);
      return parts ? [...parts, ...replyParts(issue)].map((part) => `${part.label}: ${people(part.ids)}`).join(" / ") : people(issue.raisedBy);
    };
    const third = (issue) => discuss ? Number.isInteger(issue.questionIndex) ? `질문 ${issue.questionIndex}` : "—" : label(COUNCIL_SEVERITY_LABEL, issue.severity);
    section(`## ${field.items} ${issues.length}건`, [
      `| 번호 | ${field.items} | ${discuss ? "질문" : "중요도"} | 상태 | ${field.stand} |`,
      "| --- | --- | --- | --- | --- |",
      ...issues.map(
        (issue) => `| ${mdCell(issue.id)} | ${mdCell(issue.title)} | ${mdCell(third(issue))} | ${mdCell(label(statusLabels, issue.status))}${hasObjection(issue) ? " (반대 의견 있음)" : ""} | ${mdCell(who(issue))} |`
      )
    ]);
  } else if (council.midSummary || final) {
    section(`## ${field.items} 0건`, [noIssuesMessage(council).text]);
  }
  if (final) {
    out.push("## 최종 결과");
    section(
      "### 질문별 답",
      list(final.answers).map(
        (item) => `- **${md(item.question)}** ${md(item.answer)} (${label(COUNCIL_CONFIDENCE_LABEL, item.confidence)})`
      )
    );
    section("### 결정 사항", bullets2(final.decisions));
    section(
      `### ${field.actions}`,
      list(final.actionItems).map(
        (item) => `- [ ] ${md(item.text)}${str(item.issueId) ? ` (${field.items} ${md(item.issueId)})` : ""}${str(item.doneWhen) ? ` — 끝난 기준: ${md(item.doneWhen)}` : ""}`
      )
    );
    section(
      "### 직접 정하셔야 할 것",
      list(final.userDecisions).flatMap((item) => [
        `- **${md(item.question)}**${str(item.issueId) ? ` (${field.items} ${md(item.issueId)})` : ""}`,
        ...list(item.options).map(
          (option) => `  - ${md(option.label)} (지지: ${people(option.supporters) || "없음"}) — ${md(option.reason)}`
        ),
        ...str(item.recommendation) ? [`  - 사회자 권고: ${md(item.recommendation)}`] : []
      ])
    );
    section("### 보류한 것", bullets2(final.parked));
  }
  section(
    "## 참석자",
    list(council.participants).map((p) => {
      const summary = md(council.participantSummaries?.[p.id]);
      const state = md(participantStatus(p.status).label);
      return `- ${md(p.label) || md(p.id)} (${label(AGENT_LABEL, p.agentId)}) · 관점: ${md(p.lens)} · ${state}${str(p.error) ? ` · 오류: ${md(p.error)}` : ""}${summary ? ` — ${summary}` : ""}`;
    })
  );
  return `${out.join("\n\n")}
`;
}

// server/workspace/tasks.ts
var CHECKBOX_RE = /^\s*-\s*\[([ xX])\]\s*(.+)$/;
var ID_PREFIX_RE = /^\[([A-Za-z0-9_-]+)\]\s*(.+)$/;
function parseTasksMarkdown(markdown, previousTasks = []) {
  const prevById = new Map(previousTasks.map((t) => [t.id, t]));
  const lines = markdown.split(/\r?\n/);
  const items = [];
  let seq = 1;
  for (const line of lines) {
    const m = CHECKBOX_RE.exec(line);
    if (!m) continue;
    const completed = m[1].toLowerCase() === "x";
    let rest = m[2].trim();
    let id = `T${seq}`;
    const idMatch = ID_PREFIX_RE.exec(rest);
    if (idMatch) {
      id = idMatch[1];
      rest = idMatch[2].trim();
    }
    seq++;
    let title = rest;
    let doneCriteria = "";
    const pipeIdx = rest.indexOf("|");
    if (pipeIdx !== -1) {
      title = rest.slice(0, pipeIdx).trim();
      doneCriteria = rest.slice(pipeIdx + 1).trim().replace(/^(완료\s*기준|done\s*criteria)\s*[:：]\s*/i, "").trim();
    }
    const prev = prevById.get(id);
    const status = completed ? "passed" : prev && prev.status !== "passed" ? prev.status : "pending";
    items.push({
      id,
      title,
      doneCriteria,
      completed,
      status
    });
  }
  return items;
}

// server/engine/bus.ts
var SessionEventBus = class {
  clients = /* @__PURE__ */ new Map();
  activeRuns = /* @__PURE__ */ new Map();
  subscribe(sessionId, res) {
    let set = this.clients.get(sessionId);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.clients.set(sessionId, set);
    }
    set.add(res);
    this.writeTo(res, { type: "connected", sessionId });
  }
  unsubscribe(sessionId, res) {
    const set = this.clients.get(sessionId);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) {
      this.clients.delete(sessionId);
    }
  }
  emit(sessionId, event) {
    const set = this.clients.get(sessionId);
    if (!set) return;
    for (const res of set) {
      this.writeTo(res, event);
    }
  }
  writeTo(res, event) {
    try {
      res.write(`data: ${JSON.stringify(event)}

`);
    } catch {
    }
  }
  startRun(sessionId) {
    const existing = this.activeRuns.get(sessionId);
    if (existing) {
      throw new Error("이미 이 세션에서 작업이 실행 중입니다.");
    }
    const ctrl = new AbortController();
    this.activeRuns.set(sessionId, ctrl);
    return ctrl;
  }
  endRun(sessionId) {
    this.activeRuns.delete(sessionId);
  }
  isRunning(sessionId) {
    return this.activeRuns.has(sessionId);
  }
  abortRun(sessionId) {
    const ctrl = this.activeRuns.get(sessionId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }
};
var eventBus = new SessionEventBus();

// server/engine/councilFiles.ts
import fs8 from "node:fs/promises";
import path8 from "node:path";
var CHECKPOINT_FILE = {
  plan: "1-plan.html",
  midpoint: "2-midpoint.html",
  final: "3-final.html"
};
var REPORT_REFRESH_SEC = 10;
function councilPaths(projectPath, sessionId) {
  const dir = getSessionDir(projectPath, sessionId);
  return {
    dir,
    councilJson: path8.join(dir, "council.json"),
    markdown: path8.join(dir, "COUNCIL.md"),
    report: path8.join(dir, "report.html"),
    checkpoint: (key) => path8.join(dir, "checkpoints", CHECKPOINT_FILE[key]),
    /** 같은 시점을 대화 화면(Orca)에 끼워 넣는 모양으로 그린 사본. */
    checkpointEmbed: (key) => path8.join(dir, "checkpoints", CHECKPOINT_FILE[key].replace(/\.html$/, ".embed.html")),
    lock: path8.join(dir, "run.lock"),
    abortFlag: path8.join(dir, "abort.flag"),
    runLog: path8.join(dir, "run.log")
  };
}
function toReportInput(session) {
  if (!session.council) return null;
  return {
    sessionId: session.id,
    title: session.title,
    agenda: session.agenda,
    projectPath: session.projectPath,
    pinnedFiles: session.pinnedFiles,
    council: session.council
  };
}
function stampReportPaths(session, checkpoint) {
  const council = session.council;
  if (!council) return;
  const paths = councilPaths(session.projectPath, session.id);
  council.reportPath = paths.report;
  if (checkpoint) council.checkpoints[checkpoint] = paths.checkpoint(checkpoint);
}
async function writeCouncilArtifacts(session, checkpoint) {
  const input = toReportInput(session);
  if (!input) return;
  const paths = councilPaths(session.projectPath, session.id);
  await fs8.mkdir(paths.dir, { recursive: true });
  if (checkpoint) {
    await fs8.mkdir(path8.dirname(paths.checkpoint(checkpoint)), { recursive: true });
    await writeFileAtomic(
      paths.checkpoint(checkpoint),
      renderCouncilReport(input, { variant: "standalone", upTo: checkpoint })
    );
    await writeFileAtomic(
      paths.checkpointEmbed(checkpoint),
      renderCouncilReport(input, { variant: "embed", upTo: checkpoint })
    );
  }
  await writeFileAtomic(
    paths.report,
    renderCouncilReport(input, {
      variant: "standalone",
      autoRefreshSec: isCouncilActivePhase(input.council.phase) ? REPORT_REFRESH_SEC : 0
    })
  );
  await writeFileAtomic(paths.markdown, renderCouncilMarkdown(input));
  const file = {
    version: 1,
    sessionId: session.id,
    title: session.title,
    agenda: session.agenda,
    projectPath: session.projectPath,
    pinnedFiles: session.pinnedFiles,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage,
    updatedAt: session.updatedAt,
    council: input.council
  };
  await writeFileAtomic(paths.councilJson, JSON.stringify(file, null, 2));
}
async function readCouncilFile(projectPath, sessionId) {
  const file = councilPaths(projectPath, sessionId).councilJson;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const parsed = JSON.parse(await fs8.readFile(file, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.council) return parsed;
      return null;
    } catch (err) {
      if (err.code === "ENOENT") return null;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
  return null;
}
var HEARTBEAT_MS = 4e3;
var STALE_MS = 2e4;
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
async function readLock(lockPath) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const parsed = JSON.parse(await fs8.readFile(lockPath, "utf8"));
      if (typeof parsed?.pid === "number") return parsed;
    } catch (err) {
      if (err.code === "ENOENT") return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}
function isLive(lock) {
  const beat = Date.parse(lock.heartbeatAt);
  return Number.isFinite(beat) && Date.now() - beat < STALE_MS && isProcessAlive(lock.pid);
}
async function isRunningElsewhere(projectPath, sessionId) {
  const lock = await readLock(councilPaths(projectPath, sessionId).lock);
  return Boolean(lock && lock.pid !== process.pid && isLive(lock));
}
var CouncilBusyError = class extends Error {
};
var CouncilInputError = class extends Error {
};
async function holdRunLock(projectPath, sessionId, onAbortRequested) {
  const paths = councilPaths(projectPath, sessionId);
  await fs8.mkdir(paths.dir, { recursive: true });
  const startedAt = (/* @__PURE__ */ new Date()).toISOString();
  const body = () => JSON.stringify({ pid: process.pid, startedAt, heartbeatAt: (/* @__PURE__ */ new Date()).toISOString() });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs8.writeFile(paths.lock, body(), { encoding: "utf8", flag: "wx" });
      break;
    } catch (err) {
      if (err.code !== "EEXIST" || attempt >= 2) throw err;
      const existing = await readLock(paths.lock);
      if (existing && existing.pid !== process.pid && isLive(existing)) {
        throw new CouncilBusyError("다른 곳에서 이 회의가 이미 진행 중입니다.");
      }
      await fs8.rm(paths.lock, { force: true });
    }
  }
  await fs8.rm(paths.abortFlag, { force: true }).catch(() => {
  });
  const timer = setInterval(() => {
    void (async () => {
      try {
        await fs8.writeFile(paths.lock, body(), "utf8");
        await fs8.access(paths.abortFlag);
        await fs8.rm(paths.abortFlag, { force: true });
        onAbortRequested();
      } catch {
      }
    })();
  }, HEARTBEAT_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    const current = await readLock(paths.lock);
    if (!current || current.pid === process.pid) {
      await fs8.rm(paths.lock, { force: true }).catch(() => {
      });
    }
  };
}
async function requestAbortElsewhere(projectPath, sessionId) {
  const paths = councilPaths(projectPath, sessionId);
  await fs8.mkdir(paths.dir, { recursive: true });
  await fs8.writeFile(paths.abortFlag, (/* @__PURE__ */ new Date()).toISOString(), "utf8");
}

// server/engine/councilPrompts.ts
var STR = { type: "string" };
var STR_LIST = { type: "array", items: STR };
function obj(properties) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
function listOf(item) {
  return { type: "array", items: item };
}
var GLOSSARY = listOf(obj({ term: STR, plain: STR }));
var BRIEF_SCHEMA = obj({
  plainSummary: STR,
  goal: STR,
  inScope: STR_LIST,
  outOfScope: STR_LIST,
  questions: STR_LIST,
  doneWhen: STR,
  missingInfo: STR_LIST,
  glossary: GLOSSARY
});
var REVIEW_SCHEMA = obj({
  overall: STR,
  findings: listOf(
    obj({
      title: STR,
      detail: STR,
      evidence: STR,
      suggestion: STR,
      severity: { type: "string", enum: ["blocker", "major", "minor"] }
    })
  )
});
var PROPOSAL_SCHEMA = obj({
  overall: STR,
  findings: listOf(
    obj({
      question: { type: "integer" },
      title: STR,
      detail: STR,
      evidence: STR,
      suggestion: STR,
      stance: { type: "string", enum: ["recommend", "acceptable", "against"] }
    })
  )
});
var TRIAGE_SCHEMA = obj({
  plainSummary: STR,
  issues: listOf(
    obj({
      title: STR,
      summary: STR,
      findingIds: STR_LIST,
      category: { type: "string", enum: ["confirmed", "check", "minor", "parked"] },
      question: STR,
      suggestion: STR,
      reason: STR
    })
  ),
  glossary: GLOSSARY
});
function replySchema(stances) {
  return obj({
    replies: listOf(obj({ issueId: STR, stance: { type: "string", enum: stances }, reason: STR, amendment: STR }))
  });
}
var VERIFY_SCHEMA = replySchema(["agree", "disagree", "amend"]);
var RAISER_SCHEMA = replySchema(["withdraw", "maintain", "amend"]);
var FINAL_SCHEMA = obj({
  plainSummary: STR,
  answers: listOf(obj({ question: STR, answer: STR, confidence: { type: "string", enum: ["high", "medium", "low"] } })),
  decisions: listOf(obj({ text: STR, issueId: STR })),
  actionItems: listOf(obj({ text: STR, issueId: STR, doneWhen: STR })),
  userDecisions: listOf(
    obj({
      issueId: STR,
      question: STR,
      options: listOf(obj({ label: STR, supporters: STR_LIST, reason: STR })),
      recommendation: STR
    })
  ),
  glossary: GLOSSARY
});
var COMMON_RULES = [
  "공통 규칙:",
  "- 이 일은 정해진 절차의 한 단계입니다. 진행 순서와 종료는 프로그램이 정하므로, 이번 단계에서 요청한 것만 합니다.",
  "- 프로젝트의 파일을 고치거나 새로 만들지 않습니다.",
  "- 요청받지 않은 새 설계, 새 계획, 범위 확대를 하지 않습니다.",
  "- 확인하지 못한 것을 사실처럼 쓰지 않습니다. 모르면 모른다고 씁니다.",
  "- 모든 문장은 한국어로, 짧고 쉬운 말로 씁니다.",
  "- 답은 아래에 지정한 JSON 객체 하나만 출력합니다. JSON 앞뒤에 설명, 인사, 코드 블록 표시를 붙이지 않습니다."
].join("\n");
var KIND_LINE = {
  review: "회의 종류: 문서 검토 — 이미 있는 문서 · 계획 · 목록이 맞는지 점검하는 회의입니다. 새 설계를 쓰거나 문서를 다시 쓰는 회의가 아닙니다.",
  discuss: "회의 종류: 자유 회의 — 안건에 대한 제안을 내고 선택지를 비교하는 회의입니다. 구현을 시작하거나 상세 설계를 쓰는 회의가 아닙니다."
};
function bullets(items, empty) {
  return items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : `- ${empty}`;
}
function formatBrief(brief) {
  const lines = [
    "[목적서 — 사용자가 확인한 회의 범위]",
    `목적: ${brief.goal}`,
    "다루는 것:",
    bullets(brief.inScope, "(따로 적지 않음 — 안건에 적힌 내용만)"),
    "다루지 않는 것:",
    bullets(brief.outOfScope, "(따로 적지 않음)"),
    "답해야 할 질문:",
    brief.questions.map((q, i) => `Q${i + 1}. ${q}`).join("\n")
  ];
  if (brief.doneWhen) lines.push(`끝나는 기준: ${brief.doneWhen}`);
  if (brief.missingInfo.length > 0) {
    lines.push("아직 확인되지 않은 정보 (추측으로 채우지 말 것):", bullets(brief.missingInfo, ""));
  }
  if (brief.userNote?.trim()) lines.push(`사용자 메모: ${brief.userNote.trim()}`);
  return lines.join("\n");
}
function formatDocuments(projectPath, pinned, unreadable) {
  const lines = [`[프로젝트 폴더] ${projectPath}`];
  if (pinned.length === 0 && unreadable.length === 0) {
    lines.push("[대상 문서] 따로 지정되지 않았습니다.");
    return lines.join("\n");
  }
  lines.push("[대상 문서]");
  for (const file of pinned) {
    lines.push(
      `--- 문서: ${file.path}${file.truncated ? " (길어서 앞부분만 실었습니다. 나머지는 파일을 직접 읽으세요)" : ""} ---`,
      file.content,
      `--- 문서 끝: ${file.path} ---`
    );
  }
  if (unreadable.length > 0) {
    lines.push(`본문에 싣지 못한 문서(직접 읽으세요): ${unreadable.join(", ")}`);
  }
  return lines.join("\n");
}
function participantLine(p) {
  return `${p.id} = ${p.label}`;
}
function buildBriefPrompt(params) {
  const { kind, agenda, projectPath, pinned, unreadable, previous, userNote } = params;
  const systemPrompt = [
    "당신은 이 회의의 사회자입니다. 검토 의견을 내는 사람이 아니라, 회의가 사용자가 원한 범위를 벗어나지 않게 지키는 사람입니다.",
    '지금 할 일은 회의를 시작하기 전에 무엇을 어디까지 다룰지 적는 "목적서"를 쓰는 것입니다.',
    "",
    COMMON_RULES
  ].join("\n");
  const parts = [
    KIND_LINE[kind],
    "",
    "[사용자 안건 — 원문 그대로]",
    "<<<",
    agenda.trim(),
    ">>>",
    "",
    formatDocuments(projectPath, pinned, unreadable)
  ];
  if (previous) {
    parts.push(
      "",
      "[직전에 쓴 목적서]",
      JSON.stringify(
        {
          goal: previous.goal,
          inScope: previous.inScope,
          outOfScope: previous.outOfScope,
          questions: previous.questions,
          doneWhen: previous.doneWhen,
          missingInfo: previous.missingInfo
        },
        null,
        1
      ),
      "",
      "[사용자의 수정 요청]",
      (userNote ?? "").trim() || "(내용 없음)",
      "",
      "수정 요청을 반영해 목적서를 다시 씁니다. 요청하지 않은 부분은 그대로 둡니다."
    );
  }
  parts.push(
    "",
    "[쓸 내용]",
    "- plainSummary: 이 회의에서 무엇을 하려는지 2~3문장. 개발 용어를 모르는 사람도 이해할 수 있게.",
    '- goal: 회의의 목적 한 문장. 사용자가 쓴 동사를 그대로 지킵니다("확인해 봐"는 확인, "골라 줘"는 선택). 사용자가 요청하지 않은 일(다시 설계, 새 계획 세우기, 구현)로 바꾸지 않습니다.',
    "- inScope: 다루는 것. 최대 6개, 각 한 줄. 대상 문서의 경로나 주제를 구체적으로 적습니다.",
    "- outOfScope: 다루지 않는 것. 최대 6개. 이 안건에서 옆길로 새기 쉬운 주제를 미리 적어 둡니다.",
    ...kind === "review" ? ["- questions: 회의가 끝났을 때 답이 나와 있어야 하는 질문. 1~5개. 예/아니오나 한 문장으로 답할 수 있게 씁니다."] : [
      '- questions: 이 회의에서 정해야 하는 것. 1~3개. 참석자가 질문마다 제안 하나를 고르므로, 질문 하나하나가 "무엇을 고를 것인가"로 답할 수 있는 서로 독립된 물음이어야 합니다.',
      "  정할 것이 하나면 질문도 하나만 씁니다. 고른 것의 이유 · 장단점 · 난이도를 묻는 물음은 따로 만들지 않습니다(참석자가 제안의 장점과 우려에 적습니다).",
      '  사용자가 준 판단 기준(예: "구현이 간단해야 한다")은 질문으로 쪼개지 않고 goal이나 inScope에 적습니다.'
    ],
    "- doneWhen: 무엇이 나오면 회의를 끝내는지 한 문장.",
    "- missingInfo: 안건과 문서만으로는 알 수 없어 사용자에게 확인이 필요한 것. 없으면 빈 배열. 추측으로 채우지 말고 여기에 적습니다.",
    "- glossary: 위에 쓴 전문용어나 이 프로젝트에서만 쓰는 낱말의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.",
    "",
    "[주의]",
    "- 안건이 짧거나 모호해도 범위를 넓게 잡지 않습니다. 가장 좁은 뜻으로 읽습니다.",
    "- 대상 문서가 지정되지 않았으면, 안건과 직접 관련된 문서만 프로젝트 폴더에서 찾아 inScope에 경로로 적습니다. 찾지 못하면 missingInfo에 적습니다.",
    "- 문서 내용을 검토하거나 평가하지 않습니다. 그것은 다음 단계 참석자의 일입니다."
  );
  return { systemPrompt, prompt: parts.join("\n"), schema: BRIEF_SCHEMA };
}
function buildReviewPrompt(params) {
  const { kind, brief, participant, projectPath, pinned, unreadable, limits } = params;
  const max = limits.maxFindingsPerParticipant;
  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다. 다른 참석자와 상의하지 않고 혼자 한 번만 의견을 냅니다. 다른 참석자의 의견은 볼 수 없습니다.`,
    "",
    COMMON_RULES
  ].join("\n");
  const head = [
    KIND_LINE[kind],
    "",
    formatBrief(brief),
    "",
    `[맡은 관점] ${participant.lens}`,
    "이 관점을 먼저 보되, 관점 밖이라도 진행을 막을 만큼 큰 문제를 보면 적습니다.",
    "",
    formatDocuments(projectPath, pinned, unreadable),
    ""
  ];
  const task = kind === "review" ? [
    "[할 일] 대상이 목적서의 질문에 비추어 맞는지 점검하고, 문제가 되는 점만 적습니다.",
    `- findings: 최대 ${max}개. 중요한 것부터.`,
    "  - title: 한 줄 제목",
    "  - detail: 무엇이 왜 문제인지 2~3문장",
    '  - evidence: 근거 위치. 파일 경로와 줄 번호, 또는 문서의 해당 구절을 그대로 인용합니다. 직접 확인한 것만 적습니다. "빠져 있다"는 지적이면 어디를 찾아봤는지 적습니다.',
    "  - suggestion: 어떻게 고치면 되는지 한두 문장",
    "  - severity: blocker(이대로 가면 실패하거나 크게 다시 해야 함) / major(고쳐야 하지만 진행은 가능) / minor(고치면 좋음)",
    '- overall: 한 줄 총평. 문제가 없으면 "문제 없음"이라고 분명히 씁니다.',
    "",
    "[규칙]",
    "- 문제가 없으면 findings를 빈 배열로 둡니다. 개수를 채우려고 지적을 만들지 않습니다.",
    '- 목적서의 "다루지 않는 것"에 해당하는 내용은 적지 않습니다.',
    '- 취향, 문체, "이렇게 하면 더 좋을 수도 있다" 수준의 의견은 적지 않습니다.',
    "- 대안 설계나 새 구조를 제안하지 않습니다. 문서를 다시 써 주지 않습니다.",
    "- 근거를 확인하려고 파일을 읽을 수 있습니다. 목적서 범위 밖은 살펴보지 않습니다.",
    '- 대상 문서가 본문에 실려 있지 않으면 "다루는 것"에 적힌 경로의 파일을 직접 읽습니다.'
  ] : [
    "[할 일] 목적서의 질문마다 당신의 답(제안)을 냅니다.",
    `- findings: 제안 최대 ${max}개.`,
    '  - question: 이 제안이 답하는 질문의 번호. 목적서 "답해야 할 질문"의 Q 뒤 숫자입니다(Q2면 2).',
    "  - title: 제안의 이름 (한 줄). 안건이나 문서에 선택지 이름이 이미 있으면 그 이름을 그대로 씁니다.",
    "  - detail: 무엇을 어떻게 하자는 것인지 2~3문장",
    "  - evidence: 이 제안의 장점과 근거. 확인한 사실 위주로 적습니다.",
    "  - suggestion: 이 제안의 우려, 위험, 드는 비용. 스스로 아는 약점을 솔직하게 적습니다. 권하지 않는 제안이면 그 이유를 여기에 적습니다.",
    "  - stance: 이 제안에 대한 당신의 입장",
    "      recommend — 그 질문에 대한 당신의 선택",
    "      acceptable — 고르지는 않았지만 채택되어도 괜찮음",
    "      against — 권하지 않음",
    "- overall: 당신의 입장을 한 줄로.",
    "",
    "[규칙]",
    "- 질문마다 recommend는 정확히 하나만 냅니다. 고른 것이 누구의 선택인지 머릿수로 세기 때문입니다.",
    "- 고르지 않은 선택지는 꼭 짚어야 할 것만 acceptable이나 against로 적습니다. 전부 적을 필요는 없습니다.",
    "- 한 선택지에 대한 입장은 그 선택지가 답이 되는 질문의 번호 아래에 적습니다. 다른 질문 아래에 옮겨 적지 않습니다.",
    "- 정보가 모자라 고를 수 없는 질문은 recommend 없이 두고, overall에 무엇이 모자란지 씁니다.",
    "- 다른 참석자가 무엇을 고를지 짐작해서 맞추지 않습니다. 당신의 판단을 그대로 적습니다.",
    "- 거의 같은 제안을 여러 개로 나누지 않습니다. 정말 다른 선택지만 따로 적습니다.",
    '- 목적서의 "다루지 않는 것"에 해당하는 제안은 내지 않습니다.',
    "- 상세 설계나 구현 계획을 쓰지 않습니다. 선택지를 고를 수 있을 만큼만 적습니다.",
    "- 근거를 확인하려고 파일을 읽을 수 있습니다. 목적서 범위 밖은 살펴보지 않습니다."
  ];
  return {
    systemPrompt,
    prompt: [...head, ...task].join("\n"),
    schema: kind === "review" ? REVIEW_SCHEMA : PROPOSAL_SCHEMA
  };
}
function fieldNames(kind) {
  return kind === "review" ? { item: "지적", detail: "문제", evidence: "근거", suggestion: "수정 제안" } : { item: "제안", detail: "내용", evidence: "장점", suggestion: "우려" };
}
function proposalTag(finding) {
  const parts = [
    finding.questionIndex ? `Q${finding.questionIndex}` : "",
    finding.position ? COUNCIL_POSITION_LABEL[finding.position] : ""
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join(" · ")})` : "";
}
function formatFinding(kind, finding) {
  const names = fieldNames(kind);
  const lines = [
    kind === "review" ? `- [${finding.id}] (${COUNCIL_SEVERITY_LABEL[finding.severity]}) ${finding.title}` : `- [${finding.id}]${proposalTag(finding)} ${finding.title}`,
    `  ${names.detail}: ${finding.detail}`
  ];
  if (finding.evidence) lines.push(`  ${names.evidence}: ${finding.evidence}`);
  if (finding.suggestion) lines.push(`  ${names.suggestion}: ${finding.suggestion}`);
  return lines.join("\n");
}
function buildTriagePrompt(params) {
  const { kind, brief, participants, findings, summaries } = params;
  const names = fieldNames(kind);
  const systemPrompt = [
    `당신은 이 회의의 사회자입니다. 참석자들이 각자 낸 ${names.item}을 정리해 "쟁점 목록"을 만듭니다.`,
    "당신의 의견이나 새 쟁점을 보태지 않습니다. 정리만 합니다. 파일을 읽을 필요가 없습니다.",
    "",
    COMMON_RULES
  ].join("\n");
  const parts = [KIND_LINE[kind], "", formatBrief(brief), "", `[참석자별 ${names.item}]`];
  for (const p of participants) {
    const mine = findings.filter((f) => f.participantId === p.id);
    if (p.status !== "done") {
      parts.push(`## ${participantLine(p)} — 의견을 내지 못함`);
      continue;
    }
    parts.push(`## ${participantLine(p)} — 총평: ${summaries[p.id] || "(없음)"}`);
    parts.push(mine.length > 0 ? mine.map((f) => formatFinding(kind, f)).join("\n") : `(낸 ${names.item} 없음)`);
  }
  parts.push("", "[할 일]");
  if (kind === "review") {
    parts.push(`1. 같은 내용을 가리키는 ${names.item}을 하나의 쟁점으로 합칩니다. 서로 다른 참석자가 같은 것을 말했다면 반드시 합칩니다.`);
  } else {
    parts.push(
      "1. 같은 선택지를 가리키는 제안을 하나의 쟁점으로 합칩니다. 입장이 서로 달라도(한 참석자는 고르고 다른 참석자는 권하지 않아도) 같은 선택지면 반드시 합칩니다.",
      "   누가 지지하고 누가 반대하는지는 프로그램이 제안에 적힌 입장으로 셉니다. 당신은 묶기만 합니다.",
      "   서로 다른 질문(Q)에 대한 제안은 합치지 않습니다."
    );
  }
  parts.push("2. 쟁점마다 category를 고릅니다.");
  if (kind === "review") {
    parts.push(
      "   - confirmed: 서로 다른 참석자 2명 이상이 같은 문제를 지적함",
      "   - check: 한 참석자만 지적했고, 맞는지 다른 참석자가 확인해야 함",
      "   - minor: 오탈자나 표기처럼 사소해서 확인 없이 받아들여도 됨",
      '   - parked: 목적서의 "다루지 않는 것"에 해당하거나 회의 목적과 관계없음',
      '3. check 쟁점에는 question을 씁니다. 확인하는 사람이 파일을 직접 보고 "맞다 / 아니다"로 답할 수 있는 구체적인 질문 한 문장입니다. 그 밖의 쟁점은 빈 문자열로 둡니다.'
    );
  } else {
    parts.push(
      '   - parked: 목적서의 "다루지 않는 것"에 해당하거나 회의 목적과 관계없음',
      "   - check: 그 밖의 모든 제안 (이 회의에서는 confirmed와 minor를 쓰지 않습니다)",
      '3. check 쟁점에는 question을 씁니다. "…하는 데 찬성합니까?"처럼 찬반으로 답할 수 있는 한 문장입니다. parked 쟁점은 빈 문자열로 둡니다.'
    );
  }
  if (kind === "review") {
    parts.push(
      `4. 쟁점마다 title(한 줄), summary(1~2문장, 쉬운 말), suggestion(합친 ${names.suggestion} 한 문장), reason(이 분류를 고른 이유 한 문장), findingIds(합친 ${names.item}의 번호, 예: "p1-F2")를 씁니다.`
    );
  } else {
    parts.push(
      `4. 쟁점마다 title, summary(1~2문장, 쉬운 말), suggestion(합친 ${names.suggestion} 한 문장), reason, findingIds(합친 ${names.item}의 번호, 예: "p1-F2")를 씁니다.`,
      '   - title: 선택지 자체의 이름만 한 줄로 씁니다(예: "다음 입력 때 다시 시도"). 참석자가 쓴 이름을 살리고, 질문 번호, 입장(고름 · 권하지 않음), "여부" 같은 말을 붙이지 않습니다.',
      "     같은 선택지가 여러 질문에 나오면 질문마다 따로 쟁점을 만들되 이름은 똑같이 씁니다.",
      "   - reason: parked일 때만 그렇게 본 이유를 한 문장으로 씁니다. 그 밖에는 빈 문자열로 둡니다."
    );
  }
  parts.push(
    kind === "review" ? "5. plainSummary: 지금까지 나온 내용을 개발 용어를 모르는 사람도 이해할 수 있게 2~3문장으로 씁니다." : "5. plainSummary: 어떤 제안들이 나왔는지를 개발 용어를 모르는 사람도 이해할 수 있게 2~3문장으로 씁니다. 몇 명이 골랐는지, 어느 쪽이 우세한지는 쓰지 않습니다(프로그램이 세어서 덧붙입니다).",
    "6. glossary: 위에 쓴 전문용어의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.",
    "",
    "[규칙]",
    `- 모든 ${names.item}은 정확히 하나의 쟁점에 들어가야 합니다. 빠뜨리지도, 두 번 넣지도 않습니다.`,
    `- ${names.item}에 없는 새 쟁점을 만들지 않습니다.`,
    `- ${names.item}의 내용을 바꾸거나 부풀리지 않습니다.`,
    `- 글에서 참석자를 가리킬 때는 번호(p1)가 아니라 이름(예: ${participants[0]?.label ?? "참석자 이름"})을 씁니다. 읽는 사람은 번호를 모릅니다.`,
    `- 낸 ${names.item}이 하나도 없으면 issues를 빈 배열로 두고 plainSummary에 그렇게 씁니다.`
  );
  return { systemPrompt, prompt: parts.join("\n"), schema: TRIAGE_SCHEMA };
}
function formatIssueCard(kind, issue, findings, participants) {
  const names = fieldNames(kind);
  const label2 = (id) => participants.find((p) => p.id === id)?.label ?? id;
  const lines = [
    `### ${issue.id}${kind === "review" ? ` (${COUNCIL_SEVERITY_LABEL[issue.severity]})` : ""} ${issue.title}`,
    `- 요약: ${issue.summary}`,
    supportLine(kind, issue, label2)
  ];
  for (const finding of findings.filter((f) => issue.findingIds.includes(f.id))) {
    const who = kind === "discuss" ? `[${label2(finding.participantId)}${finding.position ? ` · ${COUNCIL_POSITION_LABEL[finding.position]}` : ""}] ` : "";
    lines.push(`- ${who}${names.detail}: ${finding.detail}`);
    if (finding.evidence) lines.push(`- ${who}${names.evidence}: ${finding.evidence}`);
    if (finding.suggestion) lines.push(`- ${who}${names.suggestion}: ${finding.suggestion}`);
  }
  if (issue.question) lines.push(`- 질문: ${issue.question}`);
  return lines.join("\n");
}
function supportLine(kind, issue, name) {
  const parts = kind === "discuss" ? councilSupportParts(issue) : null;
  if (parts) return `- ${parts.map((part) => `${part.label}: ${part.ids.map(name).join(", ")}`).join(" / ") || "입장을 밝힌 참석자 없음"}`;
  return `- ${kind === "review" ? "지적한" : "지지한"} 참석자: ${issue.raisedBy.map(name).join(", ")}`;
}
function briefForReplies(brief) {
  return [
    `[회의 목적] ${brief.goal}`,
    "[다루지 않는 것]",
    bullets(brief.outOfScope, "(따로 적지 않음)")
  ].join("\n");
}
function buildVerifyPrompt(params) {
  const { kind, brief, participant, participants, issues, findings, projectPath, limits } = params;
  const myPicks = params.myPicks ?? [];
  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다.`,
    kind === "review" ? "지금은 다른 참석자가 낸 지적이 맞는지 확인하는 차례입니다. 새 지적을 내는 차례가 아닙니다." : "지금은 당신이 아직 입장을 밝히지 않은 제안에 찬반을 답하는 차례입니다. 새 제안을 내는 차례가 아닙니다.",
    "",
    COMMON_RULES
  ].join("\n");
  const parts = [
    briefForReplies(brief),
    `[프로젝트 폴더] ${projectPath}`,
    ...kind === "discuss" && myPicks.length > 0 ? ["", "[당신이 앞서 고른 제안]", bullets(myPicks, "")] : [],
    "",
    `[답할 쟁점 ${issues.length}건]`,
    issues.map((issue) => formatIssueCard(kind, issue, findings, participants)).join("\n\n"),
    "",
    '[할 일] 쟁점마다 replies에 답을 하나씩 넣습니다. issueId에는 쟁점 번호(예: "I3")를 씁니다.'
  ];
  if (kind === "review") {
    parts.push(
      "- agree: 근거 위치를 직접 확인했고 지적이 맞음",
      "- disagree: 지적이 틀림. reason에 왜 틀렸는지 근거 위치와 함께 씁니다.",
      "- amend: 방향은 맞지만 내용이나 수정 제안을 고쳐야 함. amendment에 고친 내용을 씁니다."
    );
  } else {
    parts.push(
      "- agree: 이 제안을 채택하는 데 찬성",
      "- disagree: 채택에 반대. reason에 가장 큰 이유를 씁니다.",
      "- amend: 조건을 붙이거나 고치면 찬성. amendment에 고칠 내용을 씁니다."
    );
  }
  parts.push(
    "",
    "[규칙]",
    `- reason은 ${limits.maxReplyChars}자 이내로, 핵심만 씁니다. amendment는 필요할 때만 쓰고 아니면 빈 문자열로 둡니다.`,
    ...kind === "review" ? ["- 직접 확인하지 못한 쟁점은 replies에서 뺍니다. 짐작으로 동의하거나 반대하지 않습니다."] : [
      "- 당신이 고른 제안과 함께 채택할 수 없는(둘 중 하나만 골라야 하는) 제안이라면, 당신의 선택을 이 제안으로 바꿀 때에만 agree로 답합니다. 당신의 선택이 여전히 낫다고 보면 disagree입니다.",
      "- 당신이 고른 제안과 함께 채택해도 되는 제안은 그 제안만 보고 답합니다.",
      '- "내가 고른 것을 먼저 하고 이 제안은 그다음에"라는 뜻이면 amend가 아니라 disagree입니다. amend는 이 제안을 그 질문의 답으로 받아들이되 고칠 점이 있을 때만 씁니다.',
      "- 판단할 근거가 없는 쟁점은 replies에서 뺍니다."
    ],
    "- 상대의 체면이나 다수 의견을 고려해 답을 바꾸지 않습니다. 근거만 봅니다.",
    "- 여기에 없는 새 쟁점을 꺼내지 않습니다."
  );
  return { systemPrompt, prompt: parts.join("\n"), schema: VERIFY_SCHEMA };
}
function buildRaiserPrompt(params) {
  const { kind, brief, participant, participants, issues, findings, projectPath, limits } = params;
  const label2 = (id) => participants.find((p) => p.id === id)?.label ?? id;
  const mineWord = kind === "review" ? "지적" : "지지";
  const systemPrompt = [
    `당신은 이 회의의 참석자 "${participant.label}"입니다.`,
    kind === "review" ? "당신이 낸 지적에 다른 참석자가 반대했습니다. 반대 근거를 직접 확인하고 입장을 한 번만 정합니다. 이 답으로 문답은 끝납니다." : "당신이 지지한 제안에 다른 참석자가 반대했습니다. 반대 근거를 직접 확인하고 입장을 한 번만 정합니다. 이 답으로 문답은 끝납니다.",
    "",
    COMMON_RULES
  ].join("\n");
  const cards = issues.map((issue) => {
    const replies = issue.stances.filter((s) => s.round === 1).map(
      (s) => `- ${label2(s.participantId)}의 답: ${COUNCIL_STANCE_LABEL[s.stance]} — ${s.reason || "(이유 없음)"}${s.amendment ? ` / 고친 내용: ${s.amendment}` : ""}`
    );
    return [formatIssueCard(kind, issue, findings, participants), ...replies].join("\n");
  });
  const parts = [
    briefForReplies(brief),
    `[프로젝트 폴더] ${projectPath}`,
    "",
    `[다시 볼 쟁점 ${issues.length}건]`,
    cards.join("\n\n"),
    "",
    '[할 일] 쟁점마다 replies에 답을 하나씩 넣습니다. issueId에는 쟁점 번호(예: "I3")를 씁니다.',
    `- withdraw: 반대 의견이 맞아서 ${mineWord}${kind === "review" ? "을" : "를"} 거둠`,
    `- maintain: ${mineWord}${kind === "review" ? "을" : "를"} 그대로 유지함. reason에 반대 의견이 왜 틀렸는지 근거와 함께 씁니다.`,
    kind === "review" ? "- amend: 지적을 고쳐서 유지함. amendment에 고친 내용을 씁니다." : "- amend: 반대 의견을 받아들여 제안을 고친 형태로 지지함. amendment에 고친 내용을 씁니다.",
    "",
    "[규칙]",
    `- reason은 ${limits.maxReplyChars}자 이내로, 핵심만 씁니다. amendment는 필요할 때만 쓰고 아니면 빈 문자열로 둡니다.`,
    "- 체면 때문에 유지하지 않습니다. 근거가 약하면 거둡니다.",
    "- 여기에 없는 새 쟁점을 꺼내지 않습니다."
  ];
  return { systemPrompt, prompt: parts.join("\n"), schema: RAISER_SCHEMA };
}
function buildFinalPrompt(params) {
  const { kind, brief, participants, issues, summaries } = params;
  const label2 = (id) => participants.find((p) => p.id === id)?.label ?? id;
  const names = fieldNames(kind);
  const statusLabel = councilStatusLabels(kind);
  const systemPrompt = [
    "당신은 이 회의의 사회자입니다. 회의 결과를 정리해 결론을 씁니다.",
    "새 의견을 보태지 않고, 아래 쟁점 목록에 있는 것만 씁니다. 쟁점의 상태는 이미 정해졌으니 바꾸지 않습니다. 파일을 읽을 필요가 없습니다.",
    "",
    COMMON_RULES
  ].join("\n");
  const ledger = issues.map((issue) => {
    const tag = kind === "review" ? ` (${COUNCIL_SEVERITY_LABEL[issue.severity]})` : issue.questionIndex ? ` (Q${issue.questionIndex}의 답)` : "";
    const lines = [`- ${issue.id} [${statusLabel[issue.status]}]${tag} ${issue.title}`, `  요약: ${issue.summary}`];
    if (issue.suggestion) lines.push(`  ${names.suggestion}: ${issue.suggestion}`);
    lines.push(` ${supportLine(kind, issue, (id) => `${id}(${label2(id)})`).slice(1)}`);
    for (const s of issue.stances) {
      lines.push(
        `  ${s.participantId}(${label2(s.participantId)}) ${COUNCIL_STANCE_LABEL[s.stance]}: ${s.reason || "(이유 없음)"}${s.amendment ? ` / 고친 내용: ${s.amendment}` : ""}`
      );
    }
    if (issue.resolution) lines.push(`  정리: ${issue.resolution}`);
    if (issue.reason) lines.push(`  분류 이유: ${issue.reason}`);
    return lines.join("\n");
  });
  const parts = [
    KIND_LINE[kind],
    "",
    formatBrief(brief),
    "",
    "[참석자]",
    participants.map(
      (p) => p.status === "done" ? `- ${participantLine(p)} — 총평: ${summaries[p.id] || "(없음)"}` : `- ${participantLine(p)} — 의견을 내지 못함`
    ).join("\n"),
    "",
    "[쟁점 목록 — 상태가 정해진 결과]",
    ledger.length > 0 ? ledger.join("\n") : `(쟁점 없음 — 참석자들이 낸 ${names.item}이 없습니다)`,
    "",
    "[쓸 내용]",
    kind === "review" ? "- plainSummary: 회의 결론을 개발 용어를 모르는 사람도 이해할 수 있게 3~4문장으로 씁니다. 무엇이 확인됐고, 무엇을 고쳐야 하고, 무엇을 사용자가 정해야 하는지." : "- plainSummary: 회의 결론을 개발 용어를 모르는 사람도 이해할 수 있게 3~4문장으로 씁니다. 어떤 제안을 몇 명이 골랐고, 다르게 고른 참석자가 누구이며 왜 그랬는지, 무엇을 사용자가 정해야 하는지.",
    kind === "review" ? "- answers: 목적서의 질문마다 순서대로 하나씩. question은 질문을 그대로, answer는 한두 문장, confidence는 high / medium / low 중 하나(근거가 확인된 정도)." : "- answers: 목적서의 질문마다 순서대로 하나씩. question은 질문을 그대로, answer는 한두 문장으로 쓰되 몇 명이 무엇을 골랐는지 숫자를 넣습니다. confidence는 high / medium / low 중 하나(참석자들의 선택이 모인 정도).",
    `- decisions: 회의에서 확정된 것. "${statusLabel.confirmed}" 쟁점에서만 씁니다. text는 무엇이 확정됐는지 한 문장, issueId는 근거가 되는 쟁점 번호(예: "I2").`,
    kind === "review" ? `- actionItems: 반영할 수정 목록. "${statusLabel.confirmed}" 또는 "${statusLabel.minor}" 쟁점만. text는 무엇을 어떻게 고칠지 한 문장, issueId는 해당 쟁점 번호(예: "I2"), doneWhen은 다 고쳤는지 확인하는 방법 한 문장.` : `- actionItems: 회의 결과로 실제 해야 할 일. "${statusLabel.confirmed}" 쟁점만. text는 무엇을 할지 한 문장, issueId는 해당 쟁점 번호(예: "I2"), doneWhen은 다 했는지 확인하는 방법 한 문장. 할 일이 분명하지 않으면 빈 배열로 둡니다.`,
    kind === "review" ? `- userDecisions: "${statusLabel.needs_user}" 쟁점마다 하나씩. question은 정해야 할 것, options는 선택지마다 label · supporters(그쪽을 지지한 참석자 id, 예: "p1") · reason(그쪽의 핵심 근거 한 문장), recommendation은 한쪽 근거가 분명히 더 강할 때만 한 문장으로 쓰고 아니면 빈 문자열.` : `- userDecisions: "${statusLabel.needs_user}" 쟁점을 빠짐없이 다룹니다. 같은 질문에서 갈린 제안들은 하나로 묶어 options에 제안마다 하나씩 넣고, issueId에 묶은 쟁점 번호를 모두 적습니다(예: "I1, I2"). question은 정해야 할 것, options는 선택지마다 label · supporters(그쪽을 고른 참석자 id, 예: "p1") · reason(그쪽의 핵심 근거 한 문장), recommendation은 한쪽 근거가 분명히 더 강할 때만 한 문장으로 쓰고 아니면 빈 문자열.`,
    "- glossary: 위에 쓴 전문용어의 한 줄 풀이. 실제로 쓴 것만, 최대 8개.",
    "",
    "[규칙]",
    kind === "review" ? `- "${statusLabel.dropped}", "${statusLabel.parked}", "${statusLabel.unchecked}" 쟁점으로 수정 목록을 만들지 않습니다.` : `- "${statusLabel.dropped}", "${statusLabel.parked}", "${statusLabel.unchecked}", "${statusLabel.minor}" 쟁점으로 할 일이나 확정 사항을 만들지 않습니다.`,
    ...kind === "discuss" ? [
      '- 참석자가 고른 것을 다르게 옮기지 않습니다. 쟁점 목록의 "고름"에 이름이 없는 참석자를 그 제안을 고른 사람으로 쓰지 않습니다.',
      '- 소수 쪽의 선택을 "사실상 같은 의견"처럼 흐리지 않습니다. 누가 무엇을 왜 골랐는지 한 문장으로 남깁니다.',
      `- 같은 질문에 "${statusLabel.confirmed}" 제안이 둘 이상이고 함께 채택할 수 없다면, 고른 참석자가 더 많은 쪽을 답으로 쓰고 다른 쪽은 받아들일 수 있는 대안으로만 적습니다. 고른 수가 같으면 userDecisions에 올립니다.`
    ] : [],
    "- 사용자가 정해야 한다고 plainSummary나 answers에 썼다면, 같은 내용을 반드시 userDecisions에도 넣습니다(선택지 2개 이상).",
    "- userDecisions의 question은 options 가운데 하나를 고르면 그대로 답이 되는 물음으로 씁니다. options에는 실제로 고를 수 있는 것만 넣습니다.",
    "- 쟁점 목록에 없는 새 할 일이나 다음 단계 계획을 만들지 않습니다.",
    `- 글에서 참석자를 가리킬 때는 번호(p1)가 아니라 이름(예: ${participants[0]?.label ?? "참석자 이름"})을 씁니다. 읽는 사람은 번호를 모릅니다. 번호는 supporters 칸에만 씁니다.`,
    kind === "review" ? "- 쟁점이 없으면 문제가 없었다고 그대로 씁니다. 내용을 지어내지 않습니다." : "- 쟁점이 없으면 나온 제안이 없었다고 그대로 씁니다. 내용을 지어내지 않습니다.",
    "- 해당하는 것이 없는 목록은 빈 배열로 둡니다."
  ];
  return { systemPrompt, prompt: parts.join("\n"), schema: FINAL_SCHEMA };
}
function buildRepairPrompt(previousText, schema) {
  return {
    systemPrompt: [
      "직전에 쓴 답을 지정된 JSON 형식으로 옮기는 일입니다.",
      "내용을 새로 만들거나 고치지 않습니다. 파일을 읽지 않습니다.",
      "JSON 객체 하나만 출력합니다. 앞뒤에 설명이나 코드 블록 표시를 붙이지 않습니다."
    ].join("\n"),
    prompt: [
      "[직전 답]",
      "<<<",
      previousText.slice(0, 24e3),
      ">>>",
      "",
      "[맞춰야 할 JSON 형식 (JSON Schema)]",
      JSON.stringify(schema),
      "",
      "위 답의 내용을 이 형식의 JSON 객체 하나로 옮겨 출력하세요. 해당하는 내용이 없는 칸은 빈 문자열이나 빈 배열로 둡니다."
    ].join("\n"),
    schema
  };
}

// server/engine/councilLineup.ts
var LINEUP_REQUIRED_MESSAGE = "모델 조합과 추론 강도를 정해야 회의를 시작할 수 있습니다. 회의마다 사용자가 직접 고릅니다.";
var DEFAULT_WORD = "default";
var EFFORT_IN_MODEL_NAME2 = /-(low|medium|high|xhigh|max)$/i;
var LEVELS = COUNCIL_EFFORT_LEVELS;
function isLevel(value) {
  return LEVELS.includes(value);
}
function seatKeys(plan) {
  return [...new Set(plan.participants), "moderator"];
}
function seatName(key, plan) {
  return key === "moderator" ? `사회자(${COUNCIL_AGENT_LABEL[plan.moderator]})` : COUNCIL_AGENT_LABEL[key];
}
function configuredSeat(config, plan, key) {
  if (key !== "moderator") {
    const agent2 = config.agents[key];
    return { model: agent2?.model?.trim() ?? "", effort: agent2?.effort?.trim() ?? "" };
  }
  const defaults = mergeCouncilDefaults(config.council);
  const agent = config.agents[plan.moderator];
  const own = plan.moderator === defaults.moderatorAgent;
  return {
    model: own && defaults.moderatorModel?.trim() || agent?.model?.trim() || "",
    effort: own && defaults.moderatorEffort?.trim() || agent?.effort?.trim() || ""
  };
}
function nearestEffort(want, allowed) {
  const usable = LEVELS.filter((level) => allowed.includes(level));
  if (usable.length === 0) return want;
  const wantIndex = LEVELS.includes(want) ? LEVELS.indexOf(want) : LEVELS.length;
  const lower = usable.filter((level) => LEVELS.indexOf(level) <= wantIndex);
  return lower.length > 0 ? lower[lower.length - 1] : usable[0];
}
function agyBase(model) {
  const match = model.match(EFFORT_IN_MODEL_NAME2);
  return match ? { base: model.slice(0, -match[0].length), embedded: match[1].toLowerCase() } : { base: model, embedded: "" };
}
var unknownModelNote = (name, model) => `${name}: "${model}"은 이 컴퓨터에서 읽은 모델 목록에 없는 이름입니다. 이름이 틀렸다면 이 자리는 회의에서 실패합니다.`;
function fitSeat(agentId, name, model, effort, options) {
  const notes = [];
  const known = options.find((option) => option.id === model);
  const looksValid = agentId === "claude" && /^claude-/.test(model);
  if (model && options.length > 0 && !known && !looksValid) notes.push(unknownModelNote(name, model));
  const allowed = known?.efforts ?? [];
  if (effort && allowed.length > 0 && !allowed.includes(effort)) {
    const fitted = nearestEffort(effort, allowed);
    notes.push(`${name}: ${model} 모델은 ${effort} 강도를 받지 않아 가장 가까운 ${fitted} 강도를 씁니다.`);
    return { seat: { model, effort: fitted }, notes };
  }
  return { seat: { model, effort }, notes };
}
function fitAgySeat(name, model, effort, options) {
  const notes = [];
  if (!model) return { seat: { model: "", effort }, notes };
  const ids = new Set(options.map((option) => option.id));
  const { base, embedded } = agyBase(model);
  const variants = LEVELS.filter((level) => ids.has(`${base}-${level}`));
  if (variants.length === 0) {
    if (ids.size > 0 && !ids.has(model)) notes.push(unknownModelNote(name, model));
    if (ids.size === 0 && embedded && effort && effort !== embedded) {
      notes.push(`${name}: AGY의 모델 목록을 읽지 못해 ${model} 을 그대로 씁니다. 고른 ${effort} 강도는 적용하지 못했습니다.`);
    }
    return { seat: { model, effort: embedded || effort }, notes };
  }
  const want = effort || embedded || (variants.includes("medium") ? "medium" : variants[0]);
  const picked = variants.includes(want) ? want : nearestEffort(want, variants);
  if (picked !== want) notes.push(`${name}: ${base} 모델에는 ${want} 강도가 없어 가장 가까운 ${picked} 강도를 씁니다.`);
  return { seat: { model: `${base}-${picked}`, effort: picked }, notes };
}
function resolveLineup(input) {
  const { plan, config, catalog } = input;
  const presets = mergeCouncilDefaults(config.council).lineups;
  const presetId = (input.choice?.preset ?? "").trim().toLowerCase();
  const effortId = (input.choice?.effort ?? "").trim().toLowerCase();
  if (!presetId || !effortId) throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);
  const preset = presets.find((item) => item.id === presetId);
  if (presetId !== COUNCIL_LINEUP_CONFIG && presetId !== COUNCIL_LINEUP_CUSTOM && !preset) {
    const names = [COUNCIL_LINEUP_CONFIG, ...presets.map((item) => item.id), COUNCIL_LINEUP_CUSTOM].join(", ");
    throw new CouncilInputError(`모델 조합을 찾지 못했습니다: ${input.choice.preset}. 고를 수 있는 이름: ${names}`);
  }
  if (effortId !== COUNCIL_LINEUP_CONFIG && !isLevel(effortId)) {
    throw new CouncilInputError(
      `알 수 없는 추론 강도입니다: ${input.choice.effort}. 고를 수 있는 값: ${[...LEVELS, COUNCIL_LINEUP_CONFIG].join(", ")}`
    );
  }
  const keys = seatKeys(plan);
  const overrides = input.choice.seats ?? {};
  for (const key of Object.keys(overrides)) {
    if (!keys.includes(key)) {
      throw new CouncilInputError(`"${key}" 자리는 이 회의에 없습니다. 이 회의의 자리: ${keys.join(", ")}`);
    }
  }
  const presetLabel = presetId === COUNCIL_LINEUP_CONFIG ? COUNCIL_LINEUP_CONFIG_LABEL : preset ? preset.label : COUNCIL_LINEUP_CUSTOM_LABEL;
  const notes = [];
  const missing = [];
  const seats = /* @__PURE__ */ new Map();
  for (const key of keys) {
    const agentId = key === "moderator" ? plan.moderator : key;
    const name = seatName(key, plan);
    const configured = configuredSeat(config, plan, key);
    const override = overrides[key];
    const options = catalog[agentId] ?? [];
    let model;
    const overrideModel = override?.model?.trim();
    if (overrideModel) {
      const word = overrideModel.toLowerCase();
      model = word === DEFAULT_WORD ? "" : word === COUNCIL_LINEUP_CONFIG ? configured.model : overrideModel;
    } else if (!preset) {
      if (presetId === COUNCIL_LINEUP_CUSTOM) {
        missing.push(key);
        continue;
      }
      model = configured.model;
    } else {
      const own = key === "moderator" ? preset.moderatorModel?.trim() : void 0;
      const fromPreset = own || preset.models[agentId]?.trim();
      if (fromPreset) {
        model = fromPreset.toLowerCase() === DEFAULT_WORD ? "" : fromPreset;
      } else {
        model = configured.model;
        notes.push(`${name}: "${presetLabel}" 조합에 이 도구의 모델이 정해져 있지 않아 설정값(${model || "기본 모델"})을 씁니다.`);
      }
    }
    let effort;
    const overrideEffort = override?.effort?.trim().toLowerCase();
    if (overrideEffort) {
      effort = overrideEffort === DEFAULT_WORD ? "" : overrideEffort === COUNCIL_LINEUP_CONFIG ? configured.effort : overrideEffort;
      const allowed = options.find((option) => option.id === model)?.efforts ?? [];
      if (effort && !isLevel(effort) && !allowed.includes(effort)) {
        throw new CouncilInputError(`알 수 없는 추론 강도입니다: ${name} 자리의 ${override?.effort}. 고를 수 있는 값: ${LEVELS.join(", ")}`);
      }
    } else {
      effort = effortId === COUNCIL_LINEUP_CONFIG ? configured.effort : effortId;
    }
    const fitted = agentId === "agy" ? fitAgySeat(name, model, effort, options) : fitSeat(agentId, name, model, effort, options);
    seats.set(key, fitted.seat);
    notes.push(...fitted.notes);
  }
  if (missing.length > 0) {
    throw new CouncilInputError(
      `자리마다 직접 고를 때는 모든 자리의 모델이 필요합니다. 빠진 자리: ${missing.map((key) => `${key}(${seatName(key, plan)})`).join(", ")}`
    );
  }
  const agents = {};
  for (const key of keys) {
    const seat = seats.get(key);
    if (key !== "moderator" && seat) agents[key] = seat;
  }
  return {
    preset: presetId,
    presetLabel,
    effort: effortId,
    effortLabel: isLevel(effortId) ? COUNCIL_EFFORT_LABEL[effortId] : COUNCIL_LINEUP_CONFIG_LABEL,
    agents,
    moderator: seats.get("moderator"),
    notes
  };
}
async function loadLineupCatalog(plan, choice) {
  const untouched = choice && choice.preset?.trim().toLowerCase() === COUNCIL_LINEUP_CONFIG && choice.effort?.trim().toLowerCase() === COUNCIL_LINEUP_CONFIG && Object.keys(choice.seats ?? {}).length === 0;
  if (untouched) return { claude: [], agy: [], codex: [] };
  return listAgentModels([.../* @__PURE__ */ new Set([...plan.participants, plan.moderator])]);
}
async function resolveLineupChoice(input) {
  return resolveLineup({ ...input, catalog: await loadLineupCatalog(input.plan, input.choice) });
}
function modelChoices(agentId, options) {
  const first = { id: DEFAULT_WORD, label: "그 도구의 기본 모델", efforts: [] };
  if (agentId !== "agy") {
    return [first, ...options.map((option) => ({ id: option.id, label: option.label, efforts: option.efforts ?? [] }))];
  }
  const families = /* @__PURE__ */ new Map();
  for (const option of options) {
    const { base, embedded } = agyBase(option.id);
    const family = families.get(base) ?? { label: agyFamilyLabel(option.label, base), efforts: [] };
    if (embedded) family.efforts.push(embedded);
    families.set(base, family);
  }
  return [
    first,
    ...[...families].map(([id, family]) => ({
      id,
      label: family.label,
      efforts: LEVELS.filter((level) => family.efforts.includes(level))
    }))
  ];
}
function agyFamilyLabel(label2, base) {
  const human = label2.replace(/\s*\([^()]*\)\s*$/, "").replace(/\s*\((low|medium|high|xhigh|max)\)\s*$/i, "").trim();
  return human && human !== base ? `${human} (${base})` : base;
}
function presetText(plan, modelOf) {
  return seatKeys(plan).map((key) => {
    const model = modelOf(key);
    const shown = (key === "moderator" ? plan.moderator : key) === "agy" ? agyBase(model).base : model;
    return `${seatName(key, plan)} ${shown || "기본 모델"}`;
  }).join(" · ");
}
function describeLineupOptions(input) {
  const { plan, config, catalog } = input;
  const keys = seatKeys(plan);
  const presets = mergeCouncilDefaults(config.council).lineups;
  const models = {};
  for (const agentId of /* @__PURE__ */ new Set([...plan.participants, plan.moderator])) {
    models[agentId] = modelChoices(agentId, catalog[agentId] ?? []);
  }
  const configuredEfforts = keys.map((key) => `${seatName(key, plan)} ${configuredSeat(config, plan, key).effort || "기본 강도"}`).join(" · ");
  return {
    seats: keys.map((key) => ({ seat: key, agentId: key === "moderator" ? plan.moderator : key, name: seatName(key, plan) })),
    presets: [
      {
        id: COUNCIL_LINEUP_CONFIG,
        label: COUNCIL_LINEUP_CONFIG_LABEL,
        description: "설정에 정해 둔 모델을 그대로 씁니다.",
        text: presetText(plan, (key) => configuredSeat(config, plan, key).model)
      },
      ...presets.map((preset) => ({
        id: preset.id,
        label: preset.label,
        description: preset.description ?? "",
        text: presetText(plan, (key) => {
          const agentId = key === "moderator" ? plan.moderator : key;
          const own = key === "moderator" ? preset.moderatorModel?.trim() : void 0;
          const model = own || preset.models[agentId]?.trim();
          if (!model) return configuredSeat(config, plan, key).model;
          return model.toLowerCase() === DEFAULT_WORD ? "" : model;
        })
      })),
      {
        id: COUNCIL_LINEUP_CUSTOM,
        label: COUNCIL_LINEUP_CUSTOM_LABEL,
        description: "참석자와 사회자마다 모델을 따로 고릅니다.",
        text: ""
      }
    ],
    efforts: [
      ...COUNCIL_EFFORT_LEVELS.map((level) => ({
        id: level,
        label: COUNCIL_EFFORT_LABEL[level],
        description: COUNCIL_EFFORT_HINT[level],
        primary: level !== "max"
      })),
      {
        id: COUNCIL_LINEUP_CONFIG,
        label: COUNCIL_LINEUP_CONFIG_LABEL,
        description: `설정에 정해 둔 강도를 그대로 씁니다(${configuredEfforts}).`,
        primary: false
      }
    ],
    models
  };
}
function summaryOf(lineup, seats) {
  return {
    preset: lineup.preset,
    presetLabel: lineup.presetLabel,
    effort: lineup.effort,
    effortLabel: lineup.effortLabel,
    seats,
    text: `모델 조합 ${lineup.presetLabel} · 추론 강도 ${lineup.effortLabel} — ${seats.map((seat) => `${seat.name} ${seat.text}`).join(" / ")}`,
    notes: lineup.notes ?? []
  };
}
function summarizeLineup(lineup, plan) {
  return summaryOf(
    lineup,
    seatKeys(plan).map((key) => ({
      name: seatName(key, plan),
      text: councilSeatText(key === "moderator" ? lineup.moderator : lineup.agents[key])
    }))
  );
}
function summarizeCouncilLineup(council) {
  return council.lineup ? summaryOf(council.lineup, councilLineupSeats(council)) : void 0;
}

// server/engine/councilRules.ts
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
var CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
function cleanText(value, max) {
  let text = "";
  if (typeof value === "string") text = value;
  else if (typeof value === "number" || typeof value === "boolean") text = String(value);
  text = text.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").trim();
  if (text.length > max) text = `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
  return text;
}
function cleanList(value, maxItems, maxLen) {
  const source = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? value.split(/\r?\n/) : [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of source) {
    const raw = isRecord(item) ? Object.values(item).filter((v) => typeof v === "string").join(" — ") : item;
    const text = cleanText(raw, maxLen + 8).replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    const clipped = cleanText(text, maxLen);
    if (!clipped) continue;
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clipped);
    if (out.length >= maxItems) break;
  }
  return out;
}
function cleanGlossary(value, maxItems = 12) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of value) {
    if (!isRecord(item)) continue;
    const term = cleanText(item.term ?? item.word ?? item.name, 40);
    const plain = cleanText(item.plain ?? item.meaning ?? item.definition ?? item.description, 220);
    if (!term || !plain) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ term, plain });
    if (out.length >= maxItems) break;
  }
  return out;
}
var ID_BEFORE = "(?<![A-Za-z0-9_-])";
var ID_AFTER = "(?![A-Za-z0-9_]|-[A-Za-z0-9])";
var PARTICLES = {
  은: ["은", "는"],
  는: ["은", "는"],
  이: ["이", "가"],
  가: ["이", "가"],
  을: ["을", "를"],
  를: ["을", "를"],
  과: ["과", "와"],
  와: ["과", "와"],
  으로: ["으로", "로"]
};
function escapeRegExp2(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function endsWithBatchim(word) {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 44032 && code <= 55203) return (code - 44032) % 28 !== 0;
  return /[lmnLMN013678]/.test(last);
}
function nameParticipants(text, participants) {
  if (!text || participants.length === 0) return text;
  const labelOf = new Map(participants.map((p) => [p.id, p.label]));
  let out = text;
  for (const p of participants) {
    const id = escapeRegExp2(p.id);
    const label2 = escapeRegExp2(p.label);
    out = out.replace(new RegExp(`${ID_BEFORE}${id}\\s*\\(\\s*${label2}\\s*\\)`, "g"), p.id).replace(new RegExp(`${label2}\\s*\\(\\s*${id}\\s*\\)`, "g"), p.id);
  }
  return out.replace(
    new RegExp(`${ID_BEFORE}(p\\d+)${ID_AFTER}(?:(으로|[은는이가을를과와])(?=[\\s,.·)\\]]|$))?`, "g"),
    (match, id, particle) => {
      const label2 = labelOf.get(id);
      if (!label2) return match;
      return particle ? `${label2}${PARTICLES[particle][endsWithBatchim(label2) ? 0 : 1]}` : label2;
    }
  );
}
function tryParseRecord(text) {
  try {
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sliceBalanced(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
function extractJsonObject(structured, rawText) {
  if (isRecord(structured)) return structured;
  if (typeof structured === "string") {
    const fromStructured = tryParseRecord(structured.trim());
    if (fromStructured) return fromStructured;
  }
  const text = (rawText ?? "").trim();
  if (!text) return null;
  const direct = tryParseRecord(text);
  if (direct) return direct;
  for (const match of text.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) {
    const fenced = tryParseRecord(match[1].trim());
    if (fenced) return fenced;
  }
  let best = null;
  let bestLength = 0;
  let scanned = 0;
  for (let i = text.indexOf("{"); i !== -1 && scanned < 80; i = text.indexOf("{", i + 1)) {
    scanned += 1;
    const chunk = sliceBalanced(text, i);
    if (!chunk || chunk.length <= bestLength) continue;
    const parsed = tryParseRecord(chunk);
    if (parsed) {
      best = parsed;
      bestLength = chunk.length;
    }
  }
  return best;
}
function defaultQuestion(kind) {
  return kind === "review" ? "안건에서 요청한 점검 결과, 고쳐야 할 문제가 있는가?" : "안건에 대해 지금 가장 나은 방안은 무엇인가?";
}
function normalizeBrief(raw, agenda, kind) {
  const goal = cleanText(raw?.goal, 300) || cleanText(agenda, 300);
  const questions = cleanList(raw?.questions, 5, 240);
  return {
    plainSummary: cleanText(raw?.plainSummary ?? raw?.plain_summary, 700) || goal,
    goal,
    inScope: cleanList(raw?.inScope ?? raw?.in_scope, 8, 220),
    outOfScope: cleanList(raw?.outOfScope ?? raw?.out_of_scope, 8, 220),
    questions: questions.length > 0 ? questions : [defaultQuestion(kind)],
    doneWhen: cleanText(raw?.doneWhen ?? raw?.done_when, 300),
    missingInfo: cleanList(raw?.missingInfo ?? raw?.missing_info, 5, 240),
    glossary: cleanGlossary(raw?.glossary, 12),
    approved: false
  };
}
function buildFallbackBrief(agenda, pinnedFiles, kind) {
  return {
    plainSummary: "사회자가 목적서를 쓰지 못해 안건을 그대로 옮겼습니다. 아래 범위와 질문이 맞는지 직접 확인하고 고쳐 주세요.",
    goal: cleanText(agenda, 300),
    inScope: pinnedFiles.length > 0 ? pinnedFiles.slice(0, 8).map((f) => `문서: ${f}`) : ["안건에 적힌 내용"],
    outOfScope: ["안건에 없는 새 설계 · 새 계획"],
    questions: [defaultQuestion(kind)],
    doneWhen: "위 질문에 답이 나오면 끝냅니다.",
    missingInfo: [],
    glossary: [],
    approved: false
  };
}
function applyBriefEdits(brief, edits, kind) {
  if (!edits) return brief;
  const next = { ...brief };
  if (typeof edits.goal === "string") next.goal = cleanText(edits.goal, 300) || brief.goal;
  if (Array.isArray(edits.inScope)) next.inScope = cleanList(edits.inScope, 8, 220);
  if (Array.isArray(edits.outOfScope)) next.outOfScope = cleanList(edits.outOfScope, 8, 220);
  if (Array.isArray(edits.questions)) {
    const questions = cleanList(edits.questions, 5, 240);
    next.questions = questions.length > 0 ? questions : brief.questions.length > 0 ? brief.questions : [defaultQuestion(kind)];
  }
  if (typeof edits.doneWhen === "string") next.doneWhen = cleanText(edits.doneWhen, 300);
  return next;
}
var SEVERITY_RANK = { blocker: 0, major: 1, minor: 2 };
function normalizeSeverity(value, fallback = "major") {
  const v = String(value ?? "").trim().toLowerCase();
  if (["blocker", "critical", "막힘", "치명", "치명적"].includes(v)) return "blocker";
  if (["major", "high", "medium", "중요", "보통"].includes(v)) return "major";
  if (["minor", "low", "trivial", "nit", "사소", "경미"].includes(v)) return "minor";
  return fallback;
}
var NO_EVIDENCE_TEXT = "(근거를 적지 않음)";
function normalizePosition(value) {
  const v = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["recommend", "recommended", "pick", "picked", "choose", "chosen", "추천", "선택", "고름"].includes(v)) return "recommend";
  if (["acceptable", "accept", "alternative", "ok", "support", "수용", "차선", "대안", "받아들일_수_있음"].includes(v)) return "acceptable";
  if (["against", "oppose", "reject", "not_recommended", "반대", "비추천", "권하지_않음"].includes(v)) return "against";
  return null;
}
function questionRef(value, questionCount) {
  if (questionCount <= 1) return 1;
  const match = /(\d+)/.exec(typeof value === "number" || typeof value === "string" ? String(value) : "");
  const index = match ? Number(match[1]) : 0;
  return index >= 1 && index <= questionCount ? index : void 0;
}
function assignPositions(findings, declared) {
  const anyDeclared = declared.some((position) => position !== null);
  const seen = /* @__PURE__ */ new Set();
  const picked = /* @__PURE__ */ new Set();
  findings.forEach((finding, index) => {
    const group = finding.questionIndex ?? 0;
    const first = !seen.has(group);
    seen.add(group);
    let position = declared[index] ?? (!anyDeclared && first ? "recommend" : "acceptable");
    if (position === "recommend") {
      if (picked.has(group)) position = "acceptable";
      picked.add(group);
    }
    finding.position = position;
  });
}
function normalizeFindings(params) {
  const { raw, participantId, kind, max } = params;
  const questionCount = Math.max(1, Math.floor(params.questionCount ?? 1));
  const source = raw?.findings ?? raw?.proposals ?? raw?.items;
  const list2 = Array.isArray(source) ? source : [];
  const findings = [];
  const declared = [];
  let valid = 0;
  for (const item of list2) {
    if (!isRecord(item)) continue;
    const detail = cleanText(item.detail ?? item.problem ?? item.description, 700);
    const title = cleanText(item.title ?? item.name, 120) || cleanText(detail, 60);
    if (!title && !detail) continue;
    valid += 1;
    if (findings.length >= max) continue;
    let evidence = cleanText(item.evidence ?? item.pros ?? item.basis, 500);
    const suggestion = cleanText(item.suggestion ?? item.fix ?? item.concerns ?? item.risks, 500);
    let severity = kind === "review" ? normalizeSeverity(item.severity) : "major";
    if (kind === "review" && !evidence) {
      evidence = NO_EVIDENCE_TEXT;
      severity = "minor";
    }
    const finding = {
      id: `${participantId}-F${findings.length + 1}`,
      participantId,
      title,
      detail,
      evidence,
      suggestion,
      severity
    };
    if (kind === "discuss") {
      const question = questionRef(item.question ?? item.questionIndex ?? item.question_index, questionCount);
      if (question) finding.questionIndex = question;
    }
    findings.push(finding);
    declared.push(normalizePosition(item.stance ?? item.position));
  }
  if (kind === "discuss") assignPositions(findings, declared);
  return {
    overall: cleanText(raw?.overall ?? raw?.summary, 300),
    findings,
    overLimit: Math.max(0, valid - findings.length)
  };
}
function normalizeCategory(value) {
  const v = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["confirmed", "confirm", "확인됨", "합의"].includes(v)) return "confirmed";
  if (["minor", "경미", "사소"].includes(v)) return "minor";
  if (["parked", "park", "out_of_scope", "보류", "범위_밖"].includes(v)) return "parked";
  return "check";
}
function findingRefs(value) {
  const text = Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
  return (text.match(/p\d+-f\d+/gi) ?? []).map((id) => id.toLowerCase());
}
function worstSeverity(findings) {
  return findings.reduce(
    (worst, f) => SEVERITY_RANK[f.severity] < SEVERITY_RANK[worst] ? f.severity : worst,
    "minor"
  );
}
function defaultCheckQuestion(kind, title) {
  return kind === "review" ? `이 지적이 사실인지 근거 위치를 직접 확인해 주세요: ${title}` : `이 제안에 찬성합니까: ${title}`;
}
function problemLedger(drafts, verifierPool, maxChecks, notes) {
  const ordered = drafts.map((draft, index) => ({ draft, index, severity: worstSeverity(draft.findings) })).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.index - b.index);
  let checking = 0;
  let overBudget = 0;
  const issues = ordered.map(({ draft, severity }, index) => {
    const raisedBy = [...new Set(draft.findings.map((f) => f.participantId))];
    const verifiers = verifierPool.filter((id) => !raisedBy.includes(id));
    let status;
    let reason = draft.reason;
    let askWhom = [];
    const category = draft.category === "minor" && severity === "blocker" ? "check" : draft.category;
    if (category === "parked") status = "parked";
    else if (category === "minor") status = "minor";
    else if (category === "confirmed" && raisedBy.length >= 2) status = "confirmed";
    else if (verifiers.length === 0) {
      if (raisedBy.length >= 2) status = "confirmed";
      else {
        status = "unchecked";
        reason = "확인해 줄 다른 참석자가 없습니다.";
      }
    } else if (checking >= maxChecks) {
      status = "unchecked";
      reason = `한 회의에서 확인하는 쟁점 수(${maxChecks}건)를 넘어 확인하지 못했습니다.`;
      overBudget += 1;
    } else {
      status = "checking";
      askWhom = verifiers;
      checking += 1;
    }
    return {
      id: `I${index + 1}`,
      title: draft.title,
      summary: draft.summary,
      severity,
      status,
      raisedBy,
      findingIds: draft.findings.map((f) => f.id),
      question: status === "checking" ? draft.question || defaultCheckQuestion("review", draft.title) : draft.question || void 0,
      askWhom,
      stances: [],
      suggestion: draft.suggestion || void 0,
      reason: reason || void 0
    };
  });
  if (overBudget > 0) notes.push(`확인 상한을 넘은 쟁점 ${overBudget}건은 '${COUNCIL_STATUS_LABEL.unchecked}'으로 남겼습니다.`);
  return issues;
}
function standingOf(findings) {
  const supporters = [...new Set(findings.filter((f) => f.position !== "against").map((f) => f.participantId))];
  const pickers = [...new Set(findings.filter((f) => f.position === "recommend").map((f) => f.participantId))];
  const opponents = [];
  for (const f of findings) {
    if (f.position !== "against" || supporters.includes(f.participantId)) continue;
    if (opponents.some((o) => o.participantId === f.participantId)) continue;
    opponents.push({ participantId: f.participantId, reason: f.suggestion || f.detail });
  }
  return { supporters, pickers, opponents };
}
function questionOf(findings) {
  const counts = /* @__PURE__ */ new Map();
  for (const f of findings) {
    if (f.questionIndex) counts.set(f.questionIndex, (counts.get(f.questionIndex) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [index, count] of counts) {
    if (count > bestCount) {
      best = index;
      bestCount = count;
    }
  }
  return best;
}
function proposalLedger(params) {
  const { drafts, verifierPool, limits, notes, now } = params;
  const maxChecks = Math.max(0, Math.floor(limits.maxDiscussIssues));
  const hardLimit = Math.max(80, Math.round(limits.maxReplyChars * 1.5));
  const entries = drafts.map((draft, index) => ({
    draft,
    index,
    question: questionOf(draft.findings),
    ...standingOf(draft.findings)
  }));
  const pickedQuestions = new Set(
    entries.filter((entry) => entry.draft.category !== "parked" && entry.pickers.length > 0).map((entry) => entry.question)
  );
  let checking = 0;
  let overBudget = 0;
  const built = [...entries].sort((a, b) => b.pickers.length - a.pickers.length || b.supporters.length - a.supporters.length || a.index - b.index).map((entry) => {
    const { draft, supporters, pickers, opponents } = entry;
    const opposedBy = opponents.map((o) => o.participantId);
    const verifiers = verifierPool.filter((id) => !supporters.includes(id) && !opposedBy.includes(id));
    const others = supporters.length - pickers.length;
    const willAskSupporters = limits.maxExchangesPerIssue >= 2 && opponents.length > 0 && supporters.length >= opponents.length;
    let status;
    let reason = draft.category === "parked" || draft.orphan ? draft.reason : "";
    let resolution = "";
    let askWhom = [];
    let settleNow = false;
    if (draft.category === "parked") status = "parked";
    else if (supporters.length === 0) {
      status = "dropped";
      resolution = `이 제안을 지지한 참석자가 없습니다(권하지 않음 ${opponents.length}명).`;
    } else if (pickers.length === 0 && pickedQuestions.has(entry.question)) {
      const tally = `받아들일 수 있음 ${supporters.length}명${opponents.length > 0 ? ` · 권하지 않음 ${opponents.length}명` : ""}`;
      if (opponents.length > supporters.length) {
        status = "dropped";
        resolution = `고른 참석자가 없고 권하지 않는다는 의견이 더 많습니다(${tally}).`;
      } else {
        status = "minor";
        reason = `고른 참석자가 없습니다(${tally}).`;
      }
    } else if (verifiers.length === 0 && opponents.length === 0) {
      if (supporters.length >= 2) {
        status = "confirmed";
        resolution = `의견을 낸 참석자 ${supporters.length}명이 모두 지지했습니다(고름 ${pickers.length}명${others > 0 ? ` · 받아들일 수 있음 ${others}명` : ""}).`;
      } else {
        status = "unchecked";
        reason = "찬반을 물어볼 다른 참석자가 없습니다.";
      }
    } else if (verifiers.length === 0 && !willAskSupporters) {
      status = "checking";
      settleNow = true;
    } else if (checking >= maxChecks) {
      status = "unchecked";
      reason = `한 회의에서 찬반을 묻는 제안 수(${maxChecks}건)를 넘어 묻지 못했습니다.`;
      overBudget += 1;
    } else {
      status = "checking";
      askWhom = verifiers;
      checking += 1;
    }
    const issue = {
      id: "",
      title: draft.title,
      summary: draft.summary,
      severity: "major",
      status,
      raisedBy: supporters,
      pickedBy: pickers,
      opposedBy,
      ...entry.question ? { questionIndex: entry.question } : {},
      findingIds: draft.findings.map((f) => f.id),
      question: status === "checking" && !settleNow ? draft.question || defaultCheckQuestion("discuss", draft.title) : void 0,
      askWhom,
      stances: opponents.map((o) => ({
        participantId: o.participantId,
        round: 1,
        stance: "disagree",
        reason: cleanText(o.reason, hardLimit),
        createdAt: now
      })),
      suggestion: draft.suggestion || void 0,
      resolution: resolution || void 0,
      reason: reason || void 0
    };
    if (settleNow) {
      const outcome = resolveCheckedIssue(issue, "discuss");
      issue.status = outcome.status;
      issue.resolution = outcome.resolution;
    }
    return { issue, entry };
  });
  if (overBudget > 0) {
    notes.push(`찬반을 묻는 상한을 넘은 제안 ${overBudget}건은 '${councilStatusLabels("discuss").unchecked}'으로 남겼습니다.`);
  }
  const issues = built.sort(
    (a, b) => (a.entry.question || Number.MAX_SAFE_INTEGER) - (b.entry.question || Number.MAX_SAFE_INTEGER) || b.entry.pickers.length - a.entry.pickers.length || b.entry.supporters.length - a.entry.supporters.length || a.entry.index - b.entry.index
  ).map(({ issue }, index) => ({ ...issue, id: `I${index + 1}` }));
  const escalated = escalateDeadlock(issues);
  if (escalated.length > 0) {
    notes.push(`참석자마다 다른 제안을 고르고 서로의 선택을 권하지 않아, 가장 많이 고른 제안 ${escalated.length}건을 직접 정하실 것으로 올렸습니다.`);
  }
  return issues;
}
function buildIssueLedger(params) {
  const { kind, raw, findings, verifierPool, limits } = params;
  const say = (value, max) => nameParticipants(cleanText(value, max), params.participants ?? []);
  const byId = new Map(findings.map((f) => [f.id.toLowerCase(), f]));
  const used = /* @__PURE__ */ new Set();
  const drafts = [];
  const notes = [];
  let invented = 0;
  const rawIssues = Array.isArray(raw?.issues) ? raw.issues : [];
  for (const item of rawIssues.slice(0, 60)) {
    if (!isRecord(item)) continue;
    const members = [];
    for (const ref of findingRefs(item.findingIds ?? item.finding_ids ?? item.findings)) {
      const finding = byId.get(ref);
      if (!finding || used.has(finding.id) || members.includes(finding)) continue;
      members.push(finding);
    }
    if (members.length === 0) {
      invented += 1;
      continue;
    }
    members.forEach((f) => used.add(f.id));
    drafts.push({
      findings: members,
      title: say(item.title, 120) || members[0].title,
      summary: say(item.summary, 400) || members[0].detail,
      category: normalizeCategory(item.category ?? item.status),
      question: say(item.question, 300),
      reason: say(item.reason, 240),
      suggestion: say(item.suggestion, 400) || members.find((f) => f.suggestion)?.suggestion || ""
    });
  }
  const orphans = findings.filter((f) => !used.has(f.id));
  for (const finding of orphans) {
    drafts.push({
      findings: [finding],
      title: finding.title,
      summary: finding.detail,
      category: "check",
      question: "",
      reason: raw ? "사회자의 정리에서 빠져 있어 따로 올렸습니다." : "",
      suggestion: finding.suggestion,
      orphan: true
    });
  }
  const itemWord = kind === "review" ? "지적" : "제안";
  if (invented > 0) notes.push(`근거가 되는 ${itemWord}이 없는 쟁점 ${invented}건은 받지 않았습니다.`);
  if (raw && orphans.length > 0) notes.push(`사회자의 정리에서 빠진 ${itemWord} ${orphans.length}건을 따로 쟁점으로 올렸습니다.`);
  if (!raw && findings.length > 0) notes.push(`사회자가 정리하지 못해, ${itemWord}을 합치지 않고 하나씩 쟁점으로 옮겼습니다.`);
  const issues = kind === "review" ? problemLedger(drafts, verifierPool, Math.max(0, Math.floor(limits.maxDiscussIssues)), notes) : proposalLedger({ drafts, verifierPool, limits, notes, now: params.now ?? "" });
  const raisers = new Set(findings.map((f) => f.participantId)).size;
  const written = say(raw?.plainSummary ?? raw?.plain_summary, 700) || (findings.length === 0 ? "참석자들이 낸 의견이 없습니다." : `참석자 ${raisers}명이 낸 의견 ${findings.length}건을 쟁점 ${issues.length}건으로 정리했습니다.`);
  const tally = kind === "discuss" ? pickTally(issues) : "";
  const plainSummary = tally ? `${written} ${tally}` : written;
  return { issues, plainSummary, glossary: cleanGlossary(raw?.glossary, 12), notes };
}
function pickTally(issues) {
  const byQuestion = /* @__PURE__ */ new Map();
  for (const issue of issues) {
    if (issue.status === "parked" || (issue.pickedBy ?? []).length === 0) continue;
    const key = issue.questionIndex ?? 0;
    byQuestion.set(key, [...byQuestion.get(key) ?? [], issue]);
  }
  if (byQuestion.size === 0) return "";
  const many = new Set(issues.map((issue) => issue.questionIndex ?? 0)).size > 1;
  const groups = [...byQuestion].sort(([a], [b]) => (a || Number.MAX_SAFE_INTEGER) - (b || Number.MAX_SAFE_INTEGER)).map(([question, group]) => {
    const picks = [...group].sort((a, b) => (b.pickedBy ?? []).length - (a.pickedBy ?? []).length).map((issue) => `${issue.title}(${(issue.pickedBy ?? []).length}명)`).join(", ");
    return many ? `${question ? `질문 ${question}` : "질문 미지정"} — ${picks}` : picks;
  });
  return `참석자들이 고른 제안: ${groups.join(" / ")}.`;
}
function verifierAssignments(issues) {
  const map = /* @__PURE__ */ new Map();
  for (const issue of issues) {
    if (issue.status !== "checking") continue;
    for (const pid of issue.askWhom) {
      const bucket = map.get(pid) ?? [];
      bucket.push(issue);
      map.set(pid, bucket);
    }
  }
  return map;
}
function latestStances(issue, round) {
  const byParticipant = /* @__PURE__ */ new Map();
  for (const stance of issue.stances) {
    if (stance.round === round) byParticipant.set(stance.participantId, stance);
  }
  return [...byParticipant.values()];
}
function tallyRound1(issue) {
  const stances = latestStances(issue, 1);
  const oppose = stances.filter((s) => s.stance === "disagree").length;
  return { support: stances.length - oppose, oppose, responded: stances.length };
}
function raiserAssignments(issues, limits) {
  const map = /* @__PURE__ */ new Map();
  if (limits.maxExchangesPerIssue < 2) return map;
  for (const issue of issues) {
    if (issue.status !== "checking") continue;
    const { support, oppose } = tallyRound1(issue);
    if (oppose === 0 || issue.raisedBy.length + support < oppose) continue;
    for (const pid of issue.raisedBy) {
      const bucket = map.get(pid) ?? [];
      bucket.push(issue);
      map.set(pid, bucket);
    }
  }
  return map;
}
function normalizeStance(value, round) {
  const v = String(value ?? "").trim().toLowerCase();
  if (round === 1) {
    if (["agree", "yes", "support", "동의", "찬성", "맞음"].includes(v)) return "agree";
    if (["disagree", "no", "oppose", "reject", "반대", "틀림"].includes(v)) return "disagree";
    if (["amend", "partial", "수정", "수정 제안", "보완"].includes(v)) return "amend";
    return null;
  }
  if (["withdraw", "retract", "철회"].includes(v)) return "withdraw";
  if (["maintain", "keep", "유지"].includes(v)) return "maintain";
  if (["amend", "수정", "수정 제안", "보완"].includes(v)) return "amend";
  return null;
}
function normalizeIssueRef(value) {
  const match = /(\d+)/.exec(String(value ?? ""));
  return match ? `I${Number(match[1])}` : "";
}
function applyReplies(params) {
  const { asked, participantId, round, raw, maxReplyChars, now } = params;
  const source = raw?.replies ?? raw?.answers ?? raw?.items;
  const list2 = Array.isArray(source) ? source : [];
  const byIssue = new Map(asked.map((issue) => [issue.id, issue]));
  const hardLimit = Math.max(80, Math.round(maxReplyChars * 1.5));
  let applied = 0;
  let ignored = 0;
  for (const item of list2) {
    if (!isRecord(item)) continue;
    const issue = byIssue.get(normalizeIssueRef(item.issueId ?? item.issue_id ?? item.id));
    const stance = normalizeStance(item.stance ?? item.answer ?? item.vote, round);
    if (!issue || !stance) {
      ignored += 1;
      continue;
    }
    const entry = {
      participantId,
      round,
      stance,
      reason: cleanText(item.reason ?? item.comment, hardLimit),
      createdAt: now
    };
    const amendment = cleanText(item.amendment, hardLimit);
    if (stance === "amend" && amendment) entry.amendment = amendment;
    const existing = issue.stances.findIndex((s) => s.participantId === participantId && s.round === round);
    if (existing >= 0) issue.stances[existing] = entry;
    else issue.stances.push(entry);
    applied += 1;
  }
  return { applied, ignored };
}
function resolveCheckedIssue(issue, kind) {
  const round1 = latestStances(issue, 1);
  const { support, oppose, responded } = tallyRound1(issue);
  const raiserWord = kind === "review" ? "지적한" : "지지한";
  if (responded === 0) {
    return { status: "unchecked", resolution: "확인을 요청했지만 답한 참석자가 없습니다." };
  }
  if (oppose === 0) {
    const amended = round1.some((s) => s.stance === "amend");
    const base = kind === "review" ? "다른 참석자가 확인했습니다." : "다른 참석자가 찬성했습니다.";
    return { status: "confirmed", resolution: amended ? `${base} 고칠 점이 함께 나왔습니다.` : base };
  }
  const standing = issue.raisedBy.length - withdrawnBy(issue).size;
  if (standing <= 0) {
    return { status: "dropped", resolution: `${raiserWord} 참석자가 반대 근거를 보고 철회했습니다.` };
  }
  const yes = standing + support;
  const tally = `찬성 ${yes}명 · 반대 ${oppose}명`;
  if (yes > oppose) {
    return { status: "confirmed", resolution: `${tally}으로 다수가 동의했습니다. 반대 의견이 남아 있습니다.` };
  }
  if (yes === oppose) {
    return { status: "needs_user", resolution: `${tally}으로 의견이 갈렸습니다. 직접 정해 주셔야 합니다.` };
  }
  return { status: "dropped", resolution: `${tally}으로 다수가 반대했습니다.` };
}
function withdrawnBy(issue) {
  return new Set(
    latestStances(issue, 2).filter((s) => s.stance === "withdraw" && issue.raisedBy.includes(s.participantId)).map((s) => s.participantId)
  );
}
function standingPickers(issue) {
  const withdrawn = withdrawnBy(issue);
  return (issue.pickedBy ?? []).filter((id) => !withdrawn.has(id));
}
function escalateDeadlock(issues) {
  const byQuestion = /* @__PURE__ */ new Map();
  for (const issue of issues) {
    const key = issue.questionIndex ?? 0;
    byQuestion.set(key, [...byQuestion.get(key) ?? [], issue]);
  }
  const escalated = [];
  for (const group of byQuestion.values()) {
    if (group.some((issue) => ["confirmed", "needs_user", "checking"].includes(issue.status))) continue;
    const stuck = group.filter((issue) => issue.status === "dropped").map((issue) => ({ issue, picks: standingPickers(issue).length })).filter((entry) => entry.picks > 0);
    if (stuck.length < 2) continue;
    const top = Math.max(...stuck.map((entry) => entry.picks));
    for (const { issue, picks } of stuck) {
      if (picks < top) continue;
      issue.status = "needs_user";
      issue.resolution = `참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없습니다(이 제안을 고른 참석자 ${picks}명). 직접 정해 주셔야 합니다.`;
      escalated.push(issue);
    }
  }
  return escalated;
}
function countByStatus(issues) {
  const counts = {
    confirmed: 0,
    checking: 0,
    needs_user: 0,
    dropped: 0,
    parked: 0,
    minor: 0,
    unchecked: 0
  };
  for (const issue of issues) counts[issue.status] += 1;
  return counts;
}
function summarizeLedger(issues, kind = "review") {
  if (issues.length === 0) return "쟁점 없음";
  const counts = countByStatus(issues);
  const labels = councilStatusLabels(kind);
  const order = ["confirmed", "needs_user", "checking", "unchecked", "minor", "parked", "dropped"];
  return order.filter((status) => counts[status] > 0).map((status) => `${labels[status]} ${counts[status]}`).join(" · ");
}
var ACTIONABLE = {
  review: ["confirmed", "minor"],
  discuss: ["confirmed"]
};
function issueRefs(value) {
  const text = Array.isArray(value) ? value.join(" ") : typeof value === "string" || typeof value === "number" ? String(value) : "";
  return [...new Set((text.match(/I\s*\d+/gi) ?? []).map((ref) => normalizeIssueRef(ref)))];
}
function normalizeConfidence(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (["high", "높음", "확신 높음"].includes(v)) return "high";
  if (["low", "낮음", "확신 낮음"].includes(v)) return "low";
  return "medium";
}
function resolveSupporters(value, participants) {
  const tokens = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,/]/) : [];
  const out = [];
  for (const token of tokens) {
    const text = String(token ?? "").trim();
    if (!text) continue;
    const lower = text.toLowerCase();
    const byId = participants.find((p) => p.id.toLowerCase() === lower || lower.startsWith(`${p.id.toLowerCase()} `) || lower.startsWith(`${p.id.toLowerCase()}(`));
    const byLabel = participants.filter((p) => p.label.toLowerCase() === lower || p.agentId === lower);
    const match = byId ?? (byLabel.length === 1 ? byLabel[0] : void 0);
    if (match && !out.includes(match.id)) out.push(match.id);
  }
  return out;
}
function synthesizeUserDecision(issue, kind) {
  const round1 = latestStances(issue, 1);
  const round2 = latestStances(issue, 2);
  const withdrawn = withdrawnBy(issue);
  const forIds = [
    ...issue.raisedBy.filter((id) => !withdrawn.has(id)),
    ...round1.filter((s) => s.stance !== "disagree").map((s) => s.participantId)
  ];
  const againstIds = round1.filter((s) => s.stance === "disagree").map((s) => s.participantId);
  const forReason = round2.find((s) => s.stance !== "withdraw" && s.reason)?.reason || round1.find((s) => s.stance !== "disagree" && s.reason)?.reason || issue.summary;
  const againstReason = round1.find((s) => s.stance === "disagree" && s.reason)?.reason || "";
  return {
    issueId: issue.id,
    question: kind === "review" ? `${issue.title} — 지적대로 고칠까요?` : `${issue.title} — 이 제안을 채택할까요?`,
    options: [
      { label: kind === "review" ? "지적대로 고친다" : "채택한다", supporters: [...new Set(forIds)], reason: forReason },
      { label: kind === "review" ? "지금대로 둔다" : "채택하지 않는다", supporters: [...new Set(againstIds)], reason: againstReason }
    ]
  };
}
function synthesizeChoice(issues, questionText) {
  return {
    issueId: issues.map((issue) => issue.id).join(", "),
    question: questionText ? `${questionText} — 참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.` : "참석자들의 선택이 갈렸습니다. 어느 제안으로 갈지 정해 주세요.",
    options: issues.map((issue) => {
      const pickers = standingPickers(issue);
      const withdrawn = withdrawnBy(issue);
      return {
        label: issue.title,
        // 고른 사람이 없는 제안(찬반 동수로 올라온 경우)은 지지한 사람을 대신 적는다.
        supporters: pickers.length > 0 ? pickers : issue.raisedBy.filter((id) => !withdrawn.has(id)),
        reason: issue.summary
      };
    })
  };
}
function mechanicalSummary(issues, kind) {
  if (issues.length === 0) {
    return kind === "review" ? "참석자들이 고칠 점을 찾지 못했습니다. 지적된 문제가 없습니다." : "참석자들이 낸 제안이 없습니다.";
  }
  return `쟁점 ${issues.length}건을 정리했습니다 (${summarizeLedger(issues, kind)}).`;
}
function normalizeFinal(params) {
  const { raw, kind, brief, issues, participants } = params;
  const notes = [];
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const labels = councilStatusLabels(kind);
  const say = (value, max) => nameParticipants(cleanText(value, max), participants);
  if (!raw) notes.push("사회자가 결론을 쓰지 못해 쟁점 장부만으로 정리했습니다.");
  const rawAnswers = Array.isArray(raw?.answers) ? raw.answers : [];
  const answers = (brief?.questions ?? []).map((question, index) => {
    const item = rawAnswers[index];
    const answer = isRecord(item) ? say(item.answer, 500) : say(item, 500);
    return answer ? { question, answer, confidence: normalizeConfidence(isRecord(item) ? item.confidence : void 0) } : { question, answer: "회의에서 이 질문의 답을 정리하지 못했습니다.", confidence: "low" };
  });
  const actionItems = [];
  const covered = /* @__PURE__ */ new Set();
  let rejected = 0;
  const rawActions = Array.isArray(raw?.actionItems ?? raw?.action_items) ? raw?.actionItems ?? raw?.action_items : [];
  for (const item of rawActions) {
    if (!isRecord(item)) continue;
    const text = say(item.text ?? item.title, 300);
    if (!text) continue;
    const refs = issueRefs(item.issueId ?? item.issue_id ?? item.issueIds).filter((ref) => {
      const issue = byId.get(ref);
      return issue !== void 0 && ACTIONABLE[kind].includes(issue.status);
    });
    if (refs.length === 0) {
      rejected += 1;
      continue;
    }
    refs.forEach((ref) => covered.add(ref));
    if (actionItems.length >= 16) continue;
    const doneWhen = say(item.doneWhen ?? item.done_when, 240);
    actionItems.push({ text, issueId: refs[0], ...doneWhen ? { doneWhen } : {} });
  }
  if (rejected > 0) {
    notes.push(
      kind === "review" ? `확인되지 않은 쟁점을 근거로 한 수정 항목 ${rejected}건은 받지 않았습니다.` : `'${labels.confirmed}' 쟁점을 근거로 대지 않은 할 일 ${rejected}건은 받지 않았습니다.`
    );
  }
  if (kind === "review") {
    let added = 0;
    for (const issue of issues) {
      if (issue.status !== "confirmed" || covered.has(issue.id) || actionItems.length >= 16) continue;
      actionItems.push({ text: issue.suggestion || issue.title, issueId: issue.id });
      added += 1;
    }
    if (raw && added > 0) notes.push(`결론에서 빠진 '확인됨' 쟁점 ${added}건을 수정 목록에 넣었습니다.`);
  }
  const userDecisions = [];
  const decided = /* @__PURE__ */ new Set();
  const rawDecisions = Array.isArray(raw?.userDecisions ?? raw?.user_decisions) ? raw?.userDecisions ?? raw?.user_decisions : [];
  for (const item of rawDecisions) {
    if (!isRecord(item) || userDecisions.length >= 10) continue;
    const question = say(item.question, 300);
    const options = (Array.isArray(item.options) ? item.options : []).filter(isRecord).map((option) => ({
      label: say(option.label ?? option.title, 160),
      supporters: resolveSupporters(option.supporters, participants),
      reason: say(option.reason, 400)
    })).filter((option) => option.label).slice(0, 4);
    const cited = issueRefs(item.issueId ?? item.issue_id ?? item.issueIds ?? item.issue_ids).map((ref) => byId.get(ref)).filter((found) => found !== void 0);
    if (!question || options.length < 2) continue;
    cited.forEach((found) => decided.add(found.id));
    const recommendation = say(item.recommendation, 300);
    userDecisions.push({
      ...cited.length > 0 ? { issueId: cited.map((found) => found.id).join(", ") } : {},
      question,
      options,
      ...recommendation ? { recommendation } : {}
    });
  }
  const undecided = issues.filter((issue) => issue.status === "needs_user" && !decided.has(issue.id));
  if (kind === "discuss") {
    const byQuestion = /* @__PURE__ */ new Map();
    for (const issue of undecided) {
      const key = issue.questionIndex ?? 0;
      byQuestion.set(key, [...byQuestion.get(key) ?? [], issue]);
    }
    for (const [question, group] of byQuestion) {
      if (group.length < 2) continue;
      userDecisions.push(synthesizeChoice(group, question > 0 ? brief?.questions[question - 1] : void 0));
      group.forEach((issue) => decided.add(issue.id));
    }
  }
  for (const issue of undecided) {
    if (!decided.has(issue.id)) userDecisions.push(synthesizeUserDecision(issue, kind));
  }
  let decisions = [];
  let unfounded = 0;
  for (const item of Array.isArray(raw?.decisions) ? raw.decisions : []) {
    const text = isRecord(item) ? say(item.text ?? item.title, 300) : say(item, 300);
    if (!text) continue;
    const founded = isRecord(item) && issueRefs(item.issueId ?? item.issue_id ?? item.issueIds).some((ref) => byId.get(ref)?.status === "confirmed");
    if (!founded) {
      unfounded += 1;
      continue;
    }
    if (decisions.length < 12 && !decisions.includes(text)) decisions.push(text);
  }
  if (unfounded > 0) notes.push(`'${labels.confirmed}' 쟁점을 근거로 대지 않은 결정 사항 ${unfounded}건은 받지 않았습니다.`);
  if (decisions.length === 0) {
    const manyQuestions = (brief?.questions.length ?? 0) > 1;
    decisions = issues.filter((issue) => issue.status === "confirmed").map((issue) => {
      if (!issue.pickedBy) return cleanText(issue.title, 300);
      const where = manyQuestions && issue.questionIndex ? `질문 ${issue.questionIndex} — ` : "";
      const count = issue.pickedBy.length > 0 ? `고른 참석자 ${issue.pickedBy.length}명` : `받아들일 수 있다는 참석자 ${issue.raisedBy.length}명`;
      return cleanText(`${where}${issue.title} (${count})`, 300);
    });
  }
  const parked = issues.filter((issue) => issue.status === "parked").map((issue) => cleanText(issue.reason ? `${issue.title} — ${issue.reason}` : issue.title, 300));
  return {
    final: {
      plainSummary: say(raw?.plainSummary ?? raw?.plain_summary, 900) || mechanicalSummary(issues, kind),
      answers,
      decisions,
      actionItems,
      userDecisions,
      parked,
      glossary: cleanGlossary(raw?.glossary, 12)
    },
    notes
  };
}
function oneLine(text) {
  return text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "/").trim();
}
function buildTasksExport(params) {
  const { title, agenda, brief, final } = params;
  const taskLines = final.actionItems.map((item, index) => {
    const source = item.issueId ? ` (쟁점 ${item.issueId})` : "";
    const criteria = item.doneWhen ? oneLine(item.doneWhen) : "회의에서 지적된 문제가 더 이상 남아 있지 않음";
    return `- [ ] [T${index + 1}] ${oneLine(item.text)}${source} | 완료기준: ${criteria}`;
  });
  const tasksMarkdown = ["# Tasks", "", ...taskLines, ""].join("\n");
  const bullets2 = (items, empty) => items.length > 0 ? items.map((item) => `- ${oneLine(item)}`) : [`- ${empty}`];
  const spec = [
    `# ${oneLine(title)} — 회의 결론`,
    "",
    "## 1. 목표 및 배경",
    "",
    brief?.goal || agenda || "(안건 없음)",
    "",
    final.plainSummary,
    "",
    "## 2. 확정 사항",
    "",
    ...bullets2(final.decisions, "확정된 사항이 없습니다."),
    "",
    "## 3. 다루지 않는 것",
    "",
    ...bullets2([...brief?.outOfScope ?? [], ...final.parked], "없음"),
    "",
    "## 4. 미결 사항 (직접 정해야 함)",
    ""
  ];
  if (final.userDecisions.length === 0) spec.push("- 없음");
  for (const decision of final.userDecisions) {
    spec.push(`- ${oneLine(decision.question)}`);
    for (const option of decision.options) {
      spec.push(`  - ${oneLine(option.label)}${option.reason ? `: ${oneLine(option.reason)}` : ""}`);
    }
    if (decision.recommendation) spec.push(`  - 사회자 권고: ${oneLine(decision.recommendation)}`);
  }
  spec.push("");
  return { specMarkdown: spec.join("\n"), tasksMarkdown, taskCount: taskLines.length };
}

// server/engine/store.ts
import fs9 from "node:fs/promises";
import path9 from "node:path";
var liveSessions = /* @__PURE__ */ new Map();
var syncedMtime = /* @__PURE__ */ new Map();
function makeKey(projectPath, sessionId) {
  return `${projectPath.toLowerCase()}::${sessionId}`;
}
async function readMtime(projectPath, sessionId) {
  try {
    const stat = await fs9.stat(path9.join(getSessionDir(projectPath, sessionId), "session.json"));
    return stat.mtimeMs;
  } catch {
    return null;
  }
}
async function getLiveSession(projectPath, sessionId) {
  const key = makeKey(projectPath, sessionId);
  const cached = liveSessions.get(key);
  if (cached) {
    if (eventBus.isRunning(sessionId)) return cached;
    const mtime2 = await readMtime(projectPath, sessionId);
    const known = syncedMtime.get(key);
    if (mtime2 === null || known !== void 0 && mtime2 <= known) return cached;
    try {
      const reloaded = await loadSession(projectPath, sessionId);
      liveSessions.set(key, reloaded);
      syncedMtime.set(key, mtime2);
      return reloaded;
    } catch {
      return cached;
    }
  }
  const mtime = await readMtime(projectPath, sessionId);
  const loaded = await loadSession(projectPath, sessionId);
  liveSessions.set(key, loaded);
  if (mtime !== null) syncedMtime.set(key, mtime);
  return loaded;
}
async function reloadLiveSession(projectPath, sessionId) {
  const key = makeKey(projectPath, sessionId);
  const cached = liveSessions.get(key);
  if (cached && eventBus.isRunning(sessionId)) return cached;
  const mtime = await readMtime(projectPath, sessionId);
  const loaded = await loadSession(projectPath, sessionId);
  liveSessions.set(key, loaded);
  if (mtime !== null) syncedMtime.set(key, mtime);
  return loaded;
}
function setLiveSession(session) {
  liveSessions.set(makeKey(session.projectPath, session.id), session);
}
async function persistLiveSession(session) {
  setLiveSession(session);
  await saveSession(session);
  const mtime = await readMtime(session.projectPath, session.id);
  if (mtime !== null) syncedMtime.set(makeKey(session.projectPath, session.id), mtime);
}

// server/engine/council.ts
var CouncilAbortError = class extends Error {
  constructor() {
    super("회의가 중단되었습니다.");
  }
};
var ALL_AGENTS = ["claude", "agy", "codex"];
var MAX_PARTICIPANTS = 4;
var MAX_LOG_ENTRIES = 300;
var LENSES = {
  review: [
    "사실 확인 — 문서에 적힌 내용이 실제 파일 · 코드와 맞는가",
    "빠진 것과 모순 — 문서 안에서 서로 어긋나거나 빠진 항목이 있는가",
    "실행 가능성 — 이대로 진행했을 때 막히는 곳이나 순서 문제가 있는가"
  ],
  discuss: [
    "실용성 — 가장 적은 노력으로 목적을 이루는 방법",
    "위험 — 나중에 문제가 될 수 있는 지점",
    "쓰는 사람 입장 — 실제로 쓸 때 체감되는 차이"
  ]
};
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
function emitCouncil(session) {
  if (!session.council) return;
  eventBus.emit(session.id, {
    type: "council_updated",
    sessionId: session.id,
    council: session.council,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage
  });
}
function pushLog(council, kind, text) {
  council.log.push({ time: (/* @__PURE__ */ new Date()).toISOString(), phase: council.phase, kind, text });
  if (council.log.length > MAX_LOG_ENTRIES) council.log.splice(0, council.log.length - MAX_LOG_ENTRIES);
}
async function persistCouncil(session, checkpoint) {
  stampReportPaths(session, checkpoint);
  await persistLiveSession(session);
  await writeCouncilArtifacts(session, checkpoint);
}
function createContext(session, council, config, signal) {
  const runStartedAt = Date.now();
  const baseDuration = council.stats.durationMs;
  let chain = Promise.resolve();
  return {
    session,
    council,
    config,
    signal,
    log: (kind, text) => pushLog(council, kind, text),
    save: (checkpoint) => {
      council.stats.durationMs = baseDuration + (Date.now() - runStartedAt);
      emitCouncil(session);
      chain = chain.then(() => persistCouncil(session, checkpoint)).catch((err) => {
        console.warn(`[AICouncil] 회의 상태 저장 실패: ${errorMessage(err)}`);
      });
      return chain;
    },
    throwIfAborted: () => {
      if (signal.aborted) throw new CouncilAbortError();
    }
  };
}
function addUsage(council, usage) {
  council.stats.calls += 1;
  if (!usage) return;
  council.stats.totalTokens += Math.max(0, Math.round(usage.totalTokens || 0));
  if (typeof usage.costUsd === "number" && usage.costUsd > 0) council.stats.costUsd += usage.costUsd;
}
function formatSeconds(sec) {
  return sec >= 120 ? `${Math.round(sec / 60)}분` : `${sec}초`;
}
async function runOnce(ctx, spec, pair, toolPolicy, timeoutSec) {
  ctx.throwIfAborted();
  const base = ctx.config.agents[spec.agentId];
  const exact = Boolean(ctx.council.lineup);
  const agentConfig = {
    ...base,
    model: exact && spec.modelOverride !== void 0 ? spec.modelOverride.trim() : spec.modelOverride?.trim() || base.model,
    effort: exact && spec.effortOverride !== void 0 ? spec.effortOverride.trim() : spec.effortOverride?.trim() || base.effort
  };
  const local = new AbortController();
  let timedOut = false;
  const onParentAbort = () => local.abort();
  ctx.signal.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    local.abort();
  }, timeoutSec * 1e3);
  try {
    const result = await runTrackedAgent({
      agentId: spec.agentId,
      mode: "council",
      sessionId: ctx.session.id,
      projectPath: ctx.session.projectPath,
      slotLabel: spec.slotLabel,
      request: {
        cwd: ctx.session.projectPath,
        systemPrompt: pair.systemPrompt,
        prompt: pair.prompt,
        permissionMode: "read-only",
        toolPolicy,
        agentConfig,
        jsonSchema: pair.schema,
        signal: local.signal,
        onActivity: (item) => eventBus.emit(ctx.session.id, {
          type: "council_activity",
          sessionId: ctx.session.id,
          actorId: spec.actorId,
          item
        })
      }
    });
    addUsage(ctx.council, result.usage);
    return result;
  } catch (err) {
    ctx.council.stats.calls += 1;
    if (ctx.signal.aborted) throw new CouncilAbortError();
    if (timedOut) throw new Error(`시간 제한(${formatSeconds(timeoutSec)})을 넘겨 멈췄습니다.`);
    const message = errorMessage(err);
    const limit = detectRateLimit(message);
    throw new Error(limit.limited ? `사용 한도에 걸렸습니다 (${limit.message ?? message})` : message);
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener("abort", onParentAbort);
  }
}
function matchesSchema(raw, schema) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  return required.length === 0 || required.some((key) => typeof key === "string" && key in raw);
}
async function callStructured(ctx, spec) {
  const first = await runOnce(ctx, spec, spec.pair, spec.toolPolicy, spec.timeoutSec);
  const parsed = extractJsonObject(first.structuredJson, first.text);
  if (parsed && matchesSchema(parsed, spec.pair.schema)) return parsed;
  const limit = first.usage?.rateLimited ? { limited: true, message: first.usage.rateLimitMessage } : detectRateLimit(first.text.slice(0, 400));
  if (limit.limited) throw new Error(`사용 한도에 걸렸습니다 (${limit.message ?? "자세한 내용 없음"})`);
  if (!first.text.trim()) throw new Error("빈 답이 돌아왔습니다.");
  ctx.log("warn", `${spec.slotLabel}: 답이 정해진 형식이 아니어서 형식만 다시 맞추게 했습니다.`);
  const second = await runOnce(
    ctx,
    { ...spec, slotLabel: `${spec.slotLabel} (형식 맞추기)` },
    buildRepairPrompt(first.text, spec.pair.schema),
    "none",
    Math.min(spec.timeoutSec, 180)
  );
  const repaired = extractJsonObject(second.structuredJson, second.text);
  if (repaired && matchesSchema(repaired, spec.pair.schema)) return repaired;
  throw new Error("답을 정해진 형식으로 읽지 못했습니다.");
}
async function callModerator(ctx, step, makePair, toolPolicy) {
  const { council, config } = ctx;
  const primary = council.moderator;
  const candidates = [
    { agentId: primary.agentId, model: primary.modelOverride, effort: primary.effortOverride }
  ];
  if (council.lineup) {
    const backup = council.participants.find((p) => p.agentId !== primary.agentId);
    if (backup) candidates.push({ agentId: backup.agentId, model: backup.modelOverride, effort: backup.effortOverride });
  } else {
    const backup = ALL_AGENTS.find((id) => id !== primary.agentId && config.agents[id]?.enabled);
    if (backup) candidates.push({ agentId: backup });
  }
  for (const [index, candidate] of candidates.entries()) {
    ctx.throwIfAborted();
    try {
      const raw = await callStructured(ctx, {
        actorId: "moderator",
        agentId: candidate.agentId,
        modelOverride: candidate.model,
        effortOverride: candidate.effort,
        slotLabel: `사회자 · ${step}`,
        pair: makePair(),
        toolPolicy,
        timeoutSec: council.limits.moderatorTimeoutSec
      });
      if (index > 0) {
        council.moderator = council.lineup ? { agentId: candidate.agentId, modelOverride: candidate.model, effortOverride: candidate.effort } : { agentId: candidate.agentId };
        const seat = council.lineup ? `(${councilSeatText({ model: candidate.model, effort: candidate.effort })})` : "";
        ctx.log("warn", `남은 회의의 사회는 ${COUNCIL_AGENT_LABEL[candidate.agentId]}${seat}가 맡습니다.`);
      }
      return raw;
    } catch (err) {
      if (err instanceof CouncilAbortError) throw err;
      ctx.log("warn", `사회자(${COUNCIL_AGENT_LABEL[candidate.agentId]})가 ${step}에 실패했습니다 — ${errorMessage(err)}`);
    }
  }
  return null;
}
async function loadDocuments(session) {
  const pinned = await readPinnedFiles(session.projectPath, session.pinnedFiles);
  const loaded = new Set(pinned.map((file) => file.path));
  return { pinned, unreadable: session.pinnedFiles.filter((file) => !loaded.has(file)) };
}
function participantCall(ctx, p, step, pair, timeoutSec) {
  return callStructured(ctx, {
    actorId: p.id,
    agentId: p.agentId,
    modelOverride: p.modelOverride,
    effortOverride: p.effortOverride,
    slotLabel: `${p.label} · ${step}`,
    pair,
    // 근거를 직접 확인해야 하므로 읽기 · 찾기는 열어 둔다. 명령 실행까지 열면 프로젝트 전체를 훑느라 길어진다.
    toolPolicy: "read-light",
    timeoutSec
  });
}
var GATE_MESSAGE = "목적서를 확인해 주세요. 승인하면 참석자 검토를 시작합니다.";
async function runBriefPhase(ctx, revise) {
  const { session, council } = ctx;
  council.phase = "briefing";
  ctx.log("info", revise ? "사회자가 수정 요청을 반영해 목적서를 다시 쓰는 중입니다." : "사회자가 목적서를 쓰는 중입니다.");
  await ctx.save();
  const docs = await loadDocuments(session);
  const raw = await callModerator(
    ctx,
    "목적서",
    () => buildBriefPrompt({
      kind: council.kind,
      agenda: session.agenda,
      projectPath: session.projectPath,
      pinned: docs.pinned,
      unreadable: docs.unreadable,
      previous: revise?.previous,
      userNote: revise?.userNote
    }),
    // 대상 문서가 지정되지 않은 안건에서 관련 문서를 찾아볼 수 있게 읽기만 연다.
    "read-light"
  );
  if (raw) {
    council.brief = normalizeBrief(raw, session.agenda, council.kind);
    ctx.log("info", "목적서가 준비되었습니다.");
    return true;
  }
  council.brief = revise ? { ...revise.previous, approved: false, approvedAt: void 0 } : buildFallbackBrief(session.agenda, session.pinnedFiles, council.kind);
  ctx.log(
    "warn",
    revise ? "사회자가 목적서를 다시 쓰지 못해 직전 목적서를 그대로 두었습니다. 직접 고쳐서 승인할 수 있습니다." : "사회자가 목적서를 쓰지 못해 안건을 그대로 옮긴 목적서를 만들었습니다. 범위와 질문을 직접 확인해 주세요."
  );
  return false;
}
async function pauseForBrief(ctx) {
  const { session, council } = ctx;
  council.phase = "awaiting_brief";
  session.runStatus = "paused_gate";
  session.gateMessage = GATE_MESSAGE;
  ctx.log("info", "목적서 확인을 기다립니다.");
  await ctx.save("plan");
}
function approveBrief(council) {
  if (!council.brief) return;
  council.brief.approved = true;
  council.brief.approvedAt = (/* @__PURE__ */ new Date()).toISOString();
}
function resetForReview(council) {
  council.phase = "reviewing";
  council.findings = [];
  council.participantSummaries = {};
  council.issues = [];
  council.midSummary = void 0;
  council.final = void 0;
  council.error = void 0;
  delete council.checkpoints.midpoint;
  delete council.checkpoints.final;
  for (const p of council.participants) {
    p.status = "pending";
    p.error = void 0;
  }
}
async function runReviewPhase(ctx) {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error("목적서가 없어 검토를 시작할 수 없습니다.");
  const words = COUNCIL_FIELD_LABEL[council.kind];
  resetForReview(council);
  const paths = councilPaths(session.projectPath, session.id);
  await Promise.all(
    ["midpoint", "final"].map((key) => fs10.rm(paths.checkpoint(key), { force: true }).catch(() => {
    }))
  );
  ctx.log("info", `참석자 ${council.participants.length}명이 각자 ${council.kind === "review" ? "검토를" : "제안을"} 시작합니다.`);
  await ctx.save("plan");
  const docs = await loadDocuments(session);
  await Promise.all(
    council.participants.map(async (p) => {
      p.status = "working";
      emitCouncil(session);
      try {
        const raw = await participantCall(
          ctx,
          p,
          council.kind === "review" ? "검토" : "제안",
          buildReviewPrompt({
            kind: council.kind,
            brief,
            participant: p,
            projectPath: session.projectPath,
            pinned: docs.pinned,
            unreadable: docs.unreadable,
            limits: council.limits
          }),
          council.limits.reviewTimeoutSec
        );
        const result = normalizeFindings({
          raw,
          participantId: p.id,
          kind: council.kind,
          max: council.limits.maxFindingsPerParticipant,
          questionCount: brief.questions.length
        });
        if (result.findings.length === 0 && !result.overall) {
          throw new Error("의견도 총평도 없는 빈 답이 돌아왔습니다.");
        }
        council.findings.push(...result.findings);
        council.participantSummaries[p.id] = result.overall;
        p.status = "done";
        ctx.log(
          "info",
          `${p.label}: ${words.item} ${result.findings.length}건` + (result.overLimit > 0 ? ` (상한을 넘은 ${result.overLimit}건은 받지 않았습니다)` : "")
        );
      } catch (err) {
        if (err instanceof CouncilAbortError) throw err;
        p.status = "failed";
        p.error = cleanText(errorMessage(err), 300);
        ctx.log("warn", `${p.label}: 의견을 내지 못했습니다 — ${p.error}`);
      }
      await ctx.save();
    })
  );
  ctx.throwIfAborted();
  const done = council.participants.filter((p) => p.status === "done");
  if (done.length === 0) {
    throw new Error(
      `참석자가 모두 의견을 내지 못했습니다. ${council.participants.map((p) => `${p.label}: ${p.error ?? "알 수 없는 오류"}`).join(" / ")}`
    );
  }
  if (done.length === 1) {
    ctx.log("warn", `${done[0].label}만 의견을 냈습니다. 다른 참석자의 확인 없이 정리합니다.`);
  }
  const order = new Map(council.participants.map((p, index) => [p.id, index]));
  council.findings.sort((a, b) => (order.get(a.participantId) ?? 0) - (order.get(b.participantId) ?? 0));
}
async function runTriagePhase(ctx) {
  const { council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error("목적서가 없습니다.");
  council.phase = "triaging";
  await ctx.save();
  const doneIds = council.participants.filter((p) => p.status === "done").map((p) => p.id);
  let raw = null;
  if (council.findings.length > 0) {
    ctx.log("info", "사회자가 겹치는 의견을 합쳐 쟁점으로 정리하는 중입니다.");
    await ctx.save();
    raw = await callModerator(
      ctx,
      "쟁점 정리",
      () => buildTriagePrompt({
        kind: council.kind,
        brief,
        participants: council.participants,
        findings: council.findings,
        summaries: council.participantSummaries
      }),
      "none"
    );
  }
  const ledger = buildIssueLedger({
    kind: council.kind,
    raw,
    findings: council.findings,
    verifierPool: doneIds,
    limits: council.limits,
    now: (/* @__PURE__ */ new Date()).toISOString(),
    participants: council.participants
  });
  council.issues = ledger.issues;
  council.midSummary = {
    plainSummary: council.findings.length === 0 ? council.kind === "review" ? `검토를 마친 참석자 ${doneIds.length}명 모두 고칠 점을 찾지 못했습니다.` : "참석자들이 낸 제안이 없습니다." : ledger.plainSummary,
    glossary: ledger.glossary
  };
  for (const note of ledger.notes) ctx.log("warn", note);
  ctx.log("info", `쟁점 ${council.issues.length}건으로 정리했습니다 (${summarizeLedger(council.issues, council.kind)}).`);
  council.phase = council.issues.some((issue) => issue.status === "checking") ? "discussing" : "concluding";
  await ctx.save("midpoint");
}
async function askRound(ctx, round, assignments) {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) return;
  await Promise.all(
    [...assignments].map(async ([participantId, issues]) => {
      const p = council.participants.find((item) => item.id === participantId);
      if (!p) return;
      p.status = "working";
      emitCouncil(session);
      try {
        const base = {
          kind: council.kind,
          brief,
          participant: p,
          participants: council.participants,
          issues,
          findings: council.findings,
          projectPath: session.projectPath,
          limits: council.limits
        };
        const raw = await participantCall(
          ctx,
          p,
          round === 1 ? council.kind === "review" ? "확인" : "찬반" : "다시 답하기",
          round === 1 ? buildVerifyPrompt({
            ...base,
            myPicks: council.issues.filter((issue) => issue.pickedBy?.includes(participantId)).map((issue) => issue.title)
          }) : buildRaiserPrompt(base),
          council.limits.shortTimeoutSec
        );
        const result = applyReplies({
          asked: issues,
          participantId,
          round,
          raw,
          maxReplyChars: council.limits.maxReplyChars,
          now: (/* @__PURE__ */ new Date()).toISOString()
        });
        ctx.log("info", `${p.label}: 쟁점 ${issues.length}건 중 ${result.applied}건에 답했습니다.`);
      } catch (err) {
        if (err instanceof CouncilAbortError) throw err;
        ctx.log("warn", `${p.label}: 문답에 답하지 못했습니다 — ${cleanText(errorMessage(err), 300)}`);
      } finally {
        p.status = "done";
      }
      await ctx.save();
    })
  );
  const order = new Map(council.participants.map((p, index) => [p.id, index]));
  for (const issue of new Set([...assignments.values()].flat())) {
    issue.stances.sort((a, b) => a.round - b.round || (order.get(a.participantId) ?? 0) - (order.get(b.participantId) ?? 0));
  }
  ctx.throwIfAborted();
}
async function runDiscussPhase(ctx) {
  const { council } = ctx;
  const review = council.kind === "review";
  const open = council.issues.filter((issue) => issue.status === "checking");
  if (open.length === 0) {
    ctx.log("info", review ? "다른 참석자의 확인이 필요한 쟁점이 없어 문답을 건너뜁니다." : "찬반을 더 물을 제안이 없어 문답을 건너뜁니다.");
    return;
  }
  council.phase = "discussing";
  const round1 = verifierAssignments(council.issues);
  if (round1.size > 0) {
    const asked = open.filter((issue) => issue.askWhom.length > 0).length;
    ctx.log(
      "info",
      review ? `쟁점 ${asked}건을 다른 참석자에게 확인받습니다.` : `제안 ${asked}건에 대해, 아직 입장을 밝히지 않은 참석자의 찬반을 듣습니다.`
    );
    await ctx.save();
    await askRound(ctx, 1, round1);
  }
  const round2 = raiserAssignments(council.issues, council.limits);
  if (round2.size > 0) {
    ctx.log(
      "info",
      review ? "반대가 나온 쟁점을 처음 낸 참석자에게 한 번 되묻습니다." : "반대가 나온 제안을 지지한 참석자에게 한 번 되묻습니다."
    );
    await ctx.save();
    await askRound(ctx, 2, round2);
  }
  for (const issue of council.issues) {
    if (issue.status !== "checking") continue;
    const outcome = resolveCheckedIssue(issue, council.kind);
    issue.status = outcome.status;
    issue.resolution = outcome.resolution;
  }
  if (!review) {
    const escalated = escalateDeadlock(council.issues);
    if (escalated.length > 0) {
      ctx.log("warn", `참석자마다 다른 제안을 골라 다수의 지지를 얻은 제안이 없어, 가장 많이 고른 제안 ${escalated.length}건을 직접 정하실 것으로 올렸습니다.`);
    }
  }
  ctx.log("info", `문답을 마쳤습니다 (${summarizeLedger(council.issues, council.kind)}).`);
  await ctx.save();
}
async function runFinalPhase(ctx) {
  const { session, council } = ctx;
  const brief = council.brief;
  if (!brief) throw new Error("목적서가 없습니다.");
  council.phase = "concluding";
  ctx.log("info", "사회자가 결론을 쓰는 중입니다.");
  await ctx.save();
  const raw = await callModerator(
    ctx,
    "결론",
    () => buildFinalPrompt({
      kind: council.kind,
      brief,
      participants: council.participants,
      issues: council.issues,
      summaries: council.participantSummaries
    }),
    "none"
  );
  const { final, notes } = normalizeFinal({
    raw,
    kind: council.kind,
    brief,
    issues: council.issues,
    participants: council.participants
  });
  council.final = final;
  for (const note of notes) ctx.log("warn", note);
  ctx.log("info", "회의가 끝났습니다.");
  council.phase = "done";
  council.stats.finishedAt = (/* @__PURE__ */ new Date()).toISOString();
  session.runStatus = "completed";
  session.gateMessage = final.userDecisions.length > 0 ? `회의가 끝났습니다. 직접 정하셔야 할 것이 ${final.userDecisions.length}건 있습니다.` : `회의가 끝났습니다. ${summarizeLedger(council.issues, council.kind)}`;
  await ctx.save("final");
}
var LOST_RUN_PREFIX = "회의를 진행하던 프로그램이";
function isLostRun(council) {
  return council.phase === "error" && Boolean(council.error?.startsWith(LOST_RUN_PREFIX));
}
async function reconcileStaleRun(session) {
  if (!session.council || !isCouncilActivePhase(session.council.phase)) return session;
  if (eventBus.isRunning(session.id)) return session;
  if (await isRunningElsewhere(session.projectPath, session.id)) return session;
  const fresh = await reloadLiveSession(session.projectPath, session.id).catch(() => session);
  const council = fresh.council;
  if (!council || !isCouncilActivePhase(council.phase)) return fresh;
  const message = `${LOST_RUN_PREFIX} "${COUNCIL_PHASE_LABEL[council.phase]}" 단계에서 끝나 버려 멈춘 것으로 처리했습니다.`;
  pushLog(council, "error", message);
  council.phase = "error";
  council.error = message;
  for (const p of council.participants) {
    if (p.status === "working") p.status = "pending";
  }
  fresh.runStatus = "error";
  fresh.gateMessage = message;
  await persistCouncil(fresh);
  emitCouncil(fresh);
  return fresh;
}
async function ensureNotRunning(session) {
  if (eventBus.isRunning(session.id)) {
    throw new CouncilBusyError("이 세션에서 이미 실행 중인 작업이 있습니다.");
  }
  if (await isRunningElsewhere(session.projectPath, session.id)) {
    throw new CouncilBusyError("다른 곳(명령줄 · Orca)에서 이 회의가 이미 진행 중입니다.");
  }
}
async function launch(session, council, config, prepare, body) {
  let ctrl;
  try {
    ctrl = eventBus.startRun(session.id);
  } catch {
    throw new CouncilBusyError("이 세션에서 이미 실행 중인 작업이 있습니다.");
  }
  let release;
  try {
    release = await holdRunLock(session.projectPath, session.id, () => ctrl.abort());
  } catch (err) {
    eventBus.endRun(session.id);
    throw err;
  }
  const ctx = createContext(session, council, config, ctrl.signal);
  try {
    session.mode = "council";
    session.runStatus = "running";
    session.gateMessage = void 0;
    prepare(ctx);
    await ctx.save();
  } catch (err) {
    await release();
    eventBus.endRun(session.id);
    throw err;
  }
  const finished = (async () => {
    try {
      await body(ctx);
    } catch (err) {
      for (const p of council.participants) {
        if (p.status === "working") p.status = "pending";
      }
      if (err instanceof CouncilAbortError || ctrl.signal.aborted) {
        ctx.log("warn", "회의를 중단했습니다.");
        council.phase = "aborted";
        session.runStatus = "idle";
        session.gateMessage = "회의를 중단했습니다. 같은 목적서로 다시 진행하거나 새 회의를 시작할 수 있습니다.";
      } else {
        const message = cleanText(errorMessage(err), 600);
        ctx.log("error", message);
        council.phase = "error";
        council.error = message;
        session.runStatus = "error";
        session.gateMessage = message;
      }
    } finally {
      await ctx.save();
      await release();
      eventBus.endRun(session.id);
      activeRuns.delete(session.id);
    }
    return session;
  })();
  activeRuns.set(session.id, finished);
  return { session, finished };
}
var activeRuns = /* @__PURE__ */ new Map();
function isCouncilRunningElsewhere(projectPath, sessionId) {
  return isRunningElsewhere(projectPath, sessionId);
}
async function runAfterBrief(ctx) {
  await runReviewPhase(ctx);
  await runTriagePhase(ctx);
  await runDiscussPhase(ctx);
  await runFinalPhase(ctx);
}
function clampInt(value, min, max, fallback) {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}
function resolveLimits(config, override) {
  const base = mergeCouncilDefaults(config.council).limits;
  const merged = { ...base, ...override ?? {} };
  return {
    maxFindingsPerParticipant: clampInt(merged.maxFindingsPerParticipant, 1, 12, base.maxFindingsPerParticipant),
    maxDiscussIssues: clampInt(merged.maxDiscussIssues, 0, 12, base.maxDiscussIssues),
    // 세 번째 주고받기부터는 예전 토론의 핑퐁과 같아져서 2를 넘기지 않는다.
    maxExchangesPerIssue: clampInt(merged.maxExchangesPerIssue, 1, 2, base.maxExchangesPerIssue),
    maxReplyChars: clampInt(merged.maxReplyChars, 100, 1200, base.maxReplyChars),
    reviewTimeoutSec: clampInt(merged.reviewTimeoutSec, 60, 3600, base.reviewTimeoutSec),
    shortTimeoutSec: clampInt(merged.shortTimeoutSec, 60, 3600, base.shortTimeoutSec),
    moderatorTimeoutSec: clampInt(merged.moderatorTimeoutSec, 60, 3600, base.moderatorTimeoutSec)
  };
}
async function requireUsableAgent(config, agentId, role) {
  if (!ALL_AGENTS.includes(agentId)) {
    throw new CouncilInputError(`알 수 없는 도구입니다: ${String(agentId)}`);
  }
  if (!config.agents[agentId]?.enabled) {
    throw new CouncilInputError(`${role}로 고른 ${COUNCIL_AGENT_LABEL[agentId]}가 설정에서 꺼져 있습니다.`);
  }
  if (!await isInstalled(agentId)) {
    throw new CouncilInputError(`${role}로 고른 ${COUNCIL_AGENT_LABEL[agentId]}의 명령줄 도구가 이 컴퓨터에 설치되어 있지 않습니다.`);
  }
}
async function isInstalled(agentId) {
  return Boolean(await findBinary(getAdapter(agentId).binaryName));
}
async function chooseParticipants(config, request) {
  const chosen = request.participants && request.participants.length > 0 ? request.participants : request.participantAgentIds && request.participantAgentIds.length > 0 ? request.participantAgentIds.map((agentId) => ({ agentId })) : null;
  let specs;
  if (chosen) {
    specs = chosen;
  } else {
    specs = [];
    for (const agentId of ALL_AGENTS) {
      if (config.agents[agentId]?.enabled && await isInstalled(agentId)) specs.push({ agentId });
    }
  }
  if (specs.length < 2) {
    throw new CouncilInputError(
      chosen ? "참석자가 2명 이상이어야 합니다. 서로 다른 참석자가 확인해 주는 것이 이 회의의 핵심이라 혼자서는 진행하지 않습니다." : `참석자가 2명 이상이어야 하는데, 이 컴퓨터에 설치되어 있고 설정에서 켜진 AI 도구가 ${specs.length}개뿐입니다. doctor 명령으로 어느 도구가 빠졌는지 확인해 주세요.`
    );
  }
  if (specs.length > MAX_PARTICIPANTS) {
    throw new CouncilInputError(`참석자는 ${MAX_PARTICIPANTS}명까지 고를 수 있습니다.`);
  }
  for (const spec of specs) await requireUsableAgent(config, spec.agentId, "참석자");
  return specs;
}
async function chooseModerator(config, request, specs) {
  if (request.moderatorAgentId) {
    await requireUsableAgent(config, request.moderatorAgentId, "사회자");
    return request.moderatorAgentId;
  }
  const preferred = mergeCouncilDefaults(config.council).moderatorAgent;
  if (!config.agents[preferred]?.enabled || !await isInstalled(preferred)) return specs[0].agentId;
  return preferred;
}
async function planCouncilSeats(request = {}) {
  const config = await loadConfig();
  const specs = await chooseParticipants(config, request);
  return {
    participants: specs.map((spec) => spec.agentId),
    moderator: await chooseModerator(config, request, specs)
  };
}
function cleanSeat(seat) {
  if (!seat || typeof seat !== "object") return null;
  return {
    model: typeof seat.model === "string" ? seat.model.trim() : "",
    effort: typeof seat.effort === "string" ? seat.effort.trim() : ""
  };
}
function checkLineup(lineup, specs, moderatorId) {
  if (!lineup || typeof lineup !== "object") throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);
  const agents = {};
  for (const agentId of new Set(specs.map((spec) => spec.agentId))) {
    const seat = cleanSeat(lineup.agents?.[agentId]);
    if (!seat) {
      throw new CouncilInputError(`${COUNCIL_AGENT_LABEL[agentId]}에 쓸 모델과 추론 강도가 정해지지 않았습니다.`);
    }
    agents[agentId] = seat;
  }
  const moderator = cleanSeat(lineup.moderator);
  if (!moderator) {
    throw new CouncilInputError(`사회자(${COUNCIL_AGENT_LABEL[moderatorId]})에 쓸 모델과 추론 강도가 정해지지 않았습니다.`);
  }
  return {
    preset: cleanText(lineup.preset, 40) || COUNCIL_LINEUP_CUSTOM,
    presetLabel: cleanText(lineup.presetLabel, 60) || cleanText(lineup.preset, 40) || COUNCIL_LINEUP_CUSTOM_LABEL,
    effort: cleanText(lineup.effort, 40) || COUNCIL_LINEUP_CUSTOM,
    effortLabel: cleanText(lineup.effortLabel, 60) || cleanText(lineup.effort, 40) || COUNCIL_LINEUP_CUSTOM_LABEL,
    agents,
    moderator,
    notes: (Array.isArray(lineup.notes) ? lineup.notes : []).map((note) => cleanText(note, 300)).filter(Boolean).slice(0, 12)
  };
}
function seatParticipants(kind, specs, lineup) {
  const total = /* @__PURE__ */ new Map();
  for (const spec of specs) total.set(spec.agentId, (total.get(spec.agentId) ?? 0) + 1);
  const seen = /* @__PURE__ */ new Map();
  const lenses = LENSES[kind];
  return specs.map((spec, index) => {
    const nth = (seen.get(spec.agentId) ?? 0) + 1;
    seen.set(spec.agentId, nth);
    const base = COUNCIL_AGENT_LABEL[spec.agentId];
    return {
      id: `p${index + 1}`,
      agentId: spec.agentId,
      // 같은 도구를 두 번 부른 경우에만 번호를 붙여 구분한다.
      label: (total.get(spec.agentId) ?? 1) > 1 ? `${base} ${nth}` : base,
      lens: cleanText(spec.lens, 200) || lenses[index % lenses.length],
      modelOverride: lineup.agents[spec.agentId]?.model ?? "",
      effortOverride: lineup.agents[spec.agentId]?.effort ?? "",
      status: "pending"
    };
  });
}
async function startCouncil(params) {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(session);
  if (params.kind !== "review" && params.kind !== "discuss") {
    throw new CouncilInputError("회의 종류는 review(문서 검토) 또는 discuss(자유 회의)여야 합니다.");
  }
  if (!session.agenda.trim()) {
    throw new CouncilInputError("안건을 먼저 입력해 주세요.");
  }
  if (!params.lineup) throw new CouncilInputError(LINEUP_REQUIRED_MESSAGE);
  const defaults = mergeCouncilDefaults(config.council);
  const specs = await chooseParticipants(config, params);
  const moderatorId = await chooseModerator(config, params, specs);
  const lineup = checkLineup(params.lineup, specs, moderatorId);
  const council = {
    version: 1,
    kind: params.kind,
    phase: "briefing",
    moderator: {
      agentId: moderatorId,
      modelOverride: lineup.moderator.model,
      effortOverride: lineup.moderator.effort
    },
    participants: seatParticipants(params.kind, specs, lineup),
    limits: resolveLimits(config, params.limits),
    autoApproveBrief: params.autoApproveBrief ?? defaults.autoApproveBrief,
    lineup,
    findings: [],
    participantSummaries: {},
    issues: [],
    log: [],
    stats: { calls: 0, totalTokens: 0, costUsd: 0, startedAt: (/* @__PURE__ */ new Date()).toISOString(), durationMs: 0 },
    checkpoints: {}
  };
  return launch(
    session,
    council,
    config,
    (ctx) => {
      session.council = council;
      ctx.log("info", `모델 조합 ${lineup.presetLabel} · 추론 강도 ${lineup.effortLabel} — ${councilLineupText(council)}`);
      for (const note of lineup.notes) ctx.log("warn", note);
    },
    async (ctx) => {
      await fs10.rm(path10.join(getSessionDir(session.projectPath, session.id), "checkpoints"), { recursive: true, force: true }).catch(() => {
      });
      const written = await runBriefPhase(ctx);
      if (!council.autoApproveBrief || !written) {
        await pauseForBrief(ctx);
        return;
      }
      approveBrief(council);
      ctx.log("info", "목적서 확인 없이 진행하도록 설정되어 있어 바로 검토로 넘어갑니다.");
      await runAfterBrief(ctx);
    }
  );
}
async function continueCouncil(params) {
  const loaded = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(loaded);
  const session = await reconcileStaleRun(loaded);
  const council = session.council;
  if (!council) throw new CouncilInputError("이 세션에는 진행한 회의가 없습니다.");
  const resumable = council.phase === "awaiting_brief" || council.phase === "error" || council.phase === "aborted";
  if (!resumable || !council.brief) {
    throw new CouncilInputError(`지금 단계(${COUNCIL_PHASE_LABEL[council.phase]})에서는 이어서 진행할 수 없습니다.`);
  }
  const retry = council.phase !== "awaiting_brief";
  const nextBrief = applyBriefEdits(council.brief, params.brief, council.kind);
  const note = cleanText(params.userNote, 1e3);
  return launch(
    session,
    council,
    config,
    (ctx) => {
      council.brief = nextBrief;
      if (note) council.brief.userNote = note;
      approveBrief(council);
      ctx.log("info", retry ? "같은 목적서로 검토부터 다시 진행합니다." : "목적서를 승인했습니다.");
      resetForReview(council);
    },
    runAfterBrief
  );
}
async function reviseCouncilBrief(params) {
  const loaded = await getLiveSession(params.projectPath, params.sessionId);
  const config = await loadConfig();
  await ensureNotRunning(loaded);
  const session = await reconcileStaleRun(loaded);
  const council = session.council;
  if (!council) throw new CouncilInputError("이 세션에는 진행한 회의가 없습니다.");
  const previous = council.brief;
  if (council.phase !== "awaiting_brief" || !previous) {
    throw new CouncilInputError("목적서를 확인하는 단계에서만 다시 쓰게 할 수 있습니다.");
  }
  const userNote = cleanText(params.userNote, 2e3);
  if (!userNote) throw new CouncilInputError("무엇을 고칠지 메모를 적어 주세요.");
  return launch(
    session,
    council,
    config,
    () => {
      council.phase = "briefing";
    },
    async (ctx) => {
      await runBriefPhase(ctx, { previous, userNote });
      await pauseForBrief(ctx);
    }
  );
}
async function exportCouncilTasks(params) {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  await ensureNotRunning(session);
  const council = session.council;
  if (!council?.final) throw new CouncilInputError("결론이 나온 회의만 내보낼 수 있습니다.");
  const exported = buildTasksExport({
    title: session.title,
    agenda: session.agenda,
    brief: council.brief,
    final: council.final
  });
  if (exported.taskCount === 0) {
    throw new CouncilInputError("반영할 수정 목록이 없어 내보낼 태스크가 없습니다.");
  }
  const dir = getSessionDir(session.projectPath, session.id);
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  if (session.tasksMarkdown.trim() && session.tasksMarkdown !== exported.tasksMarkdown) {
    await fs10.writeFile(path10.join(dir, `TASKS.before-${stamp}.md`), session.tasksMarkdown, "utf8");
  }
  if (session.specMarkdown.trim() && session.specMarkdown !== exported.specMarkdown) {
    await fs10.writeFile(path10.join(dir, `SPEC.before-${stamp}.md`), session.specMarkdown, "utf8");
  }
  session.specMarkdown = exported.specMarkdown;
  session.tasksMarkdown = exported.tasksMarkdown;
  session.tasks = parseTasksMarkdown(exported.tasksMarkdown, []);
  pushLog(council, "info", `수정 목록 ${exported.taskCount}건을 TASKS로 내보냈습니다.`);
  await persistCouncil(session);
  eventBus.emit(session.id, { type: "session_updated", session });
  return session;
}
async function getCouncilSnapshot(params) {
  const session = await reconcileStaleRun(await getLiveSession(params.projectPath, params.sessionId));
  const running = eventBus.isRunning(session.id) || await isRunningElsewhere(session.projectPath, session.id);
  return {
    council: session.council ?? null,
    runStatus: session.runStatus,
    gateMessage: session.gateMessage,
    running
  };
}
async function abortCouncil(params) {
  if (eventBus.abortRun(params.sessionId)) return true;
  if (!params.projectPath) return false;
  if (await isRunningElsewhere(params.projectPath, params.sessionId)) {
    await requestAbortElsewhere(params.projectPath, params.sessionId);
    return true;
  }
  const session = await getLiveSession(params.projectPath, params.sessionId).catch(() => null);
  const council = session?.council;
  if (session && council && council.phase === "awaiting_brief") {
    pushLog(council, "warn", "목적서 확인 단계에서 회의를 그만두었습니다.");
    council.phase = "aborted";
    session.runStatus = "idle";
    session.gateMessage = "목적서 확인 단계에서 회의를 그만두었습니다.";
    await persistCouncil(session);
    emitCouncil(session);
    return true;
  }
  return false;
}
async function renderCouncilReportHtml(params) {
  const session = await getLiveSession(params.projectPath, params.sessionId);
  const input = toReportInput(session);
  if (!input) throw new CouncilInputError("이 세션에는 진행한 회의가 없습니다.");
  const variant = params.variant === "embed" ? "embed" : "standalone";
  if (variant === "embed" && params.upTo) {
    const saved = await fs10.readFile(councilPaths(session.projectPath, session.id).checkpointEmbed(params.upTo), "utf8").catch(() => null);
    if (saved) return saved;
  }
  return renderCouncilReport(input, {
    variant,
    upTo: params.upTo,
    autoRefreshSec: variant === "standalone" && !params.upTo && isCouncilActivePhase(input.council.phase) ? 10 : 0
  });
}

// server/engine/sessions.ts
import fs11 from "node:fs/promises";
import path11 from "node:path";

// server/engine/relay.ts
import crypto5 from "node:crypto";

// server/workspace/tracker.ts
import { execFile as execFile4 } from "node:child_process";
import { promisify as promisify4 } from "node:util";
var execFileAsync4 = promisify4(execFile4);
var MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024;

// server/engine/relay.ts
function buildDefaultRelaySlots(config) {
  const hasClaude = Boolean(config.agents.claude?.enabled);
  const hasAgy = Boolean(config.agents.agy?.enabled);
  const hasCodex = Boolean(config.agents.codex?.enabled);
  const slots = [];
  if (hasClaude) {
    slots.push({
      id: `slot-${crypto5.randomUUID().slice(0, 8)}`,
      agentId: "claude",
      name: "Claude 설계",
      rolePrompt: "요구사항 분석, 아키텍처·파일 구조 설계 및 핵심 초안 코드를 작성합니다.",
      permissionMode: "write",
      enabled: true
    });
  }
  if (hasAgy) {
    slots.push({
      id: `slot-${crypto5.randomUUID().slice(0, 8)}`,
      agentId: "agy",
      name: "AGY 구현·검증",
      rolePrompt: "앞선 설계와 인수인계서를 이어받아 핵심 로직을 구현하고 테스트·실행 검증을 수행합니다.",
      permissionMode: "write",
      enabled: true
    });
  }
  if (hasCodex) {
    slots.push({
      id: `slot-${crypto5.randomUUID().slice(0, 8)}`,
      agentId: "codex",
      name: "Codex 리뷰",
      rolePrompt: "변경된 코드와 Diff를 비판적으로 검수하고 버그·보안·리팩토링 개선 사항을 정리합니다.",
      permissionMode: "read-only",
      enabled: true
    });
  }
  if (slots.length === 0) {
    slots.push(
      {
        id: `slot-${crypto5.randomUUID().slice(0, 8)}`,
        agentId: "claude",
        name: "Claude 설계",
        rolePrompt: "요구사항 분석 및 핵심 초안 코드를 작성합니다.",
        permissionMode: "write",
        enabled: true
      },
      {
        id: `slot-${crypto5.randomUUID().slice(0, 8)}`,
        agentId: "agy",
        name: "AGY 구현·검증",
        rolePrompt: "초안을 이어받아 기능을 완성하고 검증합니다.",
        permissionMode: "write",
        enabled: true
      }
    );
  }
  return slots;
}
function buildInitialHandoffMarkdown(session) {
  const active = (session.relaySlots ?? []).filter((s) => s.enabled);
  const pipeStr = active.length > 0 ? active.map((s, i) => `${i + 1}. ${s.name} (${s.agentId.toUpperCase()})`).join(" ➔ ") : "(파이프라인 미구성)";
  return [
    `# 📋 AI 핸드오프 인수인계서 (HANDOFF.md)`,
    "",
    `- **작업 폴더**: \`${session.projectPath}\``,
    `- **현재 파이프라인**: ${pipeStr}`,
    `- **상태**: 시작 대기 중`,
    "",
    `## 1. 작업 목표`,
    session.agenda.trim() || "(상단 과제 입력창에 개발 목표를 입력해 주세요)",
    "",
    `## 2. 누적 작업 내역`,
    "- (아직 진행된 턴이 없습니다.)",
    "",
    `## 3. 다음 담당자 지침`,
    active[0] ? `- **To @${active[0].name}**: ${active[0].rolePrompt}` : "- 파이프라인에서 에이전트를 활성화한 뒤 릴레이를 시작해 주세요."
  ].join("\n");
}
function ensureRelayInitialized(session, config) {
  if (!Array.isArray(session.relaySlots) || session.relaySlots.length === 0) {
    session.relaySlots = buildDefaultRelaySlots(config);
  }
  if (!Array.isArray(session.relayTurns)) {
    session.relayTurns = [];
  }
  if (typeof session.relayNextIndex !== "number" || !Number.isFinite(session.relayNextIndex)) {
    session.relayNextIndex = 0;
  }
  const activeCount = session.relaySlots.filter((s) => s.enabled).length;
  if (activeCount > 0) {
    session.relayNextIndex = (session.relayNextIndex % activeCount + activeCount) % activeCount;
  } else {
    session.relayNextIndex = 0;
  }
  if (!session.handoffMarkdown || !session.handoffMarkdown.trim()) {
    session.handoffMarkdown = buildInitialHandoffMarkdown(session);
  }
}

// server/engine/sessions.ts
async function createSession(params) {
  const project = await inspectProject(params.projectPath);
  const config = await loadConfig();
  const title = (params.title || "새 핸드오프 세션").trim();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const agentA = params.agentA ?? "claude";
  const agentB = params.agentB ?? "agy";
  const baseId = makeSessionId(params.idSlug?.trim() || title);
  let id = baseId;
  for (let n = 2; await exists(getSessionDir(project.rootPath, id)); n += 1) id = `${baseId}-${n}`;
  const session = {
    id,
    title,
    projectPath: project.rootPath,
    isGitRepo: project.isGitRepo,
    mode: params.mode || "relay",
    automationMode: "semi-auto",
    rolePresetId: params.rolePresetId || config.rolePresets[0]?.id || "general-design",
    agentA,
    agentB,
    workerAgent: agentA,
    reviewerAgent: agentB,
    agenda: params.agenda || "",
    pinnedFiles: params.pinnedFiles ?? [],
    verifyCommand: "",
    semiAutoRounds: config.defaultDebateRounds,
    maxRetries: config.maxAutoRetries,
    currentRound: 0,
    runStatus: "idle",
    turns: [],
    specMarkdown: "",
    tasksMarkdown: "",
    tasks: [],
    buildAttempts: [],
    createdAt: now,
    updatedAt: now
  };
  ensureRelayInitialized(session, config);
  await persistLiveSession(session);
  return session;
}
async function exists(target) {
  return fs11.access(target).then(
    () => true,
    () => false
  );
}
async function resolvePinnedFiles(projectPath, files, baseDir = process.cwd()) {
  const root = path11.resolve(projectPath);
  const pinned = [];
  const rejected = [];
  for (const file of files) {
    const raw = file.trim();
    if (!raw) continue;
    const candidates = path11.isAbsolute(raw) ? [raw] : [path11.resolve(root, raw), path11.resolve(baseDir, raw)];
    let found = null;
    let anyInside = false;
    for (const abs of candidates) {
      const rel = path11.relative(root, abs);
      if (!rel || rel.startsWith("..") || path11.isAbsolute(rel)) continue;
      anyInside = true;
      const stat = await fs11.stat(abs).catch(() => null);
      if (stat?.isFile()) {
        found = toPosix(rel);
        break;
      }
    }
    if (found) {
      if (!pinned.includes(found)) pinned.push(found);
    } else {
      rejected.push({ file: raw, reason: anyInside ? "파일을 찾지 못했습니다" : "프로젝트 폴더 밖의 파일입니다" });
    }
  }
  return { pinned, rejected };
}

// server/cli.ts
var EXIT_OK = 0;
var EXIT_FAIL = 1;
var EXIT_USAGE = 2;
var EXIT_TIMEOUT = 3;
var AGENTS = ["claude", "agy", "codex"];
var CHECKPOINTS = ["plan", "midpoint", "final"];
var EMBED_MAX_BYTES = 500 * 1024;
var UsageError = class extends Error {
};
var LineupRequiredError = class extends UsageError {
  constructor(message, missing) {
    super(message);
    this.missing = missing;
  }
  missing;
};
var HELP = `AICouncil 명령줄 도구 — 사회자가 진행하는 회의를 터미널 · Orca에서 돌립니다.

사용법
  aicouncil council lineup   [--lineup <조합> --effort <강도>] [--participants <목록>] [--moderator <도구>]
  aicouncil council start --kind review|discuss (--agenda "<안건>" | --agenda-file <파일>)
                          --lineup <조합> --effort <강도> [선택 항목]
  aicouncil council continue --session <id> [--note "<메모>" | --note-file <파일>] [--brief-file <json 파일>]
  aicouncil council revise   --session <id> (--note "<목적서 수정 요청>" | --note-file <파일>)
  aicouncil council wait     --session <id> [--until brief|midpoint|done] [--timeout-sec 480]
  aicouncil council status   --session <id>
  aicouncil council show     --session <id> [--part brief|midpoint|final]
  aicouncil council list
  aicouncil council report   --session <id> [--variant standalone|embed] [--checkpoint plan|midpoint|final] [--out <파일>]
  aicouncil council abort    --session <id>
  aicouncil council export-tasks --session <id>
  aicouncil doctor

회의 종류
  review   문서 검토 — 지정한 문서의 사실 오류 · 빠진 것 · 모순을 찾습니다.
  discuss  자유 회의 — 질문에 대한 제안을 모으고 갈리는 지점을 정리합니다.

진행 순서
  lineup → 고를 수 있는 모델 조합과 추론 강도를 봅니다. 회의마다 사용자가 이 둘을 정해야 시작할 수 있습니다.
  start  → 사회자가 목적서(이번 회의에서 다룰 것 · 다루지 않을 것)를 씁니다.
  (확인) → 목적서를 보고 continue(승인) 또는 revise(다시 쓰기)를 고릅니다. --auto-approve면 건너뜁니다.
  이후   → 각자 검토 → 쟁점 정리(중간 요약) → 짧은 문답 → 결론까지 한 번에 진행합니다.

공통 선택 항목
  --project <폴더>   프로젝트 폴더. 생략하면 지금 위치.
  --json             결과를 JSON 한 덩어리로 출력(스킬 · 플러그인용).
  --detach           (start · continue · revise) 백그라운드에서 진행하고 바로 돌아옵니다. 이후 wait로 기다립니다.
  --hold             (start · continue · revise) 결과는 바로 출력하지만, 회의가 멈출 때(확인 대기 · 완료 · 오류)까지
                     이 명령이 끝나지 않고 남습니다. 명령이 끝날 때 그 명령이 띄운 프로그램까지 끝내는 실행 도구
                     (Antigravity 등)에서 --detach 대신 쓰고, 그 도구의 백그라운드 기능으로 띄웁니다.

show 선택 항목
  --part <이름>              확인 지점 하나에서 사용자에게 전할 내용만 JSON으로 냅니다(참석자는 이름으로 적습니다).
                             brief 목적서 · midpoint 중간 요약과 쟁점 제목 · final 결론
  --ascii                    (--part와 함께) 한글을 \\uXXXX로 적습니다. 터미널에서 한글이 깨질 때 씁니다.

start 필수 항목 — 회의마다 사용자가 고릅니다. 하나라도 없으면 회의를 시작하지 않습니다.
  --lineup <조합>            모델 조합. config(설정값 그대로) · 설정에 저장한 조합의 이름(light · deep …) · custom(자리마다 직접)
  --effort <강도>            추론 강도. low | medium | high | xhigh | max | config(설정값 그대로)
  --seat <자리>=<모델>[@<강도>]
                             한 자리만 따로 정합니다(여러 번 쓸 수 있음). 자리: claude | agy | codex | moderator
                             모델에 default 를 적으면 그 도구의 기본 모델입니다. --lineup custom 이면 모든 자리에 필요합니다.
  고를 수 있는 조합과 모델은 council lineup 으로 봅니다. lineup 에 --lineup · --effort 를 붙이면 시작하지 않고 결과만 미리 봅니다.

start 선택 항목
  --file <경로>              검토할 문서 · 참고 파일. 여러 번 쓸 수 있습니다(프로젝트 폴더 기준).
  --title <제목>             세션 이름. 생략하면 안건 첫 줄.
  --participants <목록>      참석자. 예: claude,agy,codex (기본: 설정에서 켜 둔 도구 전부, 2명 이상)
  --moderator <도구>         사회자. claude | agy | codex (기본: 설정값)
  --auto-approve             목적서 확인 없이 끝까지 진행합니다.
  --max-findings <n>         참석자 한 명이 낼 수 있는 의견 수 상한.
  --max-discuss <n>          문답으로 확인할 쟁점 수 상한.

끝난 뒤의 상태 코드: 0 정상 · 1 실패 · 2 사용법 오류 · 3 wait 시간 초과(다시 wait하면 이어서 기다립니다)
`;
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["json", "detach", "hold", "auto-approve", "help", "ascii"]);
function parseArgs(argv) {
  const positional = [];
  const flags = /* @__PURE__ */ new Map();
  const push = (key, value) => flags.set(key, [...flags.get(key) ?? [], value]);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--") || token === "--") {
      positional.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const key = (eq > 0 ? token.slice(2, eq) : token.slice(2)).toLowerCase();
    if (eq > 0) {
      push(key, token.slice(eq + 1));
    } else if (BOOLEAN_FLAGS.has(key)) {
      push(key, "true");
    } else {
      const value = argv[i + 1];
      if (value === void 0) throw new UsageError(`--${key} 뒤에 값이 필요합니다.`);
      push(key, value);
      i += 1;
    }
  }
  return { positional, flags };
}
function flag(args, key) {
  const values = args.flags.get(key);
  return values ? values[values.length - 1] : void 0;
}
function flagAll(args, key) {
  return args.flags.get(key) ?? [];
}
function bool(args, key) {
  const value = flag(args, key);
  return value !== void 0 && value !== "false" && value !== "0";
}
function requireFlag(args, key, what) {
  const value = flag(args, key)?.trim();
  if (!value) throw new UsageError(`--${key} <${what}> 가 필요합니다.`);
  return value;
}
function intFlag(args, key) {
  const raw = flag(args, key);
  if (raw === void 0) return void 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new UsageError(`--${key} 에는 숫자를 적어 주세요.`);
  return Math.round(n);
}
function parseAgent(value, what) {
  const id = value.trim().toLowerCase();
  if (!AGENTS.includes(id)) throw new UsageError(`${what}는 claude, agy, codex 중에서 골라 주세요: ${value}`);
  return id;
}
function seatRequest(args) {
  const participantsRaw = flag(args, "participants");
  const moderatorRaw = flag(args, "moderator");
  return {
    participantAgentIds: participantsRaw ? participantsRaw.split(",").map((item) => item.trim()).filter(Boolean).map((item) => parseAgent(item, "참석자")) : void 0,
    moderatorAgentId: moderatorRaw ? parseAgent(moderatorRaw, "사회자") : void 0
  };
}
var SEAT_KEYS = ["claude", "agy", "codex", "moderator"];
function seatOverrides(args) {
  const seats = {};
  for (const raw of flagAll(args, "seat")) {
    const eq = raw.indexOf("=");
    const key = (eq > 0 ? raw.slice(0, eq) : "").trim().toLowerCase();
    const value = eq > 0 ? raw.slice(eq + 1).trim() : "";
    if (!SEAT_KEYS.includes(key) || !value) {
      throw new UsageError(`--seat 는 "자리=모델" 또는 "자리=모델@강도" 꼴로 적어 주세요(자리: ${SEAT_KEYS.join(", ")}): ${raw}`);
    }
    const at = value.lastIndexOf("@");
    const model = (at >= 0 ? value.slice(0, at) : value).trim();
    const effort = at >= 0 ? value.slice(at + 1).trim() : "";
    seats[key] = { ...model ? { model } : {}, ...effort ? { effort } : {} };
  }
  return seats;
}
function lineupChoice(args) {
  const preset = flag(args, "lineup")?.trim();
  const effort = flag(args, "effort")?.trim();
  return preset && effort ? { preset, effort, seats: seatOverrides(args) } : void 0;
}
async function resolveChoice(input) {
  try {
    return await resolveLineupChoice(input);
  } catch (err) {
    if (err instanceof CouncilInputError) throw new UsageError(err.message);
    throw err;
  }
}
async function sessionRef(args, projectPath) {
  const raw = requireFlag(args, "session", "세션 id");
  const sessionsRoot = path12.join(projectPath, COUNCIL_DIR_NAME, "sessions");
  const entries = await fs12.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (names.includes(raw)) return raw;
  const matches = names.filter((name) => name.startsWith(raw));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new UsageError(`"${raw}"로 시작하는 세션이 여러 개입니다. 더 길게 적어 주세요: ${matches.join(", ")}`);
  }
  throw new UsageError(`세션을 찾지 못했습니다: ${raw} (프로젝트: ${projectPath})`);
}
async function projectRoot(args) {
  const raw = flag(args, "project")?.trim() || process.cwd();
  try {
    return (await inspectProject(raw)).rootPath;
  } catch {
    throw new UsageError(`프로젝트 폴더를 찾지 못했습니다: ${raw}`);
  }
}
function printJson(value, raw = false) {
  const plain = JSON.stringify(value, null, 2);
  const text = raw ? plain : plain.replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
  process.stdout.write(`${text}
`);
}
function printLines(lines) {
  process.stdout.write(`${lines.filter((line) => typeof line === "string").join("\n")}
`);
}
function nextActionsFor(council, running) {
  if (running) return ["wait", "status", "report", "abort"];
  switch (council.phase) {
    case "awaiting_brief":
      return ["continue", "revise", "report", "abort"];
    case "done":
      return council.final && council.final.actionItems.length > 0 ? ["report", "export-tasks"] : ["report"];
    case "error":
    case "aborted":
      return council.brief ? ["continue", "report"] : ["report"];
    default:
      return ["status", "report"];
  }
}
function lostRunHint(council, sessionId) {
  const retry = council.brief ? `council continue --session "${sessionId}" --hold` : "처음의 council start 명령에서 --detach 만 --hold 로 바꾼 것(새 회의로 시작됩니다)";
  return [
    "회의를 진행하던 프로그램이 도중에 사라졌습니다.",
    "--detach 로 띄웠다면, 지금 쓰는 명령 실행 도구가 명령이 끝날 때 그 명령이 띄운 프로그램까지 함께 끝내는 것입니다.",
    `그런 환경에서는 --detach 대신 --hold 를 쓰고, 그 명령을 실행 도구의 백그라운드 기능으로 띄웁니다(끝나기를 기다리지 않습니다). 다시 실행할 명령: ${retry}`,
    "--hold 로 띄웠는데 이렇게 됐다면, 그 명령이 회의가 끝나기 전에 중단된 것입니다(제한 시간 · 대화 종료)."
  ].join(" ");
}
function buildStatus(info, snapshot) {
  const { council, running } = snapshot;
  const paths = councilPaths(info.projectPath, info.sessionId);
  const waitingFor = running ? "run" : council.phase === "awaiting_brief" ? "brief" : null;
  const lost = !running && isLostRun(council);
  return {
    ok: true,
    sessionId: info.sessionId,
    projectPath: info.projectPath,
    title: info.title,
    kind: council.kind,
    kindLabel: COUNCIL_KIND_LABEL[council.kind],
    phase: council.phase,
    phaseLabel: COUNCIL_PHASE_LABEL[council.phase],
    running,
    waitingFor,
    message: snapshot.gateMessage || council.log[council.log.length - 1]?.text || "",
    error: council.error,
    ...lost ? { runnerLost: true, hint: lostRunHint(council, info.sessionId) } : {},
    nextActions: nextActionsFor(council, running),
    counts: countByStatus(council.issues),
    userDecisions: council.final?.userDecisions.length ?? 0,
    actionItems: council.final?.actionItems.length ?? 0,
    stats: {
      calls: council.stats.calls,
      totalTokens: council.stats.totalTokens,
      costUsd: Number(council.stats.costUsd.toFixed(4)),
      durationMs: council.stats.durationMs
    },
    ...council.lineup ? { lineup: summarizeCouncilLineup(council) } : {},
    paths: {
      sessionDir: paths.dir,
      councilJson: paths.councilJson,
      markdown: paths.markdown,
      report: paths.report,
      runLog: paths.runLog,
      checkpoints: council.checkpoints
    }
  };
}
function printStatus(status, json) {
  if (json) {
    printJson(status);
    return;
  }
  const hints = {
    continue: status.phase === "awaiting_brief" ? `목적서 승인하고 진행: aicouncil council continue --session "${status.sessionId}"` : `같은 목적서로 다시 진행: aicouncil council continue --session "${status.sessionId}"`,
    revise: `목적서 다시 쓰게 하기: aicouncil council revise --session "${status.sessionId}" --note "<고칠 점>"`,
    wait: `끝날 때까지 기다리기: aicouncil council wait --session "${status.sessionId}"`,
    "export-tasks": `TASKS로 내보내기: aicouncil council export-tasks --session "${status.sessionId}"`
  };
  const checkpoints = CHECKPOINTS.filter((key) => status.paths.checkpoints[key]).map(
    (key) => `  ${COUNCIL_CHECKPOINT_LABEL[key]}: ${status.paths.checkpoints[key]}`
  );
  printLines([
    `회의: ${status.title} (${status.kindLabel})`,
    `단계: ${status.phaseLabel}${status.running ? " — 진행 중" : ""}`,
    status.lineup ? `모델: ${status.lineup.text}` : void 0,
    ...(status.lineup?.notes ?? []).map((note) => `알림: ${note}`),
    status.message ? `안내: ${status.message}` : void 0,
    status.hint ? `다시 띄우기: ${status.hint}` : void 0,
    status.timedOut ? "기다리는 시간이 다 됐습니다. 회의는 계속 진행 중이니 같은 명령으로 다시 기다리면 됩니다." : void 0,
    `세션: ${status.sessionId}`,
    `요약 문서: ${status.paths.markdown}`,
    `보고서(브라우저로 열기): ${status.paths.report}`,
    checkpoints.length > 0 ? `시점별 사본:
${checkpoints.join("\n")}` : void 0,
    ...status.nextActions.filter((action) => hints[action]).map((action) => `다음 → ${hints[action]}`)
  ]);
}
async function readStatus(projectPath, sessionId) {
  const snapshot = await getCouncilSnapshot({ projectPath, sessionId }).catch(() => {
    throw new CouncilInputError(`세션을 찾지 못했습니다: ${sessionId} (프로젝트: ${projectPath})`);
  });
  if (!snapshot.council) throw new CouncilInputError("이 세션에는 진행한 회의가 없습니다.");
  const file = await readCouncilFile(projectPath, sessionId);
  return buildStatus(
    { sessionId, projectPath, title: file?.title ?? sessionId },
    { ...snapshot, council: snapshot.council }
  );
}
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function reached(status, until) {
  const { phase, running } = status;
  if (!isCouncilActivePhase(phase)) return !running;
  if (until === "brief") return phase !== "briefing";
  if (until === "midpoint") return Boolean(status.paths.checkpoints.midpoint);
  return false;
}
async function waitFor(projectPath, sessionId, until, timeoutSec) {
  const deadline = Date.now() + timeoutSec * 1e3;
  for (; ; ) {
    const status = await readStatus(projectPath, sessionId);
    if (reached(status, until)) return status;
    if (Date.now() >= deadline) return { ...status, timedOut: true };
    await sleep(2e3);
  }
}
function followLog(session, since) {
  const earlier = session.council?.log ?? [];
  const firstNew = earlier.findIndex((entry) => Date.parse(entry.time) >= since);
  let printed = firstNew < 0 ? earlier.length : firstNew;
  const flush = () => {
    const log = session.council?.log ?? [];
    if (printed > log.length) printed = log.length;
    for (; printed < log.length; printed += 1) {
      const entry = log[printed];
      const mark = entry.kind === "error" ? "✗" : entry.kind === "warn" ? "!" : "·";
      process.stderr.write(`${mark} [${COUNCIL_PHASE_LABEL[entry.phase]}] ${entry.text}
`);
    }
  };
  const timer = setInterval(flush, 1e3);
  return () => {
    clearInterval(timer);
    flush();
  };
}
function invoke(payload) {
  const { projectPath, sessionId } = payload;
  if (payload.op === "start") {
    if (!payload.start) throw new CouncilInputError("시작 정보가 없습니다.");
    return startCouncil({ ...payload.start, projectPath, sessionId });
  }
  if (payload.op === "continue") {
    return continueCouncil({ projectPath, sessionId, brief: payload.brief, userNote: payload.userNote });
  }
  return reviseCouncilBrief({ projectPath, sessionId, userNote: payload.userNote ?? "" });
}
async function runForeground(payload, json, hold = false) {
  const since = Date.now();
  const handle = await invoke(payload);
  if (hold) printStatus(await readStatus(payload.projectPath, payload.sessionId), json);
  const stopFollowing = followLog(handle.session, since);
  const onSignal = () => {
    process.stderr.write("중단 요청을 받았습니다. 정리하고 멈춥니다…\n");
    void abortCouncil({ sessionId: payload.sessionId });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    await handle.finished;
  } finally {
    stopFollowing();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
  const status = await readStatus(payload.projectPath, payload.sessionId);
  if (hold) process.stderr.write(`· 이 명령은 여기서 끝납니다 — 단계: ${status.phaseLabel}
`);
  else printStatus(status, json);
  return status.phase === "error" ? EXIT_FAIL : EXIT_OK;
}
async function runDetached(payload, json) {
  const paths = councilPaths(payload.projectPath, payload.sessionId);
  await fs12.mkdir(paths.dir, { recursive: true });
  const payloadFile = path12.join(paths.dir, `.cli-run-${crypto6.randomUUID().slice(0, 8)}.json`);
  await fs12.writeFile(payloadFile, JSON.stringify(payload), "utf8");
  const logFd = fsSync3.openSync(paths.runLog, "a");
  const child = spawn2(
    process.execPath,
    [...process.execArgv, fileURLToPath2(import.meta.url), "council", "_run", "--payload", payloadFile],
    {
      cwd: payload.projectPath,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd, logFd, "ipc"]
    }
  );
  fsSync3.closeSync(logFd);
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(
      () => resolve({ type: "failed", message: `60초 안에 시작을 확인하지 못했습니다. 기록을 확인해 주세요: ${paths.runLog}` }),
      6e4
    );
    const finish = (message) => {
      clearTimeout(timer);
      resolve(message);
    };
    child.once("message", (message) => finish(message));
    child.once("error", (err) => finish({ type: "failed", message: `실행 프로세스를 띄우지 못했습니다: ${err.message}` }));
    child.once(
      "exit",
      (code) => finish({ type: "failed", message: `실행 프로세스가 시작 직후 끝났습니다(코드 ${code}). 기록: ${paths.runLog}` })
    );
  });
  child.removeAllListeners();
  if (child.connected) child.disconnect();
  child.unref();
  if (outcome.type === "failed") {
    await fs12.rm(payloadFile, { force: true }).catch(() => {
    });
    throw new CouncilInputError(outcome.message ?? "실행을 시작하지 못했습니다.");
  }
  const status = await readStatus(payload.projectPath, payload.sessionId);
  printStatus(status, json);
  return EXIT_OK;
}
async function runWorker(args) {
  const payloadFile = requireFlag(args, "payload", "파일");
  const report = (message) => {
    if (process.send && process.connected) process.send(message);
  };
  let payload;
  let handle;
  const since = Date.now();
  try {
    payload = JSON.parse(await fs12.readFile(payloadFile, "utf8"));
    await fs12.rm(payloadFile, { force: true }).catch(() => {
    });
    handle = await invoke(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[${(/* @__PURE__ */ new Date()).toISOString()}] 시작 실패: ${message}`);
    report({ type: "failed", message });
    return EXIT_FAIL;
  }
  console.log(`[${(/* @__PURE__ */ new Date()).toISOString()}] ${payload.op} 시작 — 세션 ${payload.sessionId} (pid ${process.pid})`);
  report({ type: "started" });
  process.on("disconnect", () => {
  });
  const stopFollowing = followLog(handle.session, since);
  const session = await handle.finished;
  stopFollowing();
  console.log(`[${(/* @__PURE__ */ new Date()).toISOString()}] 멈춤 — 단계: ${session.council ? COUNCIL_PHASE_LABEL[session.council.phase] : "알 수 없음"}`);
  return session.council?.phase === "error" ? EXIT_FAIL : EXIT_OK;
}
async function launchRun(payload, args) {
  const json = bool(args, "json");
  if (bool(args, "hold")) return runForeground(payload, json, true);
  return bool(args, "detach") ? runDetached(payload, json) : runForeground(payload, json);
}
async function readTextFile(file, what) {
  try {
    return (await fs12.readFile(path12.resolve(file), "utf8")).replace(/^\uFEFF/, "");
  } catch {
    throw new UsageError(`${what} 파일을 읽지 못했습니다: ${file}`);
  }
}
async function cmdLineup(args) {
  const choice = lineupChoice(args);
  if (!choice && (flag(args, "lineup") || flag(args, "effort") || flagAll(args, "seat").length > 0)) {
    throw new UsageError("미리 보려면 --lineup 과 --effort 를 함께 적어 주세요.");
  }
  const plan = await planCouncilSeats(seatRequest(args));
  const config = await loadConfig();
  const catalog = await loadLineupCatalog(plan);
  const options = describeLineupOptions({ plan, config, catalog });
  const resolved = choice ? summarizeLineup(await resolveChoice({ choice, plan, config }), plan) : void 0;
  const configPath = getConfigPath();
  if (bool(args, "json")) {
    printJson(
      {
        ok: true,
        mustAsk: true,
        ask: { lineup: "어떤 모델 조합으로 회의를 진행할까요?", effort: "추론 강도는 어느 정도로 할까요?" },
        ...options,
        ...resolved ? { resolved } : {},
        configPath
      },
      !bool(args, "ascii")
    );
    return EXIT_OK;
  }
  printLines([
    "회의를 시작하기 전에 두 가지를 정합니다.",
    "",
    "① 모델 조합 (--lineup)",
    ...options.presets.map((preset) => `  ${preset.id.padEnd(8)} ${preset.label}${preset.text ? ` — ${preset.text}` : ` — ${preset.description}`}`),
    "",
    "② 추론 강도 (--effort)",
    `  ${options.efforts.map((effort) => `${effort.id} ${effort.label}`).join(" · ")}`,
    resolved ? "" : void 0,
    resolved ? `이렇게 시작합니다: ${resolved.text}` : void 0,
    ...(resolved?.notes ?? []).map((note) => `알림: ${note}`),
    "",
    `조합에 들어갈 모델은 설정 파일의 council.lineups 에서 바꿉니다: ${configPath}`
  ]);
  return EXIT_OK;
}
async function cmdStart(args) {
  const choice = lineupChoice(args);
  if (!choice) {
    const missing = [];
    if (!flag(args, "lineup")?.trim()) missing.push("lineup");
    if (!flag(args, "effort")?.trim()) missing.push("effort");
    const options = missing.map((key) => key === "lineup" ? "--lineup <조합>" : "--effort <강도>").join(" ");
    throw new LineupRequiredError(
      `${LINEUP_REQUIRED_MESSAGE} 대신 고르지 말고 사용자에게 물은 뒤 ${options} 를 붙여 다시 실행해 주세요. 고를 수 있는 값: council lineup --json`,
      missing
    );
  }
  const projectPath = await projectRoot(args);
  const kind = requireFlag(args, "kind", "review|discuss");
  if (kind !== "review" && kind !== "discuss") throw new UsageError("--kind 는 review 또는 discuss 입니다.");
  const agendaFile = flag(args, "agenda-file");
  const agenda = (agendaFile ? await readTextFile(agendaFile, "안건") : flag(args, "agenda") ?? "").trim();
  if (!agenda) throw new UsageError('안건이 필요합니다: --agenda "<안건>" 또는 --agenda-file <파일>');
  const { pinned, rejected } = await resolvePinnedFiles(projectPath, flagAll(args, "file"));
  if (rejected.length > 0) {
    throw new UsageError(
      `지정한 파일을 쓸 수 없습니다: ${rejected.map((item) => `${item.file} (${item.reason})`).join(", ")}`
    );
  }
  if (kind === "review" && pinned.length === 0) {
    process.stderr.write("알림: 검토할 문서를 --file 로 지정하지 않았습니다. 사회자가 안건을 보고 대상을 찾습니다.\n");
  }
  const seats = seatRequest(args);
  const plan = await planCouncilSeats(seats);
  const lineup = await resolveChoice({ choice, plan, config: await loadConfig() });
  const limits = {};
  const maxFindings = intFlag(args, "max-findings");
  const maxDiscuss = intFlag(args, "max-discuss");
  if (maxFindings !== void 0) limits.maxFindingsPerParticipant = maxFindings;
  if (maxDiscuss !== void 0) limits.maxDiscussIssues = maxDiscuss;
  const title = flag(args, "title")?.trim() || agenda.split(/\r?\n/)[0].slice(0, 40).trim() || "회의";
  const session = await createSession({
    projectPath,
    title,
    agenda,
    mode: "council",
    pinnedFiles: pinned,
    // 이 이름은 이후 명령에서 계속 다시 적게 되므로 영문 · 숫자로만 만든다(제목은 따로 그대로 남는다).
    idSlug: `council-${crypto6.randomBytes(2).toString("hex")}`
  });
  try {
    return await launchRun(
      {
        op: "start",
        projectPath: session.projectPath,
        sessionId: session.id,
        start: {
          kind,
          ...seats,
          lineup,
          autoApproveBrief: args.flags.has("auto-approve") ? bool(args, "auto-approve") : void 0,
          limits: Object.keys(limits).length > 0 ? limits : void 0
        }
      },
      args
    );
  } catch (err) {
    await discardUnstartedSession(session.projectPath, session.id);
    throw err;
  }
}
async function discardUnstartedSession(projectPath, sessionId) {
  try {
    if (await isCouncilRunningElsewhere(projectPath, sessionId)) return;
    if (await readCouncilFile(projectPath, sessionId)) return;
    await deleteSession(projectPath, sessionId);
  } catch {
  }
}
async function cmdContinue(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const briefFile = flag(args, "brief-file");
  let brief;
  if (briefFile) {
    try {
      brief = JSON.parse(await readTextFile(briefFile, "목적서 수정"));
    } catch (err) {
      if (err instanceof UsageError) throw err;
      throw new UsageError(`목적서 수정 파일이 JSON 형식이 아닙니다: ${briefFile}`);
    }
  }
  const noteFile = flag(args, "note-file");
  const userNote = noteFile ? await readTextFile(noteFile, "메모") : flag(args, "note");
  return launchRun({ op: "continue", projectPath, sessionId, brief, userNote }, args);
}
async function cmdRevise(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const noteFile = flag(args, "note-file");
  const userNote = (noteFile ? await readTextFile(noteFile, "수정 요청") : flag(args, "note") ?? "").trim();
  if (!userNote) throw new UsageError('무엇을 고칠지 적어 주세요: --note "<수정 요청>" 또는 --note-file <파일>');
  return launchRun({ op: "revise", projectPath, sessionId, userNote }, args);
}
async function cmdWait(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const until = flag(args, "until") ?? "done";
  if (!["brief", "midpoint", "done"].includes(until)) throw new UsageError("--until 은 brief, midpoint, done 중 하나입니다.");
  const timeoutSec = Math.min(3600, Math.max(5, intFlag(args, "timeout-sec") ?? 480));
  const status = await waitFor(projectPath, sessionId, until, timeoutSec);
  printStatus(status, bool(args, "json"));
  return status.timedOut ? EXIT_TIMEOUT : EXIT_OK;
}
async function cmdStatus(args) {
  const projectPath = await projectRoot(args);
  printStatus(await readStatus(projectPath, await sessionRef(args, projectPath)), bool(args, "json"));
  return EXIT_OK;
}
var SHOW_PARTS = ["brief", "midpoint", "final"];
function showPart(part, status, council) {
  const nameOf = new Map(council.participants.map((p) => [p.id, p.label]));
  const names = (ids) => (ids ?? []).map((id) => nameOf.get(id) ?? id);
  const base = {
    ok: true,
    sessionId: status.sessionId,
    title: status.title,
    kind: status.kind,
    kindLabel: status.kindLabel,
    phase: status.phase,
    phaseLabel: status.phaseLabel,
    part,
    moderator: COUNCIL_AGENT_LABEL[council.moderator.agentId] ?? council.moderator.agentId,
    participants: council.participants.map((p) => ({
      name: p.label,
      lens: p.lens,
      status: COUNCIL_PARTICIPANT_STATUS_LABEL[p.status] ?? p.status
    })),
    // 어떤 모델과 추론 강도로 도는 회의인지. 확인 지점마다 사용자에게 함께 전한다.
    ...status.lineup ? { lineup: status.lineup } : {}
  };
  const notYet = { ...base, ready: false, message: `아직 이 단계에 이르지 않았습니다(지금: ${status.phaseLabel}).` };
  if (part === "brief") {
    return council.brief ? { ...base, ready: true, brief: council.brief } : notYet;
  }
  if (part === "midpoint") {
    if (!council.midSummary) return notYet;
    const statusLabel = councilStatusLabels(council.kind);
    return {
      ...base,
      ready: true,
      midSummary: council.midSummary,
      counts: status.counts,
      issues: council.issues.map((issue) => ({
        id: issue.id,
        title: issue.title,
        status: statusLabel[issue.status],
        // 자유 회의에서만 있는 칸: 이 제안을 고른 참석자.
        ...issue.pickedBy ? { pickedBy: names(issue.pickedBy) } : {}
      }))
    };
  }
  if (!council.final) return notYet;
  return {
    ...base,
    ready: true,
    final: {
      ...council.final,
      userDecisions: council.final.userDecisions.map((decision) => ({
        ...decision,
        options: decision.options.map((option) => ({ ...option, supporters: names(option.supporters) }))
      }))
    },
    stats: status.stats
  };
}
async function cmdShow(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const partRaw = flag(args, "part");
  if (partRaw !== void 0 && !SHOW_PARTS.includes(partRaw)) {
    throw new UsageError(`--part 는 ${SHOW_PARTS.join(", ")} 중 하나입니다: ${partRaw}`);
  }
  const status = await readStatus(projectPath, sessionId);
  const file = await readCouncilFile(projectPath, sessionId);
  if (!file) throw new CouncilInputError("회의 내용을 읽지 못했습니다.");
  if (partRaw !== void 0) {
    printJson(showPart(partRaw, status, file.council), !bool(args, "ascii"));
    return EXIT_OK;
  }
  if (!bool(args, "json")) {
    process.stdout.write(await fs12.readFile(status.paths.markdown, "utf8").catch(() => ""));
    return EXIT_OK;
  }
  printJson({
    ok: true,
    status,
    agenda: file.agenda,
    pinnedFiles: file.pinnedFiles,
    updatedAt: file.updatedAt,
    stepIndex: councilStepIndex(file.council.phase),
    council: file.council,
    labels: {
      steps: COUNCIL_STEPS,
      kind: COUNCIL_KIND_LABEL,
      phase: COUNCIL_PHASE_LABEL,
      // 같은 상태도 회의 종류에 따라 읽는 말이 다르다(검토의 '확인됨'은 자유 회의에서 '지지 다수').
      status: councilStatusLabels(file.council.kind),
      statusHint: councilStatusHints(file.council.kind),
      statusTone: COUNCIL_STATUS_TONE,
      severity: COUNCIL_SEVERITY_LABEL,
      stance: COUNCIL_STANCE_LABEL,
      position: COUNCIL_POSITION_LABEL,
      confidence: COUNCIL_CONFIDENCE_LABEL,
      participantStatus: COUNCIL_PARTICIPANT_STATUS_LABEL,
      checkpoint: COUNCIL_CHECKPOINT_LABEL,
      agent: COUNCIL_AGENT_LABEL,
      field: COUNCIL_FIELD_LABEL[file.council.kind]
    }
  });
  return EXIT_OK;
}
async function cmdList(args) {
  const projectPath = await projectRoot(args);
  const sessionsRoot = path12.join(projectPath, COUNCIL_DIR_NAME, "sessions");
  const entries = await fs12.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = await readCouncilFile(projectPath, entry.name);
    if (file) files.push(file);
  }
  files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const councils = [];
  for (const file of files) {
    let council = file.council;
    let running = false;
    if (isCouncilActivePhase(council.phase)) {
      const snapshot = await getCouncilSnapshot({ projectPath, sessionId: file.sessionId }).catch(() => null);
      if (snapshot?.council) {
        council = snapshot.council;
        running = snapshot.running;
      }
    }
    const paths = councilPaths(projectPath, file.sessionId);
    councils.push({
      sessionId: file.sessionId,
      title: file.title,
      kind: council.kind,
      kindLabel: COUNCIL_KIND_LABEL[council.kind],
      phase: council.phase,
      phaseLabel: COUNCIL_PHASE_LABEL[council.phase],
      running,
      updatedAt: file.updatedAt,
      userDecisions: council.final?.userDecisions.length ?? 0,
      report: paths.report,
      councilJson: paths.councilJson
    });
  }
  if (bool(args, "json")) {
    printJson({ ok: true, projectPath, councils });
  } else if (councils.length === 0) {
    printLines([`이 프로젝트에는 아직 회의가 없습니다: ${projectPath}`]);
  } else {
    printLines(
      councils.map(
        (item) => `${localTime(item.updatedAt)}  ${item.phaseLabel}${item.running ? " — 진행 중" : ""}  ·  ${item.kindLabel}  ·  ${item.title}
    세션: ${item.sessionId}`
      )
    );
  }
  return EXIT_OK;
}
function localTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
async function cmdReport(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const json = bool(args, "json");
  const variant = flag(args, "variant") === "embed" ? "embed" : "standalone";
  const checkpointRaw = flag(args, "checkpoint");
  const upTo = CHECKPOINTS.find((key) => key === checkpointRaw);
  if (checkpointRaw && !upTo) throw new UsageError("--checkpoint 는 plan, midpoint, final 중 하나입니다.");
  const status = await readStatus(projectPath, sessionId);
  const out = flag(args, "out")?.trim();
  const scratch = (process.env.ORCA_CHAT_SCRATCH_DIR || "").trim();
  if (variant === "standalone" && !out) {
    const file2 = upTo && status.paths.checkpoints[upTo] || status.paths.report;
    if (json) printJson({ ok: true, sessionId, variant, file: file2, phase: status.phase });
    else printLines([file2]);
    return EXIT_OK;
  }
  const html = await renderCouncilReportHtml({ projectPath, sessionId, variant, upTo });
  let file = out ? path12.resolve(out) : "";
  if (!file) {
    if (!scratch) {
      throw new UsageError("--variant embed 는 저장할 곳이 필요합니다: --out <파일> (Orca 대화 안에서는 자동으로 정해집니다)");
    }
    file = path12.join(scratch, `council-${upTo ?? status.phase}-${crypto6.randomUUID().slice(0, 6)}.html`);
  }
  const bytes = Buffer.byteLength(html, "utf8");
  if (variant === "embed" && bytes > EMBED_MAX_BYTES) {
    throw new CouncilInputError(
      `대화에 끼워 넣기에는 보고서가 너무 큽니다(${Math.round(bytes / 1024)}KB). 브라우저용 보고서를 여세요: ${status.paths.report}`
    );
  }
  await fs12.mkdir(path12.dirname(file), { recursive: true });
  await fs12.writeFile(file, html, "utf8");
  const titleText = `${upTo ? COUNCIL_CHECKPOINT_LABEL[upTo] : status.phaseLabel} — ${status.title}`.replace(/["{}\r\n]/g, " ");
  const directive = scratch && path12.dirname(file).toLowerCase() === path12.resolve(scratch).toLowerCase() ? `::orca-visual{file="${path12.basename(file)}" title="${titleText}"}` : void 0;
  if (json) {
    printJson({ ok: true, sessionId, variant, file, bytes, phase: status.phase, directive });
  } else {
    printLines([file, directive ? `대화에 보여 주려면 답변에 이 한 줄을 그대로 넣으세요:
${directive}` : void 0]);
  }
  return EXIT_OK;
}
async function cmdAbort(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const aborted = await abortCouncil({ projectPath, sessionId });
  if (aborted) {
    for (let i = 0; i < 15; i += 1) {
      const status2 = await readStatus(projectPath, sessionId);
      if (!status2.running) break;
      await sleep(1e3);
    }
  }
  const status = await readStatus(projectPath, sessionId);
  if (bool(args, "json")) printJson({ ...status, aborted });
  else {
    if (!aborted) printLines(["멈출 회의가 없습니다(이미 끝났거나 진행 중이 아닙니다)."]);
    printStatus(status, false);
  }
  return EXIT_OK;
}
async function cmdExportTasks(args) {
  const projectPath = await projectRoot(args);
  const sessionId = await sessionRef(args, projectPath);
  const session = await exportCouncilTasks({ projectPath, sessionId });
  const dir = getSessionDir(projectPath, sessionId);
  const result = {
    ok: true,
    sessionId,
    taskCount: session.tasks.length,
    tasksFile: path12.join(dir, "TASKS.md"),
    specFile: path12.join(dir, "SPEC.md")
  };
  if (bool(args, "json")) printJson(result);
  else printLines([`${result.taskCount}건을 TASKS로 내보냈습니다.`, `할 일 목록: ${result.tasksFile}`, `기획서: ${result.specFile}`]);
  return EXIT_OK;
}
async function cmdDoctor(args) {
  const config = await loadConfig();
  const agents = await checkAllAgentsHealth(config);
  const usable = agents.filter((agent) => agent.installed && agent.enabled);
  const configPath = getConfigPath();
  const moderator = config.council?.moderatorAgent ?? "claude";
  const moderatorActual = usable.some((agent) => agent.id === moderator) ? moderator : usable[0]?.id ?? null;
  const result = {
    ok: usable.length >= 2,
    node: process.version,
    cli: fileURLToPath2(import.meta.url),
    configPath,
    configExists: fsSync3.existsSync(configPath),
    agents: agents.map((agent) => ({
      id: agent.id,
      name: COUNCIL_AGENT_LABEL[agent.id],
      installed: agent.installed,
      enabled: agent.enabled,
      model: agent.model,
      effort: agent.effort
    })),
    moderator,
    moderatorActual,
    autoApproveBrief: config.council?.autoApproveBrief ?? false,
    orcaChat: Boolean((process.env.ORCA_CHAT_SCRATCH_DIR || "").trim())
  };
  if (bool(args, "json")) {
    printJson(result);
  } else {
    printLines([
      `Node ${result.node}`,
      `설정 파일: ${result.configPath}${result.configExists ? "" : " (없음 — 기본값 사용)"}`,
      ...result.agents.map(
        (agent) => `${agent.installed && agent.enabled ? "✓" : "✗"} ${agent.name}: ${!agent.installed ? "설치되지 않음" : !agent.enabled ? "설정에서 꺼져 있음" : `${agent.model || "기본 모델"}${agent.effort ? ` · ${agent.effort}` : ""}`}`
      ),
      `사회자 기본값: ${COUNCIL_AGENT_LABEL[result.moderator]}${moderatorActual && moderatorActual !== moderator ? ` (지금은 쓸 수 없어 ${COUNCIL_AGENT_LABEL[moderatorActual]}가 맡습니다)` : ""}`,
      result.ok ? `회의를 열 수 있습니다(참석 가능 ${usable.length}명).` : `회의에는 참석자가 2명 이상 필요합니다. 지금 쓸 수 있는 도구: ${usable.length}개`
    ]);
  }
  return result.ok ? EXIT_OK : EXIT_FAIL;
}
async function main(argv) {
  const args = parseArgs(argv);
  const [group, command] = args.positional;
  if (!group || group === "help" || bool(args, "help")) {
    process.stdout.write(HELP);
    return EXIT_OK;
  }
  if (group === "doctor") return cmdDoctor(args);
  if (group !== "council") throw new UsageError(`알 수 없는 명령입니다: ${group}`);
  switch (command) {
    case "lineup":
      return cmdLineup(args);
    case "start":
      return cmdStart(args);
    case "continue":
      return cmdContinue(args);
    case "revise":
      return cmdRevise(args);
    case "wait":
      return cmdWait(args);
    case "status":
      return cmdStatus(args);
    case "show":
      return cmdShow(args);
    case "list":
      return cmdList(args);
    case "report":
      return cmdReport(args);
    case "abort":
      return cmdAbort(args);
    case "export-tasks":
      return cmdExportTasks(args);
    case "_run":
      return runWorker(args);
    default:
      throw new UsageError(command ? `알 수 없는 명령입니다: council ${command}` : "council 뒤에 할 일을 적어 주세요(start, wait, status …).");
  }
}
var wantsJson = process.argv.includes("--json");
function exitAfterFlush(code) {
  process.exitCode = code;
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
}
main(process.argv.slice(2)).then(exitAfterFlush).catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  const usage = err instanceof UsageError;
  const code = usage ? EXIT_USAGE : EXIT_FAIL;
  if (wantsJson) {
    printJson({
      ok: false,
      error: message,
      busy: err instanceof CouncilBusyError || void 0,
      usage: usage || void 0,
      // 모델 조합 · 추론 강도를 사용자에게 물어야 한다는 표시와, 아직 정하지 않은 것.
      needsLineup: err instanceof LineupRequiredError || void 0,
      missing: err instanceof LineupRequiredError ? err.missing : void 0
    });
  } else {
    process.stderr.write(`오류: ${message}
`);
    if (usage) process.stderr.write("사용법은 aicouncil help 로 볼 수 있습니다.\n");
  }
  exitAfterFlush(code);
});
