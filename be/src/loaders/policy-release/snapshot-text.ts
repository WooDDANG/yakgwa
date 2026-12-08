import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, parse } from "node:path";

/** 원문 스냅샷 SHA-256 → 정규화한 본문. 없으면 `undefined`. */
export type SnapshotTextLookup = (sha256: string) => string | undefined;

const metaFile = /\.(txt|rows\.json|state\.json)$/;

/**
 * 변경 점검기가 저장한 원문 스냅샷 폴더(`data/snapshots/<출처 ID>/`)에서 해시로 본문을 찾는다.
 * 지금 판(`latest.<확장자>`)과 `history/`의 원문을 바이트로 다시 해시해 맞는 것만 쓰고, 본문은 같은 이름의
 * `.txt`(`latest.txt`, `history/<시각>.txt`)다. 읽기만 하며, 폴더는 처음 찾을 때 한 번 훑는다.
 */
export function snapshotTextFromDirectory(root: string): SnapshotTextLookup {
  let index: Map<string, string> | undefined;
  const build = () => {
    const found = new Map<string, string>();
    if (!existsSync(root)) return found;
    for (const folder of readdirSync(root).sort()) {
      const dir = join(root, folder);
      if (folder.startsWith("_") || !statSync(dir).isDirectory()) continue;
      const history = join(dir, "history");
      const raws = [
        ...readdirSync(dir).map((name) => join(dir, name)),
        ...(existsSync(history)
          ? readdirSync(history).map((name) => join(history, name))
          : []),
      ];
      for (const raw of raws) {
        const { dir: parent, name, base } = parse(raw);
        if (metaFile.test(base) || !statSync(raw).isFile()) continue;
        if (!/^(latest|\d{4}-)/.test(base)) continue;
        const text = join(parent, `${name}.txt`);
        if (!existsSync(text)) continue;
        const sha256 = createHash("sha256")
          .update(readFileSync(raw))
          .digest("hex");
        if (!found.has(sha256)) found.set(sha256, text);
      }
    }
    return found;
  };
  return (sha256) => {
    index ??= build();
    const path = index.get(sha256);
    return path ? readFileSync(path, "utf8") : undefined;
  };
}
