#!/usr/bin/env node
// 이미 병합된 에이전트 worktree(.claude/worktrees/ 아래)를 찾아 정리한다.
//
//   pnpm worktree:prune            # 목록만 보인다(지우지 않는다)
//   pnpm worktree:prune --apply    # 정리 대상만 `git worktree remove`(--force 없이)로 지운다
//
// 정리 대상: HEAD가 기준 브랜치(기본 origin/main)에 이미 들어갔고, 변경이 없고, 잠기지 않았고,
// 지금 쓰는 worktree가 아니고, 최근 24시간 안에 쓰지 않은 것(`--min-age-hours N`으로 바꾼다).
// 방금 origin/main에서 만든 worktree는 HEAD가 곧 origin/main이라 병합된 것처럼 보이므로 마지막
// HEAD 이동 시각이 최근인 것은 남긴다. 로컬 브랜치는 지우지 않는다. 합쳐진 PR의 브랜치가 아니라
// 스쿼시 병합한 브랜치는 "병합되지 않음"으로 남는다(HEAD가 기준 브랜치의 조상이 아니기 때문).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function git(args, cwd = process.cwd()) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

/** `git worktree list --porcelain` 출력을 읽는다. 경로에 공백이 있어도 안전하다. */
export function parseWorktrees(text) {
  const entries = [];
  for (const block of text.split(/\n\n+/)) {
    const lines = block.split("\n").filter(Boolean);
    if (lines.length === 0) {
      continue;
    }
    const entry = { path: "", head: "", branch: null, locked: false };
    for (const line of lines) {
      if (line.startsWith("worktree ")) {
        entry.path = line.slice("worktree ".length);
      } else if (line.startsWith("HEAD ")) {
        entry.head = line.slice("HEAD ".length);
      } else if (line.startsWith("branch ")) {
        entry.branch = line
          .slice("branch ".length)
          .replace(/^refs\/heads\//, "");
      } else if (line === "locked" || line.startsWith("locked ")) {
        entry.locked = true;
      }
    }
    if (entry.path) {
      entries.push(entry);
    }
  }
  return entries;
}

/** 심볼릭 링크를 풀어 실제 경로를 돌려준다(없는 경로는 그대로). */
function real(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return target;
  }
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

/** 정리할 worktree와, 남기는 worktree(와 그 까닭)를 나눈다. 판단 도구는 밖에서 받는다. */
export function selectPrunable(
  entries,
  {
    mainRoot,
    cwd,
    isMerged,
    isClean,
    isRecent = () => false,
    exists = () => true,
  }
) {
  // macOS에서는 /var와 /private/var처럼 같은 폴더가 두 경로로 보이므로 실제 경로로 비교한다
  const root = real(mainRoot);
  const here = real(cwd);
  const managed = path.join(root, ".claude", "worktrees");
  const prunable = [];
  const kept = [];
  for (const entry of entries) {
    const where = real(entry.path);
    if (where === root || !isInside(where, managed)) {
      continue; // 메인 checkout과 이 폴더 밖의 worktree는 건드리지 않는다
    }
    let reason = null;
    if (!exists(entry)) {
      reason = "폴더 없음";
    } else if (isInside(here, where)) {
      reason = "지금 쓰는 worktree";
    } else if (entry.locked) {
      reason = "잠겨 있음";
    } else if (isRecent(entry)) {
      reason = "최근 사용";
    } else if (!isMerged(entry)) {
      reason = "병합되지 않음";
    } else if (!isClean(entry)) {
      reason = "변경이 남아 있음";
    }
    if (reason) {
      kept.push({ entry, reason });
    } else {
      prunable.push(entry);
    }
  }
  return { prunable, kept };
}

/** worktree의 마지막 HEAD 이동 시각(ms). 기록이 없으면 0(아주 오래됨). */
function lastActivityMs(entry) {
  const gitDir = (
    git(["rev-parse", "--absolute-git-dir"], entry.path).stdout ?? ""
  ).trim();
  if (!gitDir) {
    return 0;
  }
  for (const name of ["logs/HEAD", "HEAD"]) {
    try {
      return fs.statSync(path.join(gitDir, name)).mtimeMs;
    } catch {
      // 다음 후보
    }
  }
  return 0;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** 옵션을 읽는다. 값이 잘못되면 안전장치가 조용히 꺼지지 않도록 실패한다. */
function parseArgs(argv) {
  const options = {
    apply: false,
    fetch: true,
    base: "origin/main",
    minAgeHours: 24,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    const takeValue = () => inline ?? argv[(i += 1)];
    if (name === "--apply") {
      options.apply = true;
    } else if (name === "--no-fetch") {
      options.fetch = false;
    } else if (name === "--base") {
      const value = takeValue();
      if (!value || value.startsWith("--")) {
        fail(
          "--base에는 기준 브랜치 이름이 필요합니다(예: --base origin/main)."
        );
      }
      options.base = value;
    } else if (name === "--min-age-hours") {
      const value = takeValue();
      const hours = value === undefined || value === "" ? NaN : Number(value);
      if (!Number.isFinite(hours) || hours < 0) {
        fail(
          `--min-age-hours에는 0 이상의 숫자가 필요합니다(받은 값: ${value ?? "없음"}).`
        );
      }
      options.minAgeHours = hours;
    } else {
      fail(`알 수 없는 옵션입니다: ${argv[i]}`);
    }
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();

  if (options.fetch && options.base.includes("/")) {
    const [remote, ...rest] = options.base.split("/");
    git(["fetch", "-q", remote, rest.join("/")]); // 최신 기준으로 판단한다(실패해도 로컬 ref로 계속)
  }
  if (
    git(["rev-parse", "--verify", "-q", `${options.base}^{commit}`]).status !==
    0
  ) {
    console.error(`기준 브랜치를 찾지 못했습니다: ${options.base}`);
    process.exit(1);
  }

  const listed = git(["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) {
    console.error("Git 저장소 안에서 실행해 주세요.");
    process.exit(1);
  }
  const entries = parseWorktrees(listed.stdout);
  const mainRoot = entries[0].path;

  const { prunable, kept } = selectPrunable(entries, {
    mainRoot,
    cwd,
    isMerged: (entry) =>
      git(["merge-base", "--is-ancestor", entry.head, options.base]).status ===
      0,
    isClean: (entry) =>
      (git(["status", "--porcelain"], entry.path).stdout ?? "x").trim() === "",
    exists: (entry) => fs.existsSync(entry.path),
    isRecent: (entry) =>
      Date.now() - lastActivityMs(entry) < options.minAgeHours * 3_600_000,
  });

  const relative = (entry) => path.relative(mainRoot, entry.path);
  const label = (entry) =>
    `${entry.branch ?? "분리된 HEAD"} ${entry.head.slice(0, 7)}`;

  console.log(
    `정리할 worktree ${prunable.length}개 (${options.base}에 이미 들어갔고 변경이 없고 ${options.minAgeHours}시간 넘게 쓰지 않음)`
  );
  for (const entry of prunable) {
    console.log(`- ${relative(entry)} [${label(entry)}]`);
  }
  const reasons = {};
  for (const { reason } of kept) {
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const summary = Object.entries(reasons)
    .map(([reason, count]) => `${reason} ${count}개`)
    .join(", ");
  console.log(
    `남기는 worktree ${kept.length}개${summary ? ` (${summary})` : ""}`
  );

  if (reasons["폴더 없음"]) {
    console.log(
      "폴더가 지워진 worktree는 `git worktree prune`으로 등록을 정리하세요."
    );
  }

  if (!options.apply) {
    if (prunable.length > 0) {
      console.log(
        "\n목록만 보였습니다. 지우려면 `pnpm worktree:prune --apply`를 실행하세요."
      );
    }
    return;
  }

  let failed = 0;
  for (const entry of prunable) {
    const res = git(["worktree", "remove", entry.path]);
    if (res.status === 0) {
      console.log(`지움: ${relative(entry)}`);
    } else {
      failed += 1;
      console.error(`지우지 못함: ${relative(entry)}: ${res.stderr.trim()}`);
    }
  }
  console.log(
    "로컬 브랜치는 그대로 남아 있습니다(필요하면 `git branch -d`로 지웁니다)."
  );
  if (failed > 0) {
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
