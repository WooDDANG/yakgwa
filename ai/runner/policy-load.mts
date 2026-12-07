// 수정안이 적용된 저장소 사본의 정책 원본(data/policies/)을 BE 정책 적재와 같은 검증으로 읽는다(#289).
// DB에 쓰지 않고, 적재 직전 단계인 parsePolicyFiles(파일 구조·스키마·참조 검증)까지만 한다.
// 결과는 JSON 한 줄로 표준 출력에 낸다: { ok, files, counts, errors }.
// 커밋에서 읽는 적재(readPolicyFilesAtCommit)와 같은 파일을 건너뛴다(.gitkeep, *.md).
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const work = process.argv[2] ?? "/opt/runner/work";
const root = join(work, "data/policies");
const ignored = /(^|\/)(\.gitkeep|[^/]*\.md)$/;

const report = (value: object) => console.log(JSON.stringify(value));

try {
  const { parsePolicyFiles } = await import(
    join(work, "be/src/loaders/policy-release/policy-files.ts")
  );
  const files = new Map<string, string>();
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const key = relative(root, path).split(sep).join("/");
    if (ignored.test(key)) continue;
    files.set(key, await readFile(path, "utf8"));
  }
  try {
    const policy = parsePolicyFiles(files);
    report({
      ok: true,
      files: files.size,
      counts: {
        medications: policy.medications.length,
        sources: policy.sources.length,
        regulations: policy.regulations.length,
      },
      errors: [],
    });
  } catch (error) {
    // parsePolicyFiles는 첫 줄 제목 뒤에 "<경로>: <까닭>"을 한 줄씩 담아 던진다
    const lines = String(error instanceof Error ? error.message : error)
      .split("\n")
      .slice(1)
      .filter(Boolean);
    report({
      ok: false,
      files: files.size,
      counts: null,
      errors: lines.length ? lines : [String(error)],
    });
  }
} catch (error) {
  // 적재 코드를 불러오지 못했거나 정책 원본 폴더를 읽지 못함
  report({ ok: false, files: 0, counts: null, errors: [String(error)] });
}
