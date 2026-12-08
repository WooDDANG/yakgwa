import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const STANDARD_CONFIG = [
  ["pull.rebase", "true"],
  ["rebase.autoStash", "true"],
  ["fetch.prune", "true"],
  ["push.autoSetupRemote", "true"],
  // 계약 생성물 충돌은 다시 생성해 푼다(.gitattributes, scripts/merge-contracts.mjs).
  ["merge.yakgwa-contracts.name", "계약 생성물은 다시 생성해 병합"],
  [
    "merge.yakgwa-contracts.driver",
    "node scripts/merge-contracts.mjs %O %A %B %P",
  ],
];

const UNSET_KEYS = ["credential.interactive"];

function runGit(args, cwd = process.cwd()) {
  return spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function getLocalConfig(key, cwd) {
  const res = runGit(["config", "--local", "--get", key], cwd);
  return res.status === 0 ? res.stdout.trim() : null;
}

// husky 훅 폴더는 생성물(.husky/_)이라 추적되지 않는다. 새 worktree에는 없고, core.hooksPath가
// 그곳을 가리키면 git이 훅(commit-msg·pre-commit·pre-push)을 조용히 하나도 실행하지 않는다.
const HOOKS_PATH = ".husky/_";

/** 이 저장소가 husky 훅을 쓰는데 이 checkout에 훅 폴더가 없으면 그 사실을 문장으로 돌려준다. */
function missingHooks(root) {
  if (!fs.existsSync(path.join(root, ".husky", "commit-msg"))) {
    return null; // husky를 쓰지 않는 저장소
  }
  const configured = getLocalConfig("core.hooksPath", root);
  if (configured !== HOOKS_PATH) {
    return `core.hooksPath=${configured ?? "(미설정)"} (기대값: ${HOOKS_PATH}): 훅이 실행되지 않는다`;
  }
  if (!fs.existsSync(path.join(root, ".husky", "_", "commit-msg"))) {
    return `이 checkout에 훅 폴더(${HOOKS_PATH})가 없다: commit-msg·pre-commit·pre-push 훅이 실행되지 않는다`;
  }
  return null;
}

function installHooks(root) {
  const res = spawnSync("pnpm", ["exec", "husky"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    console.error(
      `훅 폴더(${HOOKS_PATH})를 만들지 못했습니다: ${(res.stderr || res.error?.message || "").trim()}`
    );
    console.error(
      "저장소 루트에서 `pnpm install`을 한 번 실행한 뒤 다시 시도하세요(worktree는 루트의 node_modules를 함께 씁니다)."
    );
    process.exit(1);
  }
}

function checkDivergence(cwd) {
  const res = runGit(["status", "-sb"], cwd);
  if (res.status !== 0) {
    return null;
  }
  const firstLine = res.stdout.split("\n")[0] ?? "";
  const match = firstLine.match(/\[ahead (\d+), behind (\d+)\]/);
  if (!match) {
    return null;
  }
  return { ahead: Number(match[1]), behind: Number(match[2]) };
}

function main() {
  const cwd = process.cwd();
  const checkOnly = process.argv.includes("--check");

  const topLevel = runGit(["rev-parse", "--show-toplevel"], cwd);
  if (topLevel.status !== 0) {
    console.error("Git 저장소 안에서 실행해 주세요.");
    process.exit(1);
  }

  const mismatches = [];
  for (const [key, expected] of STANDARD_CONFIG) {
    const actual = getLocalConfig(key, cwd);
    if (actual !== expected) {
      mismatches.push(`${key}=${actual ?? "(미설정)"} (기대값: ${expected})`);
    }
  }
  for (const key of UNSET_KEYS) {
    const actual = getLocalConfig(key, cwd);
    if (actual !== null) {
      mismatches.push(`${key}=${actual} (해제 필요)`);
    }
  }
  const root = topLevel.stdout.trim();
  const hooksProblem = missingHooks(root);
  if (hooksProblem) {
    mismatches.push(hooksProblem);
  }

  if (checkOnly) {
    if (mismatches.length > 0) {
      console.error("로컬 Git 설정이 팀 표준과 다릅니다:");
      for (const item of mismatches) {
        console.error(`- ${item}`);
      }
      console.error("`pnpm setup:git`을 실행해 팀 표준 설정을 적용하세요.");
      process.exit(1);
    }
    console.log("로컬 Git 설정이 팀 표준과 일치합니다.");
    return;
  }

  for (const [key, expected] of STANDARD_CONFIG) {
    const res = runGit(["config", "--local", key, expected], cwd);
    if (res.status !== 0) {
      console.error(`${key} 설정 실패: ${res.stderr.trim()}`);
      process.exit(1);
    }
  }

  for (const key of UNSET_KEYS) {
    if (getLocalConfig(key, cwd) !== null) {
      const res = runGit(["config", "--local", "--unset-all", key], cwd);
      if (res.status !== 0) {
        console.error(`${key} 해제 실패: ${res.stderr.trim()}`);
        process.exit(1);
      }
    }
  }

  console.log("팀 표준 로컬 Git 설정을 적용했습니다:");
  for (const [key, expected] of STANDARD_CONFIG) {
    console.log(`- ${key} = ${expected}`);
  }
  console.log("- credential.interactive 해제 완료");
  if (hooksProblem) {
    installHooks(root);
    console.log(
      `- 훅 폴더(${HOOKS_PATH})를 만들었습니다(commit-msg·pre-commit·pre-push)`
    );
  }
  console.log(
    "계약 생성물이 병합 중 충돌하면 병합 커밋 직전에 `pnpm run contracts:generate`로 다시 만듭니다."
  );

  const diverged = checkDivergence(cwd);
  if (diverged) {
    console.log(
      `\n주의: 현재 브랜치가 원격과 갈라져 있습니다 (ahead ${diverged.ahead}, behind ${diverged.behind}).`
    );
    console.log(
      "자동으로 병합하지 않았습니다. 아래 명령으로 동기화한 뒤 push 하세요:"
    );
    console.log("  git pull --rebase");
  }
}

main();
