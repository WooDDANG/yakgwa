import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// docs/adr/의 ADR 파일 이름과 번호를 검사한다(#349).
// 병렬 에이전트가 ADR을 쓰면 같은 번호를 쓰기 쉬우므로 CI와 pre-commit에서 막는다.

const ADR_FILE_NAME = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const ADR_TITLE = /^# ADR-(\d{4}):/;

// files: [{ name, firstLine }]. 문제가 없으면 빈 배열, 있으면 오류 문장 목록을 돌려준다.
export function findAdrProblems(files) {
  const problems = [];
  const namesByNumber = new Map();

  for (const { name, firstLine } of files) {
    const nameMatch = ADR_FILE_NAME.exec(name);
    if (!nameMatch) {
      problems.push(
        `${name}: 파일 이름이 NNNN-slug.md 형식(네 자리 번호, 소문자·숫자·하이픈 slug)이 아니다.`
      );
      continue;
    }
    const number = nameMatch[1];
    namesByNumber.set(number, [...(namesByNumber.get(number) ?? []), name]);

    const titleMatch = ADR_TITLE.exec(firstLine ?? "");
    if (!titleMatch) {
      problems.push(`${name}: 첫 줄이 "# ADR-${number}: 제목" 형식이 아니다.`);
    } else if (titleMatch[1] !== number) {
      problems.push(
        `${name}: 제목 번호 ADR-${titleMatch[1]}가 파일 이름 번호 ${number}와 다르다.`
      );
    }
  }

  for (const [number, names] of namesByNumber) {
    if (names.length > 1) {
      problems.push(`ADR 번호 ${number}가 겹친다: ${names.join(", ")}`);
    }
  }
  return problems;
}

export function readAdrFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({
      name,
      firstLine: fs.readFileSync(path.join(dir, name), "utf8").split("\n")[0],
    }));
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dir = process.argv[2] ?? path.join(root, "docs", "adr");
  const problems = findAdrProblems(readAdrFiles(dir));
  if (problems.length > 0) {
    console.error("ADR 검사 실패:");
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
