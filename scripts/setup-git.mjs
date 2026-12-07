import { spawnSync } from "node:child_process";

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
